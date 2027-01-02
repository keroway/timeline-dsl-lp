import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Showcase の期間表示が掲載 DSL の年とずれるのを防ぐ (#1044)。
 * 期間は開始年と終了年だけで表し、年数は書かない
 * (両端を含めるかで数え方がぶれるため)。享年はイベント名なので対象外。
 */

const PAGES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/pages"
);

const YEAR_COUNT = /\d+\s*年間|\d+\s*年の|\d+[- ]years?\b/;

describe.each([
  ["showcase", (start, end) => `${start} 〜 ${end} 年`],
  ["en/showcase", (start, end) => `${start} – ${end}`],
])("%s の期間表示", (dir, format) => {
  it("一覧と詳細が DSL の年と一致し、年数を書いていない", async () => {
    const root = resolve(PAGES_DIR, dir);
    const slugs = (await readdir(root))
      .filter((name) => name.endsWith(".astro") && name !== "index.astro")
      .map((name) => name.replace(/\.astro$/, ""))
      .sort();
    expect(slugs.length).toBeGreaterThan(0);

    const index = await readFile(resolve(root, "index.astro"), "utf-8");
    expect(index).not.toMatch(YEAR_COUNT);
    const listed = Object.fromEntries(
      [
        ...index.matchAll(
          /href: "[^"]*\/showcase\/([\w-]+)\/"[^}]*?period: "([^"]+)"/g
        ),
      ].map(([, slug, period]) => [slug, period])
    );

    const expected = {};
    const detailed = {};
    for (const slug of slugs) {
      const page = await readFile(resolve(root, `${slug}.astro`), "utf-8");
      expect(page, slug).not.toMatch(YEAR_COUNT);
      const years = page.match(
        /^const source = `timeline ".*\((\d+)–(\d+)\)"/m
      );
      expect(years, slug).not.toBeNull();
      expected[slug] = format(years[1], years[2]);
      detailed[slug] = page.match(
        /showcase\.card\.period"\), value: "([^"]+)"/
      )?.[1];
    }

    expect(detailed).toEqual(expected);
    expect(listed).toEqual(expected);
  });
});
