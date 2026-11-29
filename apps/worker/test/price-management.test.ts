import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArtifact } from "../src/connector/parsers.ts";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { OutboxFileResult } from "../src/connector/outbox-reader.ts";
import { PriceManagementImportRepository } from "../src/connector/price-management-import.repository.ts";

const source = resolve(process.cwd(), "../../data/source/outbox");

test("maps actual PRICELIST exchange fields without converting prices to floating point", async () => {
  const bytes = await readFile(resolve(source,"PRICELIST_BL01.xml"));
  const parsed = parseArtifact("PRICELIST_BL01.xml",bytes);
  assert.equal(parsed.status,"READ_SUCCESSFULLY");
  assert.equal(parsed.priceList?.storeId,"BL01");
  assert.equal(parsed.priceList?.departments.length,14);
  assert.equal(parsed.priceList?.taxGroups.find((row)=>row.code==="T1")?.rate,"0.080000");
  assert.equal(parsed.priceList?.taxGroups.find((row)=>row.code==="T2")?.rate,"0.095000");
  assert.equal(parsed.priceList?.items.length,88);
  assert.equal(parsed.priceList?.items.find((row)=>row.code==="200000001025"&&row.variant==="001")?.price,"5.15");
});

test("maps actual ACK item outcomes and retains source rejection details", async () => {
  const bytes = await readFile(resolve(source,"ACK_BL01_CHG-20261008-0002.xml"));
  const parsed = parseArtifact("ACK_BL01_CHG-20261008-0002.xml",bytes);
  assert.equal(parsed.status,"READ_SUCCESSFULLY");
  assert.equal(parsed.changeResponse?.type,"ACK");
  assert.equal(parsed.changeResponse?.result,"PARTIAL");
  assert.equal(parsed.changeResponse?.items.length,3);
  assert.equal(parsed.changeResponse?.items[0]?.errorCode,"E312");
  assert.equal(parsed.changeResponse?.items[2]?.result,"APPLIED");
});

test("maps actual whole-file REJ response and marks unknown response references for business review", async () => {
  const bytes = await readFile(resolve(source,"REJ_BL01_CHG-20261009-0001.xml"));
  const parsed = parseArtifact("REJ_BL01_CHG-20261009-0001.xml",bytes);
  assert.equal(parsed.status,"READ_SUCCESSFULLY");
  assert.equal(parsed.changeResponse?.type,"REJ");
  assert.equal(parsed.changeResponse?.errorCode,"E410");
  assert.match(parsed.changeResponse?.message ?? "",/account maintenance/i);
});

test("rejects catalog item references to tax groups absent from the same source snapshot", () => {
  const xml='<PriceList formatVersion="2.1" storeId="BL01" exported="2026-10-14 22:00:05"><TaxGroups><TaxGroup code="T0" ratePercent="0.00" description="Exempt"/></TaxGroups><Departments><Department code="10" name="Coffee" defaultTaxGroup="T0" minAge="0"/></Departments><Items><Item code="200000001025" variant="000" description="Latte" dept="10" price="4.45" taxGroup="T9" minAge="0" unit="EA" containers="0" active="Y"/></Items></PriceList>';
  const parsed=parseArtifact("PRICELIST_BL01.xml",Buffer.from(xml));
  assert.equal(parsed.status,"REJECTED");
  assert.match(parsed.message ?? "",/unknown tax group/);
});

function responseFile(fileName: string, xml: string): OutboxFileResult {
  const bytes=Buffer.from(xml); const parsed=parseArtifact(fileName,bytes);
  return {fileName,relativePath:fileName,mtimeMs:1,mtime:new Date(1),metadataBefore:null,metadataAfter:null,state:"PARSED",
    sha256:createHash("sha256").update(bytes).digest("hex"),byteLength:bytes.length,outcome:parsed.status,parsed,filesystemError:null};
}

