import type { Pool, PoolClient } from "pg";
import type { InvoiceCandidate, InvoiceReviewInput } from "./invoice-schema.ts";
import { invoiceCanBeVerified, verifyInvoice, type InvoiceFinancialHeader, type InvoiceFinancialLine } from "./invoice-verification.ts";

export interface StoredInvoiceFile {
  originalFileName: string;
  storedFilePath: string;
  mediaType: string;
  byteLength: number;
  sha256: Buffer;
  categoryFormat: string;
}

function candidateMoney(candidate: InvoiceCandidate, key: "subtotal" | "totalDiscount" | "totalTax" | "totalFees" | "totalAllowances" | "grandTotal" | "amountPaid" | "balanceDue") {
  return candidate[key].value;
}

function confidenceMap(candidate: InvoiceCandidate) {
  const { lines: _lines, ...header } = candidate;
  return Object.fromEntries(Object.entries(header).map(([key, item]) => [key, { confidence: item.confidence, state: item.state, sourceText: item.sourceText }]));
}

function lineNeedsReview(candidate: InvoiceCandidate): boolean {
  const headerValues = Object.values(candidate).filter((value) => !Array.isArray(value)) as Array<{ value: unknown; confidence: string | null; state: string }>;
  return headerValues.some((item) => item.value === null || item.state === "UNREADABLE" || item.confidence === "LOW")
    || candidate.lines.some((line) => Object.values(line).some((item) => typeof item === "object" && item !== null && "value" in item
      && ((item as { value: unknown }).value === null || (item as { state: string }).state === "UNREADABLE" || (item as { confidence: string | null }).confidence === "LOW")));
}

export class InvoiceRepository {
  private readonly pool: Pool;
  constructor(pool: Pool) { this.pool = pool; }

  async findByHash(hash: Buffer) {
    const result = await this.pool.query("SELECT invoice_id::text AS id, status, original_file_name AS \"originalFileName\" FROM invoice WHERE sha256=$1", [hash]);
    return result.rows[0] ?? null;
  }

