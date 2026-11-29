import { ApiError } from "../../utils/api-error.ts";
import type { BusinessQuestionBody } from "./business-question.schema.ts";
import type { BusinessQuestionInterpreter } from "./business-question.provider.ts";
import { BusinessQuestionRepository } from "./business-question.repository.ts";

const labels: Record<string, string> = { BL01: "BL01 Riverside", BL02: "BL02 Old Town" };
const money = (value: unknown) => {
  if (value == null) return "not available";
  const text = String(value);
  return text.startsWith("-") ? `-$${text.slice(1)}` : `$${text}`;
};
const sourcesFrom = (rows: Record<string, unknown>[]) => [...new Set(rows.flatMap((row) => {
  const refs = row.sourceReferences ?? row.sourceReference;
  return Array.isArray(refs) ? refs.filter((item): item is string => typeof item === "string") : typeof refs === "string" ? [refs] : [];
}))].slice(0, 40);

export class BusinessQuestionService {
  private readonly repository: BusinessQuestionRepository;
  private readonly interpreter: BusinessQuestionInterpreter;
  constructor(repository: BusinessQuestionRepository, interpreter: BusinessQuestionInterpreter) { this.repository = repository; this.interpreter = interpreter; }

  async ask(body: BusinessQuestionBody) {
    let intent;
    try { intent = await this.interpreter.interpret(body.question, body.storeId); }
    catch (error) { throw error instanceof ApiError ? error : new ApiError(502, "BUSINESS_QA_PROVIDER_FAILED", "The question could not be interpreted right now. Please try again."); }
    if (intent.topic === "UNSUPPORTED") return {
      answer: "I cannot answer that from the supported Brightleaf Market records. Try asking about sales, tenders, refunds, gift card loads, departments, tax groups, reconciliation, source-file coverage, or price lists and change statuses.",
      scope: { storeId: body.storeId && body.storeId !== "all" ? body.storeId : intent.storeId, businessDate: body.businessDate ?? intent.businessDate },
      coverage: { status: "NOT_QUERIED", sourceFiles: "0", filesNeedingReview: "0", transactionsNeedingReview: "0", transactionConflicts: "0", sourceReferences: [] },
      figures: [], limitations: ["The question did not map to a supported read-only business-data query."],
    };
    const storeId = body.storeId && body.storeId !== "all" ? body.storeId : intent.storeId ?? undefined;
    const dateApplies = intent.topic !== "PRICE_LIST" && intent.topic !== "PRICE_CHANGES";
    const businessDate = dateApplies ? body.businessDate ?? intent.businessDate ?? undefined : undefined;
    const result = await this.repository.query({ ...intent, storeId, businessDate,
      departmentCode: intent.departmentCode ?? undefined,
      taxGroupCode: intent.taxGroupCode ?? undefined,
      itemCode: intent.itemCode ?? undefined,
      priceStatus: intent.priceStatus ?? undefined,
    });
    if (!result.supported) throw new ApiError(400, "UNSUPPORTED_BUSINESS_QUESTION", "This question is not supported by the available business data.");
    const rows = result.rows as Record<string, unknown>[];
    const coverageRow = result.coverage as Record<string, unknown> | null;
    const reviewCount = String(coverageRow?.transactionsNeedingReview ?? "0");
    const conflictCount = String(coverageRow?.transactionConflicts ?? "0");
    const fileReviewCount = String(coverageRow?.filesNeedingReview ?? "0");
    const hasPriceReview = intent.topic === "PRICE_CHANGES" && rows.some((row) => row.status === "NEEDS_REVIEW");
    const coverageStatus = rows.length === 0 ? "NOT_AVAILABLE" : reviewCount !== "0" || conflictCount !== "0" || fileReviewCount !== "0" || hasPriceReview ? "INCOMPLETE" : "AVAILABLE";
    const scope = { storeId: storeId ?? "all", storeName: storeId ? labels[storeId] : "All stores", businessDate: dateApplies ? businessDate ?? "all available business dates" : "not applicable to price records" };
    const figures: Array<{ label: string; value: unknown; storeId?: unknown; businessDate?: unknown }> = [];
    let answer: string;
    if (!rows.length) {
      answer = `No matching ${intent.topic.toLowerCase().replaceAll("_", " ")} records were found for ${scope.storeName} and ${scope.businessDate}. This means no matching records are available; it does not prove the business value was zero.`;
    } else {
      for (const row of rows) for (const [key, label] of Object.entries({ transactionCount: "Transactions", refundCount: "Refund transactions", loadCount: "Gift card loads", lineCount: "Non-void lines", tenderCount: "Tender records", fileCount: "Source files", netSales: "Net sales", taxTotal: "Tax", giftCardLoads: "Gift card loads", grandTotal: "Grand total", tenderTotal: "Tender total", amount: "Amount", refundNetSales: "Refund net sales", refundTax: "Refund tax", refundTotal: "Refund total", tlogGrandTotal: "TLOG grand total", eodGrandTotal: "EOD grand total", difference: "Difference", taxableBase: "Taxable base", taxAmount: "Tax", price: "Price", currentPrice: "Current price", proposedPrice: "Proposed price", status: "Change status", itemCode: "Item code", changeId: "Change ID", rejectionReason: "Recorded reason" })) {
        if (row[key] !== undefined && row[key] !== null) figures.push({ label, value: row[key], storeId: row.storeId, businessDate: row.businessDate });
      }
      switch (intent.topic) {
        case "SALES": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}: net sales ${money(r.netSales)}; ${r.transactionCount} transactions; tax ${money(r.taxTotal)}; gift card loads ${money(r.giftCardLoads)}; grand total ${money(r.grandTotal)}; tenders ${money(r.tenderTotal)}.`).join(" "); break;
        case "TENDERS": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}: ${r.tenderType} tenders total ${money(r.amount)} across ${r.tenderCount} tender records.`).join(" "); break;
        case "REFUNDS": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}: ${r.refundCount} recorded refunds; net sales ${money(r.refundNetSales)} and total ${money(r.refundTotal)}. Refund amounts are retained with their recorded negative signs.`).join(" "); break;
        case "GIFT_CARD_LOADS": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}: ${r.loadCount} gift card loads totaling ${money(r.amount)}. Loads are reported separately from net sales.`).join(" "); break;
        case "DEPARTMENTS": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}, department ${r.departmentCode}: ${r.lineCount} non-void lines totaling ${money(r.amount)}.`).join(" "); break;
        case "TAX_GROUPS": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}, tax group ${r.taxGroupCode}: taxable base ${money(r.taxableBase)} and recorded calculated tax ${money(r.taxAmount)}.`).join(" "); break;
        case "RECONCILIATION": answer = rows.map((r) => r.difference == null
          ? `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}: TLOG grand total ${money(r.tlogGrandTotal)}; a reliable comparison is unavailable (${r.eodReports} usable EOD reports, ${r.eodConflicts} conflicting reports).`
          : `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}: TLOG grand total ${money(r.tlogGrandTotal)}, EOD grand total ${money(r.eodGrandTotal)}, difference ${money(r.difference)}.`).join(" "); break;
        case "DATA_COVERAGE": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)} on ${r.businessDate}: ${r.category} files are ${r.parseStatus}; ${r.fileCount} file(s).`).join(" "); break;
        case "PRICE_LIST": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)}: ${r.itemCode}${r.variant ? ` (${r.variant})` : ""}, ${r.itemName}, department ${r.departmentCode}, price ${money(r.price)}, tax group ${r.taxGroupCode}, ${r.active ? "active" : "inactive"}.`).join(" "); break;
        case "PRICE_CHANGES": answer = rows.map((r) => `${labels[String(r.storeId)] ?? String(r.storeId)} change ${r.changeId}, item ${r.itemNo}: ${r.itemCode}${r.variant ? ` variant ${r.variant}` : ""}, status ${r.status}${r.currentPrice != null ? `, current ${money(r.currentPrice)}` : ""}${r.proposedPrice != null ? `, proposed ${money(r.proposedPrice)}` : ""}${r.rejectionReason ? `, reason: ${r.rejectionReason}` : ""}.`).join(" "); break;
        default: answer = "I cannot answer that from supported records.";
      }
    }
    const limitations: string[] = [];
    if (coverageStatus === "INCOMPLETE" && intent.topic !== "PRICE_LIST" && intent.topic !== "PRICE_CHANGES") limitations.push(`${reviewCount} transaction(s) need review, ${conflictCount} transaction conflict(s), and ${fileReviewCount} relevant source file(s) need review. Totals may be incomplete and should not be treated as fully verified.`);
    if (hasPriceReview) limitations.push("One or more saved price changes are marked NEEDS_REVIEW. These statuses are not confirmation that the change was applied.");
    if (intent.topic === "RECONCILIATION" && rows.some((row) => row.difference == null)) limitations.push("Missing or conflicting EOD information is not treated as zero.");
    if (intent.topic === "PRICE_LIST" || intent.topic === "PRICE_CHANGES") limitations.push("Price results are limited to records present in the imported price-list/change tables; they do not confirm that a store hub has received an unsent draft.");
    return {
      answer,
      scope,
      coverage: {
        status: coverageStatus,
        sourceFiles: String(coverageRow?.sourceFiles ?? "0"),
        filesNeedingReview: fileReviewCount,
        rejectedFiles: String(coverageRow?.rejectedFiles ?? "0"),
        transactionsNeedingReview: reviewCount,
        transactionConflicts: conflictCount,
        sourceReferences: sourcesFrom(rows).length ? sourcesFrom(rows) : Array.isArray(coverageRow?.sourceReferences) ? coverageRow.sourceReferences.slice(0, 40) : [],
      },
      figures,
      limitations,
    };
  }
}
