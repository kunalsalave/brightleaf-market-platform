import { randomUUID } from "node:crypto";
import { ApiError } from "../../utils/api-error.ts";
import type { PriceChangeInboxPublisher } from "./price-management.inbox.ts";
import type { NewDraft, PriceFilters, PriceManagementRepository } from "./price-management.repository.ts";

function asApiError(error: unknown): never {
  if (error instanceof ApiError) throw error;
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = String(error.code);
    if (code === "STORE_NOT_FOUND" || code === "ITEM_NOT_FOUND" || code === "PENDING_CHANGE_EXISTS" || code === "PRICE_CHANGE_NOT_FOUND" || code === "PRICE_CHANGE_NOT_DRAFT") {
      throw new ApiError(Number("statusCode" in error ? error.statusCode : 400), code, error instanceof Error ? error.message : "Price change request could not be completed.");
    }
  }
  throw error;
}

function moneyCents(value: string | null): bigint | null {
  if (value === null) return null;
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error("Database returned a malformed price.");
  const cents = BigInt(match[2]!) * 100n + BigInt((match[3] ?? "").padEnd(2, "0") || "0");
  return match[1] ? -cents : cents;
}

function amount(cents: bigint | null): string | null {
  if (cents === null) return null;
  const abs = cents < 0n ? -cents : cents;
  return `${cents < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}

function withPriceDifferences<T extends { currentPrice?: string | null; proposedPrice?: string | null }>(value: T): T & { priceDifference: string | null } {
  const current = moneyCents(value.currentPrice === null || value.currentPrice === undefined ? null : String(value.currentPrice));
  const proposed = moneyCents(value.proposedPrice === null || value.proposedPrice === undefined ? null : String(value.proposedPrice));
  return { ...value, priceDifference: current === null || proposed === null ? null : amount(proposed - current) };
}

export class PriceManagementService {
  private readonly repository: PriceManagementRepository;
  private readonly publisher: PriceChangeInboxPublisher;
  constructor(repository: PriceManagementRepository, publisher: PriceChangeInboxPublisher) { this.repository = repository; this.publisher = publisher; }

  async list(filters: PriceFilters) {
    const data = await this.repository.list(filters);
    return { ...data, changes: data.changes.map((row) => ({ ...row, items: (row.items as Array<Record<string, unknown>>).map(withPriceDifferences) })) };
  }
  async catalog(storeId: string) { return { storeId, items: await this.repository.catalog(storeId) }; }
  async details(batchId: string) {
    const result = await this.repository.detail(batchId);
    if (!result) throw new ApiError(404,"PRICE_CHANGE_NOT_FOUND","Price change was not found.");
    const payload = result.resultPayload as { attributes?: Record<string, string> } | null;
    return {
      ...result,
      hubErrorCode: payload?.attributes?.errorCode ?? null,
      hubMessage: payload?.attributes?.message ?? null,
      items: (result.items as Array<Record<string, unknown>> | null ?? []).map(withPriceDifferences),
    };
  }
  async createDraft(input: Omit<NewDraft,"changeId">) {
    if (!/^(?:0|[1-9]\d{0,2})\.\d{2}$/.test(input.proposedPrice) || input.proposedPrice === "0.00" || BigInt(input.proposedPrice.replace(".", "")) > 99_999n) {
      throw new ApiError(422,"INVALID_PRICE","Enter a price greater than $0.00 and no more than $999.99, using two decimal places.");
    }
    const date = new Date().toISOString().slice(0,10).replaceAll("-","");
    const changeId = `CHG-${date}-${randomUUID().replaceAll("-","").slice(0,12).toUpperCase()}`;
    try {
      const row = await this.repository.createDraft({ ...input, changeId });
      return {
        batchId: row.batchId, storeId: row.storeId, storeName: row.storeName, changeId: row.changeId,
        status: row.status, overallResult: null, createdAt: row.createdAt, submittedAt: null, processedAt: null,
        processedAtSource: null, requestFilePath: null, requestFileSha256: null, resultArtifactId: null, resultFileName: null,
        resultPayload: null, priceDifference: amount(moneyCents(row.proposedPrice)! - moneyCents(row.currentPrice)!),
        items: [{ itemNo: 1, action: "update", itemCode: row.itemCode, variant: row.variant, itemName: row.itemName,
          currentPrice: row.currentPrice, proposedPrice: row.proposedPrice, itemResult: null, errorCode: null, errorMessage: null }],
      };
    }
    catch (error) { asApiError(error); }
  }
  async submitDraft(batchId: string) {
    try {
      const result = await this.repository.submitDraft(batchId, (row) => this.publisher.publish(row));
      return { ...result, requestFileSha256: Buffer.isBuffer(result.requestFileSha256) ? result.requestFileSha256.toString("hex") : result.requestFileSha256 };
    } catch (error) { asApiError(error); }
  }
}
