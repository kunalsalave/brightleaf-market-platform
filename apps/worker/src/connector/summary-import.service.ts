import type { ParsedArtifact, ParsedSummary } from "./types.ts";
import type { ExistingSummaryOccurrence, SummaryImportFile, SummaryImportCounts, SummaryImportRepositoryPort, SummaryImportReport, SummaryReferenceData, SummaryImportUnitOfWork } from "./summary-import.types.ts";

function emptyCounts(): SummaryImportCounts {
  return { inserted: 0, unchanged: 0, rejected: 0, conflicting: 0, observationsInserted: 0 };
}

function summaryKey(summary: ParsedSummary): string {
  return summary.category === "SHIFT"
    ? `${summary.rawStoreId}\u0000${summary.businessDate}\u0000${summary.shiftNo}`
    : `${summary.rawStoreId}\u0000${summary.businessDate}`;
}

function deriveArtifactOutcome(parsed: ParsedArtifact, summary: ParsedSummary | undefined, references: SummaryReferenceData): { parsed: ParsedArtifact; issues: string[] } {
  const issues: string[] = [];
  let status = parsed.status;
  if (summary && !references.stores.has(summary.rawStoreId)) issues.push(`Store reference ${summary.rawStoreId} is not present in the store master.`);
  if (summary?.rawDeviceId && !references.devices.has(`${summary.rawStoreId}\u0000${summary.rawDeviceId}`)) issues.push(`Device reference ${summary.rawDeviceId} is not listed for store ${summary.rawStoreId}.`);
  if (summary?.rawStaffId && !references.staff.has(`${summary.rawStoreId}\u0000${summary.rawStaffId}`)) issues.push(`Staff reference ${summary.rawStaffId} is not listed for store ${summary.rawStoreId}.`);
  const unknownAccounts = [...new Set((summary?.accountCharges ?? []).map((charge) => charge.accountId).filter((accountId) => !references.accounts.has(accountId)))];
  if (unknownAccounts.length) issues.push(`Business account reference(s) are not present in the account master: ${unknownAccounts.join(", ")}.`);
  if (issues.length && status !== "REJECTED") status = "NEEDS_REVIEW";
  const message = [...new Set([parsed.message, ...issues].filter((value): value is string => Boolean(value)))].join(" ") || null;
  return { parsed: { ...parsed, status, message }, issues };
}

function currentOccurrence(
  transaction: SummaryImportUnitOfWork,
  artifactId: string,
  file: SummaryImportFile,
  summary: ParsedSummary,
  state: ExistingSummaryOccurrence["observationState"],
  references: SummaryReferenceData,
): Promise<void> {
  return transaction.insertSummary(artifactId, file, summary, state, references);
}

export class SummaryImportService {
  private readonly repository: SummaryImportRepositoryPort;
  constructor(repository: SummaryImportRepositoryPort) { this.repository = repository; }

  async importFiles(files: SummaryImportFile[]): Promise<SummaryImportReport> {
    return this.repository.withTransaction(async (transaction) => {
      const references = await transaction.loadReferences();
      const report: SummaryImportReport = { shift: emptyCounts(), eod: emptyCounts(), artifactsInserted: 0, artifactsUnchanged: 0 };
      const seenInRun = new Map<string, Array<{ artifactId: string; sha256: string; state: ExistingSummaryOccurrence["observationState"] }>>();

      for (const file of files) {
        const category = file.parsed.metadata.category;
        if (category !== "SHIFT" && category !== "EOD") continue;
        const counts = category === "SHIFT" ? report.shift : report.eod;
        const summary = file.parsed.summary;
        const outcome = deriveArtifactOutcome(file.parsed, summary, references);
        const enrichedFile: SummaryImportFile = { ...file, parsed: outcome.parsed };
        const resolvedStoreId = summary && references.stores.has(summary.rawStoreId) ? summary.rawStoreId : null;
        const artifact = await transaction.recordArtifact(enrichedFile, resolvedStoreId);
        if (artifact.inserted) report.artifactsInserted += 1;
        else report.artifactsUnchanged += 1;

        if (outcome.parsed.status === "REJECTED" || !summary) {
          counts.rejected += 1;
          continue;
        }
        if (await transaction.findExistingArtifactSummary(artifact.artifactId, category)) {
          counts.unchanged += 1;
          continue;
        }

        const key = summaryKey(summary);
        const sameRun = seenInRun.get(key) ?? [];
        const persisted = await transaction.findLogicalSummaries(summary);
        const prior = [...persisted, ...sameRun.map((entry) => ({ artifactId: entry.artifactId, payloadSha256: entry.sha256, observationState: entry.state }))];
        const hash = file.sha256.toString("hex");
        let state: ExistingSummaryOccurrence["observationState"];
        if (prior.some((entry) => entry.payloadSha256 !== hash)) {
          await transaction.markConflictingSummaries(summary);
          state = "CONFLICTING_PAYLOAD";
          counts.conflicting += 1;
          await transaction.markArtifactForReview(artifact.artifactId, `Conflicting ${category} summary payload for ${summary.rawStoreId} on ${summary.businessDate}${summary.shiftNo ? ` shift ${summary.shiftNo}` : ""}.`);
        } else if (prior.length > 0) {
          state = "IDENTICAL_REPLAY";
          counts.unchanged += 1;
        } else {
          state = "FIRST_SEEN";
          counts.inserted += 1;
        }

        await currentOccurrence(transaction, artifact.artifactId, enrichedFile, summary, state, references);
        counts.observationsInserted += 1;
        seenInRun.set(key, [...sameRun, { artifactId: artifact.artifactId, sha256: hash, state }]);
        if (outcome.issues.length) await transaction.markArtifactForReview(artifact.artifactId, outcome.issues.join(" "));
      }
      return report;
    });
  }
}
