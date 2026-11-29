import type { Pool } from "pg";

export interface ConnectorFileFilter {
  storeId?: string;
  status?: string;
  category?: string;
  businessDate?: string;
  search?: string;
  limit: number;
  offset: number;
}

const storeFileCategories = ["TLOG", "SHIFT", "EOD", "ACK", "REJ", "PRICELIST", "UNSUPPORTED"] as const;

export class ConnectorRepository {
  private readonly pool: Pick<Pool, "query">;
  constructor(pool: Pick<Pool, "query">) { this.pool = pool; }

  async list(filter: ConnectorFileFilter) {
    const values: unknown[] = [storeFileCategories];
    const clauses: string[] = ["a.category = ANY($1::text[])"];
    const add = (clause: (parameter: string) => string, value: unknown) => {
      values.push(value);
      clauses.push(clause(`$${values.length}`));
    };
    if (filter.storeId) add((p) => `COALESCE(a.resolved_store_id, a.raw_store_id) = ${p}`, filter.storeId);
    if (filter.status) add((p) => `a.parse_status = ${p}`, filter.status);
    if (filter.category) add((p) => `a.category = ${p}`, filter.category);
    if (filter.businessDate) add((p) => `a.business_date = ${p}::date`, filter.businessDate);
    if (filter.search) add((p) => `(a.file_name ILIKE ${p} OR COALESCE(a.raw_store_id, '') ILIKE ${p})`, `%${filter.search}%`);
    const where = `WHERE ${clauses.join(" AND ")}`;
    const countResult = await this.pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM source_artifact a ${where}`, values);
    const limitParam = `$${values.length + 1}`;
    const offsetParam = `$${values.length + 2}`;
    const rows = await this.pool.query(`
      SELECT a.artifact_id AS "artifactId", a.file_name AS "fileName",
        COALESCE(s.name, a.raw_store_id, 'Unknown store') AS "storeName",
        COALESCE(a.resolved_store_id, a.raw_store_id) AS "storeId",
        a.category, a.format, a.schema_version AS "schemaVersion",
        a.business_date::text AS "businessDate", a.batch_seq AS "batchSequence",
        a.observed_at AS "receivedAt", a.parse_status AS status,
        a.parse_error AS result, a.byte_length AS "byteLength", a.relative_path AS "sourceReference"
      FROM source_artifact a
      LEFT JOIN store s ON s.store_id = a.resolved_store_id
      ${where}
      ORDER BY a.observed_at DESC, a.artifact_id DESC
      LIMIT ${limitParam} OFFSET ${offsetParam}`,
    [...values, filter.limit, filter.offset]);
    const summary = await this.pool.query<{ status: string; count: string }>(
      `SELECT parse_status AS status, count(*)::text AS count FROM source_artifact a ${where} GROUP BY parse_status`, values,
    );
    return { rows: rows.rows, total: Number(countResult.rows[0]?.total ?? 0), summary: summary.rows };
  }

  async findById(artifactId: string) {
    const result = await this.pool.query(`
      SELECT a.artifact_id AS "artifactId", a.file_name AS "fileName",
        COALESCE(s.name, a.raw_store_id, 'Unknown store') AS "storeName",
        COALESCE(a.resolved_store_id, a.raw_store_id) AS "storeId",
        a.category, a.format, a.schema_version AS "schemaVersion",
        a.business_date::text AS "businessDate", a.batch_seq AS "batchSequence",
        a.observed_at AS "receivedAt", a.parse_status AS status,
        a.parse_error AS result, a.byte_length AS "byteLength", a.relative_path AS "sourceReference"
      FROM source_artifact a LEFT JOIN store s ON s.store_id = a.resolved_store_id
      WHERE a.artifact_id = $1 AND a.category = ANY($2::text[])`, [artifactId, storeFileCategories]);
    return result.rows[0] ?? null;
  }
}
