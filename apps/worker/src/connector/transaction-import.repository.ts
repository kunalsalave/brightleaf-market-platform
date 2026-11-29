import type { Pool, PoolClient } from "pg";
import type { ExistingTransactionOccurrence, TransactionIssueInput, TransactionReferenceData, TlogImportFile } from "./transaction-import.types.ts";
import type { ParsedTlogTransaction } from "./types.ts";

const transactionImportLockId = "72431099120260802";

export interface PreparedObservation {
  artifactId: string;
  businessDate: string;
  resolvedStoreId: string | null;
  resolvedDeviceId: string | null;
  resolvedStaffId: string | null;
  resolvedTenderAccounts: Array<string | null>;
  duplicateStatus: "FIRST_SEEN" | "IDENTICAL_REPLAY" | "CONFLICTING_PAYLOAD";
  transaction: ParsedTlogTransaction;
}

function occurrenceKey(artifactId: string, recordLocator: string): string {
  return `${artifactId}\u0000${recordLocator}`;
}

export interface TransactionImportUnitOfWork {
  loadReferences(): Promise<TransactionReferenceData>;
  recordArtifact(file: TlogImportFile, resolvedStoreId: string | null): Promise<{ artifactId: string; inserted: boolean }>;
  loadOccurrences(transactions: ParsedTlogTransaction[]): Promise<ExistingTransactionOccurrence[]>;
  markConflictingSequences(keys: Array<{ rawStoreId: string; sourceSeq: string }>): Promise<void>;
  insertObservations(rows: PreparedObservation[]): Promise<Map<string, string>>;
  insertChildren(rows: PreparedObservation[], observationIds: Map<string, string>): Promise<void>;
  insertIssues(issues: TransactionIssueInput[]): Promise<void>;
  updateArtifactOutcome(artifactId: string, status: string, message: string | null): Promise<void>;
}

export interface TransactionImportRepositoryPort {
  withTransaction<T>(operation: (transaction: TransactionImportUnitOfWork) => Promise<T>): Promise<T>;
}

export class TransactionImportSqlTransaction implements TransactionImportUnitOfWork {
  private readonly client: PoolClient;
  constructor(client: PoolClient) { this.client = client; }

  async loadReferences(): Promise<TransactionReferenceData> {
    const stores = await this.client.query<{ store_id: string }>("SELECT store_id FROM store");
    const devices = await this.client.query<{ store_id: string; device_id: string }>("SELECT store_id, device_id FROM device");
    const staff = await this.client.query<{ store_id: string; staff_id: string }>("SELECT store_id, staff_id FROM staff");
    const accounts = await this.client.query<{ account_id: string }>("SELECT account_id FROM business_account");
    return {
      stores: new Set(stores.rows.map((row) => row.store_id)),
      devices: new Set(devices.rows.map((row) => `${row.store_id}\u0000${row.device_id}`)),
      staff: new Set(staff.rows.map((row) => `${row.store_id}\u0000${row.staff_id}`)),
      accounts: new Set(accounts.rows.map((row) => row.account_id)),
    };
  }

  async recordArtifact(file: TlogImportFile, resolvedStoreId: string | null): Promise<{ artifactId: string; inserted: boolean }> {
    const inserted = await this.client.query<{ artifact_id: string }>(`
      INSERT INTO source_artifact
        (relative_path, file_name, category, format, schema_version, raw_store_id,
         resolved_store_id, business_date, batch_seq, sha256, byte_length, parse_status, parse_error)
      VALUES ($1,$2,'TLOG','XML',$3,$4,$5,$6::date,$7,$8,$9,$10,$11)
      ON CONFLICT (relative_path, sha256) DO NOTHING
      RETURNING artifact_id`, [
      file.relativePath,
      file.fileName,
      file.parsed.metadata.schemaVersion,
      file.parsed.metadata.rawStoreId,
      resolvedStoreId,
      file.parsed.metadata.businessDate,
      file.parsed.metadata.batchSequence,
      file.sha256,
      file.byteLength,
      file.parsed.status,
      file.parsed.message,
    ]);
    if (inserted.rows[0]) return { artifactId: inserted.rows[0].artifact_id, inserted: true };

    const existing = await this.client.query<{ artifact_id: string; category: string; format: string | null; file_name: string }>(
      "SELECT artifact_id, category, format, file_name FROM source_artifact WHERE relative_path=$1 AND sha256=$2",
      [file.relativePath, file.sha256],
    );
    const artifact = existing.rows[0];
    if (!artifact) throw new Error(`Could not find the existing source artifact for ${file.fileName}.`);
    if (artifact.category !== "TLOG" || artifact.format !== "XML" || artifact.file_name !== file.fileName) {
      throw new Error(`Existing source artifact metadata conflicts with ${file.fileName}.`);
    }
    return { artifactId: artifact.artifact_id, inserted: false };
  }

