CREATE TABLE shift_report_observation (
  shift_report_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  artifact_id BIGINT NOT NULL UNIQUE REFERENCES source_artifact (artifact_id),
  record_locator TEXT NOT NULL DEFAULT '$summary',
  raw_store_id TEXT NOT NULL,
  resolved_store_id VARCHAR(32) REFERENCES store (store_id),
  raw_device_id TEXT,
  resolved_device_id VARCHAR(64),
  raw_staff_id TEXT,
  resolved_staff_id VARCHAR(64),
  business_date DATE NOT NULL,
  shift_no TEXT NOT NULL,
  closed_at_source TEXT NOT NULL,
  closed_at_local TIMESTAMP WITHOUT TIME ZONE,
  closed_at_tz TIMESTAMPTZ,
  opening_float NUMERIC(14,2),
  counted_cash NUMERIC(14,2),
  gift_card_load_count BIGINT,
  gift_card_load_amount NUMERIC(14,2),
  cash_drop_count BIGINT,
  cash_drop_amount NUMERIC(14,2),
  cash_drop_cancelled_count BIGINT,
  exception_line_voids BIGINT,
  exception_line_void_amount NUMERIC(14,2),
  exception_cancelled_transactions BIGINT,
  exception_cancelled_amount NUMERIC(14,2),
  exception_refunds BIGINT,
  exception_refund_amount NUMERIC(14,2),
  exception_no_sales BIGINT,
  account_charges_present BOOLEAN NOT NULL,
  observation_state TEXT NOT NULL CHECK (observation_state IN ('FIRST_SEEN','IDENTICAL_REPLAY','CONFLICTING_PAYLOAD')),
  payload_sha256 BYTEA NOT NULL CHECK (octet_length(payload_sha256) = 32),
  source_payload JSONB NOT NULL,
  CONSTRAINT shift_report_device_fk FOREIGN KEY (resolved_store_id, resolved_device_id) REFERENCES device (store_id, device_id),
  CONSTRAINT shift_report_staff_fk FOREIGN KEY (resolved_store_id, resolved_staff_id) REFERENCES staff (store_id, staff_id),
  CONSTRAINT shift_report_close_time_check CHECK ((closed_at_local IS NULL) <> (closed_at_tz IS NULL)),
  CONSTRAINT shift_report_locator_key UNIQUE (artifact_id, record_locator)
);

CREATE TABLE shift_tender_total (
  shift_report_id BIGINT NOT NULL REFERENCES shift_report_observation (shift_report_id),
  payment_no SMALLINT NOT NULL CHECK (payment_no > 0),
  tender_type TEXT NOT NULL,
  tender_count BIGINT,
  amount NUMERIC(14,2) NOT NULL,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (shift_report_id, payment_no)
);

CREATE TABLE shift_account_charge (
  shift_report_id BIGINT NOT NULL REFERENCES shift_report_observation (shift_report_id),
  charge_no SMALLINT NOT NULL CHECK (charge_no > 0),
  raw_account_id TEXT NOT NULL,
  resolved_account_id VARCHAR(64) REFERENCES business_account (account_id),
  source_sequence BIGINT,
  amount NUMERIC(14,2) NOT NULL,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (shift_report_id, charge_no)
);

