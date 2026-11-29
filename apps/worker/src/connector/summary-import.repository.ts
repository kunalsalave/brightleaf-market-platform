import type { Pool, PoolClient } from "pg";
import type { ParsedSummary } from "./types.ts";
import type { ExistingSummaryOccurrence, SummaryImportFile, SummaryImportUnitOfWork, SummaryReferenceData } from "./summary-import.types.ts";

const summaryImportLockId = "72431099120261127";

export class SummaryImportSqlTransaction implements SummaryImportUnitOfWork {
  private readonly client: PoolClient;
  constructor(client: PoolClient) { this.client = client; }

  async loadReferences(): Promise<SummaryReferenceData> {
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

  async recordArtifact(file: SummaryImportFile, resolvedStoreId: string | null): Promise<{ artifactId: string; inserted: boolean }> {
    const parsed = file.parsed;
    const inserted = await this.client.query<{ artifact_id: string }>(`
      INSERT INTO source_artifact
        (relative_path,file_name,category,format,schema_version,raw_store_id,resolved_store_id,business_date,batch_seq,
         sha256,byte_length,parse_status,parse_error)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,NULL,$9,$10,$11,$12)
      ON CONFLICT (relative_path,sha256) DO NOTHING
      RETURNING artifact_id`, [
      file.relativePath, file.fileName, parsed.metadata.category, parsed.metadata.format,
      parsed.metadata.schemaVersion, parsed.metadata.rawStoreId, resolvedStoreId,
      parsed.metadata.businessDate, file.sha256, file.byteLength, parsed.status, parsed.message,
    ]);
    if (inserted.rows[0]) return { artifactId: inserted.rows[0].artifact_id, inserted: true };
    const existing = await this.client.query<{ artifact_id: string; category: string; format: string | null; file_name: string; schema_version: string | null; raw_store_id: string | null; business_date: string | null; byte_length: string | null }>(
      "SELECT artifact_id,category,format,file_name,schema_version,raw_store_id,business_date::text,byte_length::text FROM source_artifact WHERE relative_path=$1 AND sha256=$2",
      [file.relativePath, file.sha256],
    );
    const artifact = existing.rows[0];
    if (!artifact) throw new Error(`Could not locate existing source artifact for ${file.fileName}.`);
    if (artifact.category !== parsed.metadata.category || artifact.format !== parsed.metadata.format || artifact.file_name !== file.fileName
      || artifact.schema_version !== parsed.metadata.schemaVersion || artifact.raw_store_id !== parsed.metadata.rawStoreId
      || artifact.business_date !== parsed.metadata.businessDate || Number(artifact.byte_length) !== file.byteLength) {
      throw new Error(`Existing source artifact metadata conflicts with ${file.fileName}.`);
    }
    return { artifactId: artifact.artifact_id, inserted: false };
  }

  async findExistingArtifactSummary(artifactId: string, category: "SHIFT" | "EOD"): Promise<boolean> {
    const table = category === "SHIFT" ? "shift_report_observation" : "eod_report_observation";
    const result = await this.client.query(`SELECT 1 FROM ${table} WHERE artifact_id=$1::bigint`, [artifactId]);
    return result.rowCount !== 0;
  }

  async findLogicalSummaries(summary: ParsedSummary): Promise<ExistingSummaryOccurrence[]> {
    const table = summary.category === "SHIFT" ? "shift_report_observation" : "eod_report_observation";
    const values: unknown[] = [summary.rawStoreId, summary.businessDate];
    const logicalShiftClause = summary.category === "SHIFT" ? " AND shift_no=$3" : "";
    if (summary.category === "SHIFT") values.push(summary.shiftNo);
    const result = await this.client.query<ExistingSummaryOccurrence>(`
      SELECT artifact_id::text AS "artifactId",encode(payload_sha256,'hex') AS "payloadSha256",observation_state AS "observationState"
      FROM ${table} WHERE raw_store_id=$1 AND business_date=$2::date${logicalShiftClause} FOR UPDATE`, values);
    return result.rows;
  }

  async markConflictingSummaries(summary: ParsedSummary): Promise<void> {
    const table = summary.category === "SHIFT" ? "shift_report_observation" : "eod_report_observation";
    const values: unknown[] = [summary.rawStoreId, summary.businessDate];
    const logicalShiftClause = summary.category === "SHIFT" ? " AND shift_no=$3" : "";
    if (summary.category === "SHIFT") values.push(summary.shiftNo);
    await this.client.query(`UPDATE ${table} SET observation_state='CONFLICTING_PAYLOAD'
      WHERE raw_store_id=$1 AND business_date=$2::date${logicalShiftClause}`, values);
    await this.client.query(`UPDATE source_artifact a SET parse_status='NEEDS_REVIEW',
      parse_error=CASE WHEN a.parse_error IS NULL OR a.parse_error='' THEN $1
        WHEN position($1 in a.parse_error)>0 THEN a.parse_error ELSE left(a.parse_error || ' ' || $1,1000) END
      FROM ${table} s WHERE s.artifact_id=a.artifact_id AND s.raw_store_id=$2 AND s.business_date=$3::date${summary.category === "SHIFT" ? " AND s.shift_no=$4" : ""}`,
    summary.category === "SHIFT"
      ? [`Conflicting SHIFT summaries exist for ${summary.rawStoreId} on ${summary.businessDate} shift ${summary.shiftNo}.`, summary.rawStoreId, summary.businessDate, summary.shiftNo]
      : [`Conflicting EOD summaries exist for ${summary.rawStoreId} on ${summary.businessDate}.`, summary.rawStoreId, summary.businessDate]);
  }

  async markArtifactForReview(artifactId: string, reason: string): Promise<void> {
    await this.client.query(`UPDATE source_artifact SET parse_status='NEEDS_REVIEW',
      parse_error=CASE WHEN parse_error IS NULL OR parse_error='' THEN $2
        WHEN position($2 in parse_error)>0 THEN parse_error ELSE left(parse_error || ' ' || $2,1000) END
      WHERE artifact_id=$1::bigint`, [artifactId, reason]);
  }

  async insertSummary(
    artifactId: string,
    file: SummaryImportFile,
    summary: ParsedSummary,
    observationState: ExistingSummaryOccurrence["observationState"],
    references: SummaryReferenceData,
  ): Promise<void> {
    const resolvedStore = references.stores.has(summary.rawStoreId) ? summary.rawStoreId : null;
    const resolvedDevice = resolvedStore && summary.rawDeviceId && references.devices.has(`${summary.rawStoreId}\u0000${summary.rawDeviceId}`) ? summary.rawDeviceId : null;
    const resolvedStaff = resolvedStore && summary.rawStaffId && references.staff.has(`${summary.rawStoreId}\u0000${summary.rawStaffId}`) ? summary.rawStaffId : null;
    const e = summary.exceptionValues;
    if (summary.category === "SHIFT") {
      const parent = await this.client.query<{ shift_report_id: string }>(`
        INSERT INTO shift_report_observation
          (artifact_id,raw_store_id,resolved_store_id,raw_device_id,resolved_device_id,raw_staff_id,resolved_staff_id,
           business_date,shift_no,closed_at_source,closed_at_local,closed_at_tz,opening_float,counted_cash,
           gift_card_load_count,gift_card_load_amount,cash_drop_count,cash_drop_amount,cash_drop_cancelled_count,
           exception_line_voids,exception_line_void_amount,exception_cancelled_transactions,exception_cancelled_amount,
           exception_refunds,exception_refund_amount,exception_no_sales,account_charges_present,observation_state,payload_sha256,source_payload)
        VALUES ($1::bigint,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11::timestamp,$12::timestamptz,$13::numeric,$14::numeric,
           $15::bigint,$16::numeric,$17::bigint,$18::numeric,$19::bigint,$20::bigint,$21::numeric,$22::bigint,$23::numeric,
           $24::bigint,$25::numeric,$26::bigint,$27,$28,decode($29,'hex'),$30::jsonb) RETURNING shift_report_id`, [
        artifactId, summary.rawStoreId, resolvedStore, summary.rawDeviceId, resolvedDevice, summary.rawStaffId, resolvedStaff,
        summary.businessDate, summary.shiftNo, summary.closedAtSource, summary.closedAtLocal, summary.closedAtWithOffset,
        summary.openingFloat, summary.countedCash, summary.giftCardLoadCount, summary.giftCardLoadAmount,
        summary.cashDropCount, summary.cashDropAmount, summary.cashDropCancelledCount,
        e.lineVoids, e.lineVoidAmount, e.cancelledTransactions, e.cancelledAmount, e.refunds, e.refundAmount, e.noSales,
        summary.accountChargesPresent, observationState, file.sha256.toString("hex"), summary.sourcePayload,
      ]);
      const id = parent.rows[0]!.shift_report_id;
      for (const payment of summary.paymentTotals) await this.client.query(`INSERT INTO shift_tender_total
        (shift_report_id,payment_no,tender_type,tender_count,amount,source_payload) VALUES ($1::bigint,$2,$3,$4::bigint,$5::numeric,$6::jsonb)`,
      [id, payment.ordinal, payment.method, payment.count, payment.amount, payment.sourcePayload]);
      for (const charge of summary.accountCharges) await this.client.query(`INSERT INTO shift_account_charge
        (shift_report_id,charge_no,raw_account_id,resolved_account_id,source_sequence,amount,source_payload)
        VALUES ($1::bigint,$2,$3,$4,$5::bigint,$6::numeric,$7::jsonb)`,
      [id, charge.ordinal, charge.accountId, references.accounts.has(charge.accountId) ? charge.accountId : null, charge.sequenceNo, charge.amount, charge.sourcePayload]);
    } else {
      const parent = await this.client.query<{ eod_report_id: string }>(`
        INSERT INTO eod_report_observation
          (artifact_id,raw_store_id,resolved_store_id,raw_device_id,business_date,closed_at_source,closed_at_local,closed_at_tz,
           transaction_count,net_sales,tax_total,gift_card_load_total,grand_total,gift_card_load_count,gift_card_load_amount,
           cash_drop_count,cash_drop_amount,cash_drop_cancelled_count,exception_line_voids,exception_line_void_amount,
           exception_cancelled_transactions,exception_cancelled_amount,exception_refunds,exception_refund_amount,exception_no_sales,
           account_charges_present,observation_state,payload_sha256,source_payload)
        VALUES ($1::bigint,$2,$3,$4,$5::date,$6,$7::timestamp,$8::timestamptz,$9::bigint,$10::numeric,$11::numeric,
          $12::numeric,$13::numeric,$14::bigint,$15::numeric,$16::bigint,$17::numeric,$18::bigint,$19::bigint,$20::numeric,
          $21::bigint,$22::numeric,$23::bigint,$24::numeric,$25::bigint,$26,$27,decode($28,'hex'),$29::jsonb)
        RETURNING eod_report_id`, [
        artifactId, summary.rawStoreId, resolvedStore, summary.rawDeviceId, summary.businessDate,
        summary.closedAtSource, summary.closedAtLocal, summary.closedAtWithOffset,
        summary.transactionCount, summary.netSales, summary.taxTotal, summary.giftCardLoadTotal, summary.grandTotal,
        summary.giftCardLoadCount, summary.giftCardLoadAmount, summary.cashDropCount, summary.cashDropAmount,
        summary.cashDropCancelledCount, e.lineVoids, e.lineVoidAmount, e.cancelledTransactions, e.cancelledAmount,
        e.refunds, e.refundAmount, e.noSales, summary.accountChargesPresent, observationState,
        file.sha256.toString("hex"), summary.sourcePayload,
      ]);
      const id = parent.rows[0]!.eod_report_id;
      for (const department of summary.departments) await this.client.query(`INSERT INTO eod_department_total
        (eod_report_id,department_no,department_code,department_name,quantity,amount,source_payload)
        VALUES ($1::bigint,$2,$3,$4,$5::numeric,$6::numeric,$7::jsonb)`,
      [id, department.ordinal, department.code, department.name, department.quantity, department.amount, department.sourcePayload]);
      for (const tax of summary.taxes) await this.client.query(`INSERT INTO eod_tax_total
        (eod_report_id,tax_no,tax_group_code,taxable_amount,tax_amount,source_payload)
        VALUES ($1::bigint,$2,$3,$4::numeric,$5::numeric,$6::jsonb)`,
      [id, tax.ordinal, tax.code, tax.taxableAmount, tax.amount, tax.sourcePayload]);
      for (const payment of summary.paymentTotals) await this.client.query(`INSERT INTO eod_tender_total
        (eod_report_id,payment_no,tender_type,tender_count,amount,source_payload) VALUES ($1::bigint,$2,$3,$4::bigint,$5::numeric,$6::jsonb)`,
      [id, payment.ordinal, payment.method, payment.count, payment.amount, payment.sourcePayload]);
      for (const charge of summary.accountCharges) await this.client.query(`INSERT INTO eod_account_charge
        (eod_report_id,charge_no,raw_account_id,resolved_account_id,source_sequence,amount,source_payload)
        VALUES ($1::bigint,$2,$3,$4,$5::bigint,$6::numeric,$7::jsonb)`,
      [id, charge.ordinal, charge.accountId, references.accounts.has(charge.accountId) ? charge.accountId : null, charge.sequenceNo, charge.amount, charge.sourcePayload]);
    }
  }
}

export class SummaryImportRepository {
  private readonly pool: Pick<Pool, "connect">;
  constructor(pool: Pick<Pool, "connect">) { this.pool = pool; }

  async withTransaction<T>(operation: (transaction: SummaryImportUnitOfWork) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [summaryImportLockId]);
      const result = await operation(new SummaryImportSqlTransaction(client));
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
