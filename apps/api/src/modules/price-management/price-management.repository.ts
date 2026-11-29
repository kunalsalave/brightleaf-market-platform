import type { Pool, PoolClient } from "pg";

export type PriceStatus = "DRAFT" | "SUBMITTED" | "PENDING" | "APPLIED" | "REJECTED" | "NEEDS_REVIEW";
export interface PriceFilters { storeId?: "BL01" | "BL02"; status?: PriceStatus }
export interface NewDraft { storeId: string; itemCode: string; variant: string; proposedPrice: string; changeId: string }
export interface DraftRow { batchId: string; storeId: string; storeName: string; changeId: string; status: PriceStatus; createdAt: Date; itemCode: string; variant: string; itemName: string; currentPrice: string | null; proposedPrice: string; department: string | null }
export interface SubmissionRow extends DraftRow { requestFilePath: string | null; requestFileSha256: Buffer | null }

export class PriceManagementRepository {
  private readonly pool: Pool;
  constructor(pool: Pool) { this.pool = pool; }

  async list(filters: PriceFilters) {
    const values: unknown[] = [];
    const where: string[] = [];
    if (filters.storeId) { values.push(filters.storeId); where.push(`b.store_id = $${values.length}`); }
    if (filters.status) { values.push(filters.status); where.push(`b.application_status = $${values.length}`); }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const [summary, changes] = await Promise.all([
      this.pool.query(`SELECT b.application_status AS status, count(*)::int AS count FROM price_change_batch b ${filters.storeId ? "WHERE b.store_id = $1" : ""} GROUP BY b.application_status`, filters.storeId ? [filters.storeId] : []),
      this.pool.query(`SELECT b.batch_id::text AS "batchId", b.store_id AS "storeId", s.name AS "storeName", b.change_id AS "changeId",
          b.application_status AS status, b.overall_result AS "overallResult", b.created_at AS "createdAt", b.submitted_at AS "submittedAt",
          b.processed_at AS "processedAt", b.processed_at_source AS "processedAtSource", b.request_file_path AS "requestFilePath",
          b.request_file_sha256 AS "requestFileSha256", b.result_payload AS "resultPayload", b.result_artifact_id::text AS "resultArtifactId",
          COALESCE(jsonb_agg(jsonb_build_object('itemNo', i.item_no, 'action', i.action, 'itemCode', i.item_code, 'variant', i.variant,
            'itemName', COALESCE(i.requested_description,ci.description), 'currentPrice', i.current_price::text, 'proposedPrice', i.requested_price::text,
            'itemResult', i.item_result, 'errorCode', i.error_code, 'errorMessage', i.error_message)) FILTER (WHERE i.item_no IS NOT NULL), '[]'::jsonb) AS items
        FROM price_change_batch b JOIN store s ON s.store_id=b.store_id LEFT JOIN price_change_item i ON i.batch_id=b.batch_id
        LEFT JOIN LATERAL (SELECT c.description FROM catalog_item c JOIN price_list_snapshot ps ON ps.snapshot_id=c.snapshot_id
          WHERE ps.store_id=b.store_id AND c.item_code=i.item_code AND c.variant=i.variant ORDER BY ps.imported_at DESC,ps.snapshot_id DESC LIMIT 1) ci ON true
        ${clause} GROUP BY b.batch_id,s.name ORDER BY b.created_at DESC,b.batch_id DESC`, values),
    ]);
    const counts: Record<string, number> = { DRAFT: 0, SUBMITTED: 0, PENDING: 0, APPLIED: 0, REJECTED: 0, NEEDS_REVIEW: 0 };
    for (const row of summary.rows as Array<{ status: string; count: number }>) counts[row.status] = row.count;
    return { summary: { total: Object.values(counts).reduce((sum, value) => sum + value, 0), ...counts }, changes: changes.rows };
  }

