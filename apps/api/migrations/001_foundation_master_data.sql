CREATE TABLE store (
  store_id VARCHAR(32) PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT,
  city TEXT,
  state TEXT,
  timezone_name TEXT,
  source_artifact_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE source_artifact (
  artifact_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  relative_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  category TEXT NOT NULL,
  format TEXT,
  schema_version TEXT,
  raw_store_id TEXT,
  resolved_store_id VARCHAR(32),
  business_date DATE,
  batch_seq BIGINT,
  source_created_at TIMESTAMPTZ,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sha256 BYTEA NOT NULL CHECK (octet_length(sha256) = 32),
  byte_length BIGINT CHECK (byte_length >= 0),
  parse_status TEXT NOT NULL,
  parse_error TEXT,
  CONSTRAINT source_artifact_relative_path_sha256_key UNIQUE (relative_path, sha256),
  CONSTRAINT source_artifact_resolved_store_fk FOREIGN KEY (resolved_store_id) REFERENCES store (store_id)
);

ALTER TABLE store
  ADD CONSTRAINT store_source_artifact_fk FOREIGN KEY (source_artifact_id) REFERENCES source_artifact (artifact_id);

CREATE TABLE device (
  store_id VARCHAR(32) NOT NULL REFERENCES store (store_id),
  device_id VARCHAR(64) NOT NULL,
  device_type TEXT CONSTRAINT device_device_type_check
    CHECK (device_type IS NULL OR device_type IN ('COUNTER', 'SELF_CHECKOUT')),
  display_name TEXT,
  source_artifact_id BIGINT REFERENCES source_artifact (artifact_id),
  PRIMARY KEY (store_id, device_id)
);

CREATE TABLE staff (
  store_id VARCHAR(32) NOT NULL REFERENCES store (store_id),
  staff_id VARCHAR(64) NOT NULL,
  display_name TEXT,
  role TEXT,
  source_artifact_id BIGINT REFERENCES source_artifact (artifact_id),
  PRIMARY KEY (store_id, staff_id)
);

CREATE TABLE business_account (
  account_id VARCHAR(64) PRIMARY KEY,
  home_store_id VARCHAR(32) REFERENCES store (store_id),
  name TEXT NOT NULL,
  credit_limit NUMERIC(14,2) CHECK (credit_limit >= 0),
  terms_code TEXT,
  current_status TEXT,
  source_artifact_id BIGINT REFERENCES source_artifact (artifact_id)
);

CREATE INDEX source_artifact_store_date_observed_idx
  ON source_artifact (resolved_store_id, business_date, observed_at DESC);

CREATE INDEX source_artifact_category_store_date_observed_idx
  ON source_artifact (category, raw_store_id, business_date, observed_at DESC);

CREATE INDEX source_artifact_sha256_idx
  ON source_artifact (sha256);
