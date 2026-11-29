import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArtifact } from "../src/connector/parsers.ts";
import type { TransactionImportUnitOfWork } from "../src/connector/transaction-import.repository.ts";
import { TlogTransactionImportService } from "../src/connector/transaction-import.service.ts";
import type { ExistingTransactionOccurrence, TlogImportFile, TransactionImportRepositoryPort, TransactionReferenceData, TransactionIssueInput } from "../src/connector/transaction-import.types.ts";
import type { ParsedTlogTransaction } from "../src/connector/types.ts";
import type { PreparedObservation } from "../src/connector/transaction-import.repository.ts";

const outboxDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../../../data/source/outbox");

const fixtureTransactions = `
<Transaction seq="1" type="SALE" status="COMPLETED" device="R1" staff="201" shift="1" start="2026-10-01 07:03:31" end="2026-10-01 07:05:43">
  <ItemLine line="1" itemCode="UNKNOWN-SKU" variant="000" desc="Example" dept="11" qty="1.250" unitPrice="0.10" amount="0.13" taxGroup="T2"/>
  <ItemLine line="2" desc="Voided item" dept="11" qty="1" unitPrice="2.00" amount="2.00" taxGroup="T2" status="VOID"/>
  <Tax group="T2" taxable="0.13" amount="0.01"/>
  <Tender type="CASH" amount="0.14" tendered="1.00" change="0.86"/>
  <Tender type="GIFT" amount="0.00" cardLast4="1234"/>
  <Total net="0.13" tax="0.01" giftCardLoads="0.00" total="0.14"/>
</Transaction>
<Transaction seq="2" type="REFUND" status="COMPLETED" device="R1" staff="201" shift="1" start="2026-10-01 08:00:00" end="2026-10-01 08:01:00" originalSeq="1">
  <ItemLine line="1" itemCode="UNKNOWN-SKU" variant="000" desc="Refund" dept="11" qty="-1" unitPrice="5.00" amount="-5.00" taxGroup="T2"/>
  <Tax group="T2" taxable="-5.00" amount="-0.48"/>
  <Tender type="CARD" amount="-5.48" cardType="VISA" last4="1234"/>
  <Total net="-5.00" tax="-0.48" giftCardLoads="0.00" total="-5.48"/>
</Transaction>
<Transaction seq="3" type="SALE" status="COMPLETED" device="K1" staff="0" shift="1">
  <GiftCardLine line="1" action="LOAD" cardLast4="7777" amount="10.00"/>
  <Tender type="GIFT" amount="10.00" cardLast4="7777"/>
  <Total net="0.00" tax="0.00" giftCardLoads="10.00" total="10.00"/>
</Transaction>
<Transaction seq="4" type="CASH_DROP" status="COMPLETED" device="R1" staff="201" shift="1">
  <CashDrop envelope="1" amount="150.00" status="OK"/>
</Transaction>`;

function tlogXml(transactions: string, count: number): string {
  return `<TransactionLog formatVersion="2.1" storeId="BL01" businessDate="2026-10-01" batchSeq="1" created="2026-10-01 09:00:10" recordCount="${count}">${transactions}</TransactionLog>`;
}

function toImportFile(xml: string, fileName = "TLOG_BL01_999999.xml"): TlogImportFile {
  const bytes = Buffer.from(xml);
  const parsed = parseArtifact(fileName, bytes);
  assert.equal(parsed.metadata.category, "TLOG");
  assert.equal(parsed.metadata.format, "XML");
  return {
    relativePath: `outbox/${fileName}`,
    fileName,
    sha256: createHash("sha256").update(bytes).digest(),
    byteLength: bytes.length,
    parsed: {
      metadata: {
        category: "TLOG",
        format: "XML",
        schemaVersion: parsed.metadata.schemaVersion,
        rawStoreId: parsed.metadata.rawStoreId,
        businessDate: parsed.metadata.businessDate,
        batchSequence: parsed.metadata.batchSequence,
      },
      status: parsed.status,
      message: parsed.message,
      transactions: parsed.transactions ?? [],
      transactionIssues: parsed.transactionIssues ?? [],
    },
  };
}

