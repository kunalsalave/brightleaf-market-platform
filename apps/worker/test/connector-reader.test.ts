import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, copyFile, mkdtemp, mkdir, open, readdir, realpath, lstat, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOutbox, type OutboxReaderFileSystem } from "../src/connector/outbox-reader.ts";
import { orderByMtime } from "../src/connector/ordering.ts";
import type { ParsedArtifact } from "../src/connector/types.ts";

const sampleOutbox = join(process.cwd(), "../../data/source/outbox");
const validTlog = Buffer.from('<TransactionLog formatVersion="2.1" storeId="BL01" businessDate="2026-10-01" batchSeq="1" recordCount="0"/>');

async function withTempDirectory(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "brightleaf-connector-test-"));
  try { await run(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

function fakeParse(_fileName: string, _bytes: Buffer): ParsedArtifact {
  return {
    metadata: { category: "UNSUPPORTED", format: "UNKNOWN", schemaVersion: null, rawStoreId: null, businessDate: null, batchSequence: null },
    status: "READ_SUCCESSFULLY", message: null, transactionReferences: [],
  };
}

test("orders oldest mtime first, then relative path in deterministic ascending order", () => {
  const files = [
    { relativePath: "z.xml", mtimeMs: 10 },
    { relativePath: "later.xml", mtimeMs: 20 },
    { relativePath: "a.xml", mtimeMs: 10 },
  ];
  assert.deepEqual(orderByMtime(files).map((file) => file.relativePath), ["a.xml", "z.xml", "later.xml"]);
  assert.deepEqual(files.map((file) => file.relativePath), ["z.xml", "later.xml", "a.xml"], "input order is preserved");
});

test("reads supported actual XML and JSON samples from temporary copies", async () => {
  await withTempDirectory(async (directory) => {
    const sampleNames = [
      "TLOG_BL01_000001.xml", "SHIFT_BL01_20261001_1.xml", "SHIFT_BL01_20261010_1.json",
      "EOD_BL01_20261001.xml", "EOD_BL01_20261010.json", "ACK_BL01_CHG-20261008-0001.xml",
      "REJ_BL01_CHG-20261009-0001.xml", "PRICELIST_BL01.xml",
    ];
    await Promise.all(sampleNames.map((name) => copyFile(join(sampleOutbox, name), join(directory, name))));
    const result = await readOutbox({ directory });
    assert.equal(result.directoryError, null);
    assert.equal(result.files.length, sampleNames.length);
    assert.ok(result.files.every((file) => file.state === "PARSED" && file.outcome === "READ_SUCCESSFULLY"));
  });
});

test("hashing and parsing receive the exact same byte buffer", async () => {
  await withTempDirectory(async (directory) => {
    const path = join(directory, "TLOG_BL01_000001.xml");
    await writeFile(path, validTlog);
    let hashed: Buffer | undefined;
    let parsed: Buffer | undefined;
    const result = await readOutbox({
      directory,
      hash: (bytes) => { hashed = bytes; return createHash("sha256").update(bytes).digest("hex"); },
      parse: (_name, bytes) => { parsed = bytes; return fakeParse(_name, bytes); },
    });
    assert.strictEqual(hashed, parsed);
    assert.equal(result.files[0]?.sha256, createHash("sha256").update(validTlog).digest("hex"));
    assert.equal(result.files[0]?.relativePath, "TLOG_BL01_000001.xml");
  });
});

test("returns files in captured mtime order and retains each original mtime", async () => {
  await withTempDirectory(async (directory) => {
    const first = join(directory, "z.bin");
    const second = join(directory, "a.bin");
    const firstTime = new Date("2020-01-01T00:00:00.000Z");
    const secondTime = new Date("2021-01-01T00:00:00.000Z");
    await Promise.all([writeFile(first, "first"), writeFile(second, "second")]);
    await Promise.all([utimes(first, firstTime, firstTime), utimes(second, secondTime, secondTime)]);
    const result = await readOutbox({ directory });
    assert.deepEqual(result.files.map((file) => file.fileName), ["z.bin", "a.bin"]);
    assert.equal(result.files[0]?.mtime?.toISOString(), firstTime.toISOString());
  });
});

test("does not accept a file changed during its read", async () => {
  await withTempDirectory(async (directory) => {
    const path = join(directory, "TLOG_BL01_000001.xml");
    await writeFile(path, validTlog);
    const fileSystem: OutboxReaderFileSystem = {
      realpath,
      readdir: (root) => readdir(root, { withFileTypes: true }),
      lstat,
      open: async (filePath, flags) => {
        const handle = await open(filePath, flags);
        return {
          stat: () => handle.stat(),
          close: () => handle.close(),
          readFile: async () => {
            const bytes = await handle.readFile();
            await appendFile(filePath, "changed");
            return bytes;
          },
        };
      },
    };
    const result = await readOutbox({ directory, fileSystem });
    assert.equal(result.files[0]?.state, "UNSTABLE");
    assert.equal(result.files[0]?.outcome, null);
  });
});

test("reports a missing OUTBOX directory without throwing", async () => {
  await withTempDirectory(async (directory) => {
    const result = await readOutbox({ directory: join(directory, "missing") });
    assert.equal(result.directoryError?.code, "ENOENT");
    assert.deepEqual(result.files, []);
  });
});

test("keeps filesystem failures separate and continues reading other files", async () => {
  await withTempDirectory(async (directory) => {
    await Promise.all([
      writeFile(join(directory, "unreadable.bin"), "private"),
      writeFile(join(directory, "TLOG_BL01_000001.xml"), validTlog),
    ]);
    const fileSystem: OutboxReaderFileSystem = {
      realpath,
      readdir: (root) => readdir(root, { withFileTypes: true }),
      lstat,
      open: async (path, flags) => {
        if (path.endsWith("unreadable.bin")) throw Object.assign(new Error("denied"), { code: "EACCES" });
        return open(path, flags);
      },
    };
    const result = await readOutbox({ directory, fileSystem });
    const failed = result.files.find((file) => file.fileName === "unreadable.bin");
    const valid = result.files.find((file) => file.fileName === "TLOG_BL01_000001.xml");
    assert.equal(failed?.state, "FILESYSTEM_ERROR");
    assert.equal(failed?.filesystemError?.code, "EACCES");
    assert.equal(failed?.parsed, null);
    assert.equal(valid?.state, "PARSED");
  });
});

test("blocks traversal entries returned by a filesystem adapter", async () => {
  await withTempDirectory(async (directory) => {
    const fileSystem: OutboxReaderFileSystem = {
      realpath,
      readdir: async () => [{ name: "../outside.xml", isFile: () => true, isSymbolicLink: () => false }],
      lstat,
      open,
    };
    const result = await readOutbox({ directory, fileSystem });
    assert.deepEqual(result.files, []);
    assert.equal(result.skipped[0]?.reason, "OUTSIDE_DIRECTORY");
  });
});

test("does not follow symbolic links when supported by the host", async (t) => {
  await withTempDirectory(async (directory) => {
    const root = join(directory, "outbox");
    const outside = join(directory, "outside.txt");
    await mkdir(root);
    await writeFile(outside, "outside");
    try { await import("node:fs/promises").then(({ symlink }) => symlink(outside, join(root, "linked.txt"))); }
    catch { t.skip("The current Windows environment does not allow creating a symbolic link."); return; }
    const result = await readOutbox({ directory: root });
    assert.equal(result.files.length, 0);
    assert.equal(result.skipped[0]?.reason, "SYMBOLIC_LINK");
  });
});

test("reports malformed and unsupported files as parser outcomes", async () => {
  await withTempDirectory(async (directory) => {
    await Promise.all([
      writeFile(join(directory, "TLOG_BL01_000001.xml"), "<TransactionLog>"),
      writeFile(join(directory, "unknown.bin"), "unknown"),
    ]);
    const result = await readOutbox({ directory });
    assert.ok(result.files.every((file) => file.state === "PARSED"));
    assert.ok(result.files.every((file) => file.outcome === "REJECTED"));
    assert.ok(result.files.every((file) => file.filesystemError === null));
  });
});

test("defers temporary files and does not classify duplicate contents as repeated history", async () => {
  await withTempDirectory(async (directory) => {
    await Promise.all([
      writeFile(join(directory, "one.bin"), "same bytes"),
      writeFile(join(directory, "two.bin"), "same bytes"),
      writeFile(join(directory, "partial.xml.tmp"), validTlog),
    ]);
    const result = await readOutbox({ directory });
    assert.equal(result.files.length, 2);
    assert.ok(result.files.every((file) => file.outcome !== "REPEATED_FILE"));
    assert.deepEqual(result.skipped.map((file) => file.reason), ["TEMPORARY_FILE"]);
  });
});