  async loadOccurrences(transactions: ParsedTlogTransaction[]): Promise<ExistingTransactionOccurrence[]> {
    if (!transactions.length) return [];
    const stores = transactions.map((row) => row.rawStoreId);
    const sequences = transactions.map((row) => row.sourceSeq);
    const result = await this.client.query<ExistingTransactionOccurrence>(`
      WITH requested AS (
        SELECT * FROM unnest($1::text[], $2::bigint[]) AS input(raw_store_id, source_seq)
      )
      SELECT observation.observation_id::text AS "observationId",
        observation.artifact_id::text AS "artifactId",
        observation.record_locator AS "recordLocator",
        observation.raw_store_id AS "rawStoreId",
        observation.source_seq::text AS "sourceSeq",
        encode(observation.payload_sha256, 'hex') AS "payloadSha256",
        observation.duplicate_status AS "duplicateStatus"
      FROM transaction_observation observation
      JOIN requested USING (raw_store_id, source_seq)`, [stores, sequences]);
    return result.rows;
  }

  async markConflictingSequences(keys: Array<{ rawStoreId: string; sourceSeq: string }>): Promise<void> {
    if (!keys.length) return;
    const stores = keys.map((key) => key.rawStoreId);
    const sequences = keys.map((key) => key.sourceSeq);
    await this.client.query(`
      WITH conflicts AS (
        SELECT * FROM unnest($1::text[], $2::bigint[]) AS input(raw_store_id, source_seq)
      )
      UPDATE transaction_observation observation
      SET duplicate_status='CONFLICTING_PAYLOAD'
      FROM conflicts
      WHERE observation.raw_store_id=conflicts.raw_store_id
        AND observation.source_seq=conflicts.source_seq
        AND observation.duplicate_status <> 'CONFLICTING_PAYLOAD'`, [stores, sequences]);
  }

  async insertObservations(rows: PreparedObservation[]): Promise<Map<string, string>> {
    if (!rows.length) return new Map();
    const input = rows.map(({ artifactId, businessDate, resolvedStoreId, resolvedDeviceId, resolvedStaffId, duplicateStatus, transaction }) => ({
      artifact_id: artifactId,
      record_locator: transaction.recordLocator,
      raw_store_id: transaction.rawStoreId,
      resolved_store_id: resolvedStoreId,
      source_seq: transaction.sourceSeq,
      event_type: transaction.eventType,
      event_status: transaction.eventStatus,
      business_date: businessDate,
      raw_device_id: transaction.rawDeviceId,
      resolved_device_id: resolvedDeviceId,
      raw_staff_id: transaction.rawStaffId,
      resolved_staff_id: resolvedStaffId,
      shift_no: transaction.shiftNo,
      started_at_local: transaction.startedAtLocal,
      ended_at_local: transaction.endedAtLocal,
      original_source_seq: transaction.originalSourceSeq,
      net_amount: transaction.netAmount,
      tax_amount: transaction.taxAmount,
      gift_card_load_amount: transaction.giftCardLoadAmount,
      total_amount: transaction.totalAmount,
      duplicate_status: duplicateStatus,
      payload_sha256: transaction.payloadSha256.toString("hex"),
      source_payload: transaction.sourcePayload,
    }));
    const inserted = await this.client.query<{ artifactId: string; recordLocator: string; observationId: string }>(`
      INSERT INTO transaction_observation
        (artifact_id, record_locator, raw_store_id, resolved_store_id, source_seq, event_type, event_status,
         business_date, raw_device_id, resolved_device_id, raw_staff_id, resolved_staff_id, shift_no,
         started_at_local, ended_at_local, original_source_seq, net_amount, tax_amount,
         gift_card_load_amount, total_amount, duplicate_status, payload_sha256, source_payload)
      SELECT input.artifact_id::bigint, input.record_locator, input.raw_store_id, input.resolved_store_id,
        input.source_seq::bigint, input.event_type, input.event_status, input.business_date::date,
        input.raw_device_id, input.resolved_device_id, input.raw_staff_id, input.resolved_staff_id,
        input.shift_no, input.started_at_local::timestamp, input.ended_at_local::timestamp,
        input.original_source_seq::bigint, input.net_amount::numeric, input.tax_amount::numeric,
        input.gift_card_load_amount::numeric, input.total_amount::numeric, input.duplicate_status,
        decode(input.payload_sha256, 'hex'), input.source_payload
      FROM jsonb_to_recordset($1::jsonb) AS input(
        artifact_id text, record_locator text, raw_store_id text, resolved_store_id text, source_seq text,
        event_type text, event_status text, business_date text, raw_device_id text, resolved_device_id text,
        raw_staff_id text, resolved_staff_id text, shift_no text, started_at_local text, ended_at_local text,
        original_source_seq text, net_amount text, tax_amount text, gift_card_load_amount text, total_amount text,
        duplicate_status text, payload_sha256 text, source_payload jsonb
      )
      RETURNING artifact_id::text AS "artifactId", record_locator AS "recordLocator", observation_id::text AS "observationId"`, [JSON.stringify(input)]);
    const ids = new Map<string, string>();
    for (const row of inserted.rows) ids.set(occurrenceKey(row.artifactId, row.recordLocator), row.observationId);
    return ids;
  }

