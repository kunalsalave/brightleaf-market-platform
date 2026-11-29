import type { Pool } from "pg";

export class TransactionCalculationReadRepository {
  private readonly pool: Pick<Pool, "query">;
  constructor(pool: Pick<Pool, "query">) { this.pool = pool; }

  async findByObservationId(observationId: string) {
    const result = await this.pool.query(`
      SELECT o.observation_id::text AS "observationId",o.raw_store_id AS "storeId",o.source_seq::text AS "sourceSequence",
        o.event_type AS "eventType",o.event_status AS "eventStatus",o.duplicate_status AS "duplicateStatus",
        c.calculation_id::text AS "calculationId",c.calculation_version AS "calculationVersion",
        c.calculation_status AS "calculationStatus",c.included_in_sales AS "includedInSales",
        c.net_sales::text AS "netSales",c.tax_total::text AS "taxTotal",c.gift_card_load_total::text AS "giftCardLoadTotal",
        c.grand_total::text AS "grandTotal",c.tender_total::text AS "tenderTotal",c.tender_difference::text AS "tenderDifference",
        c.calculated_at AS "calculatedAt"
      FROM transaction_observation o
      LEFT JOIN transaction_calculation c ON c.observation_id=o.observation_id
        AND c.calculation_version='tlog-rules-v1'
      WHERE o.observation_id=$1::bigint`, [observationId]);
    const row = result.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    const calculationId = row.calculationId as string | null;
    if (!calculationId) return { transaction: this.transactionSummary(row), calculation: null, taxGroups: [], issues: [], sourceIssues: [] };
    const [taxRows, issues, sourceIssues] = await Promise.all([
      this.pool.query(`SELECT tax_group_code AS "taxGroupCode",taxable_base::text AS "taxableBase",tax_rate::text AS "taxRate",
        calculated_tax::text AS "calculatedTax",reported_taxable_amount::text AS "reportedTaxableAmount",
        reported_tax_amount::text AS "reportedTaxAmount",tax_difference::text AS "taxDifference"
        FROM transaction_tax_calculation WHERE calculation_id=$1::bigint ORDER BY tax_group_code`, [calculationId]),
      this.pool.query(`SELECT issue_code AS code,issue_key AS key,severity,message FROM transaction_calculation_issue
        WHERE calculation_id=$1::bigint ORDER BY issue_id`, [calculationId]),
      this.pool.query(`SELECT issue_type AS type,raw_source_seq AS "sourceSequence",reason
        FROM transaction_import_issue WHERE artifact_id=(SELECT artifact_id FROM transaction_observation WHERE observation_id=$1::bigint)
          AND record_locator=(SELECT record_locator FROM transaction_observation WHERE observation_id=$1::bigint)
        ORDER BY issue_id`, [observationId]),
    ]);
    return {
      transaction: this.transactionSummary(row),
      calculation: {
        version: row.calculationVersion,
        status: row.calculationStatus,
        includedInSales: row.includedInSales,
        netSales: row.netSales,
        taxTotal: row.taxTotal,
        giftCardLoadTotal: row.giftCardLoadTotal,
        grandTotal: row.grandTotal,
        tenderTotal: row.tenderTotal,
        tenderDifference: row.tenderDifference,
        calculatedAt: row.calculatedAt,
      },
      taxGroups: taxRows.rows,
      issues: issues.rows,
      sourceIssues: sourceIssues.rows,
    };
  }

  private transactionSummary(row: Record<string, unknown>) {
    return {
      observationId: row.observationId,
      storeId: row.storeId,
      sourceSequence: row.sourceSequence,
      eventType: row.eventType,
      eventStatus: row.eventStatus,
      duplicateStatus: row.duplicateStatus,
    };
  }
}
