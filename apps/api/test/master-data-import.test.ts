import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MasterDataImportRepository } from "../src/modules/connector/master-data-import.repository.ts";
import { MasterDataImportService } from "../src/modules/connector/master-data-import.service.ts";
import type { DeviceRecord, MasterDataRepository, MasterDataTransaction, MasterSourceArtifact, StaffRecord, StoreRecord } from "../src/modules/connector/master-data-import.types.ts";

const sourceDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../../../data/source/master");
type StoredStore = Omit<StoreRecord, "rowNumber"> & { sourceArtifactId: string | null };
type StoredDevice = Omit<DeviceRecord, "rowNumber"> & { sourceArtifactId: string | null };
type StoredStaff = Omit<StaffRecord, "rowNumber"> & { sourceArtifactId: string | null };

class MemoryMasterRepository implements MasterDataRepository {
  stores = new Map<string, StoredStore>();
  devices = new Map<string, StoredDevice>();
  staff = new Map<string, StoredStaff>();
  artifacts = new Map<string, { artifactId: string; source: MasterSourceArtifact; parseStatus: string; parseError: string | null }>();
  failOnDeviceInsert = false;
  committedTransactions = 0;

  async withTransaction<T>(operation: (transaction: MasterDataTransaction) => Promise<T>): Promise<T> {
    const stores = new Map(this.stores);
    const devices = new Map(this.devices);
    const staff = new Map(this.staff);
    const artifacts = new Map(this.artifacts);
    let nextArtifactId = artifacts.size;
    const transaction: MasterDataTransaction = {
      listStoreIds: async () => new Set(stores.keys()),
      recordSourceArtifact: async (source, parseStatus, parseError) => {
        const key = `${source.relativePath}:${source.sha256.toString("hex")}`;
        const existing = artifacts.get(key);
        if (existing) return { artifactId: existing.artifactId, inserted: false };
        const artifactId = String(++nextArtifactId);
        artifacts.set(key, { artifactId, source, parseStatus, parseError });
        return { artifactId, inserted: true };
      },
      updateSourceArtifactOutcome: async (artifactId, parseStatus, parseError) => {
        for (const [key, artifact] of artifacts) if (artifact.artifactId === artifactId) artifacts.set(key, { ...artifact, parseStatus, parseError });
      },
      getStore: async (storeId) => stores.get(storeId) ?? null,
      insertStore: async (record, sourceArtifactId) => { stores.set(record.storeId, { storeId: record.storeId, name: record.name, address: record.address, city: record.city, state: record.state, timezoneName: record.timezoneName, sourceArtifactId }); },
      setStoreSourceArtifact: async (storeId, sourceArtifactId) => { const row = stores.get(storeId); if (row) stores.set(storeId, { ...row, sourceArtifactId }); },
      getDevice: async (storeId, deviceId) => devices.get(`${storeId}/${deviceId}`) ?? null,
      insertDevice: async (record, sourceArtifactId) => {
        if (this.failOnDeviceInsert) throw new Error("simulated database failure");
        devices.set(`${record.storeId}/${record.deviceId}`, { storeId: record.storeId, deviceId: record.deviceId, deviceType: record.deviceType, displayName: record.displayName, sourceArtifactId });
      },
      setDeviceSourceArtifact: async (storeId, deviceId, sourceArtifactId) => { const key = `${storeId}/${deviceId}`; const row = devices.get(key); if (row) devices.set(key, { ...row, sourceArtifactId }); },
      getStaff: async (storeId, staffId) => staff.get(`${storeId}/${staffId}`) ?? null,
      insertStaff: async (record, sourceArtifactId) => { staff.set(`${record.storeId}/${record.staffId}`, { storeId: record.storeId, staffId: record.staffId, displayName: record.displayName, role: record.role, sourceArtifactId }); },
      setStaffSourceArtifact: async (storeId, staffId, sourceArtifactId) => { const key = `${storeId}/${staffId}`; const row = staff.get(key); if (row) staff.set(key, { ...row, sourceArtifactId }); },
    };
    const result = await operation(transaction);
    this.stores = stores;
    this.devices = devices;
    this.staff = staff;
    this.artifacts = artifacts;
    this.committedTransactions += 1;
    return result;
  }
}

