import { parse } from "csv-parse/sync";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { DeviceRecord, MasterSourceArtifact, StaffRecord, StoreRecord } from "./master-data-import.types.ts";

interface CsvDefinition<T> {
  fileName: string;
  category: MasterSourceArtifact["category"];
  headers: string[];
  map: (cells: string[], rowNumber: number) => T;
}

export interface CsvSnapshot<T> {
  source: MasterSourceArtifact;
  records: T[];
  rejected: string[];
}

function required(cells: string[], index: number, field: string, rowNumber: number, maxLength?: number): string {
  const value = cells[index] ?? "";
  if (!value.trim()) throw new Error(`Row ${rowNumber}: ${field} is required.`);
  if (maxLength !== undefined && value.length > maxLength) throw new Error(`Row ${rowNumber}: ${field} exceeds ${maxLength} characters.`);
  return value;
}

function nullable(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

const definitions: Array<CsvDefinition<StoreRecord | DeviceRecord | StaffRecord>> = [
  {
    fileName: "stores.csv", category: "MASTER_STORES",
    headers: ["store_id", "store_name", "address", "city", "state", "timezone"],
    map: (cells, rowNumber) => ({
      storeId: required(cells, 0, "store_id", rowNumber, 32),
      name: required(cells, 1, "store_name", rowNumber),
      address: nullable(cells[2]), city: nullable(cells[3]), state: nullable(cells[4]), timezoneName: nullable(cells[5]), rowNumber,
    }),
  },
  {
    fileName: "devices.csv", category: "MASTER_DEVICES",
    headers: ["store_id", "device_id", "device_type", "display_name"],
    map: (cells, rowNumber) => {
      const deviceType = nullable(cells[2]);
      if (deviceType !== null && deviceType !== "COUNTER" && deviceType !== "SELF_CHECKOUT") throw new Error(`Row ${rowNumber}: device_type must match a value allowed by the existing device constraint.`);
      return {
        storeId: required(cells, 0, "store_id", rowNumber, 32),
        deviceId: required(cells, 1, "device_id", rowNumber, 64),
        deviceType,
        displayName: nullable(cells[3]),
        rowNumber,
      };
    },
  },
  {
    fileName: "staff.csv", category: "MASTER_STAFF",
    headers: ["store_id", "staff_id", "name", "role"],
    map: (cells, rowNumber) => ({
      storeId: required(cells, 0, "store_id", rowNumber, 32),
      staffId: required(cells, 1, "staff_id", rowNumber, 64),
      displayName: nullable(cells[2]), role: nullable(cells[3]), rowNumber,
    }),
  },
];

async function readCsv<T>(directory: string, definition: CsvDefinition<T>): Promise<CsvSnapshot<T>> {
  const path = join(directory, definition.fileName);
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink()) throw new Error(`${definition.fileName} must be a regular non-symlink file.`);
  const bytes = await readFile(path);
  const after = await lstat(path);
  if (!after.isFile() || after.isSymbolicLink() || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || bytes.length !== after.size) {
    throw new Error(`${definition.fileName} changed while it was being read.`);
  }

  // Keep inconsistent row widths so each malformed row can be reported without
  // discarding other valid records from the same source snapshot.
  const rows = parse(bytes, { bom: true, skip_empty_lines: false, relax_column_count: true, trim: false }) as string[][];
  const header = rows.shift();
  if (!header || header.length !== definition.headers.length || header.some((value, index) => value !== definition.headers[index])) {
    throw new Error(`${definition.fileName} headers do not match the expected columns: ${definition.headers.join(", ")}.`);
  }

  const records: T[] = [];
  const rejected: string[] = [];
  rows.forEach((cells, index) => {
    const rowNumber = index + 2;
    try {
      if (cells.length !== definition.headers.length) throw new Error(`Row ${rowNumber}: expected ${definition.headers.length} columns but received ${cells.length}.`);
      records.push(definition.map(cells, rowNumber));
    } catch (error) {
      rejected.push(error instanceof Error ? error.message : `Row ${rowNumber}: invalid row.`);
    }
  });
  return {
    source: {
      relativePath: `master/${definition.fileName}`, fileName: definition.fileName, category: definition.category,
      sha256: createHash("sha256").update(bytes).digest(), byteLength: bytes.length,
    },
    records,
    rejected,
  };
}

export interface PreparedMasterCsvs {
  stores: CsvSnapshot<StoreRecord>;
  devices: CsvSnapshot<DeviceRecord>;
  staff: CsvSnapshot<StaffRecord>;
}

export async function readMasterCsvs(directory: string): Promise<PreparedMasterCsvs> {
  const [stores, devices, staff] = await Promise.all([
    readCsv(directory, definitions[0] as CsvDefinition<StoreRecord>),
    readCsv(directory, definitions[1] as CsvDefinition<DeviceRecord>),
    readCsv(directory, definitions[2] as CsvDefinition<StaffRecord>),
  ]);
  return { stores, devices, staff };
}
