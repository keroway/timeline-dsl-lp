import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { check_source, initSync } from "../public/wasm/tdsl_wasm.js";
import { assertMixedOffsetError } from "./lib/mixed-offset-diagnostic.mjs";

const source = (span) => `timeline "Mixed Offset" {
    title "Mixed Offset";
    unit hour;
    range 2024-06-10T00:00Z..2024-06-11T00:00Z;
    calendar proleptic_gregorian;
}

lane "Ops" as ops { kind custom; order 10; }

${span}
`;

describe("assertMixedOffsetError", () => {
  beforeAll(async () => {
    initSync({
      module: await readFile(
        new URL("../public/wasm/tdsl_wasm_bg.wasm", import.meta.url)
      ),
    });
  });

  it("accepts the diagnostics for a span mixing offset and offset-less values", () => {
    const diagnostics = JSON.parse(
      check_source(
        source(
          'span ops 2024-06-10T00:00+09:00..2024-06-10T12:00 "Mixed" { id "span:mixed"; };'
        )
      )
    );
    expect(() => assertMixedOffsetError(diagnostics)).not.toThrow();
  });

  it("rejects diagnostics that contain only unrelated errors", () => {
    const diagnostics = JSON.parse(check_source(source("span ops ;")));
    expect(diagnostics.some((d) => d.severity === "error")).toBe(true);
    expect(() => assertMixedOffsetError(diagnostics)).toThrow(
      "did not report MixedOffsetComparison"
    );
  });
});