class MemoryTransaction implements TransactionImportUnitOfWork {
  private readonly artifacts: Map<string, { id: string; file: TlogImportFile; outcome: string; message: string | null }>;
  private readonly observations: Array<{ id: string; artifactId: string; recordLocator: string; rawStoreId: string; sourceSeq: string; payloadSha256: string; duplicateStatus: ExistingTransactionOccurrence["duplicateStatus"]; transaction: ParsedTlogTransaction }>;
  private readonly childRows: Array<{ observationId: string; table: string; value: unknown }>;
  private readonly issues: Map<string, TransactionIssueInput>;
  private readonly failChildren: boolean;

  constructor(
    artifacts: Map<string, { id: string; file: TlogImportFile; outcome: string; message: string | null }>,
    observations: Array<{ id: string; artifactId: string; recordLocator: string; rawStoreId: string; sourceSeq: string; payloadSha256: string; duplicateStatus: ExistingTransactionOccurrence["duplicateStatus"]; transaction: ParsedTlogTransaction }>,
    childRows: Array<{ observationId: string; table: string; value: unknown }>,
    issues: Map<string, TransactionIssueInput>,
    failChildren: boolean,
  ) {
    this.artifacts = artifacts;
    this.observations = observations;
    this.childRows = childRows;
    this.issues = issues;
    this.failChildren = failChildren;
  }

  async loadReferences(): Promise<TransactionReferenceData> {
    return { stores: new Set(["BL01"]), devices: new Set(["BL01\u0000R1", "BL01\u0000K1"]), staff: new Set(["BL01\u0000201"]), accounts: new Set() };
  }

  async recordArtifact(file: TlogImportFile): Promise<{ artifactId: string; inserted: boolean }> {
    const key = `${file.relativePath}:${file.sha256.toString("hex")}`;
    const existing = this.artifacts.get(key);
    if (existing) return { artifactId: existing.id, inserted: false };
    const id = String(this.artifacts.size + 1);
    this.artifacts.set(key, { id, file, outcome: file.parsed.status, message: file.parsed.message });
    return { artifactId: id, inserted: true };
  }

  async loadOccurrences(transactions: ParsedTlogTransaction[]): Promise<ExistingTransactionOccurrence[]> {
    const keys = new Set(transactions.map((row) => `${row.rawStoreId}\u0000${row.sourceSeq}`));
    return this.observations.filter((row) => keys.has(`${row.rawStoreId}\u0000${row.sourceSeq}`)).map((row) => ({
      observationId: row.id,
      artifactId: row.artifactId,
      recordLocator: row.recordLocator,
      rawStoreId: row.rawStoreId,
      sourceSeq: row.sourceSeq,
      payloadSha256: row.payloadSha256,
      duplicateStatus: row.duplicateStatus,
    }));
  }

  async markConflictingSequences(keys: Array<{ rawStoreId: string; sourceSeq: string }>): Promise<void> {
    const conflicts = new Set(keys.map((row) => `${row.rawStoreId}\u0000${row.sourceSeq}`));
    for (const row of this.observations) if (conflicts.has(`${row.rawStoreId}\u0000${row.sourceSeq}`)) row.duplicateStatus = "CONFLICTING_PAYLOAD";
  }

  async insertObservations(rows: PreparedObservation[]): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    for (const row of rows) {
      const id = String(this.observations.length + 1);
      this.observations.push({
        id,
        artifactId: row.artifactId,
        recordLocator: row.transaction.recordLocator,
        rawStoreId: row.transaction.rawStoreId,
        sourceSeq: row.transaction.sourceSeq,
        payloadSha256: row.transaction.payloadSha256.toString("hex"),
        duplicateStatus: row.duplicateStatus,
        transaction: row.transaction,
      });
      ids.set(`${row.artifactId}\u0000${row.transaction.recordLocator}`, id);
    }
    return ids;
  }

  async insertChildren(rows: PreparedObservation[], observationIds: Map<string, string>): Promise<void> {
    if (this.failChildren) throw new Error("simulated child write failure");
    for (const row of rows) {
      const id = observationIds.get(`${row.artifactId}\u0000${row.transaction.recordLocator}`)!;
      for (const line of row.transaction.lines) this.childRows.push({ observationId: id, table: "line", value: line });
      for (const tax of row.transaction.taxes) this.childRows.push({ observationId: id, table: "tax", value: tax });
      for (const tender of row.transaction.tenders) this.childRows.push({ observationId: id, table: "tender", value: tender });
      for (const load of row.transaction.giftCardLoads) this.childRows.push({ observationId: id, table: "gift-card-load", value: load });
      if (row.transaction.cashDrop) this.childRows.push({ observationId: id, table: "cash-drop", value: row.transaction.cashDrop });
    }
  }

  async insertIssues(input: TransactionIssueInput[]): Promise<void> {
    for (const issue of input) this.issues.set(`${issue.artifactId}:${issue.recordLocator}:${issue.issueType}`, issue);
  }

  async updateArtifactOutcome(artifactId: string, outcome: string, message: string | null): Promise<void> {
    for (const artifact of this.artifacts.values()) if (artifact.id === artifactId) {
      artifact.outcome = outcome;
      artifact.message = message;
    }
  }
}

