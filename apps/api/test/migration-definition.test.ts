import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/001_foundation_master_data.sql", import.meta.url), "utf8");
const transactionMigration = await readFile(new URL("../migrations/002_transaction_persistence.sql", import.meta.url), "utf8");
const calculationMigration = await readFile(new URL("../migrations/003_transaction_calculations.sql", import.meta.url), "utf8");
const summaryMigration = await readFile(new URL("../migrations/004_summary_persistence.sql", import.meta.url), "utf8");
const priceManagementMigration = await readFile(new URL("../migrations/005_price_management.sql", import.meta.url), "utf8");
const invoiceMigration = await readFile(new URL("../migrations/006_invoice_processing.sql", import.meta.url), "utf8");
const geminiMigration = await readFile(new URL("../migrations/007_gemini_invoice_provider.sql", import.meta.url), "utf8");
const rejectionMigration = await readFile(new URL("../migrations/008_invoice_rejection.sql", import.meta.url), "utf8");

test("invoice rejection migration allows rejecting invoices and their reviews", () => {
  assert.match(rejectionMigration, /ALTER TABLE invoice\s+DROP CONSTRAINT invoice_status_check/i);
  assert.match(rejectionMigration, /CHECK \(status IN \('UPLOADED', 'PROCESSING', 'EXTRACTED', 'NEEDS_REVIEW', 'VERIFIED', 'REJECTED', 'FAILED'\)\)/i);
  assert.match(rejectionMigration, /ALTER TABLE invoice_review\s+DROP CONSTRAINT invoice_review_review_status_check/i);
  assert.match(rejectionMigration, /CHECK \(review_status IN \('IN_PROGRESS', 'VERIFIED', 'REJECTED'\)\)/i);
  assert.doesNotMatch(rejectionMigration, /\b(DROP TABLE|TRUNCATE|DELETE FROM)\b/i);
});

test("invoice processing migration retains immutable uploads, extraction attempts, and separately verified values", () => {
  for (const table of ["invoice", "invoice_extraction", "invoice_extracted_line", "invoice_verification", "invoice_review", "invoice_header_review", "invoice_line_review"]) {
    assert.match(invoiceMigration, new RegExp(`CREATE TABLE ${table} \\(`, "i"));
  }
  assert.match(invoiceMigration, /sha256 BYTEA NOT NULL UNIQUE/i);
  assert.match(invoiceMigration, /REFERENCES source_artifact/i);
  assert.match(invoiceMigration, /verified_subtotal NUMERIC\(14,2\)/i);
  assert.match(invoiceMigration, /verified_quantity NUMERIC\(14,3\)/i);
  assert.match(invoiceMigration, /verification_checks JSONB/i);
  assert.doesNotMatch(invoiceMigration, /\b(FLOAT|REAL|DOUBLE PRECISION)\b/i);
});

test("Gemini migration keeps invoice tables intact and allows recording the selected provider", () => {
  assert.match(geminiMigration, /ALTER TABLE invoice_extraction\s+DROP CONSTRAINT invoice_extraction_method_check/i);
  assert.match(geminiMigration, /CHECK \(method IN \('OPENAI_RESPONSES', 'GEMINI_API'\)\)/i);
  assert.doesNotMatch(geminiMigration, /\b(DROP TABLE|TRUNCATE|DELETE FROM)\b/i);
});

test("price management migration keeps catalog snapshots and exact-decimal change records auditable", () => {
  for (const table of ["price_list_snapshot", "catalog_department", "catalog_tax_group", "catalog_item", "price_change_batch", "price_change_item"]) {
    assert.match(priceManagementMigration, new RegExp(`CREATE TABLE ${table} \\(`, "i"));
  }
  assert.match(priceManagementMigration, /artifact_id BIGINT NOT NULL UNIQUE REFERENCES source_artifact/i);
  assert.match(priceManagementMigration, /price NUMERIC\(8,2\)/i);
  assert.match(priceManagementMigration, /requested_price NUMERIC\(8,2\)/i);
  assert.match(priceManagementMigration, /UNIQUE \(store_id, change_id\)/i);
  assert.match(priceManagementMigration, /request_file_sha256 BYTEA/i);
  assert.match(priceManagementMigration, /result_artifact_id BIGINT REFERENCES source_artifact/i);
  assert.doesNotMatch(priceManagementMigration, /\b(FLOAT|REAL|DOUBLE PRECISION)\b/i);
});

