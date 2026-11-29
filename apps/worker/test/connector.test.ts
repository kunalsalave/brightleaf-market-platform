import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { classifyFile } from "../src/connector/classify.ts";
import { parseArtifact } from "../src/connector/parsers.ts";
import { parseWorkerConfig } from "../src/config.ts";

test("classifies the supported OUTBOX filename families", () => {
  assert.equal(classifyFile("TLOG_BL01_000061.xml").category, "TLOG");
  assert.equal(classifyFile("SHIFT_BL01_20261010_1.json").category, "SHIFT");
  assert.equal(classifyFile("EOD_BL02_20261010.xml").category, "EOD");
  assert.equal(classifyFile("random.xml").category, "UNSUPPORTED");
});

test("parses a well-formed TLOG header and event references", () => {
  const xml = '<TransactionLog formatVersion="2.1" storeId="BL01" businessDate="2026-10-01" batchSeq="1" recordCount="1"><Transaction seq="100002" type="SALE" status="COMPLETED" device="R2" staff="202" shift="1"><Total net="0.00" tax="0.00" giftCardLoads="0.00" total="0.00"/></Transaction></TransactionLog>';
  const result = parseArtifact("TLOG_BL01_000001.xml", Buffer.from(xml));
  assert.equal(result.status, "READ_SUCCESSFULLY");
  assert.equal(result.metadata.rawStoreId, "BL01");
  assert.equal(result.transactionReferences[0]?.deviceId, "R2");
  assert.equal(result.transactionReferences[0]?.staffId, "202");
});

test("marks filename and file store mismatches for review", () => {
  const xml = '<TransactionLog formatVersion="2.1" storeId="BL02" businessDate="2026-10-01" batchSeq="1" recordCount="0"/>';
  const result = parseArtifact("TLOG_BL01_000001.xml", Buffer.from(xml));
  assert.equal(result.status, "NEEDS_REVIEW");
  assert.match(result.message ?? "", /does not match/);
});

test("rejects malformed XML and document type declarations", () => {
  const malformed = parseArtifact("TLOG_BL01_000001.xml", Buffer.from("<TransactionLog>"));
  assert.equal(malformed.status, "REJECTED");
  const withDoctype = parseArtifact("TLOG_BL01_000001.xml", Buffer.from('<!DOCTYPE x [<!ENTITY e "x">]><TransactionLog/>'));
  assert.equal(withDoctype.status, "REJECTED");
  assert.match(withDoctype.message ?? "", /Document type declarations/);
});

test("rejects malformed JSON, empty files, and summaries missing required structure", () => {
  const malformed = parseArtifact("EOD_BL01_20261010.json", Buffer.from("{broken"));
  const empty = parseArtifact("TLOG_BL01_000001.xml", Buffer.alloc(0));
  const missing = parseArtifact("EOD_BL01_20261010.json", Buffer.from(JSON.stringify({ schema: "endofday/3.0", store: "BL01", businessDay: "2026-10-10" })));
  assert.equal(malformed.status, "REJECTED");
  assert.equal(empty.status, "REJECTED");
  assert.equal(missing.status, "REJECTED");
  assert.match(missing.message ?? "", /missing a required field/);
});

test("accepts supported JSON summary schema while allowing optional accountCharges", () => {
  const summary = JSON.stringify({ schema: "endofday/3.0", store: "BL01", businessDay: "2026-10-10", closedAt: "2026-10-10T21:00:00-07:00", departments: [], taxes: [], payments: [], giftCards: { loads: 0, loadAmountMinor: 0 }, cashDrops: { count: 0, amountMinor: 0, cancelled: 0 }, exceptions: {}, totals: { transactions: 0, netMinor: 0, taxMinor: 0, giftCardLoadsMinor: 0, grandMinor: 0 } });
  const result = parseArtifact("EOD_BL01_20261010.json", Buffer.from(summary));
  assert.equal(result.status, "READ_SUCCESSFULLY");
  assert.equal(result.metadata.schemaVersion, "endofday/3.0");
  assert.equal(result.summary?.accountChargesPresent, false);
  assert.equal(result.summary?.netSales, "0.00");
});