  async insertChildren(rows: PreparedObservation[], observationIds: Map<string, string>): Promise<void> {
    const lines: Array<Record<string, unknown>> = [];
    const taxes: Array<Record<string, unknown>> = [];
    const tenders: Array<Record<string, unknown>> = [];
    const loads: Array<Record<string, unknown>> = [];
    const drops: Array<Record<string, unknown>> = [];
    for (const row of rows) {
      const observationId = observationIds.get(occurrenceKey(row.artifactId, row.transaction.recordLocator));
      if (!observationId) throw new Error(`No persisted transaction observation for ${row.transaction.recordLocator}.`);
      for (const line of row.transaction.lines) lines.push({
        observation_id: observationId,
        line_no: line.lineNo,
        item_code: line.itemCode,
        variant: line.variant,
        description: line.description,
        department_code: line.departmentCode,
        quantity: line.quantity,
        unit_price: line.unitPrice,
        line_amount: line.lineAmount,
        tax_group_code: line.taxGroupCode,
        line_status: line.lineStatus,
        source_payload: line.sourcePayload,
      });
      for (const tax of row.transaction.taxes) taxes.push({
        observation_id: observationId,
        tax_group_code: tax.taxGroupCode,
        taxable_amount: tax.taxableAmount,
        tax_amount: tax.taxAmount,
        source_payload: tax.sourcePayload,
      });
      row.transaction.tenders.forEach((tender, index) => tenders.push({
        observation_id: observationId,
        tender_no: tender.tenderNo,
        tender_type: tender.tenderType,
        amount: tender.amount,
        raw_account_id: tender.rawAccountId,
        resolved_account_id: row.resolvedTenderAccounts[index] ?? null,
        source_payload: tender.sourcePayload,
      }));
      for (const load of row.transaction.giftCardLoads) loads.push({
        observation_id: observationId,
        load_no: load.loadNo,
        action: load.action,
        card_last4: load.cardLast4,
        amount: load.amount,
        source_payload: load.sourcePayload,
      });
      if (row.transaction.cashDrop) drops.push({
        observation_id: observationId,
        amount: row.transaction.cashDrop.amount,
        status: row.transaction.cashDrop.status,
        envelope: row.transaction.cashDrop.envelope,
        source_payload: row.transaction.cashDrop.sourcePayload,
      });
    }
    if (lines.length) await this.client.query(`
      INSERT INTO transaction_line
        (observation_id,line_no,item_code,variant,description,department_code,quantity,unit_price,line_amount,tax_group_code,line_status,source_payload)
      SELECT input.observation_id::bigint,input.line_no,input.item_code,input.variant,input.description,input.department_code,
        input.quantity::numeric,input.unit_price::numeric,input.line_amount::numeric,input.tax_group_code,input.line_status,input.source_payload
      FROM jsonb_to_recordset($1::jsonb) AS input(observation_id text,line_no integer,item_code text,variant text,description text,
        department_code text,quantity text,unit_price text,line_amount text,tax_group_code text,line_status text,source_payload jsonb)`, [JSON.stringify(lines)]);
    if (taxes.length) await this.client.query(`
      INSERT INTO transaction_tax (observation_id,tax_group_code,taxable_amount,tax_amount,source_payload)
      SELECT input.observation_id::bigint,input.tax_group_code,input.taxable_amount::numeric,input.tax_amount::numeric,input.source_payload
      FROM jsonb_to_recordset($1::jsonb) AS input(observation_id text,tax_group_code text,taxable_amount text,tax_amount text,source_payload jsonb)`, [JSON.stringify(taxes)]);
    if (tenders.length) await this.client.query(`
      INSERT INTO transaction_tender (observation_id,tender_no,tender_type,amount,raw_account_id,resolved_account_id,source_payload)
      SELECT input.observation_id::bigint,input.tender_no,input.tender_type,input.amount::numeric,input.raw_account_id,
        input.resolved_account_id,input.source_payload
      FROM jsonb_to_recordset($1::jsonb) AS input(observation_id text,tender_no smallint,tender_type text,amount text,
        raw_account_id text,resolved_account_id text,source_payload jsonb)`, [JSON.stringify(tenders)]);
    if (loads.length) await this.client.query(`
      INSERT INTO gift_card_load (observation_id,load_no,action,card_last4,amount,source_payload)
      SELECT input.observation_id::bigint,input.load_no,input.action,input.card_last4,input.amount::numeric,input.source_payload
      FROM jsonb_to_recordset($1::jsonb) AS input(observation_id text,load_no smallint,action text,card_last4 text,amount text,source_payload jsonb)`, [JSON.stringify(loads)]);
    if (drops.length) await this.client.query(`
      INSERT INTO cash_drop_detail (observation_id,amount,drop_status,envelope,source_payload)
      SELECT input.observation_id::bigint,input.amount::numeric,input.status,input.envelope,input.source_payload
      FROM jsonb_to_recordset($1::jsonb) AS input(observation_id text,amount text,status text,envelope text,source_payload jsonb)`, [JSON.stringify(drops)]);
  }

