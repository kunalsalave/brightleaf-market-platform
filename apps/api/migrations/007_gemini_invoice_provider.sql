ALTER TABLE invoice_extraction
  DROP CONSTRAINT invoice_extraction_method_check;

ALTER TABLE invoice_extraction
  ADD CONSTRAINT invoice_extraction_method_check
  CHECK (method IN ('OPENAI_RESPONSES', 'GEMINI_API'));
