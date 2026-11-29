import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseArtifact } from "../src/connector/parsers.ts";
import { SummaryImportService } from "../src/connector/summary-import.service.ts";
import type { ExistingSummaryOccurrence, SummaryImportFile, SummaryImportUnitOfWork, SummaryReferenceData } from "../src/connector/summary-import.types.ts";
import type { ParsedSummary } from "../src/connector/types.ts";

function shiftFile(overrides: Record<string, unknown> = {}, relativePath = "outbox/SHIFT_BL01_20261010_1.json"): SummaryImportFile {
  const payload = {
    schema: "shift/3.0", store: "BL01", businessDay: "2026-10-10", shiftNo: 1,
    closedAt: "2026-10-10T14:03:28-07:00", payments: [{ method: "cash", count: 1, amountMinor: 100 }],
    giftCards: { loads: 0, loadAmountMinor: 0 }, cashDrops: { count: 0, amountMinor: 0, cancelled: 0 },
    exceptions: {}, cash: { openingFloatMinor: 30000, countedMinor: 30100 }, ...overrides,
  };
  const bytes = Buffer.from(JSON.stringify(payload));
  return {
    relativePath, fileName: relativePath.split("/").at(-1)!, sha256: createHash("sha256").update(bytes).digest(), byteLength: bytes.length,
    parsed: parseArtifact(relativePath.split("/").at(-1)!, bytes),
  };
}

class FakeRepository {
  artifacts = new Map<string, string>();
  summaries: Array<{ artifactId: string; category: string; store: string; date: string; shift: string | null; hash: string; state: ExistingSummaryOccurrence["observationState"] }> = [];
  artifactStatuses = new Map<string, string>();
  nextId = 1;
  readonly refs: SummaryReferenceData = { stores: new Set(["BL01"]), devices: new Set(), staff: new Set(), accounts: new Set() };

  async withTransaction<T>(operation: (transaction: SummaryImportUnitOfWork) => Promise<T>): Promise<T> {
    const tx: SummaryImportUnitOfWork = {
      loadReferences: async () => this.refs,
      recordArtifact: async (file) => {
        const key = `${file.relativePath}|${file.sha256.toString("hex")}`;
        const existing = this.artifacts.get(key);
        if (existing) return { artifactId: existing, inserted: false };
        const artifactId = String(this.nextId++);
        this.artifacts.set(key, artifactId);
        this.artifactStatuses.set(artifactId, file.parsed.status);
        return { artifactId, inserted: true };
      },
      findExistingArtifactSummary: async (artifactId, category) => this.summaries.some((row) => row.artifactId === artifactId && row.category === category),
      findLogicalSummaries: async (summary) => this.summaries.filter((row) => row.category === summary.category && row.store === summary.rawStoreId && row.date === summary.businessDate && row.shift === summary.shiftNo).map((row) => ({ artifactId: row.artifactId, payloadSha256: row.hash, observationState: row.state })),
      markConflictingSummaries: async (summary) => { for (const row of this.summaries) if (row.category === summary.category && row.store === summary.rawStoreId && row.date === summary.businessDate && row.shift === summary.shiftNo) row.state = "CONFLICTING_PAYLOAD"; },
      markArtifactForReview: async (artifactId) => { this.artifactStatuses.set(artifactId, "NEEDS_REVIEW"); },
      insertSummary: async (artifactId, file, summary, state) => this.summaries.push({ artifactId, category: summary.category, store: summary.rawStoreId, date: summary.businessDate, shift: summary.shiftNo, hash: file.sha256.toString("hex"), state }),
    };
    return operation(tx);
  }
}

test("summary import is idempotent for an identical source path and digest", async () => {
  const repository = new FakeRepository();
  const service = new SummaryImportService(repository);
  const input = shiftFile();
  const first = await service.importFiles([input]);
  const replay = await service.importFiles([input]);
  assert.equal(first.shift.inserted, 1);
  assert.equal(first.shift.observationsInserted, 1);
  assert.equal(replay.shift.unchanged, 1);
  assert.equal(replay.shift.observationsInserted, 0);
  assert.equal(repository.summaries.length, 1);
});

test("different payloads for the same shift identity are both retained and flagged", async () => {
  const repository = new FakeRepository();
  const service = new SummaryImportService(repository);
  await service.importFiles([shiftFile()]);
  const changed = shiftFile({ cash: { openingFloatMinor: 30000, countedMinor: 30200 } });
  const report = await service.importFiles([changed]);
  assert.equal(report.shift.conflicting, 1);
  assert.equal(repository.summaries.length, 2);
  assert.deepEqual(repository.summaries.map((row) => row.state), ["CONFLICTING_PAYLOAD", "CONFLICTING_PAYLOAD"]);
  assert.equal(repository.artifactStatuses.get("2"), "NEEDS_REVIEW");
});

test("unresolved account references remain in the source and mark the artifact for review", async () => {
  const repository = new FakeRepository();
  const service = new SummaryImportService(repository);
  const file = shiftFile({ accountCharges: [{ accountId: "BA-UNKNOWN", sequenceNo: 1, amountMinor: 100 }] });
  const report = await service.importFiles([file]);
  assert.equal(report.shift.inserted, 1);
  assert.equal(repository.artifactStatuses.get("1"), "NEEDS_REVIEW");
  const summary: ParsedSummary | undefined = file.parsed.summary;
  assert.equal(summary?.accountCharges[0]?.accountId, "BA-UNKNOWN");
  assert.equal(summary?.accountCharges[0]?.amount, "1.00");
});
