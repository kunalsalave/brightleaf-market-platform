import { readMasterCsvs, type CsvSnapshot, type PreparedMasterCsvs } from "./master-data-import.csv.ts";
import type { DeviceRecord, MasterDataRepository, MasterDataTransaction, MasterImportReport, MasterRecordIssue, MasterTable, StaffRecord, StoreRecord } from "./master-data-import.types.ts";

type CandidateSet<T> = { records: T[]; rejected: MasterRecordIssue[]; conflicts: MasterRecordIssue[] };

function emptyCounts() { return { inserted: 0, unchanged: 0, rejected: 0, conflicts: 0 }; }
function issue(table: MasterTable, key: string, rowNumber: number, reason: string): MasterRecordIssue { return { table, key, rowNumber, reason }; }

function parsedRowNumber(message: string): number {
  const matched = /^Row (\d+):/.exec(message);
  return matched ? Number(matched[1]) : 0;
}

function selectCandidates<T>(table: MasterTable, records: T[], keyOf: (record: T) => string, equal: (left: T, right: T) => boolean, rowOf: (record: T) => number): CandidateSet<T> {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const key = keyOf(record);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const selected: T[] = [];
  const rejected: MasterRecordIssue[] = [];
  const conflicts: MasterRecordIssue[] = [];
  for (const [key, group] of groups) {
    if (group.length === 1) {
      selected.push(group[0]!);
      continue;
    }
    if (group.every((record) => equal(group[0]!, record))) {
      selected.push(group[0]!);
      for (const duplicate of group.slice(1)) rejected.push(issue(table, key, rowOf(duplicate), "Duplicate natural key appears more than once in the source CSV."));
      continue;
    }
    for (const duplicate of group) conflicts.push(issue(table, key, rowOf(duplicate), "Rows with the same natural key contain conflicting source values."));
  }
  return { records: selected, rejected, conflicts };
}

const sameStore = (a: Pick<StoreRecord, "name" | "address" | "city" | "state" | "timezoneName">, b: Pick<StoreRecord, "name" | "address" | "city" | "state" | "timezoneName">) => a.name === b.name && a.address === b.address && a.city === b.city && a.state === b.state && a.timezoneName === b.timezoneName;
const sameDevice = (a: Pick<DeviceRecord, "deviceType" | "displayName">, b: Pick<DeviceRecord, "deviceType" | "displayName">) => a.deviceType === b.deviceType && a.displayName === b.displayName;
const sameStaff = (a: Pick<StaffRecord, "displayName" | "role">, b: Pick<StaffRecord, "displayName" | "role">) => a.displayName === b.displayName && a.role === b.role;
const storeKey = (row: StoreRecord) => row.storeId;
const deviceKey = (row: DeviceRecord) => `${row.storeId}/${row.deviceId}`;
const staffKey = (row: StaffRecord) => `${row.storeId}/${row.staffId}`;

function prepare(csvs: PreparedMasterCsvs) {
  const stores = selectCandidates("store", csvs.stores.records, storeKey, sameStore, (row) => row.rowNumber);
  const devices = selectCandidates("device", csvs.devices.records, deviceKey, sameDevice, (row) => row.rowNumber);
  const staff = selectCandidates("staff", csvs.staff.records, staffKey, sameStaff, (row) => row.rowNumber);
  const rejected = [...stores.rejected, ...devices.rejected, ...staff.rejected];
  const conflicts = [...stores.conflicts, ...devices.conflicts, ...staff.conflicts];
  const addCsvRejections = (table: MasterTable, snapshot: CsvSnapshot<unknown>) => {
    for (const message of snapshot.rejected) rejected.push(issue(table, `row-${parsedRowNumber(message) || "unknown"}`, parsedRowNumber(message), message));
  };
  addCsvRejections("store", csvs.stores);
  addCsvRejections("device", csvs.devices);
  addCsvRejections("staff", csvs.staff);
  return { stores, devices, staff, rejected, conflicts };
}

function identical<T extends { sourceArtifactId: string | null }>(existing: T, same: boolean, artifactId: string, setArtifact: () => Promise<void>): Promise<void> {
  return same && existing.sourceArtifactId !== artifactId ? setArtifact() : Promise.resolve();
}

async function applyStoreRecords(records: StoreRecord[], artifactId: string, repository: MasterDataTransaction, report: MasterImportReport): Promise<void> {
  for (const record of records) {
    const existing = await repository.getStore(record.storeId);
    if (!existing) {
      await repository.insertStore(record, artifactId);
      report.records.store.inserted += 1;
    } else if (sameStore(record, existing)) {
      await identical(existing, true, artifactId, () => repository.setStoreSourceArtifact(record.storeId, artifactId));
      report.records.store.unchanged += 1;
    } else {
      report.conflicts.push(issue("store", record.storeId, record.rowNumber, "Existing store values differ from the CSV; the existing row was left unchanged."));
    }
  }
}