  async catalog(storeId: string) {
    const result = await this.pool.query(`WITH latest AS (
      SELECT snapshot_id FROM price_list_snapshot WHERE store_id=$1 ORDER BY imported_at DESC,snapshot_id DESC LIMIT 1
    )
    SELECT i.item_code AS "itemCode", i.variant, i.description AS "itemName", i.department_code AS "departmentCode",
      d.description AS department, i.price::text AS "currentPrice", i.active
    FROM latest l JOIN catalog_item i ON i.snapshot_id=l.snapshot_id
    LEFT JOIN catalog_department d ON d.snapshot_id=i.snapshot_id AND d.department_code=i.department_code
    WHERE i.active=true ORDER BY i.description,i.item_code,i.variant`, [storeId]);
    return result.rows;
  }

  async detail(batchId: string) {
    const result = await this.pool.query(`SELECT b.batch_id::text AS "batchId", b.store_id AS "storeId", s.name AS "storeName",
      b.change_id AS "changeId", b.application_status AS status, b.overall_result AS "overallResult", b.created_at AS "createdAt",
      b.submitted_at AS "submittedAt", b.processed_at AS "processedAt", b.processed_at_source AS "processedAtSource",
      b.request_file_path AS "requestFilePath", encode(b.request_file_sha256,'hex') AS "requestFileSha256",
      b.result_payload AS "resultPayload", b.result_artifact_id::text AS "resultArtifactId", ra.file_name AS "resultFileName",
      jsonb_agg(jsonb_build_object('itemNo', i.item_no, 'action', i.action, 'itemCode', i.item_code, 'variant', i.variant,
        'itemName', COALESCE(i.requested_description, ci.description), 'currentPrice', i.current_price::text,
        'proposedPrice', i.requested_price::text, 'department', cd.description, 'itemResult', i.item_result,
        'errorCode', i.error_code, 'errorMessage', i.error_message, 'sourcePayload', i.source_payload)) FILTER (WHERE i.item_no IS NOT NULL) AS items
      FROM price_change_batch b JOIN store s ON s.store_id=b.store_id
      LEFT JOIN price_change_item i ON i.batch_id=b.batch_id
      LEFT JOIN source_artifact ra ON ra.artifact_id=b.result_artifact_id
      LEFT JOIN LATERAL (SELECT c.description FROM catalog_item c JOIN price_list_snapshot ps ON ps.snapshot_id=c.snapshot_id
        WHERE ps.store_id=b.store_id AND c.item_code=i.item_code AND c.variant=i.variant ORDER BY ps.imported_at DESC,ps.snapshot_id DESC LIMIT 1) ci ON true
      LEFT JOIN LATERAL (SELECT d.description FROM catalog_department d JOIN price_list_snapshot ps ON ps.snapshot_id=d.snapshot_id
        WHERE ps.store_id=b.store_id AND d.department_code=i.requested_department_code ORDER BY ps.imported_at DESC,ps.snapshot_id DESC LIMIT 1) cd ON true
      WHERE b.batch_id=$1 GROUP BY b.batch_id,s.name,ra.file_name`, [batchId]);
    return result.rows[0] ?? null;
  }

