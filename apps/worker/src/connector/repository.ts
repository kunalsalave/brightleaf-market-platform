import type { Pool, PoolClient } from "pg";
import type { ParsedArtifact } from "./types.ts";

export interface ExistingArtifactProcessingState {
  artifactId: string;
  category: string;
  status: string;
  parseError: string | null;
  hasPersistedOutcome: boolean;
  hasUncalculatedTransactions: boolean;
}

export class ConnectorRepository {
  private readonly pool: Pool;
  constructor(pool: Pool) { this.pool = pool; }

  async loadReferences() {
    const [stores, devices, staff] = await Promise.all([
      this.pool.query<{ store_id: string }>("SELECT store_id FROM store"),
      this.pool.query<{ store_id: string; device_id: string }>("SELECT store_id, device_id FROM device"),
      this.pool.query<{ store_id: string; staff_id: string }>("SELECT store_id, staff_id FROM staff"),
    ]);
    return {
      stores: new Set(stores.rows.map((row) => row.store_id)),
      devices: new Set(devices.rows.map((row) => `${row.store_id}\u0000${row.device_id}`)),
      staff: new Set(staff.rows.map((row) => `${row.store_id}\u0000${row.staff_id}`)),
    };
  }

  async saveArtifact(input: { relativePath: string; fileName: string; bytes?: Buffer; byteLength?: number; sha256: Buffer; parsed: ParsedArtifact; status: ParsedArtifact["status"]; message: string | null; resolvedStoreId: string | null }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const samePath = await client.query("SELECT artifact_id FROM source_artifact WHERE relative_path = $1 AND sha256 = $2", [input.relativePath, input.sha256]);
      if (samePath.rowCount) {
        await client.query("ROLLBACK");
        return { kind: "already-seen" as const };
      }
      const sameContent = await client.query("SELECT artifact_id FROM source_artifact WHERE sha256 = $1 LIMIT 1", [input.sha256]);
      const repeated = Boolean(sameContent.rowCount);
      const status = repeated ? "REPEATED_FILE" : input.status;
      const error = repeated ? "The same file contents were already received at another path." : input.message;
      const result = await client.query<{ artifact_id: string }>(`
        INSERT INTO source_artifact
          (relative_path, file_name, category, format, schema_version, raw_store_id,
           resolved_store_id, business_date, batch_seq, sha256, byte_length, parse_status, parse_error)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11,$12,$13)
        ON CONFLICT (relative_path, sha256) DO NOTHING
        RETURNING artifact_id`, [
        input.relativePath, input.fileName, input.parsed.metadata.category, input.parsed.metadata.format,
        input.parsed.metadata.schemaVersion, input.parsed.metadata.rawStoreId,
        input.resolvedStoreId,
        input.parsed.metadata.businessDate, input.parsed.metadata.batchSequence,
        input.sha256, input.byteLength ?? input.bytes?.length ?? 0, status, error,
      ]);
      await client.query("COMMIT");
      return { kind: repeated ? "repeated" as const : "saved" as const, artifactId: result.rows[0]?.artifact_id };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async findProcessingState(relativePath: string, sha256: Buffer): Promise<ExistingArtifactProcessingState | null> {
    const result = await this.pool.query<ExistingArtifactProcessingState>(`
      SELECT a.artifact_id::text AS "artifactId",a.category,a.parse_status AS status,a.parse_error AS "parseError",
        CASE
          WHEN a.parse_status='REJECTED' THEN true
          WHEN a.category IN ('PRICELIST','ACK','REJ') AND a.parse_status IN ('READ_SUCCESSFULLY','NEEDS_REVIEW','REJECTED','REPEATED_FILE')
            AND COALESCE(position('Phase 12 deferred:' in a.parse_error),0)=0 THEN true
          WHEN a.category NOT IN ('TLOG','SHIFT','EOD') AND a.parse_status='REPEATED_FILE' THEN true
          WHEN a.category='TLOG' THEN EXISTS(SELECT 1 FROM transaction_observation t WHERE t.artifact_id=a.artifact_id)
            OR EXISTS(SELECT 1 FROM transaction_import_issue i WHERE i.artifact_id=a.artifact_id)
          WHEN a.category='SHIFT' THEN EXISTS(SELECT 1 FROM shift_report_observation s WHERE s.artifact_id=a.artifact_id)
          WHEN a.category='EOD' THEN EXISTS(SELECT 1 FROM eod_report_observation e WHERE e.artifact_id=a.artifact_id)
          ELSE COALESCE(position('Phase 12 deferred:' in a.parse_error)>0,false)
        END AS "hasPersistedOutcome",
        a.category='TLOG' AND EXISTS(SELECT 1 FROM transaction_observation t WHERE t.artifact_id=a.artifact_id
          AND NOT EXISTS(SELECT 1 FROM transaction_calculation c WHERE c.observation_id=t.observation_id)) AS "hasUncalculatedTransactions"
      FROM source_artifact a WHERE a.relative_path=$1 AND a.sha256=$2 LIMIT 1`, [relativePath, sha256]);
    return result.rows[0] ?? null;
  }

  async markDeferredArtifact(artifactId: string, reason: string): Promise<void> {
    await this.pool.query(`UPDATE source_artifact SET
      parse_status=CASE WHEN parse_status IN ('REJECTED','REPEATED_FILE') THEN parse_status ELSE 'NEEDS_REVIEW' END,
      parse_error=CASE
        WHEN parse_status IN ('REJECTED','REPEATED_FILE') OR position($2 in COALESCE(parse_error,''))>0 THEN parse_error
        WHEN parse_error IS NULL OR parse_error='' THEN $2
        ELSE left(parse_error || ' ' || $2,1000)
      END
      WHERE artifact_id=$1::bigint`, [artifactId, reason]);
  }

  async withTransaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
