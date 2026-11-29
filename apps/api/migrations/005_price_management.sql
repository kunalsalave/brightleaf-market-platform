CREATE TABLE price_list_snapshot (
  snapshot_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id VARCHAR(32) NOT NULL REFERENCES store(store_id),
  artifact_id BIGINT NOT NULL UNIQUE REFERENCES source_artifact(artifact_id),
  exported_at_source TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (snapshot_id, store_id)
);

CREATE INDEX price_list_snapshot_store_latest_idx
  ON price_list_snapshot (store_id, imported_at DESC, snapshot_id DESC);

CREATE TABLE catalog_department (
  snapshot_id BIGINT NOT NULL REFERENCES price_list_snapshot(snapshot_id) ON DELETE CASCADE,
  department_code TEXT NOT NULL,
  description TEXT NOT NULL,
  default_tax_group_code TEXT NOT NULL,
  min_age SMALLINT NOT NULL CHECK (min_age >= 0),
  PRIMARY KEY (snapshot_id, department_code)
);

CREATE TABLE catalog_tax_group (
  snapshot_id BIGINT NOT NULL REFERENCES price_list_snapshot(snapshot_id) ON DELETE CASCADE,
  tax_group_code TEXT NOT NULL,
  rate NUMERIC(7,6) NOT NULL CHECK (rate >= 0),
  description TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, tax_group_code)
);

ALTER TABLE catalog_department
  ADD CONSTRAINT catalog_department_default_tax_fk
  FOREIGN KEY (snapshot_id, default_tax_group_code)
  REFERENCES catalog_tax_group(snapshot_id, tax_group_code);

CREATE TABLE catalog_item (
  snapshot_id BIGINT NOT NULL,
  item_code TEXT NOT NULL,
  variant TEXT NOT NULL,
  description TEXT NOT NULL,
  department_code TEXT NOT NULL,
  price NUMERIC(8,2) NOT NULL CHECK (price > 0 AND price <= 999.99),
  tax_group_code TEXT NOT NULL,
  min_age SMALLINT NOT NULL CHECK (min_age >= 0),
  unit TEXT NOT NULL,
  containers NUMERIC(14,3) NOT NULL CHECK (containers >= 0),
  active BOOLEAN NOT NULL,
  PRIMARY KEY (snapshot_id, item_code, variant),
  FOREIGN KEY (snapshot_id, department_code) REFERENCES catalog_department(snapshot_id, department_code),
  FOREIGN KEY (snapshot_id, tax_group_code) REFERENCES catalog_tax_group(snapshot_id, tax_group_code)
);

CREATE INDEX catalog_item_snapshot_name_idx ON catalog_item (snapshot_id, description);
CREATE INDEX catalog_item_snapshot_department_idx ON catalog_item (snapshot_id, department_code);

CREATE TABLE price_change_batch (
  batch_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id VARCHAR(32) NOT NULL REFERENCES store(store_id),
  change_id TEXT NOT NULL,
  request_artifact_id BIGINT REFERENCES source_artifact(artifact_id),
  result_artifact_id BIGINT REFERENCES source_artifact(artifact_id),
  application_status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (application_status IN ('DRAFT','SUBMITTED','PENDING','APPLIED','REJECTED','NEEDS_REVIEW')),
  overall_result TEXT CHECK (overall_result IS NULL OR overall_result IN ('APPLIED','PARTIAL','REJECTED','ALREADY_APPLIED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  processed_at_source TEXT,
  processed_at TIMESTAMPTZ,
  request_file_path TEXT,
  request_file_sha256 BYTEA CHECK (request_file_sha256 IS NULL OR octet_length(request_file_sha256) = 32),
  source_payload JSONB,
  result_payload JSONB,
  UNIQUE (store_id, change_id)
);

CREATE INDEX price_change_batch_store_status_idx ON price_change_batch (store_id, application_status, created_at DESC);
CREATE INDEX price_change_batch_status_created_idx ON price_change_batch (application_status, created_at DESC);
CREATE INDEX price_change_batch_request_artifact_idx ON price_change_batch (request_artifact_id) WHERE request_artifact_id IS NOT NULL;
CREATE INDEX price_change_batch_result_artifact_idx ON price_change_batch (result_artifact_id) WHERE result_artifact_id IS NOT NULL;

CREATE TABLE price_change_item (
  batch_id BIGINT NOT NULL REFERENCES price_change_batch(batch_id) ON DELETE CASCADE,
  item_no INTEGER NOT NULL CHECK (item_no > 0),
  action TEXT NOT NULL CHECK (action IN ('update','add','deactivate')),
  item_code TEXT NOT NULL,
  variant TEXT NOT NULL,
  current_price NUMERIC(8,2),
  requested_description TEXT,
  requested_department_code TEXT,
  requested_price NUMERIC(8,2) CHECK (requested_price IS NULL OR (requested_price > 0 AND requested_price <= 999.99)),
  requested_tax_group_code TEXT,
  requested_min_age SMALLINT CHECK (requested_min_age IS NULL OR requested_min_age >= 0),
  requested_unit TEXT,
  requested_containers NUMERIC(14,3),
  item_result TEXT CHECK (item_result IS NULL OR item_result IN ('APPLIED','REJECTED')),
  error_code TEXT,
  error_message TEXT,
  source_payload JSONB,
  PRIMARY KEY (batch_id, item_no)
);

CREATE INDEX price_change_item_identity_idx ON price_change_item (item_code, variant, batch_id);
