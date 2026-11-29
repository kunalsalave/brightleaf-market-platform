import type { PreparedObservation, TransactionImportRepositoryPort, TransactionImportUnitOfWork } from "./transaction-import.repository.ts";
import type { ExistingTransactionOccurrence, TlogImportFile, TlogImportReport, TransactionIssueInput } from "./transaction-import.types.ts";
import type { ParsedTlogTransaction } from "./types.ts";

function key(rawStoreId: string, sourceSeq: string): string {
  return `${rawStoreId}\u0000${sourceSeq}`;
}

function occurrenceKey(artifactId: string, recordLocator: string): string {
  return `${artifactId}\u0000${recordLocator}`;
}

function createReport(): TlogImportReport {
  return {
    artifacts: { inserted: 0, unchanged: 0 },
    transactions: { inserted: 0, unchanged: 0, rejected: 0, conflicting: 0 },
    observationsInserted: 0,
    reviewIssues: 0,
    rejectedIssues: 0,
    conflicts: [],
  };
}

interface ArtifactContext {
  file: TlogImportFile;
  artifactId: string;
  resolvedStoreId: string | null;
  errors: Set<string>;
}

export class TlogTransactionImportService {
  private readonly repository: TransactionImportRepositoryPort;
  constructor(repository: TransactionImportRepositoryPort) { this.repository = repository; }

  async importFiles(files: TlogImportFile[]): Promise<TlogImportReport> {
    const report = createReport();
    await this.repository.withTransaction(async (transaction) => {
      await this.importInTransaction(files, transaction, report);
    });
    return report;
  }