  async createDraft(input: NewDraft): Promise<DraftRow> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const store = await client.query<{ name: string }>("SELECT name FROM store WHERE store_id=$1", [input.storeId]);
      if (!store.rows[0]) return await this.rollbackThrow(client, "STORE_NOT_FOUND", "The selected store was not found.", 404);
      const itemResult = await client.query<{ itemName: string; currentPrice: string; department: string | null }>(`
        SELECT i.description AS "itemName",i.price::text AS "currentPrice",d.description AS department
        FROM price_list_snapshot p JOIN catalog_item i ON i.snapshot_id=p.snapshot_id
        LEFT JOIN catalog_department d ON d.snapshot_id=i.snapshot_id AND d.department_code=i.department_code
        WHERE p.store_id=$1 AND i.item_code=$2 AND i.variant=$3 AND i.active=true
        ORDER BY p.imported_at DESC,p.snapshot_id DESC LIMIT 1 FOR SHARE OF p`, [input.storeId,input.itemCode,input.variant]);
      const item = itemResult.rows[0];
      if (!item) return await this.rollbackThrow(client, "ITEM_NOT_FOUND", "The selected item is not present in the store's latest price list.", 404);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`price-change:${input.storeId}:${input.itemCode}:${input.variant}`]);
      const conflict = await client.query("SELECT 1 FROM price_change_batch b JOIN price_change_item i ON i.batch_id=b.batch_id WHERE b.store_id=$1 AND i.item_code=$2 AND i.variant=$3 AND b.application_status IN ('DRAFT','SUBMITTED','PENDING','NEEDS_REVIEW') LIMIT 1", [input.storeId,input.itemCode,input.variant]);
      if (conflict.rowCount) return await this.rollbackThrow(client, "PENDING_CHANGE_EXISTS", "This item already has a draft or unresolved change for the selected store.", 409);
      const batch = await client.query<{ batchId: string; createdAt: Date }>("INSERT INTO price_change_batch(store_id,change_id,application_status) VALUES($1,$2,'DRAFT') RETURNING batch_id::text AS \"batchId\",created_at AS \"createdAt\"", [input.storeId,input.changeId]);
      await client.query(`INSERT INTO price_change_item(batch_id,item_no,action,item_code,variant,current_price,requested_price)
        VALUES($1,1,'update',$2,$3,$4::numeric,$5::numeric)`, [batch.rows[0]!.batchId,input.itemCode,input.variant,item.currentPrice,input.proposedPrice]);
      await client.query("COMMIT");
      return { batchId: batch.rows[0]!.batchId, storeId: input.storeId, storeName: store.rows[0]!.name, changeId: input.changeId, status: "DRAFT", createdAt: batch.rows[0]!.createdAt, itemCode: input.itemCode, variant: input.variant, itemName: item.itemName, currentPrice: item.currentPrice, proposedPrice: input.proposedPrice, department: item.department };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the original failure */ }
      throw error;
    } finally { client.release(); }
  }

  private async rollbackThrow(client: PoolClient, code: string, message: string, status: number): Promise<never> {
    await client.query("ROLLBACK");
    const error = Object.assign(new Error(message), { code, statusCode: status });
    throw error;
  }

  async submitDraft(batchId: string, publish: (row: SubmissionRow) => Promise<{ path: string; sha256: Buffer }>) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<SubmissionRow>(`SELECT b.batch_id::text AS "batchId",b.store_id AS "storeId",s.name AS "storeName",b.change_id AS "changeId",
        b.application_status AS status,b.created_at AS "createdAt",i.item_code AS "itemCode",i.variant,i.requested_description AS "itemName",
        i.current_price::text AS "currentPrice",i.requested_price::text AS "proposedPrice",d.description AS department,
        b.request_file_path AS "requestFilePath",b.request_file_sha256 AS "requestFileSha256"
        FROM price_change_batch b JOIN store s ON s.store_id=b.store_id JOIN price_change_item i ON i.batch_id=b.batch_id
        LEFT JOIN LATERAL (SELECT cd.description FROM catalog_department cd JOIN price_list_snapshot ps ON ps.snapshot_id=cd.snapshot_id
          WHERE ps.store_id=b.store_id AND cd.department_code=i.requested_department_code ORDER BY ps.imported_at DESC,ps.snapshot_id DESC LIMIT 1) d ON true
        WHERE b.batch_id=$1 ORDER BY i.item_no FOR UPDATE OF b`, [batchId]);
      const row = result.rows[0];
      if (!row) return await this.rollbackThrow(client,"PRICE_CHANGE_NOT_FOUND","Price change was not found.",404);
      if (row.status === "SUBMITTED" || row.status === "PENDING") {
        await client.query("COMMIT");
        return { ...row, alreadySubmitted: true };
      }
      if (row.status !== "DRAFT") return await this.rollbackThrow(client,"PRICE_CHANGE_NOT_DRAFT","Only a draft price change can be submitted.",409);
      const published = await publish(row);
      await client.query(`UPDATE price_change_batch SET application_status='SUBMITTED',submitted_at=now(),request_file_path=$2,request_file_sha256=$3
        WHERE batch_id=$1`, [batchId,published.path,published.sha256]);
      await client.query("COMMIT");
      return { ...row, status: "SUBMITTED" as const, submittedAt: new Date(), requestFilePath: published.path, requestFileSha256: published.sha256.toString("hex"), alreadySubmitted: false };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original failure */ }
      throw error;
    } finally { client.release(); }
  }
}