CREATE TABLE eod_report_observation (
  eod_report_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  artifact_id BIGINT NOT NULL UNIQUE REFERENCES source_artifact (artifact_id),
  record_locator TEXT NOT NULL DEFAULT '$summary',
  raw_store_id TEXT NOT NULL,
  resolved_store_id VARCHAR(32) REFERENCES store (store_id),
  raw_device_id TEXT,
  report_scope TEXT,
  business_date DATE NOT NULL,
  closed_at_source TEXT NOT NULL,
  closed_at_local TIMESTAMP WITHOUT TIME ZONE,
  closed_at_tz TIMESTAMPTZ,
  transaction_count BIGINT,
  net_sales NUMERIC(14,2),
  tax_total NUMERIC(14,2),
  gift_card_load_total NUMERIC(14,2),
  grand_total NUMERIC(14,2),
  gift_card_load_count BIGINT,
  gift_card_load_amount NUMERIC(14,2),
  cash_drop_count BIGINT,
  cash_drop_amount NUMERIC(14,2),
  cash_drop_cancelled_count BIGINT,
  exception_line_voids BIGINT,
  exception_line_void_amount NUMERIC(14,2),
  exception_cancelled_transactions BIGINT,
  exception_cancelled_amount NUMERIC(14,2),
  exception_refunds BIGINT,
  exception_refund_amount NUMERIC(14,2),
  exception_no_sales BIGINT,
  account_charges_present BOOLEAN NOT NULL,
  observation_state TEXT NOT NULL CHECK (observation_state IN ('FIRST_SEEN','IDENTICAL_REPLAY','CONFLICTING_PAYLOAD')),
  payload_sha256 BYTEA NOT NULL CHECK (octet_length(payload_sha256) = 32),
  source_payload JSONB NOT NULL,
  CONSTRAINT eod_report_close_time_check CHECK ((closed_at_local IS NULL) <> (closed_at_tz IS NULL)),
  CONSTRAINT eod_report_locator_key UNIQUE (artifact_id, record_locator)
);

CREATE TABLE eod_department_total (
  eod_report_id BIGINT NOT NULL REFERENCES eod_report_observation (eod_report_id),
  department_no SMALLINT NOT NULL CHECK (department_no > 0),
  department_code TEXT NOT NULL,
  department_name TEXT,
  quantity NUMERIC(14,3) NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (eod_report_id, department_no)
);

CREATE TABLE eod_tax_total (
  eod_report_id BIGINT NOT NULL REFERENCES eod_report_observation (eod_report_id),
  tax_no SMALLINT NOT NULL CHECK (tax_no > 0),
  tax_group_code TEXT NOT NULL,
  taxable_amount NUMERIC(14,2) NOT NULL,
  tax_amount NUMERIC(14,2) NOT NULL,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (eod_report_id, tax_no)
);

CREATE TABLE eod_tender_total (
  eod_report_id BIGINT NOT NULL REFERENCES eod_report_observation (eod_report_id),
  payment_no SMALLINT NOT NULL CHECK (payment_no > 0),
  tender_type TEXT NOT NULL,
  tender_count BIGINT,
  amount NUMERIC(14,2) NOT NULL,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (eod_report_id, payment_no)
);

CREATE TABLE eod_account_charge (
  eod_report_id BIGINT NOT NULL REFERENCES eod_report_observation (eod_report_id),
  charge_no SMALLINT NOT NULL CHECK (charge_no > 0),
  raw_account_id TEXT NOT NULL,
  resolved_account_id VARCHAR(64) REFERENCES business_account (account_id),
  source_sequence BIGINT,
  amount NUMERIC(14,2) NOT NULL,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (eod_report_id, charge_no)
);

CREATE INDEX shift_report_store_date_idx ON shift_report_observation (resolved_store_id, business_date, shift_no);
CREATE INDEX shift_report_raw_store_date_idx ON shift_report_observation (raw_store_id, business_date, shift_no);
CREATE INDEX shift_report_state_date_idx ON shift_report_observation (observation_state, business_date DESC);
CREATE INDEX shift_report_payload_sha256_idx ON shift_report_observation (payload_sha256);
CREATE INDEX shift_account_charge_account_idx ON shift_account_charge (raw_account_id, shift_report_id);

CREATE INDEX eod_report_store_date_idx ON eod_report_observation (resolved_store_id, business_date);
CREATE INDEX eod_report_raw_store_date_idx ON eod_report_observation (raw_store_id, business_date);
CREATE INDEX eod_report_state_date_idx ON eod_report_observation (observation_state, business_date DESC);
CREATE INDEX eod_report_payload_sha256_idx ON eod_report_observation (payload_sha256);
CREATE INDEX eod_department_code_idx ON eod_department_total (department_code, eod_report_id);
CREATE INDEX eod_account_charge_account_idx ON eod_account_charge (raw_account_id, eod_report_id);