function responseRepository(options: { duplicate?: boolean }) {
  const calls: Array<{sql:string;values?:unknown[]}> = [];
  const client={
    query: async (sql: string, values?: unknown[]) => {
      const normalized=sql.replace(/\s+/g," ").trim(); calls.push({sql:normalized,values});
      if(normalized.startsWith("SELECT artifact_id::text AS \"artifactId\"")) return options.duplicate ? {rows:[{artifactId:"99",status:"NEEDS_REVIEW",error:"unknown change"}],rowCount:1} : {rows:[],rowCount:0};
      if(normalized.startsWith("SELECT 1 FROM source_artifact WHERE sha256")) return {rows:[],rowCount:0};
      if(normalized.startsWith("SELECT 1 FROM store WHERE store_id")) return {rows:[{}],rowCount:1};
      if(normalized.startsWith("INSERT INTO source_artifact")) return {rows:[{artifactId:"99"}],rowCount:1};
      if(normalized.startsWith("SELECT b.batch_id::text AS \"batchId\"")) return {rows:[{batchId:"42",status:options.duplicate?"NEEDS_REVIEW":"SUBMITTED",resultArtifactId:options.duplicate?"99":null,requestFilePath:options.duplicate?null:"D:/runtime/change.xml",hasRequestItems:!options.duplicate,resultPayload:null}],rowCount:1};
      if(normalized.startsWith("SELECT result_payload=")) return {rows:[{same:true}],rowCount:1};
      if(normalized.startsWith("SELECT parse_error AS \"parseError\"")) return {rows:[{parseError:"unknown change retained"}],rowCount:1};
      if(normalized.startsWith("SELECT item_no,action,item_code,variant,item_result")) return {rows:[{item_no:1,action:"update",item_code:"200000001025",variant:"000",item_result:null}],rowCount:1};
      return {rows:[],rowCount:0};
    }, release() {},
  };
  const pool={connect:async()=>client} as unknown as Pool;
  return {repository:new PriceManagementImportRepository(pool),calls};
}

test("a valid matching ACK marks a submitted item and its batch applied", async () => {
  const file=responseFile("ACK_BL01_CHG-20261129-AABBCCDD.xml",'<ChangeAck changeId="CHG-20261129-AABBCCDD" storeId="BL01" processed="2026-11-29 10:00:00" result="APPLIED"><ItemResult code="200000001025" variant="000" action="update" result="APPLIED"/></ChangeAck>');
  const fake=responseRepository({});
  const result=await fake.repository.importResponse(file as Parameters<PriceManagementImportRepository["importResponse"]>[0]);
  assert.equal(result.status,"READ_SUCCESSFULLY");
  assert.ok(fake.calls.some((entry)=>entry.sql.startsWith("UPDATE price_change_batch SET application_status=$2")&&entry.values?.[1]==="APPLIED"));
  assert.ok(fake.calls.some((entry)=>entry.sql.startsWith("UPDATE price_change_item SET item_result=$3")&&entry.values?.[2]==="APPLIED"));
});

test("a valid whole-file REJ marks a submitted change rejected and retains the hub reason", async () => {
  const file=responseFile("REJ_BL01_CHG-20261129-AABBCCDD.xml",'<ChangeReject changeId="CHG-20261129-AABBCCDD" storeId="BL01" processed="2026-11-29 10:00:00" errorCode="E410" message="Not accepted."/>');
  const fake=responseRepository({});
  const result=await fake.repository.importResponse(file as Parameters<PriceManagementImportRepository["importResponse"]>[0]);
  assert.equal(result.status,"REJECTED");
  assert.ok(fake.calls.some((entry)=>entry.sql.startsWith("UPDATE price_change_batch SET application_status=$2")&&entry.values?.[1]==="REJECTED"));
  assert.ok(fake.calls.some((entry)=>entry.sql.startsWith("UPDATE price_change_item SET item_result='REJECTED'")&&entry.values?.[2]==="E410"));
});

test("an identical unknown ACK replay remains review-required without creating another result", async () => {
  const file=responseFile("ACK_BL01_CHG-20261129-AABBCCDD.xml",'<ChangeAck changeId="CHG-20261129-AABBCCDD" storeId="BL01" processed="2026-11-29 10:00:00" result="APPLIED"><ItemResult code="200000001025" variant="000" action="update" result="APPLIED"/></ChangeAck>');
  const fake=responseRepository({duplicate:true});
  const result=await fake.repository.importResponse(file as Parameters<PriceManagementImportRepository["importResponse"]>[0]);
  assert.equal(result.status,"NEEDS_REVIEW");
  assert.match(result.message??"",/No submitted change was found/);
  assert.equal(fake.calls.filter((entry)=>entry.sql.startsWith("INSERT INTO price_change_batch")).length,0);
});
