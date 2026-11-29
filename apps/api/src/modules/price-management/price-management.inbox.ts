import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { AppConfig } from "../../config/environment.ts";
import type { SubmissionRow } from "./price-management.repository.ts";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const sourceDirectory = resolve(projectRoot, "data/source");

function within(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function xml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("'", "&apos;");
}

function createdSourceTime(value: Date): string {
  return value.toISOString().slice(0, 19).replace("T", " ");
}

export function createChangeFile(row: SubmissionRow): Buffer {
  if (!/^[A-Z0-9-]{1,32}$/.test(row.storeId) || !/^CHG-[A-Z0-9-]{1,64}$/.test(row.changeId)) throw new Error("Price change identifiers are not valid for the exchange format.");
  if (!/^\d{1,12}$/.test(row.itemCode) || !/^\d{3}$/.test(row.variant)) throw new Error("Item code or variant cannot be represented by the supported ChangeFile format.");
  if (!/^(?:0|[1-9]\d{0,2})\.\d{2}$/.test(row.proposedPrice) || row.proposedPrice === "0.00" || BigInt(row.proposedPrice.replace(".", "")) > 99_999n) {
    throw new Error("Proposed price must be greater than 0 and no more than 999.99 with exactly two decimal places.");
  }
  const payload = `<?xml version="1.0" encoding="UTF-8"?>\n<ChangeFile changeId="${xml(row.changeId)}" storeId="${xml(row.storeId)}" created="${createdSourceTime(row.createdAt)}">\n  <Items>\n    <Item action="update" code="${xml(row.itemCode)}" variant="${xml(row.variant)}" price="${row.proposedPrice}"/>\n  </Items>\n</ChangeFile>\n`;
  const expected = /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<ChangeFile changeId="([^"]+)" storeId="([^"]+)" created="(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})">\n  <Items>\n    <Item action="update" code="(\d+)" variant="(\d{3})" price="(\d{1,3}\.\d{2})"\/>\n  <\/Items>\n<\/ChangeFile>\n$/;
  const match = expected.exec(payload);
  if (!match || match[1] !== xml(row.changeId) || match[2] !== xml(row.storeId) || match[4] !== xml(row.itemCode)
    || match[5] !== xml(row.variant) || match[6] !== row.proposedPrice) {
    throw new Error("Generated ChangeFile did not pass the supported structure and value checks.");
  }
  return Buffer.from(payload, "utf8");
}

export class PriceChangeInboxPublisher {
  private readonly config: Pick<AppConfig, "inboxDirectory">;
  constructor(config: Pick<AppConfig, "inboxDirectory">) { this.config = config; }

  async publish(row: SubmissionRow): Promise<{ path: string; sha256: Buffer }> {
    const configured = resolve(this.config.inboxDirectory);
    const realProject = await realpath(projectRoot);
    if (!within(realProject, configured)) throw new Error("Configured price-change inbox must stay inside this project.");
    if (within(resolve(projectRoot, "data/source"), configured)) throw new Error("Configured price-change inbox cannot be inside data/source.");
    await mkdir(configured, { recursive: true });
    const realInbox = await realpath(configured);
    const realSource = await realpath(sourceDirectory);
    if (!within(realProject, realInbox) || within(realSource, realInbox)) throw new Error("Configured price-change inbox resolves to an unsafe directory.");

    const bytes = createChangeFile(row);
    const sha256 = createHash("sha256").update(bytes).digest();
    const fileName = `CHANGE_${row.storeId}_${row.changeId}.xml`;
    const finalPath = resolve(realInbox, fileName);
    if (!within(realInbox, finalPath)) throw new Error("Generated price-change filename escapes the configured inbox.");

    try {
      const existing = await readFile(finalPath);
      if (!createHash("sha256").update(existing).digest().equals(sha256)) throw new Error("A different file already exists at the generated price-change path; it was not overwritten.");
      return { path: finalPath, sha256 };
    } catch (error) {
      if (error instanceof Error && !((error as NodeJS.ErrnoException).code === "ENOENT")) throw error;
    }

    const temporaryPath = resolve(realInbox, `.${fileName}.${randomUUID()}.tmp`);
    const handle = await open(temporaryPath, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temporaryPath, finalPath);
      await unlink(temporaryPath);
      return { path: finalPath, sha256 };
    } catch (error) {
      try { await unlink(temporaryPath); } catch { /* leave no temporary file where possible */ }
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        const existing = await readFile(finalPath);
        if (createHash("sha256").update(existing).digest().equals(sha256)) return { path: finalPath, sha256 };
        throw new Error("A different file already exists at the generated price-change path; it was not overwritten.");
      }
      throw error;
    }
  }
}
