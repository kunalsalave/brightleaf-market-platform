CREATE TABLE transaction_observation (
  observation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  artifact_id BIGINT NOT NULL REFERENCES source_artifact (artifact_id),
  record_locator TEXT NOT NULL,
  raw_store_id TEXT NOT NULL,
  resolved_store_id VARCHAR(32) REFERENCES store (store_id),
  source_seq BIGINT NOT NULL CHECK (source_seq > 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('SALE', 'REFUND', 'NO_SALE', 'CASH_DROP')),
  event_status TEXT NOT NULL CHECK (event_status IN ('COMPLETED', 'CANCELLED')),
  business_date DATE NOT NULL,
  raw_device_id TEXT NOT NULL,
  resolved_device_id VARCHAR(64),
  raw_staff_id TEXT NOT NULL,
  resolved_staff_id VARCHAR(64),
  shift_no TEXT NOT NULL,
  started_at_local TIMESTAMP WITHOUT TIME ZONE,
  ended_at_local TIMESTAMP WITHOUT TIME ZONE,
  original_source_seq BIGINT,
  currency_code CHAR(3),
  net_amount NUMERIC(14,2),
  tax_amount NUMERIC(14,2),
  gift_card_load_amount NUMERIC(14,2),
  total_amount NUMERIC(14,2),
  duplicate_status TEXT NOT NULL DEFAULT 'FIRST_SEEN'
    CHECK (duplicate_status IN ('FIRST_SEEN', 'IDENTICAL_REPLAY', 'CONFLICTING_PAYLOAD')),
  payload_sha256 BYTEA NOT NULL CHECK (octet_length(payload_sha256) = 32),
  source_payload JSONB NOT NULL,
  CONSTRAINT transaction_observation_artifact_locator_key UNIQUE (artifact_id, record_locator),
  CONSTRAINT transaction_observation_device_fk
    FOREIGN KEY (resolved_store_id, resolved_device_id) REFERENCES device (store_id, device_id),
  CONSTRAINT transaction_observation_staff_fk
    FOREIGN KEY (resolved_store_id, resolved_staff_id) REFERENCES staff (store_id, staff_id)
);

CREATE TABLE transaction_line (
  observation_id BIGINT NOT NULL REFERENCES transaction_observation (observation_id),
  line_no INTEGER NOT NULL CHECK (line_no > 0),
  item_code TEXT,
  variant TEXT,
  description TEXT,
  department_code TEXT,
  quantity NUMERIC(14,3) NOT NULL,
  unit_price NUMERIC(14,2) NOT NULL,
  line_amount NUMERIC(14,2) NOT NULL,
  tax_group_code TEXT,
  line_status TEXT,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (observation_id, line_no)
);

CREATE TABLE transaction_tax (
  observation_id BIGINT NOT NULL REFERENCES transaction_observation (observation_id),
  tax_group_code TEXT NOT NULL,
  taxable_amount NUMERIC(14,2) NOT NULL,
  tax_amount NUMERIC(14,2) NOT NULL,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (observation_id, tax_group_code)
);

CREATE TABLE transaction_tender (
  observation_id BIGINT NOT NULL REFERENCES transaction_observation (observation_id),
  tender_no SMALLINT NOT NULL CHECK (tender_no > 0),
  tender_type TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  raw_account_id TEXT,
  resolved_account_id VARCHAR(64) REFERENCES business_account (account_id),
  source_payload JSONB NOT NULL,
  PRIMARY KEY (observation_id, tender_no)
);

CREATE TABLE gift_card_load (
  observation_id BIGINT NOT NULL REFERENCES transaction_observation (observation_id),
  load_no SMALLINT NOT NULL CHECK (load_no > 0),
  action TEXT NOT NULL,
  card_last4 TEXT,
  amount NUMERIC(14,2) NOT NULL,
  source_payload JSONB NOT NULL,
  PRIMARY KEY (observation_id, load_no)
);

CREATE TABLE cash_drop_detail (
  observation_id BIGINT PRIMARY KEY REFERENCES transaction_observation (observation_id),
  amount NUMERIC(14,2) NOT NULL,
  drop_status TEXT NOT NULL CHECK (drop_status IN ('OK', 'CANCELLED')),
  envelope TEXT,
  source_payload JSONB NOT NULL
);

CREATE TABLE transaction_import_issue (
  issue_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  artifact_id BIGINT NOT NULL REFERENCES source_artifact (artifact_id),
  record_locator TEXT NOT NULL,
  issue_type TEXT NOT NULL CHECK (issue_type IN ('REJECTED', 'NEEDS_REVIEW')),
  raw_store_id TEXT,
  raw_source_seq TEXT,
  reason TEXT NOT NULL,
  payload_sha256 BYTEA NOT NULL CHECK (octet_length(payload_sha256) = 32),
  source_payload JSONB NOT NULL,
  CONSTRAINT transaction_import_issue_artifact_locator_type_key UNIQUE (artifact_id, record_locator, issue_type)
);

CREATE INDEX transaction_observation_store_business_date_idx
  ON transaction_observation (resolved_store_id, business_date, event_type, event_status);
CREATE INDEX transaction_observation_raw_identity_idx
  ON transaction_observation (raw_store_id, source_seq);
CREATE INDEX transaction_observation_payload_sha256_idx
  ON transaction_observation (payload_sha256);
CREATE INDEX transaction_observation_artifact_idx
  ON transaction_observation (artifact_id);
CREATE INDEX transaction_line_item_code_idx
  ON transaction_line (item_code) WHERE item_code IS NOT NULL;
CREATE INDEX transaction_tender_account_idx
  ON transaction_tender (resolved_account_id) WHERE resolved_account_id IS NOT NULL;
CREATE INDEX transaction_import_issue_artifact_idx
  ON transaction_import_issue (artifact_id, issue_type);
