import type { Pool } from "pg";

export interface DashboardFilter {
  storeId?: string;
  businessDate: string;
}

export class DashboardRepository {
  private readonly pool: Pick<Pool, "query">;
  constructor(pool: Pick<Pool, "query">) { this.pool = pool; }

  async load(filter: DashboardFilter) {
    const storeId = filter.storeId ?? null;
    const businessDate = filter.businessDate;
    const [metricsResult, importsResult, attentionResult] = await Promise.all([
      this.pool.query(`
        WITH selected_stores AS (
          SELECT store_id, name FROM store WHERE ($1::text IS NULL OR store_id=$1)
        ),
        tlog_files AS (
          SELECT COALESCE(resolved_store_id,raw_store_id) AS store_id,
            count(*) AS file_count,
            count(*) FILTER (WHERE parse_status='READ_SUCCESSFULLY') AS read_count,
            count(*) FILTER (WHERE parse_status='NEEDS_REVIEW') AS review_count
          FROM source_artifact
          WHERE category='TLOG' AND business_date=$2::date
            AND ($1::text IS NULL OR COALESCE(resolved_store_id,raw_store_id)=$1)
          GROUP BY COALESCE(resolved_store_id,raw_store_id)
        ),
        transactions AS (
          SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS store_id,
            count(*) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW')) AS transaction_count,
            count(*) FILTER (WHERE c.included_in_sales AND c.calculation_status='NEEDS_REVIEW') AS review_transaction_count,
            sum(c.net_sales) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW')) AS net_sales,
            count(*) FILTER (WHERE c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW') AND o.event_type IN ('SALE','REFUND')) AS available_transaction_count
          FROM transaction_observation o
          JOIN transaction_calculation c ON c.observation_id=o.observation_id
            AND c.calculation_version='tlog-rules-v1'
          WHERE o.business_date=$2::date AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
          GROUP BY COALESCE(o.resolved_store_id,o.raw_store_id)
        ),
        cash_tenders AS (
          SELECT COALESCE(o.resolved_store_id,o.raw_store_id) AS store_id,
            sum(t.amount) AS amount
          FROM transaction_observation o
          JOIN transaction_calculation c ON c.observation_id=o.observation_id
            AND c.calculation_version='tlog-rules-v1'
            AND c.included_in_sales AND c.calculation_status IN ('CALCULATED','NEEDS_REVIEW')
          JOIN transaction_tender t ON t.observation_id=o.observation_id AND upper(t.tender_type)='CASH'
          WHERE o.business_date=$2::date AND ($1::text IS NULL OR COALESCE(o.resolved_store_id,o.raw_store_id)=$1)
          GROUP BY COALESCE(o.resolved_store_id,o.raw_store_id)
        ),
        eod_rows AS (
          SELECT r.eod_report_id,r.resolved_store_id,r.raw_store_id,r.net_sales,r.transaction_count
          FROM eod_report_observation r
          WHERE r.business_date=$2::date AND ($1::text IS NULL OR COALESCE(r.resolved_store_id,r.raw_store_id)=$1)
        ),
        eod_cash AS (
          SELECT t.eod_report_id,sum(t.amount) FILTER (WHERE upper(t.tender_type)='CASH') AS cash_amount
          FROM eod_tender_total t JOIN eod_rows r USING(eod_report_id)
          GROUP BY t.eod_report_id
        ),
        eod AS (
          SELECT COALESCE(r.resolved_store_id,r.raw_store_id) AS store_id,count(*) AS report_count,
            CASE WHEN count(*)=1 THEN min(r.net_sales) END AS net_sales,
            CASE WHEN count(*)=1 THEN min(r.transaction_count) END AS transaction_count,
            CASE WHEN count(*)=1 THEN min(ec.cash_amount) END AS cash_collected
          FROM eod_rows r LEFT JOIN eod_cash ec USING(eod_report_id)
          GROUP BY COALESCE(r.resolved_store_id,r.raw_store_id)
        ),
        store_values AS (
          SELECT s.store_id,s.name AS store_name,
            coalesce(tf.file_count,0)::text AS tlog_file_count,
            coalesce(tf.read_count,0)::text AS readable_tlog_file_count,
            coalesce(tf.review_count,0)::text AS review_tlog_file_count,
            coalesce(tx.review_transaction_count,0)::text AS review_transaction_count,
            CASE
              WHEN coalesce(tf.read_count,0)>0 OR coalesce(tx.available_transaction_count,0)>0 THEN tx.net_sales
              WHEN coalesce(tf.file_count,0)=0 AND e.report_count=1 THEN e.net_sales
              ELSE NULL
            END::text AS net_sales,
            CASE
              WHEN coalesce(tf.read_count,0)>0 OR coalesce(tx.available_transaction_count,0)>0 THEN coalesce(tx.transaction_count,0)
              WHEN coalesce(tf.file_count,0)=0 AND e.report_count=1 THEN e.transaction_count
              ELSE NULL
            END::text AS transaction_count,
            CASE
              WHEN coalesce(tf.read_count,0)>0 OR coalesce(tx.available_transaction_count,0)>0 THEN coalesce(ct.amount,0)
              WHEN coalesce(tf.file_count,0)=0 AND e.report_count=1 THEN e.cash_collected
              ELSE NULL
            END::text AS cash_collected,
            CASE
              WHEN coalesce(tf.read_count,0)>0 OR coalesce(tx.available_transaction_count,0)>0 THEN 'TRANSACTION_CALCULATED'
              WHEN coalesce(tf.file_count,0)=0 AND e.report_count=1 THEN 'EOD_REPORTED'
              ELSE 'NOT_AVAILABLE'
            END AS sales_source,
            CASE
              WHEN coalesce(tf.file_count,0)=0 AND coalesce(e.report_count,0)=0 THEN 'NOT_AVAILABLE'
              WHEN coalesce(tf.file_count,0)=0 AND e.report_count=1 THEN 'EOD_REPORTED_NO_TLOG'
              WHEN coalesce(tf.file_count,0)=0 AND e.report_count>1 THEN 'MULTIPLE_EOD_REPORTS'
              WHEN coalesce(tf.review_count,0)>0 OR coalesce(tx.review_transaction_count,0)>0 THEN 'NEEDS_REVIEW'
              WHEN coalesce(tf.read_count,0)>0 OR coalesce(tx.available_transaction_count,0)>0 THEN 'AVAILABLE'
              ELSE 'SOURCE_REVIEW'
            END AS data_status
          FROM selected_stores s
          LEFT JOIN tlog_files tf USING(store_id)
          LEFT JOIN transactions tx USING(store_id)
          LEFT JOIN cash_tenders ct USING(store_id)
          LEFT JOIN eod e USING(store_id)
        )
        SELECT store_id AS "storeId",store_name AS "storeName",tlog_file_count AS "tlogFileCount",
          readable_tlog_file_count AS "readableTlogFileCount",review_tlog_file_count AS "reviewTlogFileCount",
          review_transaction_count AS "reviewTransactionCount",net_sales AS "netSales",
          transaction_count AS "transactionCount",cash_collected AS "cashCollected",
          sales_source AS "salesSource",data_status AS "dataStatus",false AS "isTotal"
        FROM store_values
        UNION ALL
        SELECT 'ALL','All selected stores',sum(tlog_file_count::bigint)::text,sum(readable_tlog_file_count::bigint)::text,
          sum(review_tlog_file_count::bigint)::text,sum(review_transaction_count::bigint)::text,
          CASE WHEN count(net_sales)=count(*) THEN sum(net_sales::numeric)::text END,
          CASE WHEN count(transaction_count)=count(*) THEN sum(transaction_count::bigint)::text END,
          CASE WHEN count(cash_collected)=count(*) THEN sum(cash_collected::numeric)::text END,
          CASE WHEN count(DISTINCT sales_source)=1 THEN min(sales_source) ELSE 'MIXED' END,
          CASE WHEN bool_or(data_status='NOT_AVAILABLE') THEN 'NOT_AVAILABLE'
            WHEN bool_or(data_status='SOURCE_REVIEW') THEN 'SOURCE_REVIEW'
            WHEN bool_or(data_status='MULTIPLE_EOD_REPORTS') THEN 'MULTIPLE_EOD_REPORTS'
            WHEN bool_or(data_status='NEEDS_REVIEW') THEN 'NEEDS_REVIEW'
            WHEN bool_or(data_status='EOD_REPORTED_NO_TLOG') THEN 'EOD_REPORTED_NO_TLOG' ELSE 'AVAILABLE' END,
          true
        FROM store_values`, [storeId, businessDate]),
      this.pool.query(`
        SELECT count(*) FILTER (WHERE parse_status='READ_SUCCESSFULLY')::text AS "successfullyProcessed",
          count(*) FILTER (WHERE parse_status='NEEDS_REVIEW' AND COALESCE(parse_error,'') NOT LIKE 'Phase 12 deferred:%')::text AS "needsReview",
          count(*) FILTER (WHERE parse_status='REPEATED_FILE')::text AS "repeatedFiles",
          count(*) FILTER (WHERE parse_status='REJECTED')::text AS "rejectedFiles",
          count(*) FILTER (WHERE parse_error LIKE 'Phase 12 deferred:%')::text AS "deferredFiles"
        FROM source_artifact
        WHERE category NOT LIKE 'MASTER_%'
          AND ($1::text IS NULL OR COALESCE(resolved_store_id,raw_store_id)=$1)`, [storeId]),
      this.pool.query(`
        WITH selected_stores AS (
          SELECT store_id,name FROM store WHERE ($1::text IS NULL OR store_id=$1)
        ),
        missing_tlog AS (
          SELECT s.store_id,s.name, 'MISSING_TLOG' AS code, 1::bigint AS issue_count,
            'No transaction file is recorded for this store and business date, although an end-of-day report exists.' AS detail,
            'Check the Store Data files for this date.' AS next_step,
            ARRAY(SELECT a.file_name FROM source_artifact a WHERE a.category='EOD'
              AND a.business_date=$2::date AND COALESCE(a.resolved_store_id,a.raw_store_id)=s.store_id ORDER BY a.file_name LIMIT 3) AS source_references
          FROM selected_stores s
          WHERE EXISTS (SELECT 1 FROM eod_report_observation e WHERE e.business_date=$2::date AND COALESCE(e.resolved_store_id,e.raw_store_id)=s.store_id)
            AND NOT EXISTS (SELECT 1 FROM source_artifact a WHERE a.category='TLOG' AND a.business_date=$2::date AND COALESCE(a.resolved_store_id,a.raw_store_id)=s.store_id)
        ),
        transaction_review AS (
          SELECT s.store_id,s.name,'TRANSACTIONS_NEED_REVIEW' AS code,count(*)::bigint AS issue_count,
            count(*)::text || ' included transaction(s) have an unresolved review note. Their amounts remain included where calculated; totals are not fully verified.' AS detail,
            'Open Store Data and review the related transaction files.' AS next_step,
            ARRAY(SELECT DISTINCT a.file_name FROM transaction_observation o
              JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
              JOIN source_artifact a USING(artifact_id)
              WHERE o.business_date=$2::date AND COALESCE(o.resolved_store_id,o.raw_store_id)=s.store_id
                AND c.calculation_status='NEEDS_REVIEW' AND c.included_in_sales ORDER BY a.file_name LIMIT 5) AS source_references
          FROM selected_stores s JOIN transaction_observation o ON COALESCE(o.resolved_store_id,o.raw_store_id)=s.store_id AND o.business_date=$2::date
          JOIN transaction_calculation c ON c.observation_id=o.observation_id AND c.calculation_version='tlog-rules-v1'
          WHERE c.calculation_status='NEEDS_REVIEW' AND c.included_in_sales
          GROUP BY s.store_id,s.name
        ),
        source_review AS (
          SELECT s.store_id,s.name,'SOURCE_FILES_NEED_REVIEW' || ':' || a.category AS code,count(*)::bigint AS issue_count,
            count(*)::text || ' ' || a.category || ' file(s) for this business date need review.' AS detail,
            'Open Store Data and check the file reason.' AS next_step,
            array_agg(a.file_name ORDER BY a.file_name) FILTER (WHERE a.file_name IS NOT NULL) AS source_references
          FROM selected_stores s JOIN source_artifact a ON COALESCE(a.resolved_store_id,a.raw_store_id)=s.store_id
          WHERE a.business_date=$2::date AND a.category IN ('TLOG','SHIFT','EOD') AND a.parse_status='NEEDS_REVIEW'
          GROUP BY s.store_id,s.name,a.category
        ),
        deferred_files AS (
          SELECT s.store_id,s.name,'DEFERRED_HUB_FILES' AS code,count(*)::bigint AS issue_count,
            count(*)::text || ' ACK, REJ, or PRICELIST file(s) are deferred and have not been processed by the Connector worker.' AS detail,
            'Open Store Data to review the recorded file status.' AS next_step,
            (array_agg(a.file_name ORDER BY a.file_name))[1:5] AS source_references
          FROM selected_stores s JOIN source_artifact a ON COALESCE(a.resolved_store_id,a.raw_store_id)=s.store_id
          WHERE a.category IN ('ACK','REJ','PRICELIST') AND a.parse_error LIKE 'Phase 12 deferred:%'
          GROUP BY s.store_id,s.name
        )
        SELECT code AS id,store_id AS "storeId",name AS "storeName",issue_count::text AS count,detail,
          next_step AS "nextStep",source_references AS "sourceReferences"
        FROM (SELECT * FROM missing_tlog UNION ALL SELECT * FROM transaction_review UNION ALL SELECT * FROM source_review UNION ALL SELECT * FROM deferred_files) issues
        ORDER BY CASE WHEN code='MISSING_TLOG' THEN 1 WHEN code='TRANSACTIONS_NEED_REVIEW' THEN 2
          WHEN code LIKE 'SOURCE_FILES_NEED_REVIEW:%' THEN 3 ELSE 4 END,store_id,code`, [storeId, businessDate]),
    ]);

    const rows = metricsResult.rows as DashboardMetricRow[];
    const stores = rows.filter((row) => !row.isTotal).map(toStoreMetric);
    const totalRow = rows.find((row) => row.isTotal);
    const imports = importsResult.rows[0] as Record<string, string> | undefined;
    const attention = attentionResult.rows.map((row) => ({
      id: `${row.id}:${row.storeId}`,
      code: row.id,
      storeId: row.storeId,
      storeName: row.storeName,
      count: Number(row.count),
      detail: row.detail,
      nextStep: row.nextStep,
      sourceReferences: row.sourceReferences ?? [],
      href: "#/connector",
      action: "Open Store Data",
    }));

    return {
      businessDate,
      selectedStore: storeId ?? "all",
      summary: totalRow ? {
        netSales: totalRow.netSales,
        totalTransactions: totalRow.transactionCount === null ? null : Number(totalRow.transactionCount),
        cashCollected: totalRow.cashCollected,
        needsReviewTransactions: Number(totalRow.reviewTransactionCount),
        salesSource: totalRow.salesSource,
        dataStatus: totalRow.dataStatus,
      } : { netSales: null, totalTransactions: null, cashCollected: null, needsReviewTransactions: 0, salesSource: "NOT_AVAILABLE", dataStatus: "NOT_AVAILABLE" },
      stores,
      dataImportStatus: {
        successfullyProcessed: Number(imports?.successfullyProcessed ?? 0),
        needsReview: Number(imports?.needsReview ?? 0),
        repeatedFiles: Number(imports?.repeatedFiles ?? 0),
        rejectedFiles: Number(imports?.rejectedFiles ?? 0),
        deferredFiles: Number(imports?.deferredFiles ?? 0),
      },
      needsAttention: attention,
    };
  }
}

interface DashboardMetricRow {
  storeId: string;
  storeName: string;
  tlogFileCount: string;
  readableTlogFileCount: string;
  reviewTlogFileCount: string;
  reviewTransactionCount: string;
  netSales: string | null;
  transactionCount: string | null;
  cashCollected: string | null;
  salesSource: string;
  dataStatus: string;
  isTotal: boolean;
}

function toStoreMetric(row: DashboardMetricRow) {
  return {
    storeId: row.storeId,
    storeName: row.storeName,
    netSales: row.netSales,
    transactionCount: row.transactionCount === null ? null : Number(row.transactionCount),
    cashCollected: row.cashCollected,
    reviewTransactions: Number(row.reviewTransactionCount),
    tlogFileCount: Number(row.tlogFileCount),
    readableTlogFiles: Number(row.readableTlogFileCount),
    reviewTlogFiles: Number(row.reviewTlogFileCount),
    salesSource: row.salesSource,
    dataStatus: row.dataStatus,
  };
}
