import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { initSync, lint_source } from "../../public/wasm/tdsl_wasm.js";
import { getPlaygroundSamples } from "../data/playground-samples";
import { buildDiagnosticsFragment } from "./playground-controller";
import { parseLintDiagnostics } from "./tdsl-wasm";

const head = `timeline "T" { title "T"; unit year; range 2024..2026; calendar proleptic_gregorian; }
lane "A" as a { kind custom; order 10; }
`;

const msgs = {
  diagnosticsEmpty: "empty",
  diagnosticsCounts: "{errors}/{warnings}/{info}",
  diagnosticsGlobal: "global",
  severityError: "ERROR",
  severityWarn: "WARN",
  severityInfo: "INFO",
};

describe("同梱 WASM の lint_source の指摘表示 (#1024)", () => {
  beforeAll(() => {
    initSync({
      module: readFileSync(
        resolve(process.cwd(), "public/wasm/tdsl_wasm_bg.wasm")
      ),
    });
  });

  it.each([
    {
      name: "実在しない日付",
      body: `event a 2024-02-30 "x" { id "e:1"; };`,
      meta: "0/1/0",
      messages: ["Invalid calendar date: 2024-02-30"],
    },
    {
      name: "空ラベルと重複タグ",
      body: `event a 2025 "" { id "e:1"; tags ["t", "t"]; };`,
      meta: "2/0/0",
      messages: ["label must not be empty", "tags contain duplicated elements"],
    },
    {
      name: "参照されない lane",
      body: `lane "B" as b { kind custom; order 20; }
event a 2025 "x" { id "e:1"; };`,
      meta: "0/1/0",
      messages: [
        "lane `b` is declared but never referenced (it renders as an empty band)",
      ],
    },
  ])("$name を行番号つきで表示する", ({ body, meta, messages }) => {
    const items = parseLintDiagnostics(lint_source(`${head}${body}\n`));
    const { metaText, node } = buildDiagnosticsFragment(items, msgs);
    const list = node as HTMLOListElement;

    expect(metaText).toBe(meta);
    expect(
      [...list.querySelectorAll("p")].map((p) => p.textContent)
    ).toStrictEqual(messages);
    for (const location of list.querySelectorAll("strong")) {
      expect(location.textContent).toBe("3");
    }
  });

  it("組み込みサンプルでは missing_id を表示しない", () => {
    const samples = getPlaygroundSamples("ja");
    // missing_id が実際に出る入力で検査していることを確かめる。
    expect(
      samples.some((s) => lint_source(s.source).includes("missing_id"))
    ).toBe(true);
    for (const sample of samples) {
      expect(parseLintDiagnostics(lint_source(sample.source))).toEqual([]);
    }
  });

  it("check_source と同じ行・同じ文言の指摘は重ねて出さない", () => {
    const raw = JSON.stringify([
      { code: "empty_label", severity: "error", line: 3, message: "dup" },
    ]);
    expect(
      parseLintDiagnostics(raw, [
        { severity: "warning", message: "dup", line: 3, col: 1 },
      ])
    ).toEqual([]);
  });

  it.each([
    ["not json", /could not be parsed/],
    ["{}", /not an array/],
    ['[{"code":1}]', /malformed entries/],
  ])("不正な応答 %s は診断として表示する", (raw, message) => {
    const result = parseLintDiagnostics(raw);
    expect(result).toHaveLength(1);
    expect(result[0].severity).toBe("error");
    expect(result[0].message).toMatch(message);
  });
});
