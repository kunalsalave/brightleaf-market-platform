import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath, type FileHandle } from "node:fs/promises";
import type { Stats } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { parseArtifact } from "./parsers.ts";
import { classifyFile } from "./classify.ts";
import { orderByMtime } from "./ordering.ts";
import type { ParsedArtifact } from "./types.ts";

type Entry = Pick<import("node:fs").Dirent, "name" | "isFile" | "isSymbolicLink">;
type StatLike = Pick<Stats, "size" | "mtimeMs" | "ctimeMs" | "dev" | "ino" | "isFile" | "isSymbolicLink" | "isDirectory">;

export interface OutboxReaderFileHandle {
  readFile(): Promise<Buffer>;
  stat(): Promise<StatLike>;
  close(): Promise<void>;
}

export interface OutboxReaderFileSystem {
  realpath(path: string): Promise<string>;
  readdir(path: string): Promise<Entry[]>;
  lstat(path: string): Promise<StatLike>;
  open(path: string, flags: number): Promise<OutboxReaderFileHandle>;
}

const nodeFileSystem: OutboxReaderFileSystem = {
  realpath,
  readdir: (path) => readdir(path, { withFileTypes: true }),
  lstat,
  open: async (path, flags) => await open(path, flags) as FileHandle,
};

export interface ReadOutboxOptions {
  directory: string;
  maxBytes?: number;
  fileSystem?: OutboxReaderFileSystem;
  parse?: (fileName: string, bytes: Buffer) => ParsedArtifact;
  hash?: (bytes: Buffer) => string;
}

export interface FileSystemIssue {
  code: string;
  message: string;
}

export interface FileSnapshot {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  device: number;
  inode: number;
}

export interface OutboxFileResult {
  fileName: string;
  relativePath: string;
  mtimeMs: number | null;
  mtime: Date | null;
  metadataBefore: FileSnapshot | null;
  metadataAfter: FileSnapshot | null;
  state: "PARSED" | "UNSTABLE" | "FILESYSTEM_ERROR";
  sha256: string | null;
  byteLength: number | null;
  outcome: ParsedArtifact["status"] | null;
  parsed: ParsedArtifact | null;
  filesystemError: FileSystemIssue | null;
}

export interface ReadOutboxResult {
  directory: string;
  files: OutboxFileResult[];
  skipped: Array<{ relativePath: string; reason: "SYMBOLIC_LINK" | "NOT_REGULAR_FILE" | "TEMPORARY_FILE" | "OUTSIDE_DIRECTORY" }>;
  directoryError: FileSystemIssue | null;
}

interface Candidate {
  fileName: string;
  absolutePath: string;
  relativePath: string;
  initialStat: StatLike;
}

function isWithin(root: string, path: string): boolean {
  const pathFromRoot = relative(root, path);
  return pathFromRoot !== ".." && !pathFromRoot.startsWith(`..${sep}`) && !isAbsolute(pathFromRoot);
}

function snapshotEqual(left: StatLike, right: StatLike): boolean {
  return left.size === right.size && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs
    && left.dev === right.dev && left.ino === right.ino;
}

function toSnapshot(info: StatLike): FileSnapshot {
  return { size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, device: info.dev, inode: info.ino };
}

function isRegularFile(info: StatLike): boolean {
  return info.isFile() && !info.isSymbolicLink();
}

function filesystemIssue(error: unknown): FileSystemIssue {
  const rawCode = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "FILESYSTEM_ERROR";
  const messages: Record<string, string> = {
    ENOENT: "The OUTBOX directory or file no longer exists.",
    EACCES: "Access to the OUTBOX path was denied.",
    EPERM: "The OUTBOX path is not accessible.",
    EIO: "The filesystem could not read the OUTBOX path.",
    ELOOP: "A symbolic link was encountered and was not followed.",
  };
  return { code: rawCode, message: messages[rawCode] ?? "The OUTBOX path could not be read." };
}

function baseResult(fileName: string, relativePath: string, mtimeMs: number | null) {
  return { fileName, relativePath, mtimeMs, mtime: mtimeMs === null ? null : new Date(mtimeMs) };
}

function safelyParse(parse: ReadOutboxOptions["parse"], fileName: string, bytes: Buffer): ParsedArtifact {
  try { return (parse ?? parseArtifact)(fileName, bytes); }
  catch (error) {
    const metadata = classifyFile(fileName);
    return { metadata, status: "REJECTED", message: error instanceof Error ? error.message.slice(0, 1000) : "File parser failed.", transactionReferences: [] };
  }
}