class MemoryRepository implements TransactionImportRepositoryPort {
  artifacts = new Map<string, { id: string; file: TlogImportFile; outcome: string; message: string | null }>();
  observations: Array<{ id: string; artifactId: string; recordLocator: string; rawStoreId: string; sourceSeq: string; payloadSha256: string; duplicateStatus: ExistingTransactionOccurrence["duplicateStatus"]; transaction: ParsedTlogTransaction }> = [];
  childRows: Array<{ observationId: string; table: string; value: unknown }> = [];
  issues = new Map<string, TransactionIssueInput>();
  failChildren = false;

  async withTransaction<T>(operation: (transaction: TransactionImportUnitOfWork) => Promise<T>): Promise<T> {
    const artifacts = new Map([...this.artifacts].map(([key, row]) => [key, { ...row }]));
    const observations = this.observations.map((row) => ({ ...row }));
    const childRows = [...this.childRows];
    const issues = new Map(this.issues);
    const transaction = new MemoryTransaction(artifacts, observations, childRows, issues, this.failChildren);
    const result = await operation(transaction);
    this.artifacts = artifacts;
    this.observations = observations;
    this.childRows = childRows;
    this.issues = issues;
    return result;
  }
}

test("maps actual TLOG XML records and exact decimal strings", async () => {
  const files = (await readdir(outboxDirectory)).filter((name) => /^TLOG_.*\.xml$/i.test(name));
  let transactionCount = 0;
  const events: ParsedTlogTransaction[] = [];
  for (const name of files) {
    const parsed = parseArtifact(name, await readFile(resolve(outboxDirectory, name)));
    assert.equal(parsed.status === "REJECTED", false, `${name}: ${parsed.message}`);
    assert.equal(parsed.transactionIssues?.length ?? 0, 0, `${name} has an unmapped transaction`);
    transactionCount += parsed.transactions?.length ?? 0;
    events.push(...(parsed.transactions ?? []));
  }
  assert.equal(files.length, 60);
  assert.equal(transactionCount, 1876);
  assert.ok(events.some((row) => row.eventType === "CASH_DROP" && row.cashDrop?.status === "OK"));
  assert.ok(events.some((row) => row.eventStatus === "CANCELLED"));
  assert.ok(events.some((row) => row.lines.some((line) => line.lineStatus === "VOID")));
  assert.ok(events.some((row) => row.eventType === "REFUND" && row.originalSourceSeq !== null && row.lines.every((line) => line.lineAmount.startsWith("-"))));
  assert.ok(events.some((row) => row.giftCardLoads.some((load) => load.action === "LOAD")));
  assert.ok(events.some((row) => row.tenders.some((tender) => tender.tenderType === "GIFT")));
  assert.ok(events.some((row) => row.lines.some((line) => line.itemCode === "200000001513")));
  assert.equal(events.find((row) => row.sourceSeq === "100001")?.lines[0]?.lineAmount, "3.75");
});

