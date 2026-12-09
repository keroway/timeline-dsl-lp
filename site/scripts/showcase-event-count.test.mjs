import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Showcase の手書きイベント数が掲載 DSL とずれるのを防ぐ (#924)。
 * 数え方は DSL の `event` 文の件数で、`span` は含めない。
 */

const PAGES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/pages"
);

describe.each(["showcase", "en/showcase"])("%s のイベント数表示", (dir) => {
  it("一覧と詳細が DSL の event 件数と一致している", async () => {
    const root = resolve(PAGES_DIR, dir);
    const slugs = (await readdir(root))
      .filter((name) => name.endsWith(".astro") && name !== "index.astro")
      .map((name) => name.replace(/\.astro$/, ""))
      .sort();
    expect(slugs.length).toBeGreaterThan(0);

    const index = await readFile(resolve(root, "index.astro"), "utf-8");
    const listed = Object.fromEntries(
      [
        ...index.matchAll(
          /href: "[^"]*\/showcase\/([\w-]+)\/"[^}]*?events: "(\d+)"/g
        ),
      ].map(([, slug, count]) => [slug, Number(count)])
    );

    const actual = {};
    const detailed = {};
    for (const slug of slugs) {
      const page = await readFile(resolve(root, `${slug}.astro`), "utf-8");
      actual[slug] = page.match(/^\s*event\s/gm)?.length ?? 0;
      detailed[slug] = Number(
        page.match(/showcase\.card\.events"\), value: "(\d+)"/)?.[1]
      );
    }

    expect(detailed).toEqual(actual);
    expect(listed).toEqual(actual);
  });
});
