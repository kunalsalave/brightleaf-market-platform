ALTER TABLE invoice
  DROP CONSTRAINT invoice_status_check;

ALTER TABLE invoice
  ADD CONSTRAINT invoice_status_check
  CHECK (status IN ('UPLOADED', 'PROCESSING', 'EXTRACTED', 'NEEDS_REVIEW', 'VERIFIED', 'REJECTED', 'FAILED'));

ALTER TABLE invoice_review
  DROP CONSTRAINT invoice_review_review_status_check;

ALTER TABLE invoice_review
  ADD CONSTRAINT invoice_review_review_status_check
  CHECK (review_status IN ('IN_PROGRESS', 'VERIFIED', 'REJECTED'));
