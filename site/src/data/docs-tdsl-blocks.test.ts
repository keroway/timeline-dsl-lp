import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { checkSource } from "../lib/tdsl-wasm-node.mts";

// Docs の tdsl ブロックは利用者がコピーして使うが、build は構文を検査しない。
// 同梱 WASM で全件を検査し、error が出るブロックは下の表に理由ごと列挙する (#940)。

const DOCS_ROOT = join(process.cwd(), "src", "content", "docs");
const LOCALE_DIRS = { ja: "docs", en: join("en", "docs") } as const;

const TIMELINE = 'timeline "T" { title "T"; unit year; range -500..3000; }';

/** 式や句だけの断片は、そのままでは 1 行目で parse が止まり中身を検査できない。
 *  文法上の置き場所に差し込んでから検査する。 */
const inMap = (body: string) =>
  [
    TIMELINE,
    'lane "L" as l { kind custom; order 10; }',
    "import wikidata as wd { entity Q1 as items; }",
    "map wd.items to span {",
    "lane l;",
    body,
    "}",
  ].join("\n");

const expressions = (property: string) => (source: string) =>
  source
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter(Boolean)
    .map((expr) => inMap(`${property} ${expr};`));

const statements = (source: string) => [inMap(source)];

const inTimeline = (source: string) => [
  `timeline "T" { title "T"; unit year; range 0..1;\n${source}\n}`,
];

// キーは「docs ディレクトリからの相対パス#そのファイル内で何番目の tdsl ブロックか」。
// ja と en で共通。
const WRAPPED: Record<string, (source: string) => string[]> = {
  "properties.mdx#2": inTimeline, // timeline の中に書く color_map
  "wikidata-mapping.mdx#4": expressions("start"), // claim の式
  "wikidata-mapping.mdx#5": expressions("start"), // qualifier の式
  "wikidata-mapping.mdx#7": expressions("label"), // label の式
  "wikidata-mapping.mdx#8": statements, // map 内の start / end / time
  "wikidata-mapping.mdx#10": statements, // map 内の filter
  "wikidata-mapping.mdx#11": statements,
  "wikidata-mapping.mdx#12": statements,
};

// error 診断を期待するブロック。値は診断の要約（summarize の形式）。
const NO_TIMELINE = "No timeline block found";
const unknownLane = (id: string) =>
  `Unknown lane reference: '${id}' — 定義済みのlaneがありません。先にlane宣言を追加してください`;
const duplicateAlias = (alias: string) =>
  `Duplicate import alias: ${alias} (use \`import <QID> as <alias>\` to give each import block a distinct alias)`;

const EXPECTED_ERRORS: Record<string, string[]> = {
  // 誤り例を含むブロック
  "date-time.mdx#1": [
    "Invalid UTC offset: +15:00 (expected Z or -14:00 through +14:00)",
  ],
  "errors.mdx#1": [
    "Unknown map target type 'timeline' (expected one of: span, event, event_range)",
  ],
  "errors.mdx#2": [
    "Unknown claim accessor 'yaer' (expected one of: year, month, day, hour, minute, second)",
  ],
  "errors.mdx#4": [
    duplicateAlias("Q7209"),
    duplicateAlias("Q7209"),
    NO_TIMELINE,
  ],
  "errors.mdx#5": [duplicateAlias("wd"), NO_TIMELINE],
  "errors.mdx#6": [
    "Unsupported calendar: julian (only proleptic_gregorian is supported; julian calendar dates are not implemented)",
    "Multiple timeline blocks found",
  ],
  "errors.mdx#9": [NO_TIMELINE, ...Array(3).fill(unknownLane("events"))],

  // timeline / lane の宣言を省いた断片
  "configuration.mdx#2": [NO_TIMELINE],
  "date-time.mdx#2": [NO_TIMELINE, ...Array(3).fill(unknownLane("a"))],
  "date-time.mdx#3": [
    NO_TIMELINE,
    unknownLane("shang"),
    unknownLane("founding"),
  ],
  "errors.mdx#8": [NO_TIMELINE, unknownLane("dynasty")],
  "faq.mdx#1": [NO_TIMELINE, unknownLane("qin")],
  "faq.mdx#3": [NO_TIMELINE],
  "grammar.mdx#3": [NO_TIMELINE],
  "grammar.mdx#4": [NO_TIMELINE],
  "grammar.mdx#13": [NO_TIMELINE],
  "grammar.mdx#14": [NO_TIMELINE],
  "grammar.mdx#18": [NO_TIMELINE],
  "grammar.mdx#19": [NO_TIMELINE],
  "grammar.mdx#20": [NO_TIMELINE],
  "properties.mdx#3": [NO_TIMELINE],
  "properties.mdx#4": [NO_TIMELINE],
  "wikidata-mapping.mdx#1": [NO_TIMELINE],
  "wikidata-mapping.mdx#2": [NO_TIMELINE],
  "wikidata-mapping.mdx#3": [NO_TIMELINE],
  "wikidata-mapping.mdx#6": [NO_TIMELINE],
  "wikidata-mapping.mdx#9": [NO_TIMELINE],
  "wikidata-mapping.mdx#13": [NO_TIMELINE],
};

