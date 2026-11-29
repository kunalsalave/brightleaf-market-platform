import type { Pool } from "pg";
import type { BusinessQuestionIntent } from "./business-question.schema.ts";

export interface BusinessQuestionFilter {
  topic: BusinessQuestionIntent["topic"];
  storeId?: string;
  businessDate?: string;
  departmentCode?: string;
  taxGroupCode?: string;
  itemCode?: string;
  priceStatus?: string;
}

export class BusinessQuestionRepository {
  private readonly pool: Pick<Pool, "query">;
  constructor(pool: Pick<Pool, "query">) { this.pool = pool; }

  async query(filter: BusinessQuestionFilter) {
    const values = [filter.businessDate ?? null, filter.storeId ?? null, filter.departmentCode ?? null, filter.taxGroupCode ?? null, filter.itemCode ?? null, filter.priceStatus ?? null];
    const categories = filter.topic === "PRICE_LIST" ? ["PRICELIST"]
      : filter.topic === "PRICE_CHANGES" ? ["PRICELIST", "ACK", "REJ"]
        : filter.topic === "RECONCILIATION" ? ["TLOG", "EOD"]
          : filter.topic === "DATA_COVERAGE" ? ["TLOG", "SHIFT", "EOD", "PRICELIST", "ACK", "REJ"]
            : filter.topic === "SALES" ? ["TLOG", "EOD"]
            : ["TLOG"];
    const isSales = filter.topic === "SALES";
    const coverage = await this.pool.query(`
      SELECT count(DISTINCT a.artifact_id)::text AS "sourceFiles",
        count(DISTINCT a.artifact_id) FILTER (WHERE a.parse_status='NEEDS_REVIEW')::text AS "filesNeedingReview",
        count(DISTINCT a.artifact_id) FILTER (WHERE a.parse_status='REJECTED')::text AS "rejectedFiles",
        count(DISTINCT o.observation_id) FILTER (WHERE c.calculation_status='NEEDS_REVIEW')::text AS "transactionsNeedingReview",
        count(DISTINCT o.observation_id) FILTER (WHERE c.calculation_status='EXCLUDED_CONFLICT' OR o.duplicate_status='CONFLICTING_PAYLOAD')::text AS "transactionConflicts",
        array_agg(DISTINCT a.file_name ORDER BY a.file_name) FILTER (WHERE a.artifact_id IS NOT NULL) AS "sourceReferences"
      FROM source_artifact a
      LEFT JOIN transaction_observation o ON o.artifact_id=a.artifact_id
      LEFT JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
      WHERE ($1::date IS NULL OR a.business_date=$1::date)
        AND ($2::text IS NULL OR COALESCE(a.resolved_store_id,a.raw_store_id)=$2)
        AND a.category=ANY($3::text[])
        AND (
          $4::boolean = false
          OR a.category <> 'EOD'
          OR NOT EXISTS (
            SELECT 1 FROM source_artifact s2
            WHERE s2.business_date = a.business_date
              AND COALESCE(s2.resolved_store_id, s2.raw_store_id) = COALESCE(a.resolved_store_id, a.raw_store_id)
              AND s2.category = 'TLOG'
          )
        )`, [values[0], values[1], categories, isSales]);

    let sql: string;
    switch (filter.topic) {
      case "SALES":
        sql = `WITH tlog_sales AS (
          SELECT COALESCE(o.resolved_store_id, o.raw_store_id) AS store_id,
            o.business_date,
            count(*) FILTER (WHERE c.included_in_sales)::text AS transaction_count,
            count(*) FILTER (WHERE c.included_in_sales AND c.calculation_status='NEEDS_REVIEW')::text AS review_count,
            sum(c.net_sales) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::numeric AS net_sales,
            sum(c.tax_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::numeric AS tax_total,
            sum(c.gift_card_load_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::numeric AS gift_card_loads,
            sum(c.grand_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::numeric AS grand_total,
            sum(c.tender_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::numeric AS tender_total,
            array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS source_refs
          FROM transaction_observation o
          JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          JOIN source_artifact a USING(artifact_id)
          WHERE ($1::date IS NULL OR o.business_date=$1::date)
            AND ($2::text IS NULL OR COALESCE(o.resolved_store_id, o.raw_store_id)=$2)
            AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW')
          GROUP BY 1, 2
        ),
        eod_tenders AS (
          SELECT eod_report_id, sum(amount) AS total_tenders
          FROM eod_tender_total
          GROUP BY eod_report_id
        ),
        eod_sales AS (
          SELECT COALESCE(r.resolved_store_id, r.raw_store_id) AS store_id,
            r.business_date,
            count(*) FILTER (WHERE r.observation_state='FIRST_SEEN') AS report_count,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 THEN min(r.transaction_count)::text END AS transaction_count,
            '0' AS review_count,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 THEN min(r.net_sales) END AS net_sales,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 THEN min(r.tax_total) END AS tax_total,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 THEN min(r.gift_card_load_total) END AS gift_card_loads,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 THEN min(r.grand_total) END AS grand_total,
            CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 THEN min(COALESCE(et.total_tenders, r.grand_total)) END AS tender_total,
            array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS source_refs
          FROM eod_report_observation r
          JOIN source_artifact a USING(artifact_id)
          LEFT JOIN eod_tenders et USING(eod_report_id)
          WHERE ($1::date IS NULL OR r.business_date=$1::date)
            AND ($2::text IS NULL OR COALESCE(r.resolved_store_id, r.raw_store_id)=$2)
            AND r.observation_state IN ('FIRST_SEEN', 'PAYLOAD_MATCH')
          GROUP BY 1, 2
        )
        SELECT COALESCE(t.store_id, e.store_id) AS "storeId",
          s.name AS "storeName",
          COALESCE(t.business_date, e.business_date)::text AS "businessDate",
          COALESCE(t.transaction_count, e.transaction_count) AS "transactionCount",
          COALESCE(t.review_count, e.review_count) AS "reviewCount",
          COALESCE(t.net_sales, e.net_sales)::text AS "netSales",
          COALESCE(t.tax_total, e.tax_total)::text AS "taxTotal",
          COALESCE(t.gift_card_loads, e.gift_card_loads)::text AS "giftCardLoads",
          COALESCE(t.grand_total, e.grand_total)::text AS "grandTotal",
          COALESCE(t.tender_total, e.tender_total)::text AS "tenderTotal",
          COALESCE(t.source_refs, e.source_refs) AS "sourceReferences"
        FROM tlog_sales t
        FULL OUTER JOIN eod_sales e ON t.store_id = e.store_id AND t.business_date = e.business_date
        LEFT JOIN store s ON s.store_id = COALESCE(t.store_id, e.store_id)
        ORDER BY 3 DESC, 1 LIMIT 100`;
        break;
      case "TENDERS":
        sql = `WITH tlog_tenders AS (
          SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",o.business_date::text AS "businessDate",upper(t.tender_type) AS "tenderType",
            sum(t.amount)::text AS amount,count(*)::text AS "tenderCount",array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS "sourceReferences"
          FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          JOIN transaction_tender t ON t.observation_id=o.observation_id JOIN source_artifact a USING(artifact_id)
          WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW') AND ($1::date IS NULL OR o.business_date=$1::date)
            AND ($2::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$2)
          GROUP BY 1,2,3
        ),
        eod_tenders AS (
          SELECT COALESCE(r.resolved_store_id,r.raw_store_id) AS "storeId",r.business_date::text AS "businessDate",upper(t.tender_type) AS "tenderType",
            sum(t.amount)::text AS amount,count(*)::text AS "tenderCount",array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS "sourceReferences"
          FROM eod_report_observation r JOIN eod_tender_total t USING(eod_report_id) JOIN source_artifact a USING(artifact_id)
          WHERE ($1::date IS NULL OR r.business_date=$1::date) AND ($2::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$2)
            AND r.observation_state IN ('FIRST_SEEN', 'PAYLOAD_MATCH')
          GROUP BY 1,2,3
        )
        SELECT * FROM tlog_tenders
        UNION ALL
        SELECT * FROM eod_tenders e WHERE NOT EXISTS (SELECT 1 FROM tlog_tenders t WHERE t."storeId"=e."storeId" AND t."businessDate"=e."businessDate")
        ORDER BY 2 DESC,1,3 LIMIT 300`;
        break;
      case "REFUNDS":
        sql = `SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",o.business_date::text AS "businessDate",count(*)::text AS "refundCount",
          sum(c.net_sales)::text AS "refundNetSales",sum(c.tax_total)::text AS "refundTax",sum(c.grand_total)::text AS "refundTotal",
          array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS "sourceReferences"
          FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          JOIN source_artifact a USING(artifact_id) WHERE o.event_type='REFUND' AND c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW')
            AND ($1::date IS NULL OR o.business_date=$1::date) AND ($2::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$2)
          GROUP BY 1,2 ORDER BY 2 DESC,1 LIMIT 100`;
        break;
      case "GIFT_CARD_LOADS":
        sql = `SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",o.business_date::text AS "businessDate",count(g.*)::text AS "loadCount",
          sum(g.amount)::text AS amount,array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS "sourceReferences"
          FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          JOIN gift_card_load g ON g.observation_id=o.observation_id JOIN source_artifact a USING(artifact_id)
          WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW') AND ($1::date IS NULL OR o.business_date=$1::date)
            AND ($2::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$2)
          GROUP BY 1,2 ORDER BY 2 DESC,1 LIMIT 100`;
        break;
      case "DEPARTMENTS":
        sql = `WITH tlog_depts AS (
          SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",o.business_date::text AS "businessDate",l.department_code AS "departmentCode",
            count(*)::text AS "lineCount",sum(l.line_amount)::text AS amount,array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS "sourceReferences"
          FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          JOIN transaction_line l ON l.observation_id=o.observation_id JOIN source_artifact a USING(artifact_id)
          WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW') AND upper(COALESCE(l.line_status,''))<>'VOID'
            AND l.department_code IS NOT NULL AND ($1::date IS NULL OR o.business_date=$1::date)
            AND ($2::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$2) AND ($3::text IS NULL OR upper(l.department_code)=upper($3))
          GROUP BY 1,2,3
        ),
        eod_depts AS (
          SELECT COALESCE(r.resolved_store_id,r.raw_store_id) AS "storeId",r.business_date::text AS "businessDate",d.department_code AS "departmentCode",
            sum(COALESCE(d.quantity, 1))::text AS "lineCount",sum(d.amount)::text AS amount,array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS "sourceReferences"
          FROM eod_report_observation r JOIN eod_department_total d USING(eod_report_id) JOIN source_artifact a USING(artifact_id)
          WHERE ($1::date IS NULL OR r.business_date=$1::date) AND ($2::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$2)
            AND ($3::text IS NULL OR upper(d.department_code)=upper($3))
            AND r.observation_state IN ('FIRST_SEEN', 'PAYLOAD_MATCH')
          GROUP BY 1,2,3
        )
        SELECT * FROM tlog_depts
        UNION ALL
        SELECT * FROM eod_depts e WHERE NOT EXISTS (SELECT 1 FROM tlog_depts t WHERE t."storeId"=e."storeId" AND t."businessDate"=e."businessDate")
        ORDER BY 2 DESC,1,3 LIMIT 300`;
        break;
      case "TAX_GROUPS":
        sql = `WITH tlog_taxes AS (
          SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS "storeId",o.business_date::text AS "businessDate",t.tax_group_code AS "taxGroupCode",
            sum(t.taxable_base)::text AS "taxableBase",sum(t.calculated_tax)::text AS "taxAmount",count(*)::text AS "taxRecords",
            array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS "sourceReferences"
          FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          JOIN transaction_tax_calculation t ON t.calculation_id=c.calculation_id JOIN source_artifact a USING(artifact_id)
          WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW') AND ($1::date IS NULL OR o.business_date=$1::date)
            AND ($2::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$2) AND ($3::text IS NULL OR t.tax_group_code=$3)
          GROUP BY 1,2,3
        ),
        eod_taxes AS (
          SELECT COALESCE(r.resolved_store_id,r.raw_store_id) AS "storeId",r.business_date::text AS "businessDate",t.tax_group_code AS "taxGroupCode",
            sum(t.taxable_amount)::text AS "taxableBase",sum(t.tax_amount)::text AS "taxAmount",count(*)::text AS "taxRecords",
            array_agg(DISTINCT a.file_name ORDER BY a.file_name) AS "sourceReferences"
          FROM eod_report_observation r JOIN eod_tax_total t USING(eod_report_id) JOIN source_artifact a USING(artifact_id)
          WHERE ($1::date IS NULL OR r.business_date=$1::date) AND ($2::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$2)
            AND ($3::text IS NULL OR t.tax_group_code=$3)
            AND r.observation_state IN ('FIRST_SEEN', 'PAYLOAD_MATCH')
          GROUP BY 1,2,3
        )
        SELECT * FROM tlog_taxes
        UNION ALL
        SELECT * FROM eod_taxes e WHERE NOT EXISTS (SELECT 1 FROM tlog_taxes t WHERE t."storeId"=e."storeId" AND t."businessDate"=e."businessDate")
        ORDER BY 2 DESC,1,3 LIMIT 300`;
        break;
      case "RECONCILIATION":
        sql = `WITH tx AS (SELECT COALESCE(o.resolved_store_id,o.raw_store_id) store_id,o.business_date,count(*) FILTER (WHERE c.included_in_sales)::text tx_count,
          sum(c.grand_total) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW'))::text tlog_total,
          count(*) FILTER (WHERE c.calculation_status='NEEDS_REVIEW' AND c.included_in_sales)::text review_count,
          array_agg(DISTINCT a.file_name ORDER BY a.file_name) tlog_refs
          FROM transaction_observation o JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          JOIN source_artifact a USING(artifact_id)
          WHERE ($1::date IS NULL OR o.business_date=$1::date) AND ($2::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$2)
          GROUP BY 1,2), eod AS (SELECT COALESCE(r.resolved_store_id,r.raw_store_id) store_id,r.business_date,
          count(*) FILTER (WHERE r.observation_state='FIRST_SEEN') report_count,count(*) FILTER (WHERE r.observation_state='CONFLICTING_PAYLOAD') conflict_count,
          CASE WHEN count(*) FILTER (WHERE r.observation_state='FIRST_SEEN')=1 AND count(*) FILTER (WHERE r.observation_state='CONFLICTING_PAYLOAD')=0 THEN min(r.grand_total)::text END eod_total,
          array_agg(DISTINCT a.file_name ORDER BY a.file_name) refs
          FROM eod_report_observation r JOIN source_artifact a USING(artifact_id)
          WHERE ($1::date IS NULL OR r.business_date=$1::date) AND ($2::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$2)
          GROUP BY 1,2) SELECT COALESCE(tx.store_id,eod.store_id) AS "storeId",COALESCE(tx.business_date,eod.business_date)::text AS "businessDate",tx.tx_count AS "transactionCount",
          tx.tlog_total AS "tlogGrandTotal",eod.eod_total AS "eodGrandTotal",
          CASE WHEN eod.report_count=1 AND eod.conflict_count=0 AND tx.tlog_total IS NOT NULL AND eod.eod_total IS NOT NULL
            THEN (tx.tlog_total::numeric-eod.eod_total::numeric)::text END AS difference,
          COALESCE(eod.report_count,0)::text AS "eodReports",COALESCE(eod.conflict_count,0)::text AS "eodConflicts",tx.review_count AS "transactionsNeedingReview",
          COALESCE(tx.tlog_refs,'{}'::text[]) || COALESCE(eod.refs,'{}'::text[]) AS "sourceReferences"
          FROM tx FULL OUTER JOIN eod USING(store_id,business_date) ORDER BY 2 DESC,1 LIMIT 100`;
        break;
      case "DATA_COVERAGE":
        sql = `SELECT COALESCE(resolved_store_id,raw_store_id) AS "storeId",business_date::text AS "businessDate",category,parse_status AS "parseStatus",
          count(*)::text AS "fileCount",array_agg(file_name ORDER BY file_name) AS "sourceReferences"
          FROM source_artifact WHERE ($1::date IS NULL OR business_date=$1::date) AND ($2::text IS NULL OR COALESCE(resolved_store_id,raw_store_id)=$2)
          GROUP BY 1,2,3,4 ORDER BY 2 DESC,1,3,4 LIMIT 500`;
        break;
      case "PRICE_LIST":
        sql = `WITH latest AS (SELECT DISTINCT ON (s.store_id) s.snapshot_id,s.store_id,s.imported_at,a.file_name
          FROM price_list_snapshot s JOIN source_artifact a USING(artifact_id) WHERE ($1::text IS NULL OR s.store_id=$1)
          ORDER BY s.store_id,s.imported_at DESC,s.snapshot_id DESC)
          SELECT l.store_id AS "storeId",l.imported_at::text AS "importedAt",i.item_code AS "itemCode",i.variant,i.description AS "itemName",
          i.department_code AS "departmentCode",i.price::text AS price,i.tax_group_code AS "taxGroupCode",i.active,l.file_name AS "sourceReference"
          FROM latest l JOIN catalog_item i USING(snapshot_id) WHERE ($2::text IS NULL OR i.department_code=$2) AND ($3::text IS NULL OR i.item_code=$3)
          ORDER BY l.store_id,i.item_code,i.variant LIMIT 300`;
        break;
      case "PRICE_CHANGES":
        sql = `SELECT b.store_id AS "storeId",b.change_id AS "changeId",b.application_status AS status,b.created_at::text AS "createdAt",
          i.item_no AS "itemNo",i.item_code AS "itemCode",i.variant,i.current_price::text AS "currentPrice",i.requested_price::text AS "proposedPrice",
          i.item_result AS "itemResult",i.error_message AS "rejectionReason",a.file_name AS "sourceReference"
          FROM price_change_batch b JOIN price_change_item i USING(batch_id)
          LEFT JOIN source_artifact a ON a.artifact_id=COALESCE(b.result_artifact_id,b.request_artifact_id)
          WHERE ($1::text IS NULL OR b.store_id=$1) AND ($2::text IS NULL OR i.item_code=$2) AND ($3::text IS NULL OR b.application_status=$3)
          ORDER BY b.created_at DESC,b.change_id,i.item_no LIMIT 300`;
        break;
      default: return { rows: [], coverage: coverage.rows[0] ?? null, supported: false };
    }
    const queryValues = filter.topic === "PRICE_CHANGES" ? [filter.storeId ?? null, filter.itemCode ?? null, filter.priceStatus ?? null]
      : filter.topic === "PRICE_LIST" ? [filter.storeId ?? null, filter.departmentCode ?? null, filter.itemCode ?? null]
        : filter.topic === "TAX_GROUPS" ? [filter.businessDate ?? null, filter.storeId ?? null, filter.taxGroupCode ?? null]
          : filter.topic === "DEPARTMENTS" ? [filter.businessDate ?? null, filter.storeId ?? null, filter.departmentCode ?? null] : values.slice(0, 2);
    const result = await this.pool.query(sql, queryValues);
    return { rows: result.rows, coverage: coverage.rows[0] ?? null, supported: true };
  }
}