/** Read one OUTBOX level only. Files are always opened read-only and never locked or changed. */
export async function readOutbox(options: ReadOutboxOptions): Promise<ReadOutboxResult> {
  const fs = options.fileSystem ?? nodeFileSystem;
  const hash = options.hash ?? ((bytes: Buffer) => createHash("sha256").update(bytes).digest("hex"));
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  let root: string;
  let entries: Entry[];
  try {
    const configuredRoot = resolve(options.directory);
    const configuredStat = await fs.lstat(configuredRoot);
    if (configuredStat.isSymbolicLink()) {
      return { directory: options.directory, files: [], skipped: [], directoryError: { code: "SYMLINK_NOT_ALLOWED", message: "The configured OUTBOX directory is a symbolic link or reparse point." } };
    }
    if (!configuredStat.isDirectory()) {
      return { directory: options.directory, files: [], skipped: [], directoryError: { code: "NOT_A_DIRECTORY", message: "The configured OUTBOX path is not a directory." } };
    }
    root = await fs.realpath(configuredRoot);
    entries = await fs.readdir(root);
  } catch (error) {
    return { directory: options.directory, files: [], skipped: [], directoryError: filesystemIssue(error) };
  }

  const skipped: ReadOutboxResult["skipped"] = [];
  const candidates: Candidate[] = [];
  const failed: OutboxFileResult[] = [];
  for (const entry of entries) {
    const relativePath = entry.name.replaceAll("\\", "/");
    if (entry.name.toLowerCase().endsWith(".tmp")) {
      skipped.push({ relativePath, reason: "TEMPORARY_FILE" });
      continue;
    }
    if (entry.isSymbolicLink()) {
      skipped.push({ relativePath, reason: "SYMBOLIC_LINK" });
      continue;
    }
    if (!entry.isFile()) {
      skipped.push({ relativePath, reason: "NOT_REGULAR_FILE" });
      continue;
    }
    const absolutePath = resolve(root, entry.name);
    if (!isWithin(root, absolutePath)) {
      skipped.push({ relativePath, reason: "OUTSIDE_DIRECTORY" });
      continue;
    }
    try {
      const info = await fs.lstat(absolutePath);
      if (!isRegularFile(info)) {
        skipped.push({ relativePath, reason: info.isSymbolicLink() ? "SYMBOLIC_LINK" : "NOT_REGULAR_FILE" });
        continue;
      }
      candidates.push({ fileName: entry.name, absolutePath, relativePath, initialStat: info });
    } catch (error) {
      failed.push({ ...baseResult(entry.name, relativePath, null), metadataBefore: null, metadataAfter: null, state: "FILESYSTEM_ERROR", sha256: null, byteLength: null, outcome: null, parsed: null, filesystemError: filesystemIssue(error) });
    }
  }

  const ordered = orderByMtime(candidates.map((candidate) => ({ ...candidate, mtimeMs: candidate.initialStat.mtimeMs })));
  const files: OutboxFileResult[] = [];
  for (const candidate of ordered) {
    const mtimeMs = candidate.initialStat.mtimeMs;
    const metadataBefore = toSnapshot(candidate.initialStat);
    let metadataAfter: FileSnapshot | null = null;
    let handle: OutboxReaderFileHandle | undefined;
    try {
      const beforeOpen = await fs.lstat(candidate.absolutePath);
      metadataAfter = toSnapshot(beforeOpen);
      const resolvedPath = await fs.realpath(candidate.absolutePath);
      if (!isWithin(root, resolvedPath) || !isRegularFile(beforeOpen) || !snapshotEqual(candidate.initialStat, beforeOpen)) {
        files.push({ ...baseResult(candidate.fileName, candidate.relativePath, mtimeMs), metadataBefore, metadataAfter, state: "UNSTABLE", sha256: null, byteLength: null, outcome: null, parsed: null, filesystemError: { code: "FILE_CHANGED", message: "The file changed or its path changed during discovery; this snapshot was not accepted." } });
        continue;
      }
      handle = await fs.open(candidate.absolutePath, constants.O_RDONLY);
      const opened = await handle.stat();
      metadataAfter = toSnapshot(opened);
      if (!isRegularFile(opened) || !snapshotEqual(beforeOpen, opened)) {
        files.push({ ...baseResult(candidate.fileName, candidate.relativePath, mtimeMs), metadataBefore, metadataAfter, state: "UNSTABLE", sha256: null, byteLength: null, outcome: null, parsed: null, filesystemError: { code: "FILE_CHANGED", message: "The file changed while it was being opened; this snapshot was not accepted." } });
        continue;
      }
      const bytes = await handle.readFile();
      const afterRead = await handle.stat();
      const afterPath = await fs.lstat(candidate.absolutePath);
      metadataAfter = toSnapshot(afterPath);
      const finalPath = await fs.realpath(candidate.absolutePath);
      if (!isWithin(root, finalPath) || !isRegularFile(afterPath) || !snapshotEqual(opened, afterRead) || !snapshotEqual(afterRead, afterPath) || bytes.length !== afterRead.size) {
        files.push({ ...baseResult(candidate.fileName, candidate.relativePath, mtimeMs), metadataBefore, metadataAfter, state: "UNSTABLE", sha256: null, byteLength: null, outcome: null, parsed: null, filesystemError: { code: "FILE_CHANGED", message: "The file changed while it was being read; this snapshot was not accepted." } });
        continue;
      }
      if (bytes.length > maxBytes) {
        const parsed = safelyParse(options.parse, candidate.fileName, bytes);
        if (parsed.status !== "REJECTED") {
          parsed.status = "REJECTED";
          parsed.message = `File exceeds the supported ${maxBytes} byte safety limit.`;
        }
        files.push({ ...baseResult(candidate.fileName, candidate.relativePath, mtimeMs), metadataBefore, metadataAfter, state: "PARSED", sha256: hash(bytes), byteLength: bytes.length, outcome: parsed.status, parsed, filesystemError: null });
        continue;
      }
      const sha256 = hash(bytes);
      const parsed = safelyParse(options.parse, candidate.fileName, bytes);
      files.push({ ...baseResult(candidate.fileName, candidate.relativePath, mtimeMs), metadataBefore, metadataAfter, state: "PARSED", sha256, byteLength: bytes.length, outcome: parsed.status, parsed, filesystemError: null });
    } catch (error) {
      files.push({ ...baseResult(candidate.fileName, candidate.relativePath, mtimeMs), metadataBefore, metadataAfter, state: "FILESYSTEM_ERROR", sha256: null, byteLength: null, outcome: null, parsed: null, filesystemError: filesystemIssue(error) });
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }
  files.push(...failed);
  return { directory: root, files, skipped, directoryError: null };
}
