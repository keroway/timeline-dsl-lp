import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import config from "../cloudflare.config.ts";

/**
 * _headers と cloudflare.config.ts は本番の Workers だけが解釈し、astro preview を使う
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

  it("cloudflare.config.ts が 404 ページ付きでカスタムドメインに公開する", () => {
    const { worker } = config;

    expect(worker.assets).toEqual({ notFoundHandling: "404-page" });
    expect(worker.workersDev).toBe(false);
    expect(worker.domains).toEqual(["tdsl.keroway.com"]);
  });

  // 配信ディレクトリは設定ファイルではなく cf の引数で決まるので、workflow 側を検査する。
  it.each([
    ["deploy.yml", "pnpm exec cf deploy dist"],
    [
      "site-build.yml",
      "pnpm exec cf workers versions create dist --preview-alias",
    ],
  ])("%s が dist を配信する", async (file, command) => {
    const workflow = await readFile(
      resolve(SITE_DIR, "../.github/workflows", file),
      "utf-8"
    );

    expect(workflow).toContain(`run: ${command}`);
  });
});