test("foundation migration indexes source artifacts by digest and category, store, and date", () => {
  assert.match(migration, /CREATE INDEX source_artifact_sha256_idx\s+ON source_artifact\s*\(sha256\)/i);
  assert.match(migration, /CREATE INDEX source_artifact_category_store_date_observed_idx\s+ON source_artifact\s*\(category,\s*raw_store_id,\s*business_date,\s*observed_at DESC\)/i);
  assert.match(migration, /CREATE INDEX source_artifact_store_date_observed_idx\s+ON source_artifact\s*\(resolved_store_id,\s*business_date,\s*observed_at DESC\)/i);
});

test("foundation migration constrains observed device types and stores supplied master labels", () => {
  assert.match(migration, /device_type TEXT CONSTRAINT device_device_type_check\s+CHECK\s*\(device_type IS NULL OR device_type IN \('COUNTER',\s*'SELF_CHECKOUT'\)\)/i);
  assert.match(migration, /display_name TEXT/i);
  assert.match(migration, /city TEXT/i);
  assert.match(migration, /state TEXT/i);
});

test("transaction migration preserves occurrence identity, exact amounts, and source conflicts", () => {
  for (const table of ["transaction_observation", "transaction_line", "transaction_tax", "transaction_tender", "gift_card_load", "cash_drop_detail", "transaction_import_issue"]) {
    assert.match(transactionMigration, new RegExp(`CREATE TABLE ${table} \\(`, "i"));
  }
  assert.match(transactionMigration, /UNIQUE \(artifact_id, record_locator\)/i);
  assert.doesNotMatch(transactionMigration, /UNIQUE\s*\(raw_store_id,\s*source_seq\)/i);
  assert.match(transactionMigration, /duplicate_status TEXT NOT NULL[\s\S]*?CONFLICTING_PAYLOAD/);
  assert.match(transactionMigration, /quantity NUMERIC\(14,3\)/i);
  assert.match(transactionMigration, /line_amount NUMERIC\(14,2\)/i);
  assert.match(transactionMigration, /amount NUMERIC\(14,2\)/i);
  assert.match(transactionMigration, /started_at_local TIMESTAMP WITHOUT TIME ZONE/i);
  assert.match(transactionMigration, /transaction_import_issue/);
});

test("calculation migration keeps derived results separate and recalculation idempotent", () => {
  assert.match(calculationMigration, /CREATE TABLE transaction_calculation\s*\(/i);
  assert.match(calculationMigration, /UNIQUE \(observation_id, calculation_version\)/i);
  assert.match(calculationMigration, /REFERENCES transaction_observation \(observation_id\)/i);
  assert.match(calculationMigration, /net_sales NUMERIC\(14,2\)/i);
  assert.match(calculationMigration, /tax_rate NUMERIC\(7,6\)/i);
  assert.match(calculationMigration, /CREATE TABLE transaction_tax_calculation\s*\(/i);
  assert.match(calculationMigration, /CREATE TABLE transaction_calculation_issue\s*\(/i);
  assert.doesNotMatch(calculationMigration, /\b(FLOAT|REAL|DOUBLE PRECISION)\b/i);
});

test("summary migration preserves source observations, details, decimal fields and audit states", () => {
  for (const table of ["shift_report_observation", "shift_tender_total", "shift_account_charge", "eod_report_observation", "eod_department_total", "eod_tax_total", "eod_tender_total", "eod_account_charge"]) {
    assert.match(summaryMigration, new RegExp(`CREATE TABLE ${table} \\(`, "i"));
  }
  assert.match(summaryMigration, /artifact_id BIGINT NOT NULL UNIQUE REFERENCES source_artifact/i);
  assert.match(summaryMigration, /observation_state TEXT NOT NULL CHECK[\s\S]*?CONFLICTING_PAYLOAD/i);
  assert.match(summaryMigration, /closed_at_local TIMESTAMP WITHOUT TIME ZONE/i);
  assert.match(summaryMigration, /closed_at_tz TIMESTAMPTZ/i);
  assert.match(summaryMigration, /account_charges_present BOOLEAN NOT NULL/i);
  assert.match(summaryMigration, /quantity NUMERIC\(14,3\)/i);
  assert.doesNotMatch(summaryMigration, /\b(FLOAT|REAL|DOUBLE PRECISION)\b/i);
  assert.match(summaryMigration, /REFERENCES business_account \(account_id\)/i);
});
