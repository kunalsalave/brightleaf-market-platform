import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import type { PriceManagementRepository } from "../src/modules/price-management/price-management.repository.ts";
import { PriceChangeInboxPublisher, createChangeFile } from "../src/modules/price-management/price-management.inbox.ts";
import { PriceManagementService } from "../src/modules/price-management/price-management.service.ts";

const draftRow = {
  batchId: "1", storeId: "BL01", storeName: "BL01 Riverside", changeId: "CHG-20261129-AABBCCDD", status: "DRAFT" as const,
  createdAt: new Date("2026-11-29T10:00:00.000Z"), itemCode: "200000001025", variant: "000", itemName: "Latte 12oz",
  currentPrice: "4.45", proposedPrice: "4.50", department: "Coffee & Espresso", requestFilePath: null, requestFileSha256: null,
};

test("ChangeFile generation uses only the supported v2 update fields and exact decimal price", () => {
  const xml = createChangeFile(draftRow).toString("utf8");
  assert.match(xml, /<ChangeFile changeId="CHG-20261129-AABBCCDD" storeId="BL01" created="2026-11-29 10:00:00">/);
  assert.match(xml, /<Item action="update" code="200000001025" variant="000" price="4\.50"\/>/);
  assert.doesNotMatch(xml, /reason=|description=|dept=|taxGroup=/);
});

test("ChangeFile generation rejects invalid currency scale and out-of-range prices", () => {
  assert.throws(() => createChangeFile({ ...draftRow, proposedPrice: "4.5" }), /two decimal places/);
  assert.throws(() => createChangeFile({ ...draftRow, proposedPrice: "1000.00" }), /two decimal places/);
  assert.throws(() => createChangeFile({ ...draftRow, proposedPrice: "0.00" }), /two decimal places/);
});

test("working inbox creates one file without overwriting it and reuses an identical retry", async () => {
  const root = resolve(process.cwd(), "../../data/runtime");
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(resolve(root, "phase15-test-inbox-"));
  try {
    const publisher = new PriceChangeInboxPublisher({ inboxDirectory: directory });
    const first = await publisher.publish(draftRow);
    const originalBytes = await readFile(first.path);
    const retry = await publisher.publish(draftRow);
    const files = await readdir(directory);
    assert.equal(first.path, retry.path);
    assert.deepEqual(first.sha256, retry.sha256);
    assert.deepEqual(await readFile(first.path), originalBytes);
    assert.deepEqual(files, ["CHANGE_BL01_CHG-20261129-AABBCCDD.xml"]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("draft service uses exact cent differences and rejects a zero price without database work", async () => {
  let calls = 0;
  const repository = {
    createDraft: async (input: { changeId: string }) => { calls += 1; return { ...draftRow, changeId: input.changeId }; },
  } as unknown as PriceManagementRepository;
  const service = new PriceManagementService(repository, new PriceChangeInboxPublisher({ inboxDirectory: resolve(process.cwd(), "../../data/runtime/test-inbox") }));
  const created = await service.createDraft({ storeId: "BL01", itemCode: "200000001025", variant: "000", proposedPrice: "4.50" });
  assert.equal(created.priceDifference, "0.05");
  assert.equal(calls, 1);
  await assert.rejects(() => service.createDraft({ storeId: "BL01", itemCode: "200000001025", variant: "000", proposedPrice: "0.00" }), /greater than \$0.00/);
  assert.equal(calls, 1);
});