async function applyDeviceRecords(records: DeviceRecord[], artifactId: string, repository: MasterDataTransaction, report: MasterImportReport): Promise<void> {
  for (const record of records) {
    const key = deviceKey(record);
    const existing = await repository.getDevice(record.storeId, record.deviceId);
    if (!existing) {
      await repository.insertDevice(record, artifactId);
      report.records.device.inserted += 1;
    } else if (sameDevice(record, existing)) {
      await identical(existing, true, artifactId, () => repository.setDeviceSourceArtifact(record.storeId, record.deviceId, artifactId));
      report.records.device.unchanged += 1;
    } else {
      report.conflicts.push(issue("device", key, record.rowNumber, "Existing device values differ from the CSV; the existing row was left unchanged."));
    }
  }
}

async function applyStaffRecords(records: StaffRecord[], artifactId: string, repository: MasterDataTransaction, report: MasterImportReport): Promise<void> {
  for (const record of records) {
    const key = staffKey(record);
    const existing = await repository.getStaff(record.storeId, record.staffId);
    if (!existing) {
      await repository.insertStaff(record, artifactId);
      report.records.staff.inserted += 1;
    } else if (sameStaff(record, existing)) {
      await identical(existing, true, artifactId, () => repository.setStaffSourceArtifact(record.storeId, record.staffId, artifactId));
      report.records.staff.unchanged += 1;
    } else {
      report.conflicts.push(issue("staff", key, record.rowNumber, "Existing staff values differ from the CSV; the existing row was left unchanged."));
    }
  }
}

function countIssues(report: MasterImportReport): void {
  for (const entry of report.rejected) report.records[entry.table].rejected += 1;
  for (const entry of report.conflicts) report.records[entry.table].conflicts += 1;
}

export class MasterDataImportService {
  private readonly repository: MasterDataRepository;
  constructor(repository: MasterDataRepository) { this.repository = repository; }

  async importDirectory(directory: string): Promise<MasterImportReport> {
    const csvs = await readMasterCsvs(directory);
    const prepared = prepare(csvs);
    const report: MasterImportReport = {
      sourceArtifacts: { inserted: 0, unchanged: 0 },
      records: { store: emptyCounts(), device: emptyCounts(), staff: emptyCounts() },
      rejected: [...prepared.rejected], conflicts: [...prepared.conflicts],
    };

    await this.repository.withTransaction(async (transaction) => {
      const existingStoreIds = await transaction.listStoreIds();
      const validStoreIds = new Set([...existingStoreIds, ...prepared.stores.records.map((row) => row.storeId)]);
      const devices = prepared.devices.records.filter((record) => {
        if (validStoreIds.has(record.storeId)) return true;
        report.rejected.push(issue("device", deviceKey(record), record.rowNumber, `Store reference ${record.storeId} does not exist in the CSV or store table.`));
        return false;
      });
      const staff = prepared.staff.records.filter((record) => {
        if (validStoreIds.has(record.storeId)) return true;
        report.rejected.push(issue("staff", staffKey(record), record.rowNumber, `Store reference ${record.storeId} does not exist in the CSV or store table.`));
        return false;
      });

      const storesArtifact = await transaction.recordSourceArtifact(csvs.stores.source, "READ_SUCCESSFULLY", null);
      const devicesArtifact = await transaction.recordSourceArtifact(csvs.devices.source, "READ_SUCCESSFULLY", null);
      const staffArtifact = await transaction.recordSourceArtifact(csvs.staff.source, "READ_SUCCESSFULLY", null);
      report.sourceArtifacts.inserted = [storesArtifact, devicesArtifact, staffArtifact].filter((artifact) => artifact.inserted).length;
      report.sourceArtifacts.unchanged = 3 - report.sourceArtifacts.inserted;

      await applyStoreRecords(prepared.stores.records, storesArtifact.artifactId, transaction, report);
      await applyDeviceRecords(devices, devicesArtifact.artifactId, transaction, report);
      await applyStaffRecords(staff, staffArtifact.artifactId, transaction, report);
      for (const [table, artifact] of [["store", storesArtifact], ["device", devicesArtifact], ["staff", staffArtifact]] as const) {
        const details = [...report.rejected, ...report.conflicts].filter((entry) => entry.table === table).map((entry) => `Row ${entry.rowNumber}: ${entry.reason}`);
        await transaction.updateSourceArtifactOutcome(artifact.artifactId, details.length ? "NEEDS_REVIEW" : "READ_SUCCESSFULLY", details.length ? details.join(" ").slice(0, 1000) : null);
      }
    });
    countIssues(report);
    return report;
  }
}
