import type { ParsedArtifact, ParsedSummary } from "./types.ts";

export interface SummaryImportFile {
  relativePath: string;
  fileName: string;
  sha256: Buffer;
  byteLength: number;
  parsed: ParsedArtifact;
}

export interface SummaryImportCounts {
  inserted: number;
  unchanged: number;
  rejected: number;
  conflicting: number;
  observationsInserted: number;
}

export interface SummaryImportReport {
  shift: SummaryImportCounts;
  eod: SummaryImportCounts;
  artifactsInserted: number;
  artifactsUnchanged: number;
}

export interface SummaryReferenceData {
  stores: Set<string>;
  devices: Set<string>;
  staff: Set<string>;
  accounts: Set<string>;
}

export interface ExistingSummaryOccurrence {
  artifactId: string;
  payloadSha256: string;
  observationState: "FIRST_SEEN" | "IDENTICAL_REPLAY" | "CONFLICTING_PAYLOAD";
}

export interface SummaryImportUnitOfWork {
  loadReferences(): Promise<SummaryReferenceData>;
  recordArtifact(file: SummaryImportFile, resolvedStoreId: string | null): Promise<{ artifactId: string; inserted: boolean }>;
  findExistingArtifactSummary(artifactId: string, category: "SHIFT" | "EOD"): Promise<boolean>;
  findLogicalSummaries(summary: ParsedSummary): Promise<ExistingSummaryOccurrence[]>;
  markConflictingSummaries(summary: ParsedSummary): Promise<void>;
  markArtifactForReview(artifactId: string, reason: string): Promise<void>;
  insertSummary(artifactId: string, file: SummaryImportFile, summary: ParsedSummary, observationState: ExistingSummaryOccurrence["observationState"], references: SummaryReferenceData): Promise<void>;
}

export interface SummaryImportRepositoryPort {
  withTransaction<T>(operation: (transaction: SummaryImportUnitOfWork) => Promise<T>): Promise<T>;
}