async function withMasterDirectory(run: (directory: string, repository: MemoryMasterRepository) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "brightleaf-master-test-"));
  const repository = new MemoryMasterRepository();
  try {
    await Promise.all(["stores.csv", "devices.csv", "staff.csv"].map((fileName) => copyFile(join(sourceDirectory, fileName), join(directory, fileName))));
    await run(directory, repository);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function appendCsv(directory: string, fileName: string, row: string): Promise<void> {
  const path = join(directory, fileName);
  const current = await readFile(path, "utf8");
  const completeRows = current.replace(/(?:\r?\n)+$/, "");
  await writeFile(path, `${completeRows}\r\n${row}\r\n`);
}

test("imports all three actual master CSV files with the documented row counts", async () => {
  await withMasterDirectory(async (directory, repository) => {
    const report = await new MasterDataImportService(repository).importDirectory(directory);
    assert.deepEqual(report.records.store, { inserted: 2, unchanged: 0, rejected: 0, conflicts: 0 });
    assert.deepEqual(report.records.device, { inserted: 6, unchanged: 0, rejected: 0, conflicts: 0 });
    assert.deepEqual(report.records.staff, { inserted: 6, unchanged: 0, rejected: 0, conflicts: 0 });
    assert.deepEqual(report.sourceArtifacts, { inserted: 3, unchanged: 0 });
    assert.deepEqual([...repository.artifacts.values()].map((artifact) => artifact.source.fileName).sort(), ["devices.csv", "staff.csv", "stores.csv"]);
    assert.equal(repository.devices.get("BL01/R1")?.deviceType, "COUNTER");
    assert.equal(repository.staff.get("BL02/302")?.displayName, "Grace Owusu");
  });
});

test("repeated import is idempotent using source path and digest plus table natural keys", async () => {
  await withMasterDirectory(async (directory, repository) => {
    const importer = new MasterDataImportService(repository);
    await importer.importDirectory(directory);
    const second = await importer.importDirectory(directory);
    assert.deepEqual(second.records.store, { inserted: 0, unchanged: 2, rejected: 0, conflicts: 0 });
    assert.deepEqual(second.records.device, { inserted: 0, unchanged: 6, rejected: 0, conflicts: 0 });
    assert.deepEqual(second.records.staff, { inserted: 0, unchanged: 6, rejected: 0, conflicts: 0 });
    assert.deepEqual(second.sourceArtifacts, { inserted: 0, unchanged: 3 });
  });
});

test("reports missing required values and unknown store references as rejected rows", async () => {
  await withMasterDirectory(async (directory, repository) => {
    await appendCsv(directory, "devices.csv", "BL01,,COUNTER,No ID");
    await appendCsv(directory, "devices.csv", "BL99,X1,COUNTER,Unknown store");
    const report = await new MasterDataImportService(repository).importDirectory(directory);
    assert.equal(report.records.device.inserted, 6, JSON.stringify(report));
    assert.equal(report.records.device.rejected, 2, JSON.stringify(report));
    assert.ok(report.rejected.some((entry) => entry.reason.includes("device_id is required")));
    assert.ok(report.rejected.some((entry) => entry.reason.includes("Store reference BL99")));
  });
});

test("rejects values outside the existing device type constraint", async () => {
  await withMasterDirectory(async (directory, repository) => {
    await appendCsv(directory, "devices.csv", "BL01,R9,REGISTER,Unrecognized device");
    const report = await new MasterDataImportService(repository).importDirectory(directory);
    assert.equal(report.records.device.inserted, 6);
    assert.equal(report.records.device.rejected, 1);
    assert.ok(report.rejected.some((entry) => entry.reason.includes("device_type must match a value allowed by the existing device constraint")));
    assert.equal(repository.devices.has("BL01/R9"), false);
  });
});

test("rejects duplicate source keys and reports conflicting duplicate rows separately", async () => {
  await withMasterDirectory(async (directory, repository) => {
    await appendCsv(directory, "devices.csv", "BL01,R1,COUNTER,Front Counter 1");
    await appendCsv(directory, "devices.csv", "BL01,R9,COUNTER,Register 9");
    await appendCsv(directory, "devices.csv", "BL01,R9,SELF_CHECKOUT,Kiosk 9");
    const report = await new MasterDataImportService(repository).importDirectory(directory);
    assert.equal(report.records.device.inserted, 6, JSON.stringify(report));
    assert.equal(report.records.device.rejected, 1);
    assert.equal(report.records.device.conflicts, 2, JSON.stringify(report));
    assert.equal(repository.devices.has("BL01/R9"), false);
  });
});

test("does not overwrite conflicting existing table values", async () => {
  await withMasterDirectory(async (directory, repository) => {
    repository.stores.set("BL01", { storeId: "BL01", name: "Existing Riverside", address: "Old address", city: "Lakeport", state: "OR", timezoneName: "America/Los_Angeles", sourceArtifactId: "prior" });
    const report = await new MasterDataImportService(repository).importDirectory(directory);
    assert.equal(report.records.store.conflicts, 1);
    assert.equal(repository.stores.get("BL01")?.name, "Existing Riverside");
    assert.equal(repository.stores.has("BL02"), true);
  });
});

test("a database failure rolls back artifact and master-row changes as one transaction", async () => {
  await withMasterDirectory(async (directory, repository) => {
    repository.failOnDeviceInsert = true;
    await assert.rejects(() => new MasterDataImportService(repository).importDirectory(directory), /simulated database failure/);
    assert.equal(repository.stores.size, 0);
    assert.equal(repository.devices.size, 0);
    assert.equal(repository.staff.size, 0);
    assert.equal(repository.artifacts.size, 0);
    assert.equal(repository.committedTransactions, 0);
  });
});

test("SQL repository rolls back and releases its client when an import fails", async () => {
  const statements: string[] = [];
  let released = false;
  const client = {
    query: async (sql: string) => { statements.push(sql); return { rows: [], rowCount: 0 }; },
    release: () => { released = true; },
  };
  const repository = new MasterDataImportRepository({ connect: async () => client } as never);
  await assert.rejects(() => repository.withTransaction(async () => { throw new Error("simulated write failure"); }), /simulated write failure/);
  assert.deepEqual(statements, ["BEGIN", "ROLLBACK"]);
  assert.equal(released, true);
});

test("stops on a schema/header mismatch before opening a transaction", async () => {
  await withMasterDirectory(async (directory, repository) => {
    await writeFile(join(directory, "stores.csv"), "store_id,name,address,city,state,timezone\nBL01,Riverside,,,,\n");
    await assert.rejects(() => new MasterDataImportService(repository).importDirectory(directory), /headers do not match/);
    assert.equal(repository.committedTransactions, 0);
    assert.equal(repository.artifacts.size, 0);
  });
});
