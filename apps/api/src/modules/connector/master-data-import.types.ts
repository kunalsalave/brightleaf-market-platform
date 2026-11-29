export type MasterTable = "store" | "device" | "staff";

export interface StoreRecord {
  storeId: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  timezoneName: string | null;
  rowNumber: number;
}

export interface DeviceRecord {
  storeId: string;
  deviceId: string;
  deviceType: "COUNTER" | "SELF_CHECKOUT" | null;
  displayName: string | null;
  rowNumber: number;
}

export interface StaffRecord {
  storeId: string;
  staffId: string;
  displayName: string | null;
  role: string | null;
  rowNumber: number;
}

export interface MasterSourceArtifact {
  relativePath: string;
  fileName: string;
  category: "MASTER_STORES" | "MASTER_DEVICES" | "MASTER_STAFF";
  sha256: Buffer;
  byteLength: number;
}

export interface MasterRecordIssue {
  table: MasterTable;
  key: string;
  rowNumber: number;
  reason: string;
}

export interface MasterRecordCounts {
  inserted: number;
  unchanged: number;
  rejected: number;
  conflicts: number;
}

export interface MasterImportReport {
  sourceArtifacts: { inserted: number; unchanged: number };
  records: Record<MasterTable, MasterRecordCounts>;
  rejected: MasterRecordIssue[];
  conflicts: MasterRecordIssue[];
}

export interface MasterDataTransaction {
  listStoreIds(): Promise<Set<string>>;
  recordSourceArtifact(source: MasterSourceArtifact, parseStatus: "READ_SUCCESSFULLY" | "NEEDS_REVIEW", parseError: string | null): Promise<{ artifactId: string; inserted: boolean }>;
  updateSourceArtifactOutcome(artifactId: string, parseStatus: "READ_SUCCESSFULLY" | "NEEDS_REVIEW", parseError: string | null): Promise<void>;
  getStore(storeId: string): Promise<Omit<StoreRecord, "rowNumber"> & { sourceArtifactId: string | null } | null>;
  insertStore(record: StoreRecord, artifactId: string): Promise<void>;
  setStoreSourceArtifact(storeId: string, artifactId: string): Promise<void>;
  getDevice(storeId: string, deviceId: string): Promise<Omit<DeviceRecord, "rowNumber"> & { sourceArtifactId: string | null } | null>;
  insertDevice(record: DeviceRecord, artifactId: string): Promise<void>;
  setDeviceSourceArtifact(storeId: string, deviceId: string, artifactId: string): Promise<void>;
  getStaff(storeId: string, staffId: string): Promise<Omit<StaffRecord, "rowNumber"> & { sourceArtifactId: string | null } | null>;
  insertStaff(record: StaffRecord, artifactId: string): Promise<void>;
  setStaffSourceArtifact(storeId: string, staffId: string, artifactId: string): Promise<void>;
}

export interface MasterDataRepository {
  withTransaction<T>(operation: (transaction: MasterDataTransaction) => Promise<T>): Promise<T>;
}
