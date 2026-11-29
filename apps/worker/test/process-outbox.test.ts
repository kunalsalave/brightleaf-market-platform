import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseWorkerConfig } from "../src/config.ts";
import { OutboxProcessor } from "../src/connector/process-outbox.ts";
import { parseArtifact } from "../src/connector/parsers.ts";
import type { OutboxFileResult, ReadOutboxResult } from "../src/connector/outbox-reader.ts";
import type { ExistingArtifactProcessingState } from "../src/connector/repository.ts";
import type { TlogImportReport } from "../src/connector/transaction-import.types.ts";
import type { SummaryImportReport } from "../src/connector/summary-import.types.ts";

const logger = { debug() {}, info() {}, warn() {}, error() {} } as never;
const config = (overrides: NodeJS.ProcessEnv = {}) => parseWorkerConfig({
  DATABASE_URL: "postgresql://user:secret@localhost:5432/brightleaf_dev",
  ...overrides,
});

function makeFile(fileName: string, source: string): OutboxFileResult {
  const bytes = Buffer.from(source);
  const parsed = parseArtifact(fileName, bytes);
  return {
    fileName,
    relativePath: fileName,
    mtimeMs: 1,
    mtime: new Date(1),
    metadataBefore: null,
    metadataAfter: null,
    state: "PARSED",
    sha256: createHash("sha256").update(bytes).digest("hex"),
    byteLength: bytes.length,
    outcome: parsed.status,
    parsed,
    filesystemError: null,
  };
}

const tlog = makeFile("TLOG_BL01_999991.xml", '<TransactionLog formatVersion="2.1" storeId="BL01" businessDate="2026-10-01" batchSeq="1" recordCount="0"/>');
const shift = makeFile("SHIFT_BL01_20261001_1.json", JSON.stringify({ schema: "shift/3.0", store: "BL01", businessDay: "2026-10-01", shiftNo: 1, closedAt: "2026-10-01T12:00:00-07:00", payments: [], giftCards: { loads: 0, loadAmountMinor: 0 }, cashDrops: { count: 0, amountMinor: 0, cancelled: 0 }, exceptions: {}, cash: { openingFloatMinor: 0, countedMinor: 0 } }));
const eod = makeFile("EOD_BL01_20261001.json", JSON.stringify({ schema: "endofday/3.0", store: "BL01", businessDay: "2026-10-01", closedAt: "2026-10-01T23:00:00-07:00", departments: [], taxes: [], payments: [], giftCards: { loads: 0, loadAmountMinor: 0 }, cashDrops: { count: 0, amountMinor: 0, cancelled: 0 }, exceptions: {}, totals: { transactions: 0, netSalesMinor: 0, taxMinor: 0, giftCardLoadsMinor: 0, grandTotalMinor: 0 } }));
const ack = makeFile("ACK_BL01_CHG-20261001-0001.xml", '<ChangeAck changeId="CHG-20261001-0001" processed="2026-10-01 14:00:00" result="APPLIED" storeId="BL01"/>');

function readResult(files: OutboxFileResult[]): ReadOutboxResult {
  return { directory: "outbox", files, skipped: [], directoryError: null };
}

function tlogReport(overrides: Partial<TlogImportReport> = {}): TlogImportReport {
  return {
    artifacts: { inserted: 1, unchanged: 0 },
    transactions: { inserted: 0, unchanged: 0, rejected: 0, conflicting: 0 },
    observationsInserted: 0,
    reviewIssues: 0,
    rejectedIssues: 0,
    conflicts: [],
    ...overrides,
  };
}

function summaryReport(): SummaryImportReport {
  return {
    shift: { inserted: 1, unchanged: 0, rejected: 0, conflicting: 0, observationsInserted: 1 },
    eod: { inserted: 1, unchanged: 0, rejected: 0, conflicting: 0, observationsInserted: 1 },
    artifactsInserted: 1,
    artifactsUnchanged: 0,
  };
}

function state(artifactId: string, category: string, overrides: Partial<ExistingArtifactProcessingState> = {}): ExistingArtifactProcessingState {
  return { artifactId, category, status: "READ_SUCCESSFULLY", parseError: null, hasPersistedOutcome: true, hasUncalculatedTransactions: false, ...overrides };
}

test("routes TLOG, SHIFT and EOD in reader order and defers ACK without running its workflow", async () => {
  const order: string[] = [];
  const states = new Map<string, ExistingArtifactProcessingState>();
  const processor = new OutboxProcessor({
    config: config(), logger, read: async () => readResult([tlog, shift, eod, ack]),
    findProcessingState: async (file) => states.get(file.fileName) ?? null,
    persistTlog: async (file) => { order.push(file.fileName); states.set(file.fileName, state("1", "TLOG")); return tlogReport({ transactions: { inserted: 1, unchanged: 0, rejected: 0, conflicting: 0 } }); },
    persistSummary: async (file) => { order.push(file.fileName); states.set(file.fileName, state("2", file.parsed.metadata.category)); return summaryReport(); },
    persistDeferred: async (file) => { order.push(file.fileName); states.set(file.fileName, state("3", "ACK", { status: "NEEDS_REVIEW", parseError: "Phase 12 deferred: ACK" })); return "3"; },
    calculateNewForArtifact: async () => { order.push("calculate"); },
    delay: async () => undefined,
  });
  const report = await processor.runCycle();
  assert.deepEqual(order, [tlog.fileName, "calculate", shift.fileName, eod.fileName, ack.fileName]);
  assert.equal(report.processed, 3);
  assert.equal(report.deferred, 1);
  assert.equal(report.needsReview, 1);
  assert.equal(report.failed, 0);
});

