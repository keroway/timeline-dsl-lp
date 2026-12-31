// @vitest-environment node
// tokens.css の明示的テーマ切替ブロック（:root[data-theme="light|dark"]、#431）が、
// 対応する既存ブロック（base :root / light HC / dark media / dark HC）と
// 同一の色トークン値を持つことを検証する。手動 duplicate の drift を検知する。
// (トークンは global.css から tokens.css へ移設済み。Docs/starlight.css とも共有)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssText = readFileSync(
  fileURLToPath(new URL("../styles/tokens.css", import.meta.url)),
  "utf8"
);

const THEME_VARS = [
  "--color-bg",
  "--color-ink",
  "--color-muted",
  "--color-line",
  "--color-panel",
  "--color-accent",
  "--color-accent-strong",
  "--color-on-accent",
  "--color-warm",
  "--color-warm-text",
  "--color-gold",
  "--color-plum",
  "--color-sky",
  "--color-status-warn",
  "--color-status-error",
];

function extractBlock(start: string, source = cssText): string {
  const at = source.indexOf(start);
  if (at < 0) throw new Error(`block start not found: ${start}`);
  const end = source.indexOf("}", at);
  if (end < 0) throw new Error(`block end not found: ${start}`);
  return source.slice(at, end);
}

function readValues(block: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const name of THEME_VARS) {
    const match = block.match(
      new RegExp(`${name.replace(/[-]/g, "\\-")}:\\s*([^;]+);`)
    );
    if (match) values[name] = match[1].trim();
  }
  return values;
}

const darkMedia = (() => {
  const at = cssText.indexOf("@media (prefers-color-scheme: dark)");
  if (at < 0) throw new Error("dark media query not found");
  return cssText.slice(at);
})();

describe(":root[data-theme] の色トークンが既存ブロックと一致する（#431 drift guard）", () => {
  it('[data-theme="light"] は base :root（ライト）と同じ値を持つ', () => {
    const base = readValues(extractBlock(":root {"));
    const forced = readValues(extractBlock(':root[data-theme="light"] {'));
    expect(forced).toEqual(base);
  });

  it('[data-theme="dark"] は @media (prefers-color-scheme: dark) :root と同じ値を持つ', () => {
    const mediaDark = readValues(extractBlock(":root {", darkMedia));
    const forced = readValues(extractBlock(':root[data-theme="dark"] {'));
    expect(forced).toEqual(mediaDark);
  });

  it('[data-theme="light"][data-a11y-contrast="high"] は light HC ブロックと同じ値を持つ', () => {
    const lightHc = readValues(
      extractBlock(':root[data-a11y-contrast="high"] {')
    );
    const forced = readValues(
      extractBlock(':root[data-theme="light"][data-a11y-contrast="high"] {')
    );
    expect(forced).toEqual(lightHc);
  });

  it('[data-theme="dark"][data-a11y-contrast="high"] は dark HC ブロックと同じ値を持つ', () => {
    const darkHc = readValues(
      extractBlock(':root[data-a11y-contrast="high"] {', darkMedia)
    );
    const forced = readValues(
      extractBlock(':root[data-theme="dark"][data-a11y-contrast="high"] {')
    );
    expect(forced).toEqual(darkHc);
  });
});

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [a, b]
    .map((hex) => {
      const [r, g, bl] = [1, 3, 5].map((i) => {
        const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    })
    .sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("warm の文字色（#1007）", () => {
  it.each([
    [':root[data-theme="light"] {'],
    [':root[data-theme="dark"] {'],
    [':root[data-theme="light"][data-a11y-contrast="high"] {'],
    [':root[data-theme="dark"][data-a11y-contrast="high"] {'],
  ])("%s で bg / panel 背景に対し AA (4.5:1) 以上", (selector) => {
    const values = readValues(extractBlock(selector));
    for (const surface of ["--color-bg", "--color-panel"]) {
      expect(
        contrastRatio(values["--color-warm-text"], values[surface])
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("skip link の前景色（#932）", () => {
  const layout = readFileSync(
    fileURLToPath(new URL("../layouts/BaseLayout.astro", import.meta.url)),
    "utf8"
  );

  it("文字色にテーマ追従の --color-on-accent を使う", () => {
    expect(extractBlock(".skip-link {", layout)).toMatch(
      /\scolor:\s*var\(--color-on-accent[,)]/
    );
  });

  it.each([
    [':root[data-theme="light"] {'],
    [':root[data-theme="dark"] {'],
    [':root[data-theme="light"][data-a11y-contrast="high"] {'],
    [':root[data-theme="dark"][data-a11y-contrast="high"] {'],
  ])("%s で accent 背景に対し AA (4.5:1) 以上", (selector) => {
    const values = readValues(extractBlock(selector));
    expect(
      contrastRatio(values["--color-on-accent"], values["--color-accent"])
    ).toBeGreaterThanOrEqual(4.5);
  });
});
