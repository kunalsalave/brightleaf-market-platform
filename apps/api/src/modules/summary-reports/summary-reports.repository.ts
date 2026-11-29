import type { Pool } from "pg";

export interface SummaryReportFilter {
  storeId?: string;
  businessDate?: string;
  limit: number;
  offset: number;
}

export class SummaryReportsRepository {
  private readonly pool: Pick<Pool, "query">;
  constructor(pool: Pick<Pool, "query">) { this.pool = pool; }

  private where(filter: SummaryReportFilter, alias: string, values: unknown[]): string {
    const clauses: string[] = [];
    if (filter.storeId) { values.push(filter.storeId); clauses.push(`COALESCE(${alias}.resolved_store_id,${alias}.raw_store_id)=$${values.length}`); }
    if (filter.businessDate) { values.push(filter.businessDate); clauses.push(`${alias}.business_date=$${values.length}::date`); }
    return clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  }

  async listShifts(filter: SummaryReportFilter) {
    const values: unknown[] = [];
    const where = this.where(filter, "r", values);
    const count = await this.pool.query<{ total: string }>(`SELECT count(*)::text total FROM shift_report_observation r ${where}`, values);
    const limit = values.length + 1; const offset = values.length + 2;
    const rows = await this.pool.query(`SELECT r.shift_report_id::text AS "reportId",r.raw_store_id AS "storeId",
      COALESCE(s.name,r.raw_store_id) AS "storeName",r.business_date::text AS "businessDate",r.shift_no AS "shiftNo",
      r.closed_at_source AS "closedAt",r.opening_float::text AS "openingFloat",r.counted_cash::text AS "countedCash",
      r.cash_drop_count::text AS "cashDropCount",r.cash_drop_amount::text AS "cashDropAmount",r.observation_state AS "observationState",
      a.artifact_id::text AS "artifactId",a.file_name AS "fileName",encode(r.payload_sha256,'hex') AS "sourceSha256"
      FROM shift_report_observation r LEFT JOIN store s ON s.store_id=r.resolved_store_id JOIN source_artifact a USING(artifact_id)
      ${where} ORDER BY r.business_date DESC,r.shift_no,r.shift_report_id DESC LIMIT $${limit} OFFSET $${offset}`,
    [...values, filter.limit, filter.offset]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  async findShift(reportId: string) {
    const result = await this.pool.query(`SELECT r.shift_report_id::text AS "reportId",r.artifact_id::text AS "artifactId",
      r.raw_store_id AS "storeId",r.resolved_store_id AS "resolvedStoreId",COALESCE(s.name,r.raw_store_id) AS "storeName",
      r.raw_device_id AS "deviceId",r.resolved_device_id AS "resolvedDeviceId",r.raw_staff_id AS "staffId",r.resolved_staff_id AS "resolvedStaffId",
      r.business_date::text AS "businessDate",r.shift_no AS "shiftNo",r.closed_at_source AS "closedAtSource",
      r.opening_float::text AS "openingFloat",r.counted_cash::text AS "countedCash",r.gift_card_load_count::text AS "giftCardLoadCount",
      r.gift_card_load_amount::text AS "giftCardLoadAmount",r.cash_drop_count::text AS "cashDropCount",r.cash_drop_amount::text AS "cashDropAmount",
      r.cash_drop_cancelled_count::text AS "cashDropCancelledCount",r.exception_line_voids::text AS "lineVoids",
      r.exception_line_void_amount::text AS "lineVoidAmount",r.exception_cancelled_transactions::text AS "cancelledTransactions",
      r.exception_cancelled_amount::text AS "cancelledAmount",r.exception_refunds::text AS refunds,r.exception_refund_amount::text AS "refundAmount",
      r.exception_no_sales::text AS "noSales",r.account_charges_present AS "accountChargesPresent",r.observation_state AS "observationState",
      r.source_payload AS "sourcePayload",a.file_name AS "fileName",a.relative_path AS "sourceReference",encode(r.payload_sha256,'hex') AS "sourceSha256"
      FROM shift_report_observation r LEFT JOIN store s ON s.store_id=r.resolved_store_id JOIN source_artifact a USING(artifact_id)
      WHERE r.shift_report_id=$1::bigint`, [reportId]);
    if (!result.rows[0]) return null;
    const row = result.rows[0];
    const [payments, charges] = await Promise.all([
      this.pool.query(`SELECT payment_no AS ordinal,tender_type AS method,tender_count::text AS count,amount::text AS amount,source_payload AS "sourcePayload"
        FROM shift_tender_total WHERE shift_report_id=$1::bigint ORDER BY payment_no`, [reportId]),
      this.pool.query(`SELECT charge_no AS ordinal,raw_account_id AS "accountId",resolved_account_id AS "resolvedAccountId",
        source_sequence::text AS "sequenceNo",amount::text AS amount,source_payload AS "sourcePayload"
        FROM shift_account_charge WHERE shift_report_id=$1::bigint ORDER BY charge_no`, [reportId]),
    ]);
    return { ...row, payments: payments.rows, accountCharges: charges.rows };
  }

  async listEod(filter: SummaryReportFilter) {
    const values: unknown[] = [];
    const where = this.where(filter, "r", values);
    const count = await this.pool.query<{ total: string }>(`SELECT count(*)::text total FROM eod_report_observation r ${where}`, values);
    const limit = values.length + 1; const offset = values.length + 2;
    const rows = await this.pool.query(`SELECT r.eod_report_id::text AS "reportId",r.raw_store_id AS "storeId",
      COALESCE(s.name,r.raw_store_id) AS "storeName",r.business_date::text AS "businessDate",r.closed_at_source AS "closedAt",
      r.transaction_count::text AS "transactionCount",r.net_sales::text AS "netSales",r.tax_total::text AS "taxTotal",
      r.gift_card_load_total::text AS "giftCardLoadTotal",r.grand_total::text AS "grandTotal",r.observation_state AS "observationState",
      a.artifact_id::text AS "artifactId",a.file_name AS "fileName",encode(r.payload_sha256,'hex') AS "sourceSha256"
      FROM eod_report_observation r LEFT JOIN store s ON s.store_id=r.resolved_store_id JOIN source_artifact a USING(artifact_id)
      ${where} ORDER BY r.business_date DESC,r.eod_report_id DESC LIMIT $${limit} OFFSET $${offset}`,
    [...values, filter.limit, filter.offset]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  async findEod(reportId: string) {
    const result = await this.pool.query(`SELECT r.eod_report_id::text AS "reportId",r.artifact_id::text AS "artifactId",
      r.raw_store_id AS "storeId",r.resolved_store_id AS "resolvedStoreId",COALESCE(s.name,r.raw_store_id) AS "storeName",
      r.raw_device_id AS "deviceId",r.report_scope AS "reportScope",r.business_date::text AS "businessDate",r.closed_at_source AS "closedAtSource",
      r.transaction_count::text AS "transactionCount",r.net_sales::text AS "netSales",r.tax_total::text AS "taxTotal",
      r.gift_card_load_total::text AS "giftCardLoadTotal",r.grand_total::text AS "grandTotal",
      r.gift_card_load_count::text AS "giftCardLoadCount",r.gift_card_load_amount::text AS "giftCardLoadAmount",
      r.cash_drop_count::text AS "cashDropCount",r.cash_drop_amount::text AS "cashDropAmount",r.cash_drop_cancelled_count::text AS "cashDropCancelledCount",
      r.exception_line_voids::text AS "lineVoids",r.exception_line_void_amount::text AS "lineVoidAmount",
      r.exception_cancelled_transactions::text AS "cancelledTransactions",r.exception_cancelled_amount::text AS "cancelledAmount",
      r.exception_refunds::text AS refunds,r.exception_refund_amount::text AS "refundAmount",r.exception_no_sales::text AS "noSales",
      r.account_charges_present AS "accountChargesPresent",r.observation_state AS "observationState",r.source_payload AS "sourcePayload",
      a.file_name AS "fileName",a.relative_path AS "sourceReference",encode(r.payload_sha256,'hex') AS "sourceSha256"
      FROM eod_report_observation r LEFT JOIN store s ON s.store_id=r.resolved_store_id JOIN source_artifact a USING(artifact_id)
      WHERE r.eod_report_id=$1::bigint`, [reportId]);
    if (!result.rows[0]) return null;
    const row = result.rows[0];
    const [departments, taxes, payments, charges] = await Promise.all([
      this.pool.query(`SELECT department_no AS ordinal,department_code AS code,department_name AS name,quantity::text AS quantity,amount::text AS amount,source_payload AS "sourcePayload"
        FROM eod_department_total WHERE eod_report_id=$1::bigint ORDER BY department_no`, [reportId]),
      this.pool.query(`SELECT tax_no AS ordinal,tax_group_code AS code,taxable_amount::text AS "taxableAmount",tax_amount::text AS amount,source_payload AS "sourcePayload"
        FROM eod_tax_total WHERE eod_report_id=$1::bigint ORDER BY tax_no`, [reportId]),
      this.pool.query(`SELECT payment_no AS ordinal,tender_type AS method,tender_count::text AS count,amount::text AS amount,source_payload AS "sourcePayload"
        FROM eod_tender_total WHERE eod_report_id=$1::bigint ORDER BY payment_no`, [reportId]),
      this.pool.query(`SELECT charge_no AS ordinal,raw_account_id AS "accountId",resolved_account_id AS "resolvedAccountId",
        source_sequence::text AS "sequenceNo",amount::text AS amount,source_payload AS "sourcePayload"
        FROM eod_account_charge WHERE eod_report_id=$1::bigint ORDER BY charge_no`, [reportId]),
    ]);
    return { ...row, departments: departments.rows, taxes: taxes.rows, payments: payments.rows, accountCharges: charges.rows };
  }
}
