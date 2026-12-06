import { isDeepStrictEqual } from "node:util";

export function benchmarkValuesEqual(left: unknown, right: unknown): boolean {
  return isDeepStrictEqual(left, right);
}