test("persists an exact file once, reports reruns unchanged, and retains identical cross-file replays", async () => {
  const file = toImportFile(tlogXml(fixtureTransactions, 4));
  const repository = new MemoryRepository();
  const service = new TlogTransactionImportService(repository);
  const first = await service.importFiles([file]);
  assert.equal(first.transactions.inserted, 4);
  assert.equal(first.observationsInserted, 4);
  const second = await service.importFiles([file]);
  assert.equal(second.transactions.unchanged, 4);
  assert.equal(second.observationsInserted, 0);
  const replay = toImportFile(tlogXml(fixtureTransactions, 4), "TLOG_BL01_999998.xml");
  const third = await service.importFiles([replay]);
  assert.equal(third.transactions.unchanged, 4);
  assert.equal(third.observationsInserted, 4, "the second file occurrence remains available for provenance/audit");
  assert.equal(repository.observations.filter((row) => row.duplicateStatus === "IDENTICAL_REPLAY").length, 4);
});

test("persists both payloads for a repeated sequence conflict without replacing either", async () => {
  const original = toImportFile(tlogXml(fixtureTransactions, 4), "TLOG_BL01_999997.xml");
  const changed = toImportFile(tlogXml(fixtureTransactions.replace('amount="0.13" taxGroup="T2"', 'amount="0.14" taxGroup="T2"'), 4), "TLOG_BL01_999996.xml");
  const repository = new MemoryRepository();
  const service = new TlogTransactionImportService(repository);
  await service.importFiles([original]);
  const report = await service.importFiles([changed]);
  assert.equal(report.transactions.conflicting, 1);
  assert.equal(report.conflicts[0]?.storeId, "BL01");
  assert.equal(report.conflicts[0]?.sequence, "1");
  const sequence = repository.observations.filter((row) => row.sourceSeq === "1");
  assert.equal(sequence.length, 2);
  assert.ok(sequence.every((row) => row.duplicateStatus === "CONFLICTING_PAYLOAD"));
  assert.notEqual(sequence[0]?.payloadSha256, sequence[1]?.payloadSha256);
});

test("records invalid rows, unknown device references, unattended staff, and child source data", async () => {
  const invalid = `<Transaction seq="5" type="SALE" status="COMPLETED" device="R1" staff="201" shift="1"><ItemLine line="1" qty="1" unitPrice="1.001" amount="1.00"/><Total net="1.00" tax="0.00" giftCardLoads="0.00" total="1.00"/></Transaction>`;
  const unknownDevice = `<Transaction seq="6" type="SALE" status="COMPLETED" device="R9" staff="0" shift="1"><Total net="0.00" tax="0.00" giftCardLoads="0.00" total="0.00"/></Transaction>`;
  const invalidFile = toImportFile(tlogXml(`${fixtureTransactions}${invalid}${unknownDevice}`, 6));
  const repository = new MemoryRepository();
  const report = await new TlogTransactionImportService(repository).importFiles([invalidFile]);
  assert.equal(report.transactions.rejected, 1);
  assert.ok([...repository.issues.values()].some((issue) => issue.issueType === "REJECTED" && /fractional digits/.test(issue.reason)));
  assert.ok([...repository.issues.values()].some((issue) => issue.issueType === "NEEDS_REVIEW" && /Device reference R9/.test(issue.reason)));
  assert.ok(repository.observations.some((row) => row.transaction.rawStaffId === "0"));
  assert.ok(repository.observations.some((row) => row.transaction.lines.some((line) => line.itemCode === "UNKNOWN-SKU")));
  assert.ok(repository.observations.some((row) => row.transaction.giftCardLoads[0]?.amount === "10.00"));
  assert.ok(repository.childRows.some((row) => row.table === "cash-drop"));
  assert.ok(repository.childRows.some((row) => row.table === "line" && (row.value as { lineStatus: string | null }).lineStatus === "VOID"));
});

test("rolls back artifacts, observations, children, and issues after a failed write", async () => {
  const repository = new MemoryRepository();
  repository.failChildren = true;
  const before = { artifacts: repository.artifacts.size, observations: repository.observations.length, children: repository.childRows.length, issues: repository.issues.size };
  await assert.rejects(() => new TlogTransactionImportService(repository).importFiles([toImportFile(tlogXml(fixtureTransactions, 4))]), /simulated child write failure/);
  assert.deepEqual({ artifacts: repository.artifacts.size, observations: repository.observations.length, children: repository.childRows.length, issues: repository.issues.size }, before);
});