  async insertIssues(issues: TransactionIssueInput[]): Promise<void> {
    if (!issues.length) return;
    const input = issues.map((issue) => ({
      artifact_id: issue.artifactId,
      record_locator: issue.recordLocator,
      issue_type: issue.issueType,
      raw_store_id: issue.rawStoreId,
      raw_source_seq: issue.rawSourceSeq,
      reason: issue.reason,
      payload_sha256: issue.payloadSha256.toString("hex"),
      source_payload: issue.sourcePayload,
    }));
    await this.client.query(`
      INSERT INTO transaction_import_issue
        (artifact_id,record_locator,issue_type,raw_store_id,raw_source_seq,reason,payload_sha256,source_payload)
      SELECT input.artifact_id::bigint,input.record_locator,input.issue_type,input.raw_store_id,input.raw_source_seq,
        input.reason,decode(input.payload_sha256,'hex'),input.source_payload
      FROM jsonb_to_recordset($1::jsonb) AS input(artifact_id text,record_locator text,issue_type text,raw_store_id text,
        raw_source_seq text,reason text,payload_sha256 text,source_payload jsonb)
      ON CONFLICT (artifact_id,record_locator,issue_type) DO NOTHING`, [JSON.stringify(input)]);
  }

  async updateArtifactOutcome(artifactId: string, status: string, message: string | null): Promise<void> {
    await this.client.query("UPDATE source_artifact SET parse_status=$2, parse_error=$3 WHERE artifact_id=$1", [artifactId, status, message]);
  }
}

export class TransactionImportRepository implements TransactionImportRepositoryPort {
  private readonly pool: Pick<Pool, "connect">;
  constructor(pool: Pick<Pool, "connect">) { this.pool = pool; }

  async withTransaction<T>(operation: (transaction: TransactionImportUnitOfWork) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [transactionImportLockId]);
      const result = await operation(new TransactionImportSqlTransaction(client));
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
