import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { Pool } from "pg";
import { createApp } from "../src/app.ts";
import { parseEnvironment } from "../src/config/environment.ts";
import { createLogger } from "../src/utils/logger.ts";

const config = parseEnvironment({ NODE_ENV: "test", TEST_DATABASE_URL: "postgresql://localhost/brightleaf_test" });
async function withApi(query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>, run: (url: string) => Promise<void>) {
  const pool = { query } as unknown as Pick<Pool,"query">;
  const server: Server = createServer(createApp(config,pool,createLogger("error")));
  await new Promise<void>((resolve) => server.listen(0,"127.0.0.1",resolve));
  const address=server.address();
  if (!address || typeof address === "string") throw new Error("API test server did not bind.");
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise<void>((resolve,reject)=>server.close((error)=>error?reject(error):resolve())); }
}

test("price management listing returns API-backed status totals and recorded changes", async () => {
  await withApi(async (sql) => {
    if (sql.includes("GROUP BY b.application_status")) return { rows: [{ status:"DRAFT",count:1 },{ status:"APPLIED",count:2 }] };
    return { rows: [{ batchId:"7",storeId:"BL01",storeName:"BL01 Riverside",changeId:"CHG-1",status:"DRAFT",items:[{itemNo:1,itemCode:"200000001025",variant:"000",currentPrice:"4.45",proposedPrice:"4.50"}]}] };
  },async (url) => {
    const response=await fetch(`${url}/api/price-management?storeId=BL01`);
    const body=await response.json() as {success:boolean;data:{summary:{total:number;DRAFT:number;APPLIED:number};changes:Array<{changeId:string}>}};
    assert.equal(response.status,200);
    assert.equal(body.success,true);
    assert.equal(body.data.summary.total,3);
    assert.equal(body.data.summary.DRAFT,1);
    assert.equal(body.data.changes[0]?.changeId,"CHG-1");
  });
});

test("price management rejects an unsupported status filter before querying PostgreSQL", async () => {
  let calls=0;
  await withApi(async () => { calls+=1; return {rows:[]}; },async (url) => {
    const response=await fetch(`${url}/api/price-management?status=COMPLETE`);
    assert.equal(response.status,400);
    assert.equal(calls,0);
  });
});

test("price catalog endpoint returns active items for a requested store", async () => {
  await withApi(async (sql) => {
    if (sql.includes("WITH latest AS")) return {rows:[{itemCode:"200000001025",variant:"000",itemName:"Latte 12oz",currentPrice:"4.45",active:true}]};
    return {rows:[]};
  },async (url) => {
    const response=await fetch(`${url}/api/price-management/catalog?storeId=BL01`);
    const body=await response.json() as {success:boolean;data:{storeId:string;items:Array<{currentPrice:string}>}};
    assert.equal(response.status,200);
    assert.equal(body.data.storeId,"BL01");
    assert.equal(body.data.items[0]?.currentPrice,"4.45");
  });
});
