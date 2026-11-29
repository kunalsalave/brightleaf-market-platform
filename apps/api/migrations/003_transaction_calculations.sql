CREATE TABLE transaction_calculation (
  calculation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  observation_id BIGINT NOT NULL REFERENCES transaction_observation (observation_id),
  calculation_version TEXT NOT NULL,
  calculation_status TEXT NOT NULL CHECK (calculation_status IN (
    'CALCULATED', 'NEEDS_REVIEW', 'EXCLUDED_CANCELLED', 'EXCLUDED_NON_SALE',
    'EXCLUDED_IDENTICAL_REPLAY', 'EXCLUDED_CONFLICT'
  )),
  included_in_sales BOOLEAN NOT NULL,
  net_sales NUMERIC(14,2),
  tax_total NUMERIC(14,2),
  gift_card_load_total NUMERIC(14,2),
  grand_total NUMERIC(14,2),
  tender_total NUMERIC(14,2),
  tender_difference NUMERIC(14,2),
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (observation_id, calculation_version)
);

CREATE TABLE transaction_tax_calculation (
  calculation_id BIGINT NOT NULL REFERENCES transaction_calculation (calculation_id),
  tax_group_code TEXT NOT NULL,
  taxable_base NUMERIC(14,2) NOT NULL,
  tax_rate NUMERIC(7,6) NOT NULL,
  calculated_tax NUMERIC(14,2) NOT NULL,
  reported_taxable_amount NUMERIC(14,2),
  reported_tax_amount NUMERIC(14,2),
  tax_difference NUMERIC(14,2),
  PRIMARY KEY (calculation_id, tax_group_code)
);

CREATE TABLE transaction_calculation_issue (
  issue_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  calculation_id BIGINT NOT NULL REFERENCES transaction_calculation (calculation_id),
  issue_code TEXT NOT NULL,
  issue_key TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL CHECK (severity IN ('WARNING', 'ERROR')),
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (calculation_id, issue_code, issue_key)
);

CREATE INDEX transaction_calculation_status_idx
  ON transaction_calculation (calculation_status, calculated_at DESC);
CREATE INDEX transaction_calculation_observation_idx
  ON transaction_calculation (observation_id, calculation_version);
CREATE INDEX transaction_calculation_issue_lookup_idx
  ON transaction_calculation_issue (issue_code, severity, calculation_id);