test("maps the observed SHIFT and EOD XML and JSON source files without changing them", async () => {
  const outbox = resolve("../../data/source/outbox");
  const names = (await readdir(outbox)).filter((name) => /^(SHIFT|EOD)_/.test(name));
  const counts = { SHIFT: 0, EOD: 0, XML: 0, JSON: 0 };
  const chargePresence = new Set<boolean>();
  for (const name of names) {
    const bytes = await readFile(join(outbox, name));
    const before = createHash("sha256").update(bytes).digest("hex");
    const parsed = parseArtifact(name, bytes);
    const after = createHash("sha256").update(await readFile(join(outbox, name))).digest("hex");
    assert.equal(parsed.status, "READ_SUCCESSFULLY", `${name}: ${parsed.message ?? "unexpected parser status"}`);
    assert.ok(parsed.summary, `${name} should map to a summary record`);
    assert.equal(before, after, `${name} must remain unchanged`);
    counts[parsed.summary.category] += 1;
    counts[name.endsWith(".xml") ? "XML" : "JSON"] += 1;
    chargePresence.add(parsed.summary.accountChargesPresent);
  }
  assert.deepEqual(counts, { SHIFT: 56, EOD: 28, XML: 57, JSON: 27 });
  assert.deepEqual([...chargePresence].sort(), [false, true]);
});

test("converts JSON minor-unit values exactly and preserves the source offset", () => {
  const summary = { schema: "shift/3.0", store: "BL01", businessDay: "2026-10-10", shiftNo: 1, closedAt: "2026-10-10T14:03:28-07:00", payments: [{ method: "account", count: 1, amountMinor: 28974 }], giftCards: { loads: 0, loadAmountMinor: 0 }, cashDrops: { count: 0, amountMinor: 0, cancelled: 0 }, exceptions: {}, cash: { openingFloatMinor: 30000, countedMinor: 34618 } };
  const result = parseArtifact("SHIFT_BL01_20261010_1.json", Buffer.from(JSON.stringify(summary)));
  assert.equal(result.summary?.paymentTotals[0]?.amount, "289.74");
  assert.equal(result.summary?.openingFloat, "300.00");
  assert.equal(result.summary?.countedCash, "346.18");
  assert.equal(result.summary?.closedAtWithOffset, "2026-10-10T14:03:28-07:00");
  assert.equal(result.summary?.closedAtLocal, null);
});

test("does not guess the undocumented JSON transaction log structure", () => {
  const result = parseArtifact("TLOG_BL01_000001.json", Buffer.from('{"schema":"transactionlog/3.0"}'));
  assert.equal(result.status, "REJECTED");
  assert.match(result.message ?? "", /complete structure/);
});

test("worker configuration validates database, locations, and polling interval", () => {
  const config = parseWorkerConfig({ DATABASE_URL: "postgresql://user:secret@localhost:5432/brightleaf_dev" });
  assert.equal(config.pollIntervalMs, 60_000);
  assert.equal(config.outboxDirectory, "../../data/source/outbox");
  assert.equal(config.maxRetryAttempts, 3);
  assert.equal(config.retryDelayMs, 1_000);
  assert.equal(config.batchProcessingLimit, 100);
  assert.equal(config.shutdownTimeoutMs, 15_000);
  assert.throws(() => parseWorkerConfig({ DATABASE_URL: "not-a-url", CONNECTOR_POLL_INTERVAL_MS: "0" }), /DATABASE_URL, CONNECTOR_POLL_INTERVAL_MS/);
  assert.throws(() => parseWorkerConfig({ DATABASE_URL: "postgresql://u:p@localhost/db", CONNECTOR_BATCH_PROCESSING_LIMIT: "0" }), /CONNECTOR_BATCH_PROCESSING_LIMIT/);
  assert.throws(() => parseWorkerConfig({ NODE_ENV: "test", DATABASE_URL: "postgresql://localhost/brightleaf_dev" }), /TEST_DATABASE_URL/);
});
