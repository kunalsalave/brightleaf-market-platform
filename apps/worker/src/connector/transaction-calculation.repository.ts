import type { Pool, PoolClient } from "pg";
import type {
  CalculationGiftCardLoadInput,
  CalculationLineInput,
  CalculationSourceIssueInput,
  CalculationTaxInput,
  CalculationTenderInput,
  TransactionCalculationInput,
  TransactionCalculationResult,
} from "@brightleaf/shared";
import type { TransactionCalculationRepositoryPort, TransactionCalculationUnitOfWork } from "./transaction-calculation.service.ts";

const calculationLockId = "72431099120260802";

class SqlTransactionCalculationUnitOfWork implements TransactionCalculationUnitOfWork {
  private readonly client: PoolClient;
  constructor(client: PoolClient) { this.client = client; }

  async loadTransactions(filter?: { artifactIds?: string[]; missingVersion?: string }): Promise<TransactionCalculationInput[]> {
    if (filter?.artifactIds && filter.artifactIds.length === 0) return [];
    const observations = await this.client.query(`
      SELECT o.observation_id::text AS "observationId", o.raw_store_id AS "rawStoreId", o.source_seq::text AS "sourceSeq",
        o.event_type AS "eventType", o.event_status AS "eventStatus", o.duplicate_status AS "duplicateStatus",
        o.net_amount::text AS "reportedNetAmount", o.tax_amount::text AS "reportedTaxAmount",
        o.gift_card_load_amount::text AS "reportedGiftCardLoadAmount", o.total_amount::text AS "reportedTotalAmount"
      FROM transaction_observation o
      WHERE ($1::bigint[] IS NULL OR o.artifact_id=ANY($1::bigint[]))
        AND ($2::text IS NULL OR NOT EXISTS (SELECT 1 FROM transaction_calculation c WHERE c.observation_id=o.observation_id AND c.calculation_version=$2))
      ORDER BY o.observation_id`, [filter?.artifactIds ?? null, filter?.missingVersion ?? null]);
    const byId = new Map<string, TransactionCalculationInput>();
    for (const row of observations.rows) byId.set(row.observationId, {
      ...row,
      lines: [], taxes: [], tenders: [], giftCardLoads: [], sourceIssues: [],
    });
    if (byId.size === 0) return [];

    const observationIds = [...byId.keys()];
    const lines = await this.client.query(`
      SELECT observation_id::text AS "observationId", line_no AS "lineNo", department_code AS "departmentCode",
        quantity::text AS quantity, unit_price::text AS "unitPrice", line_amount::text AS "lineAmount",
        tax_group_code AS "taxGroupCode", line_status AS "lineStatus"
      FROM transaction_line WHERE observation_id=ANY($1::bigint[]) ORDER BY observation_id,line_no`, [observationIds]);
    for (const row of lines.rows) byId.get(row.observationId)?.lines.push(row as CalculationLineInput);

    const taxes = await this.client.query(`
      SELECT observation_id::text AS "observationId", tax_group_code AS "taxGroupCode",
        taxable_amount::text AS "taxableAmount", tax_amount::text AS "taxAmount"
      FROM transaction_tax WHERE observation_id=ANY($1::bigint[]) ORDER BY observation_id,tax_group_code`, [observationIds]);
    for (const row of taxes.rows) byId.get(row.observationId)?.taxes.push(row as CalculationTaxInput);

    const tenders = await this.client.query(`
      SELECT observation_id::text AS "observationId", tender_no AS "tenderNo", tender_type AS "tenderType", amount::text AS amount
      FROM transaction_tender WHERE observation_id=ANY($1::bigint[]) ORDER BY observation_id,tender_no`, [observationIds]);
    for (const row of tenders.rows) byId.get(row.observationId)?.tenders.push(row as CalculationTenderInput);

    const loads = await this.client.query(`
      SELECT observation_id::text AS "observationId", load_no AS "loadNo", amount::text AS amount
      FROM gift_card_load WHERE observation_id=ANY($1::bigint[]) ORDER BY observation_id,load_no`, [observationIds]);
    for (const row of loads.rows) byId.get(row.observationId)?.giftCardLoads.push(row as CalculationGiftCardLoadInput);

    const sourceIssues = await this.client.query(`
      SELECT o.observation_id::text AS "observationId", i.issue_id::text AS "issueId", i.issue_type AS "issueType", i.reason
      FROM transaction_import_issue i JOIN transaction_observation o
        ON o.artifact_id=i.artifact_id AND o.record_locator=i.record_locator
      WHERE o.observation_id=ANY($1::bigint[])`, [observationIds]);
    for (const row of sourceIssues.rows) {
      byId.get(row.observationId)?.sourceIssues.push({
        issueId: row.issueId,
        issueType: row.issueType,
        reason: row.reason,
      } as CalculationSourceIssueInput);
    }
    return [...byId.values()];
  }

