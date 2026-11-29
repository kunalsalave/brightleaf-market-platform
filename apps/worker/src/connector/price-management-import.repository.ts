import type { Pool, PoolClient } from "pg";
import type { OutboxFileResult } from "./outbox-reader.ts";

type PriceFile = OutboxFileResult & { parsed: NonNullable<OutboxFileResult["parsed"]>; sha256: string; byteLength: number };

async function artifactFor(client: PoolClient, file: PriceFile): Promise<{ artifactId: string; duplicate: boolean }> {
  const parsed = file.parsed;
  const existing = await client.query<{ artifactId: string; status: string; error: string | null }>(
    "SELECT artifact_id::text AS \"artifactId\",parse_status AS status,parse_error AS error FROM source_artifact WHERE relative_path=$1 AND sha256=$2 FOR UPDATE",
    [`outbox/${file.relativePath}`, Buffer.from(file.sha256,"hex")],
  );
  if (existing.rows[0]) return { artifactId: existing.rows[0].artifactId, duplicate: false };
  const sameContent = await client.query("SELECT 1 FROM source_artifact WHERE sha256=$1 LIMIT 1", [Buffer.from(file.sha256,"hex")]);
  const duplicate = Boolean(sameContent.rowCount);
  const store = parsed.metadata.rawStoreId ? await client.query("SELECT 1 FROM store WHERE store_id=$1", [parsed.metadata.rawStoreId]) : { rowCount: 0 };
  const status = duplicate ? "REPEATED_FILE" : store.rowCount && parsed.status !== "REJECTED" ? parsed.status : "NEEDS_REVIEW";
  const error = duplicate ? "The same file contents were already received at another path."
    : !store.rowCount ? "The file references a store that is not in the store master data."
      : parsed.message;
  const inserted = await client.query<{ artifactId: string }>(`INSERT INTO source_artifact
    (relative_path,file_name,category,format,schema_version,raw_store_id,resolved_store_id,sha256,byte_length,parse_status,parse_error)
    VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN $6 ELSE NULL END,$8,$9,$10,$11) RETURNING artifact_id::text AS "artifactId"`,
  [`outbox/${file.relativePath}`,file.fileName,parsed.metadata.category,parsed.metadata.format,parsed.metadata.schemaVersion,
    parsed.metadata.rawStoreId,Boolean(store.rowCount),Buffer.from(file.sha256,"hex"),file.byteLength,status,error]);
  return { artifactId: inserted.rows[0]!.artifactId, duplicate };
}

export class PriceManagementImportRepository {
  private readonly pool: Pool;
  constructor(pool: Pool) { this.pool = pool; }

  async importPriceList(file: PriceFile): Promise<{ status: string; message: string | null }> {
    const parsed = file.parsed.priceList;
    return this.transaction(async (client) => {
      const { artifactId, duplicate } = await artifactFor(client,file);
      if (duplicate) return { status: "REPEATED_FILE", message: "The same file contents were already received at another path." };
      const existingSnapshot = await client.query("SELECT 1 FROM price_list_snapshot WHERE artifact_id=$1", [artifactId]);
      if (existingSnapshot.rowCount) {
        const status = file.parsed.message ? "NEEDS_REVIEW" : "READ_SUCCESSFULLY";
        await client.query("UPDATE source_artifact SET parse_status=$2,parse_error=$3 WHERE artifact_id=$1", [artifactId,status,file.parsed.message]);
        return { status, message: file.parsed.message };
      }
      const storeExists = await client.query("SELECT 1 FROM store WHERE store_id=$1", [parsed?.storeId ?? file.parsed.metadata.rawStoreId]);
      if (!storeExists.rowCount || !parsed) {
        const message = !parsed ? (file.parsed.message ?? "Price list could not be parsed.") : "The file references a store that is not in the store master data.";
        await client.query("UPDATE source_artifact SET parse_status=$2,parse_error=$3 WHERE artifact_id=$1", [artifactId,file.parsed.status === "REJECTED" ? "REJECTED" : "NEEDS_REVIEW",message]);
        return { status: file.parsed.status === "REJECTED" ? "REJECTED" : "NEEDS_REVIEW", message };
      }
      const snapshot = await client.query<{ snapshotId: string }>(`INSERT INTO price_list_snapshot(store_id,artifact_id,exported_at_source,schema_version)
        VALUES($1,$2,$3,$4) RETURNING snapshot_id::text AS "snapshotId"`, [parsed.storeId,artifactId,parsed.exportedAtSource,parsed.schemaVersion]);
      const snapshotId = snapshot.rows[0]!.snapshotId;
      for (const tax of parsed.taxGroups) await client.query("INSERT INTO catalog_tax_group(snapshot_id,tax_group_code,rate,description) VALUES($1,$2,$3::numeric,$4)", [snapshotId,tax.code,tax.rate,tax.description]);
      for (const department of parsed.departments) await client.query(`INSERT INTO catalog_department(snapshot_id,department_code,description,default_tax_group_code,min_age)
        VALUES($1,$2,$3,$4,$5)`, [snapshotId,department.code,department.name,department.defaultTaxGroup,department.minAge]);
      for (const item of parsed.items) await client.query(`INSERT INTO catalog_item(snapshot_id,item_code,variant,description,department_code,price,tax_group_code,min_age,unit,containers,active)
        VALUES($1,$2,$3,$4,$5,$6::numeric,$7,$8,$9,$10::numeric,$11)`, [snapshotId,item.code,item.variant,item.description,item.departmentCode,item.price,item.taxGroupCode,item.minAge,item.unit,item.containers,item.active]);
      const message = file.parsed.message;
      await client.query("UPDATE source_artifact SET parse_status=$2,parse_error=$3 WHERE artifact_id=$1", [artifactId,message ? "NEEDS_REVIEW" : "READ_SUCCESSFULLY",message]);
      return { status: message ? "NEEDS_REVIEW" : "READ_SUCCESSFULLY", message };
    });
  }