  async createUploaded(file: StoredInvoiceFile) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const artifact = await client.query<{ artifactId: string }>(`INSERT INTO source_artifact
        (relative_path,file_name,category,format,sha256,byte_length,parse_status)
        VALUES($1,$2,'INVOICE',$3,$4,$5,'UPLOADED') RETURNING artifact_id::text AS "artifactId"`,
      [file.storedFilePath,file.originalFileName,file.categoryFormat,file.sha256,file.byteLength]);
      const invoice = await client.query<{ id: string }>(`INSERT INTO invoice
        (artifact_id,original_file_name,stored_file_path,media_type,byte_length,sha256,status)
        VALUES($1,$2,$3,$4,$5,$6,'UPLOADED') RETURNING invoice_id::text AS id`,
      [artifact.rows[0]!.artifactId,file.originalFileName,file.storedFilePath,file.mediaType,file.byteLength,file.sha256]);
      await client.query("COMMIT");
      return invoice.rows[0]!.id;
    } catch (error) {
      await rollback(client);
      throw error;
    } finally { client.release(); }
  }

  async list() {
    const result = await this.pool.query(`SELECT i.invoice_id::text AS id, i.original_file_name AS "fileName", i.media_type AS "mediaType",
      i.byte_length AS "byteLength", i.status, i.status_error AS "statusError", i.store_id AS "storeId", s.name AS "storeName",
      i.created_at AS "uploadedAt", e.extraction_id::text AS "extractionId", e.status AS "extractionStatus",
      e.candidate_header AS "candidateHeader", e.candidate_total::text AS "grandTotal", v.checks AS verification,
      v.discrepancy_count AS "discrepancyCount", v.verification_status AS "verificationStatus"
      FROM invoice i LEFT JOIN store s ON s.store_id=i.store_id
      LEFT JOIN invoice_extraction e ON e.extraction_id=i.latest_extraction_id
      LEFT JOIN invoice_verification v ON v.extraction_id=e.extraction_id
      ORDER BY i.created_at DESC,i.invoice_id DESC`);
    return result.rows;
  }

  async detail(invoiceId: string) {
    const result = await this.pool.query(`SELECT i.invoice_id::text AS id, i.artifact_id::text AS "artifactId", i.original_file_name AS "fileName",
      i.stored_file_path AS "storedFilePath", i.media_type AS "mediaType", i.byte_length AS "byteLength", encode(i.sha256,'hex') AS sha256,
      i.store_id AS "storeId", s.name AS "storeName", COALESCE(h.verified_supplier_name, e.candidate_header->'supplierName'->>'value') AS "supplierName",
      i.status, i.status_error AS "statusError", i.created_at AS "uploadedAt", i.updated_at AS "updatedAt",
      e.extraction_id::text AS "extractionId", e.attempt_no AS "attemptNo", e.model, e.method, e.status AS "extractionStatus",
      e.candidate_header AS "candidateHeader", e.field_confidence AS "fieldConfidence", e.candidate_subtotal::text AS "candidateSubtotal",
      e.candidate_discount::text AS "candidateDiscount", e.candidate_tax::text AS "candidateTax", e.candidate_fees::text AS "candidateFees",
      e.candidate_allowances::text AS "candidateAllowances", e.candidate_total::text AS "candidateTotal",
      e.candidate_amount_paid::text AS "candidateAmountPaid", e.candidate_balance_due::text AS "candidateBalanceDue",
      e.error_code AS "extractionErrorCode", e.error_message AS "extractionErrorMessage",
      v.verification_status AS "verificationStatus", v.checks AS "verificationChecks", v.discrepancy_count AS "discrepancyCount",
      r.review_id::text AS "reviewId", r.review_no AS "reviewNo", r.reviewer_ref AS "reviewerRef", r.review_status AS "reviewStatus",
      r.review_notes AS "reviewNotes", r.verification_checks AS "reviewVerificationChecks", r.verified_at AS "verifiedAt",
      jsonb_build_object('supplierName',h.verified_supplier_name,'invoiceNumber',h.verified_invoice_number,'storeId',h.verified_store_id,
        'invoiceDate',h.verified_invoice_date,'dueDate',h.verified_due_date,'terms',h.verified_terms,'purchaseOrder',h.verified_purchase_order,
        'currencyCode',h.verified_currency_code,'subtotal',h.verified_subtotal::text,'discount',h.verified_discount::text,
        'tax',h.verified_tax::text,'fees',h.verified_fees::text,'allowances',h.verified_allowances::text,'total',h.verified_total::text,
        'amountPaid',h.verified_amount_paid::text,'balanceDue',h.verified_balance_due::text) AS "reviewHeader"
      FROM invoice i LEFT JOIN store s ON s.store_id=i.store_id
      LEFT JOIN invoice_extraction e ON e.extraction_id=i.latest_extraction_id
      LEFT JOIN invoice_verification v ON v.extraction_id=e.extraction_id
      LEFT JOIN LATERAL (SELECT ir.* FROM invoice_review ir WHERE ir.extraction_id=e.extraction_id ORDER BY ir.review_no DESC LIMIT 1) r ON true
      LEFT JOIN invoice_header_review h ON h.review_id=r.review_id
      WHERE i.invoice_id=$1`, [invoiceId]);
    const invoice = result.rows[0];
    if (!invoice) return null;
    const [lines, reviewedLines] = await Promise.all([
      invoice.extractionId ? this.pool.query(`SELECT extracted_line_id::text AS id,line_no AS "lineNo",item_code AS "itemCode",description,
        quantity::text,unit_of_measure AS unit,pack_description AS "packDescription",unit_cost::text AS "unitPrice",discount::text,
        tax_rate::text AS "taxRate",tax_amount::text AS "taxAmount",line_amount::text AS "lineTotal",page_no AS "pageNumber",
        source_locator AS "sourceLocator",confidence::text,field_confidence AS "fieldConfidence",raw_text AS "rawText",source_payload AS "sourcePayload"
        FROM invoice_extracted_line WHERE extraction_id=$1 ORDER BY line_no`, [invoice.extractionId]) : Promise.resolve({ rows: [] }),
      invoice.reviewId ? this.pool.query(`SELECT extracted_line_id::text AS "extractedLineId",decision,"verified_item_code" AS "itemCode",
        verified_description AS description,verified_quantity::text AS quantity,verified_unit_of_measure AS unit,
        verified_pack_description AS "packDescription",verified_unit_cost::text AS "unitPrice",verified_discount::text AS discount,
        verified_tax_rate::text AS "taxRate",verified_tax_amount::text AS "taxAmount",verified_line_amount::text AS "lineTotal",review_note AS "reviewNote"
        FROM invoice_line_review WHERE review_id=$1`, [invoice.reviewId]) : Promise.resolve({ rows: [] }),
    ]);
    return { ...invoice, lines: lines.rows, reviewLines: reviewedLines.rows };
  }

  async beginExtraction(invoiceId: string, model: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<{ id: string; status: string; storedFilePath: string; fileName: string; mediaType: "application/pdf" | "image/jpeg" | "image/png" }>(`SELECT invoice_id::text AS id,status,
        stored_file_path AS "storedFilePath",original_file_name AS "fileName",media_type AS "mediaType" FROM invoice WHERE invoice_id=$1 FOR UPDATE`, [invoiceId]);
      const invoice = result.rows[0];
      if (!invoice) { await rollback(client); return null; }
      if (invoice.status === "VERIFIED") throw Object.assign(new Error("A verified invoice cannot be re-extracted."), { statusCode: 409, code: "INVOICE_ALREADY_VERIFIED" });
      if (invoice.status === "PROCESSING") throw Object.assign(new Error("Invoice extraction is already in progress."), { statusCode: 409, code: "INVOICE_ALREADY_PROCESSING" });
      const attemptResult = await client.query<{ attemptNo: number }>("SELECT COALESCE(max(attempt_no),0)::int+1 AS \"attemptNo\" FROM invoice_extraction WHERE invoice_id=$1", [invoiceId]);
      const attemptNo = attemptResult.rows[0]!.attemptNo;
      const extraction = await client.query<{ id: string }>(`INSERT INTO invoice_extraction(invoice_id,attempt_no,method,model,prompt_version,status)
        VALUES($1,$2,'GEMINI_API',$3,'invoice-v2','PROCESSING') RETURNING extraction_id::text AS id`, [invoiceId,attemptNo,model]);
      await client.query("UPDATE invoice SET status='PROCESSING',status_error=NULL,updated_at=now() WHERE invoice_id=$1", [invoiceId]);
      await client.query("COMMIT");
      return { ...invoice, extractionId: extraction.rows[0]!.id, attemptNo };
    } catch (error) { await rollback(client); throw error; }
    finally { client.release(); }
  }

  async saveExtraction(invoiceId: string, extractionId: string, candidate: InvoiceCandidate, checks: ReturnType<typeof verifyInvoice>, model: string) {
    const status = checks.some((item) => item.state !== "PASS") || lineNeedsReview(candidate) ? "NEEDS_REVIEW" : "EXTRACTED";
    const header = Object.fromEntries(Object.entries(candidate).filter(([key]) => key !== "lines"));
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`UPDATE invoice_extraction SET status=$2,model=$3,candidate_header=$4::jsonb,field_confidence=$5::jsonb,
        candidate_subtotal=$6,candidate_discount=$7,candidate_tax=$8,candidate_fees=$9,candidate_allowances=$10,candidate_total=$11,
        candidate_amount_paid=$12,candidate_balance_due=$13,finished_at=now() WHERE extraction_id=$1`, [extractionId,status,model,JSON.stringify(header),JSON.stringify(confidenceMap(candidate)),
        candidateMoney(candidate,"subtotal"),candidateMoney(candidate,"totalDiscount"),candidateMoney(candidate,"totalTax"),candidateMoney(candidate,"totalFees"),
        candidateMoney(candidate,"totalAllowances"),candidateMoney(candidate,"grandTotal"),candidateMoney(candidate,"amountPaid"),candidateMoney(candidate,"balanceDue")]);
      for (const [index,line] of candidate.lines.entries()) {
        const fieldConfidence = Object.fromEntries(Object.entries(line).filter(([,item]) => typeof item === "object" && item !== null && "value" in item)
          .map(([key,item]) => [key,{ confidence: (item as { confidence: string | null }).confidence, state: (item as { state: string }).state, sourceText: (item as { sourceText?: string | null }).sourceText ?? null }]));
        await client.query(`INSERT INTO invoice_extracted_line(extraction_id,line_no,item_code,description,quantity,unit_of_measure,pack_description,
          unit_cost,discount,tax_rate,tax_amount,line_amount,page_no,source_locator,confidence,field_confidence,raw_text,source_payload)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NULL,$15::jsonb,$16,$17::jsonb)`, [extractionId,index+1,
          line.itemCode.value,line.description.value,line.quantity.value,line.unit.value,line.packDescription.value,line.unitPrice.value,line.discount.value,
          line.taxRate.value,line.taxAmount.value,line.lineTotal.value,line.pageNumber.value,line.sourceLocator.value,JSON.stringify(fieldConfidence),line.rawText,JSON.stringify(line)]);
      }
      await client.query(`INSERT INTO invoice_verification(extraction_id,verification_status,checks,discrepancy_count)
        VALUES($1,$2,$3::jsonb,$4)`, [extractionId,checks.every((item) => item.state === "PASS") ? "PASS" : "NEEDS_REVIEW",JSON.stringify(checks),checks.filter((item) => item.state === "MISMATCH").length]);
      await client.query("UPDATE invoice SET latest_extraction_id=$2,status=$3,status_error=NULL,updated_at=now() WHERE invoice_id=$1", [invoiceId,extractionId,status]);
      await client.query("UPDATE source_artifact SET parse_status=$2,parse_error=NULL WHERE artifact_id=(SELECT artifact_id FROM invoice WHERE invoice_id=$1)", [invoiceId,status]);
      await client.query("COMMIT");
      return status;
    } catch (error) { await rollback(client); throw error; }
    finally { client.release(); }
  }

  async failExtraction(invoiceId: string, extractionId: string, code: string, message: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE invoice_extraction SET status='FAILED',error_code=$2,error_message=$3,finished_at=now() WHERE extraction_id=$1", [extractionId,code,message]);
      await client.query("UPDATE invoice SET status='FAILED',status_error=$2,updated_at=now() WHERE invoice_id=$1", [invoiceId,message]);
      await client.query("UPDATE source_artifact SET parse_status='FAILED',parse_error=$2 WHERE artifact_id=(SELECT artifact_id FROM invoice WHERE invoice_id=$1)", [invoiceId,message]);
      await client.query("COMMIT");
    } catch (error) { await rollback(client); throw error; }
    finally { client.release(); }
  }

  async saveReview(invoiceId: string, input: InvoiceReviewInput) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const invoiceResult = await client.query<{ extractionId: string | null; status: string }>("SELECT latest_extraction_id::text AS \"extractionId\",status FROM invoice WHERE invoice_id=$1 FOR UPDATE", [invoiceId]);
      const invoice = invoiceResult.rows[0];
      if (!invoice) { await rollback(client); return null; }
      if (!invoice.extractionId) throw Object.assign(new Error("Extract the invoice before reviewing its fields."), { statusCode: 409, code: "INVOICE_NOT_EXTRACTED" });
      if (invoice.status === "VERIFIED") throw Object.assign(new Error("A verified invoice cannot be edited."), { statusCode: 409, code: "INVOICE_ALREADY_VERIFIED" });
      const available = await client.query<{ id: string }>("SELECT extracted_line_id::text AS id FROM invoice_extracted_line WHERE extraction_id=$1", [invoice.extractionId]);
      const expectedIds = available.rows.map((row) => row.id).sort();
      const receivedIds = input.lines.map((line) => line.extractedLineId).sort();
      if (new Set(receivedIds).size !== receivedIds.length || expectedIds.join(",") !== receivedIds.join(",")) {
        throw Object.assign(new Error("The review must contain each extracted invoice line exactly once."), { statusCode: 422, code: "INVOICE_REVIEW_LINES_INVALID" });
      }
      const reviewNo = await client.query<{ reviewNo: number }>("SELECT COALESCE(max(review_no),0)::int+1 AS \"reviewNo\" FROM invoice_review WHERE extraction_id=$1", [invoice.extractionId]);
      const review = await client.query<{ id: string }>(`INSERT INTO invoice_review(extraction_id,review_no,reviewer_ref,review_status,review_notes)
        VALUES($1,$2,$3,'IN_PROGRESS',$4) RETURNING review_id::text AS id`, [invoice.extractionId,reviewNo.rows[0]!.reviewNo,input.reviewerRef ?? null,input.reviewNotes ?? null]);
      const h = input.header;
      await client.query(`INSERT INTO invoice_header_review(review_id,verified_supplier_name,verified_invoice_number,verified_store_id,verified_invoice_date,
        verified_due_date,verified_terms,verified_purchase_order,verified_currency_code,verified_subtotal,verified_discount,verified_tax,verified_fees,
        verified_allowances,verified_total,verified_amount_paid,verified_balance_due)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`, [review.rows[0]!.id,h.supplierName,h.invoiceNumber,h.storeId,h.invoiceDate,h.dueDate,h.terms,h.purchaseOrder,h.currencyCode,
        h.subtotal,h.discount,h.tax,h.fees,h.allowances,h.total,h.amountPaid,h.balanceDue]);
      for (const line of input.lines) {
        const hasCorrection = line.reviewNote || line.itemCode || line.description || line.quantity || line.unit || line.packDescription || line.unitPrice || line.discount || line.taxRate || line.taxAmount || line.lineTotal;
        if (!hasCorrection) throw Object.assign(new Error("Reviewed line values must be supplied before saving."), { statusCode: 422, code: "INVOICE_REVIEW_LINE_EMPTY" });
        await client.query(`INSERT INTO invoice_line_review(review_id,extraction_id,extracted_line_id,decision,verified_item_code,verified_description,
          verified_quantity,verified_unit_of_measure,verified_pack_description,verified_unit_cost,verified_discount,verified_tax_rate,verified_tax_amount,
          verified_line_amount,review_note) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`, [review.rows[0]!.id,invoice.extractionId,line.extractedLineId,
          "UPDATED",line.itemCode,line.description,line.quantity,line.unit,line.packDescription,line.unitPrice,line.discount,line.taxRate,line.taxAmount,line.lineTotal,line.reviewNote ?? null]);
      }
      await client.query("UPDATE invoice SET status='NEEDS_REVIEW',status_error=NULL,updated_at=now() WHERE invoice_id=$1", [invoiceId]);
      await client.query("COMMIT");
      return this.detail(invoiceId);
    } catch (error) { await rollback(client); throw error; }
    finally { client.release(); }
  }

  async findDuplicateInvoiceNumber(invoiceId: string, supplierName: string | null, invoiceNumber: string | null): Promise<{ id: string; fileName: string } | null> {
    if (!supplierName || !invoiceNumber || !supplierName.trim() || !invoiceNumber.trim()) {
      return null;
    }
    const result = await this.pool.query<{ id: string; fileName: string }>(
      `SELECT i.invoice_id::text AS id, i.original_file_name AS "fileName"
       FROM invoice i
       LEFT JOIN invoice_extraction ie ON ie.extraction_id = i.latest_extraction_id
       LEFT JOIN LATERAL (SELECT ir.* FROM invoice_review ir WHERE ir.extraction_id=ie.extraction_id ORDER BY ir.review_no DESC LIMIT 1) r ON true
       LEFT JOIN invoice_header_review h ON h.review_id=r.review_id
       WHERE i.invoice_id != $1
         AND i.status NOT IN ('FAILED', 'REJECTED')
         AND lower(trim(COALESCE(h.verified_supplier_name, ie.candidate_header->'supplierName'->>'value', ''))) = lower(trim($2))
         AND lower(trim(COALESCE(h.verified_invoice_number, ie.candidate_header->'invoiceNumber'->>'value', ''))) = lower(trim($3))
       LIMIT 1`,
      [invoiceId, supplierName.trim(), invoiceNumber.trim()]
    );
    return result.rows[0] ?? null;
  }

  async verifyReview(invoiceId: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<{ reviewId: string; extractionId: string; status: string; header: Record<string, string | null>; storeId: string | null }>(`SELECT i.status,r.review_id::text AS "reviewId",r.extraction_id::text AS "extractionId",
        r.review_status AS "reviewStatus",jsonb_build_object('supplierName',h.verified_supplier_name,'invoiceNumber',h.verified_invoice_number,
        'invoiceDate',h.verified_invoice_date,'subtotal',h.verified_subtotal::text,'discount',h.verified_discount::text,'tax',h.verified_tax::text,
        'fees',h.verified_fees::text,'allowances',h.verified_allowances::text,'total',h.verified_total::text,'amountPaid',h.verified_amount_paid::text,
        'balanceDue',h.verified_balance_due::text) AS header,h.verified_store_id AS "storeId"
        FROM invoice i LEFT JOIN LATERAL(SELECT * FROM invoice_review WHERE extraction_id=i.latest_extraction_id ORDER BY review_no DESC LIMIT 1)r ON true
        LEFT JOIN invoice_header_review h ON h.review_id=r.review_id WHERE i.invoice_id=$1 FOR UPDATE OF i`, [invoiceId]);
      const review = result.rows[0];
      if (!review) { await rollback(client); return null; }
      if (!review.reviewId) throw Object.assign(new Error("Save your invoice review before running verification."), { statusCode: 409, code: "INVOICE_REVIEW_REQUIRED" });
      if (review.status === "VERIFIED") throw Object.assign(new Error("This invoice is already verified."), { statusCode: 409, code: "INVOICE_ALREADY_VERIFIED" });
      const lineResult = await client.query<{
        extractedLineId: string; lineNo: number; description: string | null; quantity: string | null; unitPrice: string | null; discount: string | null; taxRate: string | null; taxAmount: string | null; lineTotal: string | null;
      }>(`SELECT el.extracted_line_id::text AS "extractedLineId",el.line_no AS "lineNo",lr.verified_description AS description,
        lr.verified_quantity::text AS quantity,lr.verified_unit_cost::text AS "unitPrice",lr.verified_discount::text AS discount,
        lr.verified_tax_rate::text AS "taxRate",lr.verified_tax_amount::text AS "taxAmount",lr.verified_line_amount::text AS "lineTotal"
        FROM invoice_extracted_line el LEFT JOIN invoice_line_review lr ON lr.extracted_line_id=el.extracted_line_id AND lr.review_id=$2
        WHERE el.extraction_id=$1 ORDER BY el.line_no`, [review.extractionId,review.reviewId]);
      const header = review.header as unknown as InvoiceFinancialHeader;
      const checks = verifyInvoice(header, lineResult.rows as InvoiceFinancialLine[]);

      const duplicate = await this.findDuplicateInvoiceNumber(invoiceId, header.supplierName, header.invoiceNumber);
      if (duplicate) {
        checks.push({
          code: "DUPLICATE_INVOICE_NUMBER",
          label: "Duplicate invoice check",
          state: "MISMATCH",
          expected: "unique",
          actual: `duplicate of invoice #${duplicate.id}`,
          message: `Supplier "${header.supplierName}" invoice #${header.invoiceNumber} already exists on invoice #${duplicate.id} (${duplicate.fileName}).`,
        });
      } else if (header.supplierName && header.invoiceNumber) {
        checks.push({
          code: "DUPLICATE_INVOICE_NUMBER",
          label: "Duplicate invoice check",
          state: "PASS",
          expected: "unique",
          actual: "unique",
          message: "No other active invoice was found with the same supplier name and invoice number.",
        });
      } else {
        checks.push({
          code: "DUPLICATE_INVOICE_NUMBER",
          label: "Duplicate invoice check",
          state: "NOT_CHECKED",
          expected: "unique",
          actual: null,
          message: "Supplier name or invoice number is missing, so uniqueness cannot be verified.",
        });
      }

      const canVerify = invoiceCanBeVerified(checks);
      await client.query("UPDATE invoice_review SET verification_checks=$2::jsonb,verification_passed=$3 WHERE review_id=$1", [review.reviewId,JSON.stringify(checks),canVerify]);
      if (canVerify) {
        await client.query("UPDATE invoice_review SET review_status='VERIFIED',reviewed_at=now(),verified_at=now() WHERE review_id=$1", [review.reviewId]);
        await client.query("UPDATE invoice SET store_id=$2,status='VERIFIED',status_error=NULL,updated_at=now() WHERE invoice_id=$1", [invoiceId,review.storeId]);
        await client.query("UPDATE source_artifact SET parse_status='VERIFIED',parse_error=NULL WHERE artifact_id=(SELECT artifact_id FROM invoice WHERE invoice_id=$1)", [invoiceId]);
      }
      await client.query("COMMIT");
      return { verified: canVerify, checks };
    } catch (error) { await rollback(client); throw error; }
    finally { client.release(); }
  }

  async reject(invoiceId: string, reason?: string | null) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const invoiceResult = await client.query<{ id: string; status: string; latestExtractionId: string | null }>(
        `SELECT invoice_id::text AS id, status, latest_extraction_id::text AS "latestExtractionId" FROM invoice WHERE invoice_id=$1 FOR UPDATE`,
        [invoiceId]
      );
      const invoice = invoiceResult.rows[0];
      if (!invoice) {
        await rollback(client);
        return null;
      }
      if (invoice.status === "VERIFIED") {
        throw Object.assign(new Error("A verified invoice cannot be rejected."), { statusCode: 409, code: "INVOICE_ALREADY_VERIFIED" });
      }

      if (invoice.latestExtractionId) {
        const review = await client.query<{ reviewId: string }>(
          `SELECT review_id::text AS "reviewId" FROM invoice_review WHERE extraction_id=$1 ORDER BY review_no DESC LIMIT 1`,
          [invoice.latestExtractionId]
        );
        if (review.rows[0]) {
          await client.query(
            `UPDATE invoice_review SET review_status='REJECTED', review_notes=COALESCE($2, review_notes), reviewed_at=now() WHERE review_id=$1`,
            [review.rows[0].reviewId, reason ?? "Rejected by reviewer"]
          );
        } else {
          const reviewNoResult = await client.query<{ reviewNo: number }>(
            `SELECT COALESCE(max(review_no), 0)::int + 1 AS "reviewNo" FROM invoice_review WHERE extraction_id=$1`,
            [invoice.latestExtractionId]
          );
          await client.query(
            `INSERT INTO invoice_review (extraction_id, review_no, review_status, review_notes, reviewed_at)
             VALUES ($1, $2, 'REJECTED', $3, now())`,
            [invoice.latestExtractionId, reviewNoResult.rows[0]!.reviewNo, reason ?? "Rejected by reviewer"]
          );
        }
      }

      await client.query(
        `UPDATE invoice SET status='REJECTED', status_error=$2, updated_at=now() WHERE invoice_id=$1`,
        [invoiceId, reason ?? "Rejected by reviewer"]
      );
      await client.query(
        `UPDATE source_artifact SET parse_status='REJECTED', parse_error=$2 WHERE artifact_id=(SELECT artifact_id FROM invoice WHERE invoice_id=$1)`,
        [invoiceId, reason ?? "Rejected by reviewer"]
      );

      await client.query("COMMIT");
      return this.detail(invoiceId);
    } catch (error) {
      await rollback(client);
      throw error;
    } finally {
      client.release();
    }
  }

  async fileReference(invoiceId: string) {
    const result = await this.pool.query("SELECT stored_file_path AS path,media_type AS \"mediaType\",original_file_name AS \"fileName\" FROM invoice WHERE invoice_id=$1", [invoiceId]);
    return result.rows[0] ?? null;
  }
}

async function rollback(client: PoolClient) {
  try { await client.query("ROLLBACK"); } catch { /* preserve original error */ }
}
