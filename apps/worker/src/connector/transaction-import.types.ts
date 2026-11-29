import type { ParsedTlogIssue, ParsedTlogTransaction } from "./types.ts";

export interface TlogImportFile {
  relativePath: string;
  fileName: string;
  sha256: Buffer;
  byteLength: number;
  parsed: {
    metadata: {
      category: "TLOG";
      format: "XML";
      schemaVersion: string | null;
      rawStoreId: string | null;
      businessDate: string | null;
      batchSequence: string | null;
    };
    status: "READ_SUCCESSFULLY" | "NEEDS_REVIEW" | "REJECTED";
    message: string | null;
    transactions: ParsedTlogTransaction[];
    transactionIssues: ParsedTlogIssue[];
  };
}

export interface TransactionImportCounts {
  inserted: number;
  unchanged: number;
  rejected: number;
  conflicting: number;
}

export interface TlogImportReport {
  artifacts: { inserted: number; unchanged: number };
  transactions: TransactionImportCounts;
  observationsInserted: number;
  reviewIssues: number;
  rejectedIssues: number;
  conflicts: Array<{ storeId: string; sequence: string; payloadHashes: string[] }>;
}

export interface TransactionReferenceData {
  stores: Set<string>;
  devices: Set<string>;
  staff: Set<string>;
  accounts: Set<string>;
}

export interface ExistingTransactionOccurrence {
  observationId: string;
  artifactId: string;
  recordLocator: string;
  rawStoreId: string;
  sourceSeq: string;
  payloadSha256: string;
  duplicateStatus: "FIRST_SEEN" | "IDENTICAL_REPLAY" | "CONFLICTING_PAYLOAD";
}

export interface TransactionIssueInput {
  artifactId: string;
  recordLocator: string;
  issueType: "REJECTED" | "NEEDS_REVIEW";
  rawStoreId: string | null;
  rawSourceSeq: string | null;
  reason: string;
  payloadSha256: Buffer;
  sourcePayload: unknown;
}
