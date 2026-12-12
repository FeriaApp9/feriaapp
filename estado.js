const encoder = new TextEncoder();
// Firestore counts UTF-8 field names, typed values and map overhead.
export function estimatedBytes(value) {
  if (typeof value === "string") return encoder.encode(value).length + 1;
  if (typeof value === "number") return 8;
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + estimatedBytes(item), 0);
  if (value && typeof value === "object") return Object.entries(value).reduce(
    (sum, [key, item]) => sum + estimatedBytes(key) + estimatedBytes(item), 32);
  return 1;
}