  private async importInTransaction(
    files: TlogImportFile[],
    transaction: TransactionImportUnitOfWork,
    report: TlogImportReport,
  ): Promise<void> {
    const references = await transaction.loadReferences();
    const artifactContexts: ArtifactContext[] = [];
    const issues: TransactionIssueInput[] = [];
    const addIssue = (issue: TransactionIssueInput) => {
      const issueKey = `${issue.artifactId}\u0000${issue.recordLocator}\u0000${issue.issueType}`;
      const previous = issues.find((entry) => `${entry.artifactId}\u0000${entry.recordLocator}\u0000${entry.issueType}` === issueKey);
      if (previous) {
        const reasons = new Set([...previous.reason.split("; "), ...issue.reason.split("; ")]);
        previous.reason = [...reasons].join("; ").slice(0, 1000);
        return;
      }
      issues.push(issue);
    };

    for (const file of files) {
      if (file.parsed.metadata.category !== "TLOG" || file.parsed.metadata.format !== "XML") {
        throw new Error(`${file.fileName} is not a supported XML TLOG source.`);
      }
      const resolvedStoreId = file.parsed.metadata.rawStoreId && references.stores.has(file.parsed.metadata.rawStoreId)
        ? file.parsed.metadata.rawStoreId
        : null;
      const artifact = await transaction.recordArtifact(file, resolvedStoreId);
      if (artifact.inserted) report.artifacts.inserted += 1;
      else report.artifacts.unchanged += 1;
      const context: ArtifactContext = { file, artifactId: artifact.artifactId, resolvedStoreId, errors: new Set() };
      artifactContexts.push(context);

      for (const rejected of file.parsed.transactionIssues) {
        context.errors.add(rejected.reason);
        report.transactions.rejected += 1;
        addIssue({
          artifactId: artifact.artifactId,
          recordLocator: rejected.recordLocator,
          issueType: "REJECTED",
          rawStoreId: rejected.rawStoreId,
          rawSourceSeq: rejected.rawSourceSeq,
          reason: rejected.reason,
          payloadSha256: rejected.payloadSha256,
          sourcePayload: rejected.sourcePayload,
        });
      }

      if (file.parsed.status === "REJECTED" && file.parsed.transactionIssues.length === 0) {
        const reason = file.parsed.message ?? "The TLOG file could not be parsed.";
        context.errors.add(reason);
        report.rejectedIssues += 1;
        addIssue({
          artifactId: artifact.artifactId,
          recordLocator: "$file",
          issueType: "REJECTED",
          rawStoreId: file.parsed.metadata.rawStoreId,
          rawSourceSeq: null,
          reason,
          payloadSha256: file.sha256,
          sourcePayload: { fileName: file.fileName, parserMessage: reason },
        });
      } else if (file.parsed.status === "NEEDS_REVIEW" && file.parsed.message) {
        context.errors.add(file.parsed.message);
        report.reviewIssues += 1;
        addIssue({
          artifactId: artifact.artifactId,
          recordLocator: "$file",
          issueType: "NEEDS_REVIEW",
          rawStoreId: file.parsed.metadata.rawStoreId,
          rawSourceSeq: null,
          reason: file.parsed.message,
          payloadSha256: file.sha256,
          sourcePayload: { fileName: file.fileName, parserMessage: file.parsed.message },
        });
      }
      if (!resolvedStoreId && file.parsed.metadata.rawStoreId) {
        context.errors.add(`Store reference ${file.parsed.metadata.rawStoreId} is not present in the store master.`);
      }
    }

    const transactionRows: Array<{ context: ArtifactContext; data: ParsedTlogTransaction }> = [];
    const transactionsByIdentity = new Map<string, Array<{ context: ArtifactContext; data: ParsedTlogTransaction }>>();
    for (const context of artifactContexts) {
      for (const data of context.file.parsed.transactions) {
        const occurrence = { context, data };
        transactionRows.push(occurrence);
        const identity = key(data.rawStoreId, data.sourceSeq);
        transactionsByIdentity.set(identity, [...(transactionsByIdentity.get(identity) ?? []), occurrence]);
      }
    }

    const history = await transaction.loadOccurrences(transactionRows.map((row) => row.data));
    const historyByIdentity = new Map<string, ExistingTransactionOccurrence[]>();
    const historyByOccurrence = new Map<string, ExistingTransactionOccurrence>();
    for (const existing of history) {
      const identity = key(existing.rawStoreId, existing.sourceSeq);
      historyByIdentity.set(identity, [...(historyByIdentity.get(identity) ?? []), existing]);
      historyByOccurrence.set(occurrenceKey(existing.artifactId, existing.recordLocator), existing);
    }

    const newRows: PreparedObservation[] = [];
    const conflictingKeys: Array<{ rawStoreId: string; sourceSeq: string }> = [];
    for (const [identity, occurrences] of transactionsByIdentity) {
      const prior = historyByIdentity.get(identity) ?? [];
      const candidateHashes = new Set([
        ...prior.map((entry) => entry.payloadSha256),
        ...occurrences.map((entry) => entry.data.payloadSha256.toString("hex")),
      ]);
      const isConflict = candidateHashes.size > 1;
      if (isConflict) {
        const first = occurrences[0]!.data;
        conflictingKeys.push({ rawStoreId: first.rawStoreId, sourceSeq: first.sourceSeq });
        report.conflicts.push({ storeId: first.rawStoreId, sequence: first.sourceSeq, payloadHashes: [...candidateHashes].sort() });
      }

      const newOccurrences = occurrences.filter(({ context, data }) => {
        const existing = historyByOccurrence.get(occurrenceKey(context.artifactId, data.recordLocator));
        return !existing || existing.payloadSha256 !== data.payloadSha256.toString("hex");
      });
      const isRepeatedIdentity = !isConflict && prior.length + newOccurrences.length > 1;
      if (isConflict || isRepeatedIdentity) {
        const reason = isConflict
          ? `Transaction sequence ${occurrences[0]!.data.sourceSeq} has different payloads for store ${occurrences[0]!.data.rawStoreId}.`
          : `Transaction sequence ${occurrences[0]!.data.sourceSeq} is repeated with an identical payload for store ${occurrences[0]!.data.rawStoreId}.`;
        for (const { context, data } of occurrences) addIssueForReview(context, data, reason);
      }

      const seenInBatch = new Set(prior.map((entry) => entry.payloadSha256));
      for (const occurrence of occurrences) {
        const { context, data } = occurrence;
        if (!context.resolvedStoreId) addIssueForReview(context, data, `Store reference ${data.rawStoreId} cannot be resolved.`);
        const resolvedDeviceId = context.resolvedStoreId && references.devices.has(`${data.rawStoreId}\u0000${data.rawDeviceId}`)
          ? data.rawDeviceId
          : null;
        if (!resolvedDeviceId) addIssueForReview(context, data, `Device reference ${data.rawDeviceId} is not listed for store ${data.rawStoreId}.`);
        const resolvedStaffId = data.rawStaffId !== "0" && context.resolvedStoreId && references.staff.has(`${data.rawStoreId}\u0000${data.rawStaffId}`)
          ? data.rawStaffId
          : null;
        if (data.rawStaffId !== "0" && !resolvedStaffId) addIssueForReview(context, data, `Staff reference ${data.rawStaffId} is not listed for store ${data.rawStoreId}.`);
        const resolvedTenderAccounts = data.tenders.map((tender) => {
          if (!tender.rawAccountId) return null;
          if (references.accounts.has(tender.rawAccountId)) return tender.rawAccountId;
          addIssueForReview(context, data, `Account reference ${tender.rawAccountId} is not present in the business account master.`);
          return null;
        });
        const sameArtifactRecord = historyByOccurrence.get(occurrenceKey(context.artifactId, data.recordLocator));
        const payloadHash = data.payloadSha256.toString("hex");
        if (sameArtifactRecord) {
          if (sameArtifactRecord.payloadSha256 !== payloadHash) {
            context.errors.add(`Stored transaction ${data.sourceSeq} at ${data.recordLocator} differs from the current parser payload.`);
            report.reviewIssues += 1;
            addIssue({
              artifactId: context.artifactId,
              recordLocator: data.recordLocator,
              issueType: "NEEDS_REVIEW",
              rawStoreId: data.rawStoreId,
              rawSourceSeq: data.sourceSeq,
              reason: "The stored record locator has a different payload hash; existing data was not overwritten.",
              payloadSha256: data.payloadSha256,
              sourcePayload: data.sourcePayload,
            });
          } else if (sameArtifactRecord.duplicateStatus === "CONFLICTING_PAYLOAD" || isConflict) {
            report.transactions.conflicting += 1;
            context.errors.add(`Transaction sequence ${data.sourceSeq} has different payloads for store ${data.rawStoreId}.`);
          } else {
            report.transactions.unchanged += 1;
          }
          continue;
        }

        let duplicateStatus: PreparedObservation["duplicateStatus"];
        if (isConflict) {
          duplicateStatus = "CONFLICTING_PAYLOAD";
          report.transactions.conflicting += 1;
          context.errors.add(`Transaction sequence ${data.sourceSeq} has different payloads for store ${data.rawStoreId}.`);
        } else if (seenInBatch.has(payloadHash)) {
          duplicateStatus = "IDENTICAL_REPLAY";
          report.transactions.unchanged += 1;
        } else {
          duplicateStatus = "FIRST_SEEN";
          report.transactions.inserted += 1;
        }
        seenInBatch.add(payloadHash);

        newRows.push({
          artifactId: context.artifactId,
          businessDate: context.file.parsed.metadata.businessDate!,
          resolvedStoreId: context.resolvedStoreId,
          resolvedDeviceId,
          resolvedStaffId,
          resolvedTenderAccounts,
          duplicateStatus,
          transaction: data,
        });
      }
    }

    await transaction.markConflictingSequences(conflictingKeys);
    const observationIds = await transaction.insertObservations(newRows);
    report.observationsInserted = observationIds.size;
    await transaction.insertChildren(newRows, observationIds);
    await transaction.insertIssues(issues);
    report.rejectedIssues = issues.filter((issue) => issue.issueType === "REJECTED").length;
    report.reviewIssues = issues.filter((issue) => issue.issueType === "NEEDS_REVIEW").length;

    for (const context of artifactContexts) {
      const status = context.file.parsed.status === "REJECTED"
        ? "REJECTED"
        : context.errors.size || context.file.parsed.status === "NEEDS_REVIEW" ? "NEEDS_REVIEW" : "READ_SUCCESSFULLY";
      await transaction.updateArtifactOutcome(context.artifactId, status, context.errors.size ? [...context.errors].join(" ").slice(0, 1000) : null);
    }

    function addIssueForReview(context: ArtifactContext, data: ParsedTlogTransaction, reason: string): void {
      context.errors.add(reason);
      report.reviewIssues += 1;
      addIssue({
        artifactId: context.artifactId,
        recordLocator: data.recordLocator,
        issueType: "NEEDS_REVIEW",
        rawStoreId: data.rawStoreId,
        rawSourceSeq: data.sourceSeq,
        reason,
        payloadSha256: data.payloadSha256,
        sourcePayload: data.sourcePayload,
      });
    }
  }
}
