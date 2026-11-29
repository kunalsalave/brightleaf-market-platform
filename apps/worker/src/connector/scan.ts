import { createHash } from "node:crypto";
import { lstat, readFile, readdir, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { WorkerConfig } from "../config.ts";
import type { ConnectorRepository } from "./repository.ts";
import { parseArtifact } from "./parsers.ts";

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export async function scanOutbox(config: WorkerConfig, repository: ConnectorRepository, logger: ReturnType<typeof import("../logger.ts").createWorkerLogger>) {
  const configured = resolve(config.outboxDirectory);
  const root = await realpath(configured);
  const entries = await readdir(root, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && !entry.isSymbolicLink() && !entry.name.toLowerCase().endsWith(".tmp"))
    .map((entry) => entry.name).sort((left, right) => left.localeCompare(right));
  const references = await repository.loadReferences();
  const transactionSequences = new Map<string, string>();
  let saved = 0;
  let unchanged = 0;
  let failed = 0;

  for (const fileName of files) {
    const filePath = resolve(root, fileName);
    if (!isInside(root, filePath)) continue;
    try {
      const before = await lstat(filePath);
      if (!before.isFile() || before.isSymbolicLink()) continue;
      const bytes = await readFile(filePath);
      const after = await stat(filePath);
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || bytes.length !== after.size) {
        logger.warn("Outbox file changed during read; it will be checked on a later poll.", { fileName });
        continue;
      }
      const sha256 = createHash("sha256").update(bytes).digest();
      const parsed = parseArtifact(fileName, bytes);
      const notes: string[] = parsed.message ? [parsed.message] : [];
      let status = parsed.status;
      const storeId = parsed.metadata.rawStoreId;
      if (storeId && !references.stores.has(storeId)) {
        status = status === "REJECTED" ? status : "NEEDS_REVIEW";
        notes.push(`Store reference ${storeId} is not present in the store master file.`);
      }
      if (storeId) {
        for (const transaction of parsed.transactionReferences) {
          if (transaction.deviceId && !references.devices.has(`${storeId}\u0000${transaction.deviceId}`)) {
            status = "NEEDS_REVIEW";
            notes.push(`Device ${transaction.deviceId} is not listed for store ${storeId}.`);
          }
          if (transaction.staffId && !references.staff.has(`${storeId}\u0000${transaction.staffId}`)) {
            status = "NEEDS_REVIEW";
            notes.push(`Staff ${transaction.staffId} is not listed for store ${storeId}.`);
          }
          const sequenceKey = `${storeId}\u0000${transaction.sequence}`;
          const previous = transactionSequences.get(sequenceKey);
          if (previous && previous !== transaction.payload) {
            status = "NEEDS_REVIEW";
            notes.push(`Transaction sequence ${transaction.sequence} has different contents in another file.`);
          } else if (previous) {
            status = status === "READ_SUCCESSFULLY" ? "NEEDS_REVIEW" : status;
            notes.push(`Transaction sequence ${transaction.sequence} appears in more than one file.`);
          } else {
            transactionSequences.set(sequenceKey, transaction.payload);
          }
        }
      }
      const result = await repository.saveArtifact({
        relativePath: `outbox/${fileName}`, fileName, bytes, sha256, parsed, status,
        message: notes.length ? [...new Set(notes)].join(" ").slice(0, 1000) : null,
        resolvedStoreId: storeId && references.stores.has(storeId) ? storeId : null,
      });
      if (result.kind === "already-seen") unchanged++;
      else if (result.kind === "repeated") {
        saved++;
        logger.warn("Repeated outbox content recorded for review.", { fileName });
      } else saved++;
    } catch (error) {
      failed++;
      const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "CONNECTOR_FILE_ERROR";
      logger.error("Outbox file could not be recorded.", { fileName, code, errorType: error instanceof Error ? error.name : "UnknownError" });
    }
  }
  return { candidateFiles: files.length, saved, unchanged, failed };
}