  async saveCalculations(version: string, results: TransactionCalculationResult[], overwriteExisting = true): Promise<void> {
    if (!results.length) return;
    const input = results.map((result) => ({
      observation_id: result.observationId,
      calculation_version: version,
      calculation_status: result.calculationStatus,
      included_in_sales: result.includedInSales,
      net_sales: result.netSales,
      tax_total: result.taxTotal,
      gift_card_load_total: result.giftCardLoadTotal,
      grand_total: result.grandTotal,
      tender_total: result.tenderTotal,
      tender_difference: result.tenderDifference,
    }));
    const conflictHandling = overwriteExisting ? `DO UPDATE SET
        calculation_status=EXCLUDED.calculation_status,included_in_sales=EXCLUDED.included_in_sales,
        net_sales=EXCLUDED.net_sales,tax_total=EXCLUDED.tax_total,gift_card_load_total=EXCLUDED.gift_card_load_total,
        grand_total=EXCLUDED.grand_total,tender_total=EXCLUDED.tender_total,tender_difference=EXCLUDED.tender_difference,
        calculated_at=now()` : "DO NOTHING";
    const persisted = await this.client.query<{ observationId: string; calculationId: string }>(`
      INSERT INTO transaction_calculation
        (observation_id,calculation_version,calculation_status,included_in_sales,net_sales,tax_total,
         gift_card_load_total,grand_total,tender_total,tender_difference)
      SELECT i.observation_id::bigint,i.calculation_version,i.calculation_status,i.included_in_sales,
        i.net_sales::numeric,i.tax_total::numeric,i.gift_card_load_total::numeric,i.grand_total::numeric,
        i.tender_total::numeric,i.tender_difference::numeric
      FROM jsonb_to_recordset($1::jsonb) AS i(observation_id text,calculation_version text,calculation_status text,
        included_in_sales boolean,net_sales text,tax_total text,gift_card_load_total text,grand_total text,tender_total text,tender_difference text)
      ON CONFLICT (observation_id,calculation_version) ${conflictHandling}
      RETURNING observation_id::text AS "observationId",calculation_id::text AS "calculationId"`, [JSON.stringify(input)]);
    const ids = new Map(persisted.rows.map((row) => [row.observationId, row.calculationId]));
    const calculationIds = [...ids.values()];
    await this.client.query("DELETE FROM transaction_tax_calculation WHERE calculation_id=ANY($1::bigint[])", [calculationIds]);
    await this.client.query("DELETE FROM transaction_calculation_issue WHERE calculation_id=ANY($1::bigint[])", [calculationIds]);

    const taxRows: Array<Record<string, unknown>> = [];
    const issueRows: Array<Record<string, unknown>> = [];
    for (const result of results) {
      const calculationId = ids.get(result.observationId);
      if (!calculationId) {
        if (!overwriteExisting) continue;
        throw new Error(`No calculation ID was returned for transaction ${result.observationId}.`);
      }
      for (const group of result.taxGroups) taxRows.push({
        calculation_id: calculationId,
        tax_group_code: group.taxGroupCode,
        taxable_base: group.taxableBase,
        tax_rate: group.taxRate,
        calculated_tax: group.calculatedTax,
        reported_taxable_amount: group.reportedTaxableAmount,
        reported_tax_amount: group.reportedTaxAmount,
        tax_difference: group.taxDifference,
      });
      for (const issue of result.issues) issueRows.push({
        calculation_id: calculationId,
        issue_code: issue.code,
        issue_key: issue.key,
        severity: issue.severity,
        message: issue.message,
      });
    }
    if (taxRows.length) await this.client.query(`
      INSERT INTO transaction_tax_calculation
        (calculation_id,tax_group_code,taxable_base,tax_rate,calculated_tax,reported_taxable_amount,reported_tax_amount,tax_difference)
      SELECT i.calculation_id::bigint,i.tax_group_code,i.taxable_base::numeric,i.tax_rate::numeric,i.calculated_tax::numeric,
        i.reported_taxable_amount::numeric,i.reported_tax_amount::numeric,i.tax_difference::numeric
      FROM jsonb_to_recordset($1::jsonb) AS i(calculation_id text,tax_group_code text,taxable_base text,tax_rate text,
        calculated_tax text,reported_taxable_amount text,reported_tax_amount text,tax_difference text)`, [JSON.stringify(taxRows)]);
    if (issueRows.length) await this.client.query(`
      INSERT INTO transaction_calculation_issue (calculation_id,issue_code,issue_key,severity,message)
      SELECT i.calculation_id::bigint,i.issue_code,i.issue_key,i.severity,i.message
      FROM jsonb_to_recordset($1::jsonb) AS i(calculation_id text,issue_code text,issue_key text,severity text,message text)`, [JSON.stringify(issueRows)]);
  }
}

export class TransactionCalculationSqlRepository implements TransactionCalculationRepositoryPort {
  private readonly pool: Pick<Pool, "connect">;
  constructor(pool: Pick<Pool, "connect">) { this.pool = pool; }

  async withTransaction<T>(operation: (transaction: TransactionCalculationUnitOfWork) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [calculationLockId]);
      const report = await operation(new SqlTransactionCalculationUnitOfWork(client));
      await client.query("COMMIT");
      return report;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
