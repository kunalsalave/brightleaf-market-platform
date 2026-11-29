import type { FileCategory, FileMetadata } from "./types.ts";

const patterns: Array<[RegExp, FileCategory]> = [
  [/^TLOG_[A-Z0-9-]+_[0-9]+\.(xml|json)$/i, "TLOG"],
  [/^SHIFT_[A-Z0-9-]+_[0-9]{8}_[A-Z0-9-]+\.(xml|json)$/i, "SHIFT"],
  [/^EOD_[A-Z0-9-]+_[0-9]{8}\.(xml|json)$/i, "EOD"],
  [/^ACK_[A-Z0-9-]+_[A-Z0-9-]+\.xml$/i, "ACK"],
  [/^REJ_[A-Z0-9-]+_[A-Z0-9-]+\.xml$/i, "REJ"],
  [/^PRICELIST_[A-Z0-9-]+\.xml$/i, "PRICELIST"],
];

export function classifyFile(fileName: string): FileMetadata {
  const extension = fileName.toLowerCase().endsWith(".xml") ? "XML" : fileName.toLowerCase().endsWith(".json") ? "JSON" : "UNKNOWN";
  const match = patterns.find(([pattern]) => pattern.test(fileName));
  return { category: match?.[1] ?? "UNSUPPORTED", format: extension, schemaVersion: null, rawStoreId: null, businessDate: null, batchSequence: null };
}
