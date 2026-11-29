export interface MtimeOrderKey {
  relativePath: string;
  mtimeMs: number;
}

/** Return a copy ordered by original filesystem mtime, then binary path order. */
export function orderByMtime<T extends MtimeOrderKey>(files: readonly T[]): T[] {
  return [...files].sort((left, right) => {
    if (left.mtimeMs < right.mtimeMs) return -1;
    if (left.mtimeMs > right.mtimeMs) return 1;
    if (left.relativePath < right.relativePath) return -1;
    if (left.relativePath > right.relativePath) return 1;
    return 0;
  });
}
