import type { Pool } from "pg";

export interface ReconciliationFilter {
  storeId?: string;
  businessDate: string;
}

export class ReconciliationRepository {
  private readonly pool: Pick<Pool, "query">;
  constructor(pool: Pick<Pool, "query">) { this.pool = pool; }

  async load(filter: ReconciliationFilter) {
    const values = [filter.storeId ?? null, filter.businessDate];
    const [daily, shifts, tlogTenders, shiftTenders, eodTenders, tlogDrops, tlogDepartments, eodDepartments, tlogTaxes, eodTaxes, reviews] = await Promise.all([
      this.pool.query(`
        WITH selected AS (SELECT store_id,name FROM store WHERE ($1::text IS NULL OR store_id=$1)),
        files AS (
          SELECT COALESCE(resolved_store_id,raw_store_id) store_id,count(*) FILTER (WHERE category='TLOG')::text tlog_file_count,
            count(*) FILTER (WHERE category='TLOG' AND parse_status='READ_SUCCESSFULLY')::text tlog_read_count,
            count(*) FILTER (WHERE category='TLOG' AND parse_status='NEEDS_REVIEW')::text tlog_review_file_count,
            array_agg(file_name ORDER BY file_name) FILTER (WHERE category='TLOG') tlog_files,
            count(*) FILTER (WHERE category='SHIFT')::text shift_file_count,
            count(*) FILTER (WHERE category='EOD')::text eod_file_count,
            count(*) FILTER (WHERE category='SHIFT' AND parse_status='NEEDS_REVIEW')::text shift_review_file_count,
            count(*) FILTER (WHERE category='EOD' AND parse_status='NEEDS_REVIEW')::text eod_review_file_count
            ,count(*) FILTER (WHERE category IN ('TLOG','SHIFT','EOD') AND parse_status='REJECTED')::text rejected_file_count
          FROM source_artifact WHERE business_date=$2::date AND category IN ('TLOG','SHIFT','EOD')
            AND ($1::text IS NULL OR COALESCE(resolved_store_id,raw_store_id)=$1)
          GROUP BY COALESCE(resolved_store_id,raw_store_id)
        ), tx AS (
          SELECT COALESCE(o.resolved_store_id,o.raw_store_id) store_id,
            count(*) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::text transaction_count,
            count(*) FILTER (WHERE c.included_in_sales AND c.calculation_status='NEEDS_REVIEW')::text review_count,
            count(*) FILTER (WHERE c.calculation_status='EXCLUDED_IDENTICAL_REPLAY')::text replay_count,
            count(*) FILTER (WHERE c.calculation_status='EXCLUDED_CONFLICT')::text conflict_count,
            sum(c.net_sales) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::text net_sales,
            sum(c.tax_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::text tax_total,
            sum(c.gift_card_load_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::text gift_card_load_total,
            sum(c.grand_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::text grand_total,
            sum(c.tender_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::text tender_total
          FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          WHERE o.business_date=$2::date AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
          GROUP BY COALESCE(o.resolved_store_id,o.raw_store_id)
        ), eod AS (
          SELECT COALESCE(r.resolved_store_id,r.raw_store_id) store_id,
            count(*) FILTER (WHERE r.observation_state<>'IDENTICAL_REPLAY')::text report_count,
            count(*) FILTER (WHERE r.observation_state='CONFLICTING_PAYLOAD')::text conflict_count,
            count(*) FILTER (WHERE r.observation_state='IDENTICAL_REPLAY')::text replay_count,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 AND count(*) FILTER (WHERE r.observation_state='CONFLICTING_PAYLOAD')=0 THEN min(r.transaction_count)::text END transaction_count,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 AND count(*) FILTER (WHERE r.observation_state='CONFLICTING_PAYLOAD')=0 THEN min(r.net_sales)::text END net_sales,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 AND count(*) FILTER (WHERE r.observation_state='CONFLICTING_PAYLOAD')=0 THEN min(r.tax_total)::text END tax_total,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 AND count(*) FILTER (WHERE r.observation_state='CONFLICTING_PAYLOAD')=0 THEN min(r.gift_card_load_total)::text END gift_card_load_total,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 AND count(*) FILTER (WHERE r.observation_state='CONFLICTING_PAYLOAD')=0 THEN min(r.grand_total)::text END grand_total,
            array_agg(a.file_name ORDER BY a.file_name) eod_files
          FROM eod_report_observation r JOIN source_artifact a USING(artifact_id)
          WHERE r.business_date=$2::date AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
          GROUP BY COALESCE(r.resolved_store_id,r.raw_store_id)
        )
        SELECT s.store_id AS "storeId",s.name AS "storeName",
          COALESCE(f.tlog_file_count,'0') AS "tlogFileCount",COALESCE(f.tlog_read_count,'0') AS "tlogReadCount",
          COALESCE(f.tlog_review_file_count,'0') AS "tlogReviewFileCount",COALESCE(f.tlog_files,'{}') AS "tlogFiles",
          COALESCE(f.shift_file_count,'0') AS "shiftFileCount",COALESCE(f.eod_file_count,'0') AS "eodFileCount",
          COALESCE(f.shift_review_file_count,'0') AS "shiftReviewFileCount",COALESCE(f.eod_review_file_count,'0') AS "eodReviewFileCount",
          COALESCE(f.rejected_file_count,'0') AS "rejectedFileCount",
          tx.transaction_count AS "transactionCount",COALESCE(tx.review_count,'0') AS "reviewCount",
          COALESCE(tx.replay_count,'0') AS "replayCount",COALESCE(tx.conflict_count,'0') AS "transactionConflictCount",
          tx.net_sales AS "netSales",tx.tax_total AS "taxTotal",tx.gift_card_load_total AS "giftCardLoadTotal",
          tx.grand_total AS "grandTotal",tx.tender_total AS "tenderTotal",
          COALESCE(e.report_count,'0') AS "eodReportCount",COALESCE(e.conflict_count,'0') AS "eodConflictCount",
          COALESCE(e.replay_count,'0') AS "eodReplayCount",e.transaction_count AS "eodTransactionCount",
          e.net_sales AS "eodNetSales",e.tax_total AS "eodTaxTotal",e.gift_card_load_total AS "eodGiftCardLoadTotal",
          e.grand_total AS "eodGrandTotal",COALESCE(e.eod_files,'{}') AS "eodFiles"
        FROM selected s LEFT JOIN files f USING(store_id) LEFT JOIN tx USING(store_id) LEFT JOIN eod e USING(store_id)
        ORDER BY s.store_id`, values),
      this.pool.query(`SELECT r.shift_report_id::text AS "reportId",r.raw_store_id AS "storeId",COALESCE(s.name,r.raw_store_id) AS "storeName",
        r.shift_no AS "shiftNo",r.opening_float::text AS "openingFloat",r.counted_cash::text AS "countedCash",
        r.observation_state AS "observationState",a.file_name AS "fileName",a.relative_path AS "sourceReference"
        FROM shift_report_observation r LEFT JOIN store s ON s.store_id=r.resolved_store_id JOIN source_artifact a USING(artifact_id)
        WHERE r.business_date=$2::date AND r.observation_state<>'IDENTICAL_REPLAY'
          AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
        ORDER BY r.raw_store_id,r.shift_no,r.shift_report_id`, values),
      this.pool.query(`SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",o.shift_no AS "shiftNo",upper(t.tender_type) AS "tenderType",
        sum(t.amount)::text AS amount,count(*)::text AS "tenderRecords"
        FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
        JOIN transaction_tender t ON t.observation_id=o.observation_id
        WHERE o.business_date=$2::date AND c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW')
          AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
        GROUP BY 1,2,3 ORDER BY 1,2,3`, values),
      this.pool.query(`SELECT r.raw_store_id AS "storeId",r.shift_no AS "shiftNo",upper(t.tender_type) AS "tenderType",
        sum(t.amount)::text AS amount,count(*)::text AS "tenderRecords"
        FROM shift_report_observation r JOIN shift_tender_total t USING(shift_report_id)
        WHERE r.business_date=$2::date AND r.observation_state='FIRST_SEEN' AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
        GROUP BY 1,2,3 ORDER BY 1,2,3`, values),
      this.pool.query(`SELECT r.raw_store_id AS "storeId",upper(t.tender_type) AS "tenderType",sum(t.amount)::text AS amount
        FROM eod_report_observation r JOIN eod_tender_total t USING(eod_report_id)
        WHERE r.business_date=$2::date AND r.observation_state='FIRST_SEEN' AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
        GROUP BY 1,2 ORDER BY 1,2`, values),
      this.pool.query(`SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",o.shift_no AS "shiftNo",
        sum(d.amount) FILTER (WHERE d.drop_status='OK')::text AS amount,
        count(*) FILTER (WHERE d.drop_status='OK')::text AS count
        FROM transaction_observation o JOIN cash_drop_detail d USING(observation_id)
        WHERE o.business_date=$2::date AND o.duplicate_status NOT IN ('IDENTICAL_REPLAY','CONFLICTING_PAYLOAD')
          AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
        GROUP BY 1,2 ORDER BY 1,2`, values),
      this.pool.query(`SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",upper(l.department_code) AS "departmentCode",
        sum(l.line_amount)::text AS amount
        FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
        JOIN transaction_line l ON l.observation_id=o.observation_id
        WHERE o.business_date=$2::date AND c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW')
          AND upper(COALESCE(l.line_status,''))<>'VOID' AND l.department_code IS NOT NULL
          AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
        GROUP BY 1,2 ORDER BY 1,2`, values),
      this.pool.query(`SELECT r.raw_store_id AS "storeId",upper(d.department_code) AS "departmentCode",sum(d.amount)::text AS amount
        FROM eod_report_observation r JOIN eod_department_total d USING(eod_report_id)
        WHERE r.business_date=$2::date AND r.observation_state='FIRST_SEEN' AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
        GROUP BY 1,2 ORDER BY 1,2`, values),
      this.pool.query(`SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",upper(t.tax_group_code) AS "taxGroupCode",
        sum(t.calculated_tax)::text AS "taxAmount",sum(t.taxable_base)::text AS "taxableAmount"
        FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
        JOIN transaction_tax_calculation t USING(calculation_id)
        WHERE o.business_date=$2::date AND c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW')
          AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
        GROUP BY 1,2 ORDER BY 1,2`, values),
      this.pool.query(`SELECT r.raw_store_id AS "storeId",upper(t.tax_group_code) AS "taxGroupCode",
        sum(t.tax_amount)::text AS "taxAmount",sum(t.taxable_amount)::text AS "taxableAmount"
        FROM eod_report_observation r JOIN eod_tax_total t USING(eod_report_id)
        WHERE r.business_date=$2::date AND r.observation_state='FIRST_SEEN' AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
        GROUP BY 1,2 ORDER BY 1,2`, values),
      this.pool.query(`
        SELECT CASE WHEN a.parse_status='REJECTED' THEN 'REJECTED_FILE' ELSE 'SOURCE_FILE' END AS kind,
          COALESCE(a.resolved_store_id,a.raw_store_id) AS "storeId",a.category AS label,
          a.file_name AS "sourceReference",COALESCE(a.parse_error,'File is marked for review.') AS reason
        FROM source_artifact a WHERE a.business_date=$2::date AND a.category IN ('TLOG','SHIFT','EOD') AND a.parse_status IN ('NEEDS_REVIEW','REJECTED')
          AND ($1::text IS NULL OR COALESCE(a.resolved_store_id,a.raw_store_id)=$1)
        UNION ALL
        SELECT 'TRANSACTION' AS kind,COALESCE(o.resolved_store_id,o.raw_store_id),c.calculation_status,a.file_name,
          COALESCE(string_agg(DISTINCT i.message,'; ' ORDER BY i.message),'Transaction calculation requires review.')
        FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
        JOIN source_artifact a USING(artifact_id) LEFT JOIN transaction_calculation_issue i USING(calculation_id)
        WHERE o.business_date=$2::date AND c.calculation_status='NEEDS_REVIEW' AND c.included_in_sales
          AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
        GROUP BY o.observation_id,o.resolved_store_id,o.raw_store_id,c.calculation_status,a.file_name
        UNION ALL
        SELECT 'TRANSACTION_CONFLICT',COALESCE(o.resolved_store_id,o.raw_store_id),'CONFLICTING_PAYLOAD',a.file_name,
          'Different payloads were recorded for the same store and transaction sequence.'
        FROM transaction_observation o JOIN source_artifact a USING(artifact_id)
        WHERE o.business_date=$2::date AND o.duplicate_status='CONFLICTING_PAYLOAD'
          AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
        UNION ALL
        SELECT i.issue_type,COALESCE(i.raw_store_id,a.raw_store_id),i.issue_type,a.file_name,i.reason
        FROM transaction_import_issue i JOIN source_artifact a USING(artifact_id)
        WHERE a.business_date=$2::date AND i.issue_type IN ('REJECTED','NEEDS_REVIEW')
          AND ($1::text IS NULL OR COALESCE(i.raw_store_id,a.raw_store_id)=$1)
        UNION ALL
        SELECT 'SHIFT_CONFLICT',r.raw_store_id,'CONFLICTING_PAYLOAD',a.file_name,
          'Different SHIFT report payloads exist for this store, date, and shift.'
        FROM shift_report_observation r JOIN source_artifact a USING(artifact_id)
        WHERE r.business_date=$2::date AND r.observation_state='CONFLICTING_PAYLOAD'
          AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
        UNION ALL
        SELECT 'EOD_CONFLICT',r.raw_store_id,'CONFLICTING_PAYLOAD',a.file_name,
          'Different EOD report payloads exist for this store and date.'
        FROM eod_report_observation r JOIN source_artifact a USING(artifact_id)
        WHERE r.business_date=$2::date AND r.observation_state='CONFLICTING_PAYLOAD'
          AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
        ORDER BY 2,1,3,4`, values),
    ]);
    return {
      daily: daily.rows, shifts: shifts.rows, tlogTenders: tlogTenders.rows, shiftTenders: shiftTenders.rows,
      eodTenders: eodTenders.rows, tlogDrops: tlogDrops.rows, tlogDepartments: tlogDepartments.rows,
      eodDepartments: eodDepartments.rows, tlogTaxes: tlogTaxes.rows, eodTaxes: eodTaxes.rows, reviews: reviews.rows,
    };
  }
}