function summarize(message: string, line: number, col: number) {
  const [head = "", ...rest] = message.split("\n");
  // 構文エラーは位置と期待トークンで特定する。それ以外のメッセージに埋まる
  // 位置は ja / en のコメント長で変わるので落とす。
  if (head.startsWith("Syntax error")) {
    return `${line}:${col} ${rest.at(-1)?.trim()}`;
  }
  return head.replace(/ at \d+:\d+(?=:)/, "");
}

async function errorsOf(source: string) {
  return (await checkSource(source))
    .filter((d) => d.severity === "error")
    .map((d) => summarize(d.message, d.line, d.col));
}

function extractTdslBlocks(path: string) {
  const blocks: { line: number; source: string }[] = [];
  let open:
    | { fence: string; indent: number; tdsl: boolean; line: number }
    | undefined;
  let body: string[] = [];
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  const flush = () => {
    if (open?.tdsl) {
      blocks.push({ line: open.line, source: body.join("\n") });
    }
    open = undefined;
  };
  for (const [index, text] of lines.entries()) {
    const match = /^(\s*)(`{3,}|~{3,})\s*([^\s{]*)/.exec(text);
    if (!open) {
      if (!match) continue;
      const [, indent = "", fence = "", lang = ""] = match;
      open = {
        fence,
        indent: indent.length,
        tdsl: lang === "tdsl",
        line: index + 1,
      };
      body = [];
    } else if (
      // 閉じフェンスの後ろに置けるのは空白だけ（CommonMark）
      /^\s*(`{3,}|~{3,})\s*$/.exec(text)?.[1]?.startsWith(open.fence)
    ) {
      flush();
    } else {
      body.push(text.slice(open.indent));
    }
  }
  // 閉じ忘れたブロックはファイル末尾まで続くので、捨てずに検査する
  flush();
  return blocks;
}

function blocksOf(locale: keyof typeof LOCALE_DIRS) {
  const root = join(DOCS_ROOT, LOCALE_DIRS[locale]);
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".mdx"))
    .sort()
    .flatMap((file) =>
      extractTdslBlocks(join(root, file)).map((block, i) => ({
        key: `${file}#${i + 1}`,
        at: `${LOCALE_DIRS[locale]}/${file}:${block.line}`,
        source: block.source,
      }))
    );
}

const ja = blocksOf("ja");
const en = blocksOf("en");

describe("Docs の tdsl コードブロック", () => {
  it("ja と en で同じ並びのブロックを抽出できる", () => {
    expect(ja.length).toBeGreaterThan(0);
    expect(en.map((b) => b.key)).toEqual(ja.map((b) => b.key));
  });

  it("例外の表に、存在しないブロックのキーが無い", () => {
    const keys = new Set(ja.map((b) => b.key));
    const stale = [
      ...Object.keys(WRAPPED),
      ...Object.keys(EXPECTED_ERRORS),
    ].filter((key) => !keys.has(key));
    expect(stale).toEqual([]);
  });

  it.each([...ja, ...en])(
    "$at ($key) の error 診断が期待どおり",
    async ({ key, source }) => {
      const sources = WRAPPED[key]?.(source) ?? [source];
      expect(sources.length).toBeGreaterThan(0);
      for (const s of sources) {
        expect(await errorsOf(s)).toEqual(EXPECTED_ERRORS[key] ?? []);
      }
    }
  );

  // 「誤り」と「正しい」を 1 ブロックに並べた例は、誤りの側で parse が止まると
  // 正しい側が検査されない。正しい側だけを切り出して構文を検査する。
  const corrected = [...ja, ...en].flatMap((block) => {
    const start = block.source.search(/^\/\/ (正しい|Correct)/m);
    return start < 0 ? [] : [{ ...block, source: block.source.slice(start) }];
  });

  it.each(corrected)(
    "$at ($key) の正しい側に構文エラーが無い",
    async ({ source }) => {
      const syntax = (await errorsOf(source)).filter((e) =>
        /^\d+:\d+ /.test(e)
      );
      expect(syntax).toEqual([]);
    }
  );
});
