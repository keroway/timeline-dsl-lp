import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * _headers と wrangler.jsonc は本番の Workers だけが解釈し、astro preview を使う
 * smoke では壊れても気づけないため、設定内容をここで検査する (#941)。
 */

const SITE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** _headers を { パス: [ヘッダ行] } にする。 */
function parseHeaders(text) {
  const rules = {};
  let path;
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (/^\s/.test(line)) {
      rules[path]?.push(line.trim());
    } else {
      path = line.trim();
      rules[path] = [];
    }
  }
  return rules;
}

describe("Workers Static Assets の本番設定", () => {
  it("_headers が .md と .txt に charset=utf-8 を付ける", async () => {
    const rules = parseHeaders(
      await readFile(resolve(SITE_DIR, "public/_headers"), "utf-8")
    );

    expect(rules).toMatchObject({
      "/*.md": ["Content-Type: text/markdown; charset=utf-8"],
      "/*.txt": ["Content-Type: text/plain; charset=utf-8"],
    });
  });

  it("wrangler.jsonc が dist を 404 ページ付きでカスタムドメインに公開する", async () => {
    const { config, error } = ts.parseConfigFileTextToJson(
      "wrangler.jsonc",
      await readFile(resolve(SITE_DIR, "wrangler.jsonc"), "utf-8")
    );

    expect(error).toBeUndefined();
    expect(config.assets).toEqual({
      directory: "./dist",
      not_found_handling: "404-page",
    });
    expect(config.workers_dev).toBe(false);
    expect(config.routes).toEqual([
      { pattern: "tdsl.keroway.com", custom_domain: true },
    ]);
  });
});
