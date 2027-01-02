import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// Docs の「Playground で開く」リンクは、直前の tdsl ブロックと同じ内容を
// ?source= に埋め込む (#1056)。

const DOCS_ROOT = join(process.cwd(), "src", "content", "docs");
const LOCALE_DIRS = { ja: "docs", en: join("en", "docs") } as const;

const TDSL_BLOCK = /^```tdsl[^\n]*\n([\s\S]*?)\n```$/gm;
// `<...>` 形式のリンク先は、エンコードしていない丸括弧を含める。
const SOURCE_LINK =
  /\]\((?:<([^>\n]*\?source=[^>\n]*)>|([^\s()]*\?source=[^\s()]*))\)/g;

function linksOf(locale: keyof typeof LOCALE_DIRS) {
  const root = join(DOCS_ROOT, LOCALE_DIRS[locale]);
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".mdx"))
    .sort()
    .flatMap((file) => {
      const text = readFileSync(join(root, file), "utf8").replace(
        /\r\n/g,
        "\n"
      );
      const blocks = [...text.matchAll(TDSL_BLOCK)];
      return [...text.matchAll(SOURCE_LINK)].map((link) => {
        const href = link[1] ?? link[2] ?? "";
        const line = text.slice(0, link.index).split("\n").length;
        return {
          file,
          at: `${LOCALE_DIRS[locale]}/${file}:${line}`,
          source: new URL(href, "https://example.invalid").searchParams.get(
            "source"
          ),
          block: blocks.findLast((b) => b.index < link.index)?.[1],
        };
      });
    });
}

const ja = linksOf("ja");
const en = linksOf("en");

describe("Docs の Playground リンク", () => {
  it("ja と en で同じ並びのリンクを抽出できる", () => {
    expect(ja.length).toBeGreaterThan(0);
    expect(en.map((l) => l.file)).toEqual(ja.map((l) => l.file));
  });

  it.each([...ja, ...en])(
    "$at の ?source= が直前の tdsl ブロックと一致する",
    ({ source, block }) => {
      expect(block).toBeDefined();
      expect(source).toBe(block);
    }
  );
});
