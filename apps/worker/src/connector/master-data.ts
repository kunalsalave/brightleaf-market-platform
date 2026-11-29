import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "csv-parse/sync";
import type { PoolClient } from "pg";
import type { WorkerConfig } from "../config.ts";
import { ConnectorRepository } from "./repository.ts";

type CsvRow = Record<string, string>;
const masterFiles = [
  { file: "stores.csv", category: "MASTER_STORES", headers: ["store_id", "store_name", "address", "city", "state", "timezone"] },
  { file: "devices.csv", category: "MASTER_DEVICES", headers: ["store_id", "device_id", "device_type", "display_name"] },
  { file: "staff.csv", category: "MASTER_STAFF", headers: ["store_id", "staff_id", "name", "role"] },
] as const;

function rowsFromCsv(bytes: Buffer, headers: readonly string[], name: string): CsvRow[] {
  const rows = parse(bytes, { bom: true, columns: true, skip_empty_lines: true, trim: true, relax_column_count: false }) as CsvRow[];
  if (rows.length === 0 || Object.keys(rows[0]!).join(",") !== headers.join(",")) throw new Error(`${name} has unexpected or missing columns.`);
  if (rows.some((row) => headers.some((header) => !row[header]))) throw new Error(`${name} contains a blank required field.`);
  return rows;
}

async function artifactId(client: PoolClient, fileName: string, category: string, bytes: Buffer, hash: Buffer): Promise<string> {
  const relativePath = `master/${fileName}`;
  const inserted = await client.query<{ artifact_id: string }>(`
    INSERT INTO source_artifact (relative_path,file_name,category,format,sha256,byte_length,parse_status)
    VALUES ($1,$2,$3,'CSV',$4,$5,'READ_SUCCESSFULLY')
    ON CONFLICT (relative_path,sha256) DO NOTHING RETURNING artifact_id`, [relativePath, fileName, category, hash, bytes.length]);
  if (inserted.rows[0]) return inserted.rows[0].artifact_id;
  const existing = await client.query<{ artifact_id: string }>("SELECT artifact_id FROM source_artifact WHERE relative_path=$1 AND sha256=$2", [relativePath, hash]);
  return existing.rows[0]!.artifact_id;
}

export async function bootstrapMasterData(config: WorkerConfig, repository: ConnectorRepository): Promise<void> {
  const snapshots = await Promise.all(masterFiles.map(async (descriptor) => {
    const bytes = await readFile(join(config.masterDirectory, descriptor.file));
    const rows = rowsFromCsv(bytes, descriptor.headers, descriptor.file);
    return { ...descriptor, bytes, rows, hash: createHash("sha256").update(bytes).digest() };
  }));
  await repository.withTransaction(async (client) => {
    const artifacts = new Map<string, string>();
    for (const snapshot of snapshots) artifacts.set(snapshot.file, await artifactId(client, snapshot.file, snapshot.category, snapshot.bytes, snapshot.hash));

    const stores = snapshots.find((snapshot) => snapshot.file === "stores.csv")!;
    for (const row of stores.rows) {
      const existing = await client.query<CsvRow>("SELECT name AS store_name,address,city,state,timezone_name AS timezone FROM store WHERE store_id=$1", [row.store_id]);
      const current = existing.rows[0];
      if (current && stores.headers.some((header) => header !== "store_id" && current[header] !== row[header])) throw new Error(`Master store ${row.store_id} differs from the existing database record; review is required.`);
      if (!current) await client.query(`INSERT INTO store (store_id,name,address,city,state,timezone_name,source_artifact_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`, [row.store_id, row.store_name, row.address, row.city, row.state, row.timezone, artifacts.get(stores.file)]);
    }

    const devices = snapshots.find((snapshot) => snapshot.file === "devices.csv")!;
    for (const row of devices.rows) {
      const existing = await client.query<CsvRow>("SELECT device_type,display_name FROM device WHERE store_id=$1 AND device_id=$2", [row.store_id, row.device_id]);
      const current = existing.rows[0];
      if (current && (current.device_type !== row.device_type || current.display_name !== row.display_name)) throw new Error(`Master device ${row.store_id}/${row.device_id} differs from the existing database record; review is required.`);
      if (!current) await client.query("INSERT INTO device (store_id,device_id,device_type,display_name,source_artifact_id) VALUES ($1,$2,$3,$4,$5)", [row.store_id, row.device_id, row.device_type, row.display_name, artifacts.get(devices.file)]);
    }

    const staff = snapshots.find((snapshot) => snapshot.file === "staff.csv")!;
    for (const row of staff.rows) {
      const existing = await client.query<CsvRow>("SELECT display_name,role FROM staff WHERE store_id=$1 AND staff_id=$2", [row.store_id, row.staff_id]);
      const current = existing.rows[0];
      if (current && (current.display_name !== row.name || current.role !== row.role)) throw new Error(`Master staff record ${row.store_id}/${row.staff_id} differs from the existing database record; review is required.`);
      if (!current) await client.query("INSERT INTO staff (store_id,staff_id,display_name,role,source_artifact_id) VALUES ($1,$2,$3,$4,$5)", [row.store_id, row.staff_id, row.name, row.role, artifacts.get(staff.file)]);
    }
  });
}

