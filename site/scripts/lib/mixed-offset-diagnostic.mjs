// check_source の診断には code が無いため、MixedOffsetComparison は message で識別する。
const MIXED_OFFSET_MESSAGE =
  "Cannot compare a UTC-offset time value with a value that has no offset";

export function assertMixedOffsetError(diagnostics) {
  const found = diagnostics.some(
    (diagnostic) =>
      diagnostic.severity === "error" &&
      diagnostic.message.startsWith(MIXED_OFFSET_MESSAGE)
  );
  if (!found) {
    throw new Error(
      `check_source did not report MixedOffsetComparison for a span mixing offset and offset-less time values: ${JSON.stringify(diagnostics)}`
    );
  }
}
