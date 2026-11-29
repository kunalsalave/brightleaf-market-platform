import type { Pool, PoolClient } from "pg";
import type { DeviceRecord, MasterDataRepository, MasterDataTransaction, MasterSourceArtifact, StaffRecord, StoreRecord } from "./master-data-import.types.ts";

class MasterDataSqlTransaction implements MasterDataTransaction {
  private readonly client: PoolClient;
  constructor(client: PoolClient) { this.client = client; }

  async listStoreIds(): Promise<Set<string>> {
    const result = await this.client.query<{ storeId: string }>("SELECT store_id AS \"storeId\" FROM store");
    return new Set(result.rows.map((row) => row.storeId));
  }

  async recordSourceArtifact(source: MasterSourceArtifact, parseStatus: "READ_SUCCESSFULLY" | "NEEDS_REVIEW", parseError: string | null) {
    const inserted = await this.client.query<{ artifactId: string }>(`
      INSERT INTO source_artifact
        (relative_path, file_name, category, format, sha256, byte_length, parse_status, parse_error)
      VALUES ($1, $2, $3, 'CSV', $4, $5, $6, $7)
      ON CONFLICT (relative_path, sha256) DO NOTHING
      RETURNING artifact_id AS "artifactId"`, [source.relativePath, source.fileName, source.category, source.sha256, source.byteLength, parseStatus, parseError]);
    if (inserted.rows[0]) return { artifactId: inserted.rows[0].artifactId, inserted: true };
    const existing = await this.client.query<{ artifactId: string }>(
      "SELECT artifact_id AS \"artifactId\" FROM source_artifact WHERE relative_path=$1 AND sha256=$2", [source.relativePath, source.sha256],
    );
    if (!existing.rows[0]) throw new Error(`Unable to resolve source metadata for ${source.fileName}.`);
    return { artifactId: existing.rows[0].artifactId, inserted: false };
  }

  async updateSourceArtifactOutcome(artifactId: string, parseStatus: "READ_SUCCESSFULLY" | "NEEDS_REVIEW", parseError: string | null) {
    await this.client.query("UPDATE source_artifact SET parse_status=$2, parse_error=$3 WHERE artifact_id=$1", [artifactId, parseStatus, parseError]);
  }

  async getStore(storeId: string) {
    const result = await this.client.query<{ storeId: string; name: string; address: string | null; city: string | null; state: string | null; timezoneName: string | null; sourceArtifactId: string | null }>(`
      SELECT store_id AS "storeId", name, address, city, state, timezone_name AS "timezoneName", source_artifact_id AS "sourceArtifactId"
      FROM store WHERE store_id=$1`, [storeId]);
    return result.rows[0] ?? null;
  }

  async insertStore(record: StoreRecord, artifactId: string) {
    await this.client.query(`INSERT INTO store (store_id,name,address,city,state,timezone_name,source_artifact_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [record.storeId, record.name, record.address, record.city, record.state, record.timezoneName, artifactId]);
  }

  async setStoreSourceArtifact(storeId: string, artifactId: string) {
    await this.client.query("UPDATE store SET source_artifact_id=$2 WHERE store_id=$1", [storeId, artifactId]);
  }

  async getDevice(storeId: string, deviceId: string) {
    const result = await this.client.query<{ storeId: string; deviceId: string; deviceType: DeviceRecord["deviceType"]; displayName: string | null; sourceArtifactId: string | null }>(`
      SELECT store_id AS "storeId", device_id AS "deviceId", device_type AS "deviceType", display_name AS "displayName", source_artifact_id AS "sourceArtifactId"
      FROM device WHERE store_id=$1 AND device_id=$2`, [storeId, deviceId]);
    return result.rows[0] ?? null;
  }

  async insertDevice(record: DeviceRecord, artifactId: string) {
    await this.client.query(`INSERT INTO device (store_id,device_id,device_type,display_name,source_artifact_id)
      VALUES ($1,$2,$3,$4,$5)`, [record.storeId, record.deviceId, record.deviceType, record.displayName, artifactId]);
  }

  async setDeviceSourceArtifact(storeId: string, deviceId: string, artifactId: string) {
    await this.client.query("UPDATE device SET source_artifact_id=$3 WHERE store_id=$1 AND device_id=$2", [storeId, deviceId, artifactId]);
  }

  async getStaff(storeId: string, staffId: string) {
    const result = await this.client.query<{ storeId: string; staffId: string; displayName: string | null; role: string | null; sourceArtifactId: string | null }>(`
      SELECT store_id AS "storeId", staff_id AS "staffId", display_name AS "displayName", role, source_artifact_id AS "sourceArtifactId"
      FROM staff WHERE store_id=$1 AND staff_id=$2`, [storeId, staffId]);
    return result.rows[0] ?? null;
  }

  async insertStaff(record: StaffRecord, artifactId: string) {
    await this.client.query(`INSERT INTO staff (store_id,staff_id,display_name,role,source_artifact_id)
      VALUES ($1,$2,$3,$4,$5)`, [record.storeId, record.staffId, record.displayName, record.role, artifactId]);
  }

  async setStaffSourceArtifact(storeId: string, staffId: string, artifactId: string) {
    await this.client.query("UPDATE staff SET source_artifact_id=$3 WHERE store_id=$1 AND staff_id=$2", [storeId, staffId, artifactId]);
  }
}

export class MasterDataImportRepository implements MasterDataRepository {
  private readonly pool: Pick<Pool, "connect">;
  constructor(pool: Pick<Pool, "connect">) { this.pool = pool; }

  async withTransaction<T>(operation: (transaction: MasterDataTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const report = await operation(new MasterDataSqlTransaction(client));
      await client.query("COMMIT");
      return report;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
