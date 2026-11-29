CREATE TABLE invoice (
  invoice_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  artifact_id BIGINT NOT NULL UNIQUE REFERENCES source_artifact (artifact_id),
  original_file_name TEXT NOT NULL,
  stored_file_path TEXT NOT NULL UNIQUE,
  media_type TEXT NOT NULL CHECK (media_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  byte_length BIGINT NOT NULL CHECK (byte_length > 0),
  sha256 BYTEA NOT NULL UNIQUE CHECK (octet_length(sha256) = 32),
  store_id VARCHAR(32) REFERENCES store (store_id),
  status TEXT NOT NULL DEFAULT 'UPLOADED' CHECK (status IN (
    'UPLOADED', 'PROCESSING', 'EXTRACTED', 'NEEDS_REVIEW', 'VERIFIED', 'FAILED'
  )),
  status_error TEXT,
  latest_extraction_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX invoice_status_created_idx ON invoice (status, created_at DESC);
CREATE INDEX invoice_store_date_idx ON invoice (store_id, created_at DESC);

CREATE TABLE invoice_extraction (
  extraction_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id BIGINT NOT NULL REFERENCES invoice (invoice_id),
  attempt_no INTEGER NOT NULL CHECK (attempt_no > 0),
  method TEXT NOT NULL CHECK (method = 'OPENAI_RESPONSES'),
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PROCESSING', 'EXTRACTED', 'NEEDS_REVIEW', 'FAILED')),
  candidate_header JSONB NOT NULL DEFAULT '{}'::jsonb,
  field_confidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  candidate_subtotal NUMERIC(14,2),
  candidate_discount NUMERIC(14,2),
  candidate_tax NUMERIC(14,2),
  candidate_fees NUMERIC(14,2),
  candidate_allowances NUMERIC(14,2),
  candidate_total NUMERIC(14,2),
  candidate_amount_paid NUMERIC(14,2),
  candidate_balance_due NUMERIC(14,2),
  error_code TEXT,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  UNIQUE (invoice_id, attempt_no),
  UNIQUE (extraction_id, invoice_id)
);

ALTER TABLE invoice
  ADD CONSTRAINT invoice_latest_extraction_fk
  FOREIGN KEY (latest_extraction_id, invoice_id)
  REFERENCES invoice_extraction (extraction_id, invoice_id);

CREATE INDEX invoice_extraction_invoice_attempt_idx ON invoice_extraction (invoice_id, attempt_no DESC);
CREATE INDEX invoice_extraction_status_idx ON invoice_extraction (status, started_at DESC);

CREATE TABLE invoice_extracted_line (
  extracted_line_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  extraction_id BIGINT NOT NULL REFERENCES invoice_extraction (extraction_id),
  line_no INTEGER NOT NULL CHECK (line_no > 0),
  item_code TEXT,
  description TEXT,
  quantity NUMERIC(14,3),
  unit_of_measure TEXT,
  pack_description TEXT,
  unit_cost NUMERIC(14,2),
  discount NUMERIC(14,2),
  tax_rate NUMERIC(7,6),
  tax_amount NUMERIC(14,2),
  line_amount NUMERIC(14,2),
  page_no INTEGER CHECK (page_no IS NULL OR page_no > 0),
  source_locator TEXT,
  confidence NUMERIC(5,4) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  field_confidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_text TEXT,
  source_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (extraction_id, line_no),
  UNIQUE (extracted_line_id, extraction_id)
);

CREATE INDEX invoice_extracted_line_code_idx ON invoice_extracted_line (item_code) WHERE item_code IS NOT NULL;

CREATE TABLE invoice_verification (
  verification_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  extraction_id BIGINT NOT NULL UNIQUE REFERENCES invoice_extraction (extraction_id),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('PASS', 'NEEDS_REVIEW')),
  checks JSONB NOT NULL,
  discrepancy_count INTEGER NOT NULL CHECK (discrepancy_count >= 0),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE invoice_review (
  review_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  extraction_id BIGINT NOT NULL REFERENCES invoice_extraction (extraction_id),
  review_no INTEGER NOT NULL CHECK (review_no > 0),
  reviewer_ref TEXT,
  review_status TEXT NOT NULL CHECK (review_status IN ('IN_PROGRESS', 'VERIFIED')),
  review_notes TEXT,
  verification_checks JSONB,
  verification_passed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ,
  UNIQUE (extraction_id, review_no),
  UNIQUE (review_id, extraction_id)
);

CREATE TABLE invoice_header_review (
  review_id BIGINT PRIMARY KEY REFERENCES invoice_review (review_id),
  verified_supplier_name TEXT,
  verified_invoice_number TEXT,
  verified_store_id VARCHAR(32) REFERENCES store (store_id),
  verified_invoice_date DATE,
  verified_due_date DATE,
  verified_terms TEXT,
  verified_purchase_order TEXT,
  verified_currency_code CHAR(3),
  verified_subtotal NUMERIC(14,2),
  verified_discount NUMERIC(14,2),
  verified_tax NUMERIC(14,2),
  verified_fees NUMERIC(14,2),
  verified_allowances NUMERIC(14,2),
  verified_total NUMERIC(14,2),
  verified_amount_paid NUMERIC(14,2),
  verified_balance_due NUMERIC(14,2)
);

CREATE TABLE invoice_line_review (
  review_id BIGINT NOT NULL,
  extraction_id BIGINT NOT NULL,
  extracted_line_id BIGINT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('ACCEPTED', 'UPDATED')),
  verified_item_code TEXT,
  verified_description TEXT,
  verified_quantity NUMERIC(14,3),
  verified_unit_of_measure TEXT,
  verified_pack_description TEXT,
  verified_unit_cost NUMERIC(14,2),
  verified_discount NUMERIC(14,2),
  verified_tax_rate NUMERIC(7,6),
  verified_tax_amount NUMERIC(14,2),
  verified_line_amount NUMERIC(14,2),
  review_note TEXT,
  PRIMARY KEY (review_id, extracted_line_id),
  FOREIGN KEY (review_id, extraction_id) REFERENCES invoice_review (review_id, extraction_id),
  FOREIGN KEY (extracted_line_id, extraction_id) REFERENCES invoice_extracted_line (extracted_line_id, extraction_id)
);