  async importResponse(file: PriceFile): Promise<{ status: string; message: string | null }> {
    const response = file.parsed.changeResponse;
    return this.transaction(async (client) => {
      const { artifactId, duplicate } = await artifactFor(client,file);
      if (duplicate) return { status: "REPEATED_FILE", message: "The same response contents were already received at another path." };
      if (!response) {
        const message = file.parsed.message ?? "Hub response could not be parsed.";
        await client.query("UPDATE source_artifact SET parse_status='REJECTED',parse_error=$2 WHERE artifact_id=$1", [artifactId,message]);
        return { status: "REJECTED", message };
      }
      const storeExists = await client.query("SELECT 1 FROM store WHERE store_id=$1", [response.storeId]);
      if (!storeExists.rowCount) {
        const message = `Hub response references unknown store ${response.storeId}.`;
        await client.query("UPDATE source_artifact SET parse_status='NEEDS_REVIEW',parse_error=$2 WHERE artifact_id=$1", [artifactId,message]);
        return { status: "NEEDS_REVIEW", message };
      }
      const resultJson = JSON.stringify(response.sourcePayload);
      const batchResult = await client.query<{ batchId: string; status: string; resultArtifactId: string | null; requestFilePath: string | null; hasRequestItems: boolean; resultPayload: unknown }>(
        `SELECT b.batch_id::text AS "batchId",b.application_status AS status,b.result_artifact_id::text AS "resultArtifactId",b.request_file_path AS "requestFilePath",
          EXISTS(SELECT 1 FROM price_change_item i WHERE i.batch_id=b.batch_id AND i.requested_price IS NOT NULL) AS "hasRequestItems",b.result_payload AS "resultPayload"
         FROM price_change_batch b WHERE b.store_id=$1 AND b.change_id=$2 FOR UPDATE`, [response.storeId,response.changeId]);
      const unknownChange = !batchResult.rows[0];
      let batch = batchResult.rows[0];
      if (unknownChange) {
        const inserted = await client.query<{ batchId: string }>(`INSERT INTO price_change_batch(store_id,change_id,application_status,overall_result,result_artifact_id,
          processed_at_source,processed_at,source_payload,result_payload)
          VALUES($1,$2,'NEEDS_REVIEW',$3,$4,$5,now(),$6::jsonb,$7::jsonb) RETURNING batch_id::text AS "batchId"`,
        [response.storeId,response.changeId,response.result,artifactId,resultJson ? response.processedAtSource : null,resultJson,resultJson]);
        batch = { batchId: inserted.rows[0]!.batchId,status:"NEEDS_REVIEW",resultArtifactId:artifactId,requestFilePath:null,hasRequestItems:false,resultPayload:response.sourcePayload };
        if (response.type === "ACK") {
          for (const [index, item] of response.items.entries()) await client.query(`INSERT INTO price_change_item
            (batch_id,item_no,action,item_code,variant,item_result,error_code,error_message,source_payload)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`, [batch.batchId,index+1,item.action,item.code,item.variant,item.result,item.errorCode,item.message,JSON.stringify(item.sourcePayload)]);
        }
      }
      if (!batch) throw new Error("Price change batch could not be created for the hub response.");
      if (!unknownChange && batch.resultArtifactId) {
        const same = await client.query("SELECT result_payload=$2::jsonb AS same FROM price_change_batch WHERE batch_id=$1", [batch.batchId,resultJson]);
        if (same.rows[0]?.same) {
          const linkedArtifact = await client.query<{ parseError: string | null }>("SELECT parse_error AS \"parseError\" FROM source_artifact WHERE artifact_id=$1", [batch.resultArtifactId]);
          const status = batch.status === "NEEDS_REVIEW" ? "NEEDS_REVIEW" : batch.status === "REJECTED" ? "REJECTED" : "READ_SUCCESSFULLY";
          const message = batch.status !== "NEEDS_REVIEW" ? null : !batch.requestFilePath && !batch.hasRequestItems
            ? response.type === "REJ" ? `${response.errorCode}: ${response.message}` : `No submitted change was found for ${response.storeId} / ${response.changeId}; response details were retained for review.`
            : linkedArtifact.rows[0]?.parseError ?? "The response remains flagged for review.";
          await client.query("UPDATE source_artifact SET parse_status=$2,parse_error=$3 WHERE artifact_id=$1", [artifactId,status,message]);
          return { status, message };
        }
        const message = "A different hub response was received for a change that already has a recorded response.";
        await client.query("UPDATE price_change_batch SET application_status='NEEDS_REVIEW' WHERE batch_id=$1", [batch.batchId]);
        await client.query("UPDATE source_artifact SET parse_status='NEEDS_REVIEW',parse_error=$2 WHERE artifact_id=$1", [artifactId,message]);
        return { status: "NEEDS_REVIEW", message };
      }

      let applicationStatus: string = "NEEDS_REVIEW";
      let message: string | null = null;
      const existingItems = await client.query<{ item_no: number; action: string; item_code: string; variant: string; item_result: string | null }>(
        "SELECT item_no,action,item_code,variant,item_result FROM price_change_item WHERE batch_id=$1 ORDER BY item_no", [batch.batchId]);
      if (response.type === "REJ") {
        applicationStatus = unknownChange ? "NEEDS_REVIEW" : "REJECTED";
        message = response.errorCode && response.message ? `${response.errorCode}: ${response.message}` : response.message;
        for (const item of existingItems.rows) await client.query(`UPDATE price_change_item SET item_result='REJECTED',error_code=$3,error_message=$4
          WHERE batch_id=$1 AND item_no=$2`, [batch.batchId,item.item_no,response.errorCode,response.message]);
      } else if (unknownChange) {
        applicationStatus = "NEEDS_REVIEW";
        message = `No submitted change was found for ${response.storeId} / ${response.changeId}; response details were retained for review.`;
      } else if (batch.status !== "SUBMITTED" && batch.status !== "PENDING") {
        message = `Hub response arrived while the change was ${batch.status}; it was retained for review.`;
      } else if (response.result === "ALREADY_APPLIED" && response.items.length === 0) {
        applicationStatus = "APPLIED";
      } else {
        let matched = 0;
        let rejected = 0;
        for (const itemResult of response.items) {
          const item = existingItems.rows.find((candidate) => candidate.item_code === itemResult.code && candidate.variant === itemResult.variant && candidate.action === itemResult.action);
          if (!item) { message = "The hub response contains an item that does not match the submitted change."; continue; }
          matched += 1;
          if (itemResult.result === "REJECTED") rejected += 1;
          await client.query(`UPDATE price_change_item SET item_result=$3,error_code=$4,error_message=$5,source_payload=$6::jsonb
            WHERE batch_id=$1 AND item_no=$2`, [batch.batchId,item.item_no,itemResult.result,itemResult.errorCode,itemResult.message,JSON.stringify(itemResult.sourcePayload)]);
        }
        if (!message && matched === existingItems.rows.length && response.items.length === existingItems.rows.length) {
          if (rejected === 0 && (response.result === "APPLIED" || response.result === "ALREADY_APPLIED")) applicationStatus = "APPLIED";
          else if (rejected === existingItems.rows.length && response.result === "REJECTED") applicationStatus = "REJECTED";
          else if (response.result === "PARTIAL") { applicationStatus = "NEEDS_REVIEW"; message = "The hub applied only part of this change. Review each item result."; }
          else message = "The hub response summary does not agree with all item results.";
        } else if (!message) message = "The response did not contain a matching result for every submitted item.";
      }
      await client.query(`UPDATE price_change_batch SET application_status=$2,overall_result=$3,result_artifact_id=$4,
        processed_at_source=$5,processed_at=now(),result_payload=$6::jsonb WHERE batch_id=$1`,
      [batch.batchId,applicationStatus,response.result,artifactId,response.processedAtSource,resultJson]);
      const artifactStatus = applicationStatus === "NEEDS_REVIEW" || unknownChange ? "NEEDS_REVIEW" : applicationStatus === "REJECTED" ? "REJECTED" : "READ_SUCCESSFULLY";
      await client.query("UPDATE source_artifact SET parse_status=$2,parse_error=$3 WHERE artifact_id=$1", [artifactId,artifactStatus,message]);
      return { status: artifactStatus, message };
    });
  }

  private async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try { await client.query("BEGIN"); const result = await run(client); await client.query("COMMIT"); return result; }
    catch (error) { try { await client.query("ROLLBACK"); } catch { /* keep original failure */ } throw error; }
    finally { client.release(); }
  }
}