test("routes PRICELIST and ACK/REJ files through price management persistence and skips replays", async () => {
  const priceList = makeFile("PRICELIST_BL01.xml", '<PriceList formatVersion="2.1" storeId="BL01" exported="2026-10-14 22:00:05"><TaxGroups><TaxGroup code="T0" ratePercent="0.00" description="Exempt"/></TaxGroups><Departments><Department code="10" name="Coffee" defaultTaxGroup="T0" minAge="0"/></Departments><Items><Item code="200000001025" variant="000" description="Latte" dept="10" price="4.45" taxGroup="T0" minAge="0" unit="EA" containers="0" active="Y"/></Items></PriceList>');
  const response = makeFile("ACK_BL01_CHG-20261001-0001.xml", '<ChangeAck changeId="CHG-20261001-0001" processed="2026-10-01 14:00:00" result="APPLIED" storeId="BL01"><ItemResult code="200000001025" variant="000" action="update" result="APPLIED"/></ChangeAck>');
  const states = new Map<string, ExistingArtifactProcessingState>();
  let imports = 0;
  const processor = new OutboxProcessor({
    config: config(), logger, read: async () => readResult([priceList,response]),
    findProcessingState: async (file) => states.get(file.fileName) ?? null,
    persistTlog: async () => tlogReport(), persistSummary: async () => summaryReport(), persistDeferred: async () => null,
    persistPriceList: async (file) => { imports += 1; states.set(file.fileName,state("11","PRICELIST")); return {status:"READ_SUCCESSFULLY",message:null}; },
    persistPriceResponse: async (file) => { imports += 1; states.set(file.fileName,state("12",file.parsed!.metadata.category)); return {status:"NEEDS_REVIEW",message:"unknown change"}; },
    calculateNewForArtifact: async () => undefined, delay: async () => undefined,
  });
  const first=await processor.runCycle();
  assert.equal(first.processed,1);
  assert.equal(first.needsReview,1);
  assert.equal(first.deferred,0);
  assert.equal(imports,2);
  const second=await processor.runCycle();
  assert.equal(second.repeated,2);
  assert.equal(imports,2);
});

test("a retry recovers from a transient database failure without blocking later files", async () => {
  let attempts = 0;
  const states = new Map<string, ExistingArtifactProcessingState>();
  const processor = new OutboxProcessor({
    config: config({ CONNECTOR_MAX_RETRY_ATTEMPTS: "2" }), logger, read: async () => readResult([tlog, shift]),
    findProcessingState: async (file) => states.get(file.fileName) ?? null,
    persistTlog: async () => { attempts += 1; if (attempts === 1) throw Object.assign(new Error("temporary"), { code: "ECONNRESET" }); states.set(tlog.fileName, state("1", "TLOG")); return tlogReport(); },
    persistSummary: async () => { states.set(shift.fileName, state("2", "SHIFT")); return summaryReport(); },
    persistDeferred: async () => null,
    calculateNewForArtifact: async () => undefined,
    delay: async () => undefined,
  });
  const report = await processor.runCycle();
  assert.equal(attempts, 2);
  assert.equal(report.processed, 2);
  assert.equal(report.failed, 0);
});

test("restart recovery skips persisted observations and preserves review status", async () => {
  let imports = 0;
  const processor = new OutboxProcessor({
    config: config(), logger, read: async () => readResult([shift]),
    findProcessingState: async () => state("42", "SHIFT", { status: "NEEDS_REVIEW", parseError: "unresolved reference" }),
    persistTlog: async () => { imports += 1; return tlogReport(); },
    persistSummary: async () => { imports += 1; return summaryReport(); },
    persistDeferred: async () => null,
    calculateNewForArtifact: async () => undefined,
    delay: async () => undefined,
  });
  const report = await processor.runCycle();
  assert.equal(imports, 0);
  assert.equal(report.repeated, 1);
  assert.equal(report.selected, 0);
});

test("does not overlap polling cycles and stops accepting later files on shutdown", async () => {
  let release!: () => void;
  let readCount = 0;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const processor = new OutboxProcessor({
    config: config(), logger, read: async () => { readCount += 1; return readResult([tlog]); },
    findProcessingState: async () => null,
    persistTlog: async () => { await wait; return tlogReport(); },
    persistSummary: async () => summaryReport(), persistDeferred: async () => null,
    calculateNewForArtifact: async () => undefined, delay: async () => undefined,
  });
  const first = processor.runCycle();
  const overlapping = processor.runCycle();
  assert.equal(first, overlapping);
  processor.stopAccepting();
  release();
  await first;
  const stopped = await processor.runCycle();
  assert.equal(readCount, 1);
  assert.equal(stopped.discovered, 0);
});

test("retries an unstable file read and accepts only a stable later snapshot", async () => {
  let reads = 0;
  const unstable = { ...tlog, state: "UNSTABLE" as const, sha256: null, byteLength: null, parsed: null, outcome: null, filesystemError: { code: "FILE_CHANGED", message: "changed" } };
  let persisted = 0;
  const states = new Map<string, ExistingArtifactProcessingState>();
  const processor = new OutboxProcessor({
    config: config({ CONNECTOR_RETRY_DELAY_MS: "100" }), logger,
    read: async () => { reads += 1; return readResult([reads === 1 ? unstable : tlog]); },
    findProcessingState: async () => states.get(tlog.fileName) ?? null,
    persistTlog: async () => { persisted += 1; states.set(tlog.fileName, state("1", "TLOG")); return tlogReport(); },
    persistSummary: async () => summaryReport(), persistDeferred: async () => null,
    calculateNewForArtifact: async () => undefined, delay: async () => undefined,
  });
  const report = await processor.runCycle();
  assert.equal(reads, 2);
  assert.equal(persisted, 1);
  assert.equal(report.failed, 0);
});

