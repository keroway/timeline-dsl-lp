import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * docs の ja/en ペアの構造ドリフトを CI で検知する (#946)。
 *
 * implementation-policy.md 第4節は docs/*.mdx と en/docs/*.mdx の同時更新を定める。
 * ローカルの Stop hook は警告のみなので、ここで (a) ファイル名集合、
 * (b) ## と ### の見出し数、(c) コードフェンス数の一致を機械的に検査する。
 * 意図的に片側だけのページは ONLY_IN_JA / ONLY_IN_EN に明示する。
 */

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const DOCS_ROOT = resolve(SCRIPTS_DIR, "../src/content/docs");
const JA_DIR = resolve(DOCS_ROOT, "docs");
const EN_DIR = resolve(DOCS_ROOT, "en/docs");

const ONLY_IN_JA = new Set([]);
const ONLY_IN_EN = new Set([]);

async function listMdx(dir) {
  const entries = await readdir(dir);
  return entries.filter((f) => f.endsWith(".mdx")).sort();
}

/** コードフェンスの外にある ## / ### 見出しの数と、フェンスの総数を数える。 */
function summarize(source) {
  let inFence = false;
  let fence = "";
  let fences = 0;
  let h2 = 0;
  let h3 = 0;
  for (const line of source.split("\n")) {
    const m = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (inFence) {
      // 閉じフェンスは開始と同じ記号で同じ長さ以上、後ろは空白のみ (CommonMark 4.5)。
      if (m?.[1].startsWith(fence) && m[2].trim() === "") inFence = false;
      continue;
    }
    if (m) {
      inFence = true;
      fence = m[1];
      fences++;
      continue;
    }
    if (/^## /.test(line)) h2++;
    else if (/^### /.test(line)) h3++;
  }
  return { h2, h3, fences };
}

describe("docs の ja/en ペア構造", () => {
  it("長いフェンス内の短いフェンスや info 付きの行ではブロックを閉じない (#949)", () => {
    const tick = "`".repeat(3);
    for (const inner of [tick, `${tick}\`md`]) {
      const block = [`${tick}\`md`, inner, "## code", `${tick}\``].join("\n");
      expect(summarize(block)).toEqual({ h2: 0, h3: 0, fences: 1 });
      expect(summarize(`${block}\n## real`)).toEqual({
        h2: 1,
        h3: 0,
        fences: 1,
      });
    }
  });

  it("ファイル名集合が一致する (許可リストを除く)", async () => {
    const [ja, en] = await Promise.all([listMdx(JA_DIR), listMdx(EN_DIR)]);
    const missingInEn = ja.filter((f) => !en.includes(f) && !ONLY_IN_JA.has(f));
    const missingInJa = en.filter((f) => !ja.includes(f) && !ONLY_IN_EN.has(f));
    expect({ missingInEn, missingInJa }).toEqual({
      missingInEn: [],
      missingInJa: [],
    });
  });

  it("各ペアで見出し数 (##, ###) とコードフェンス数が一致する", async () => {
    const [ja, en] = await Promise.all([listMdx(JA_DIR), listMdx(EN_DIR)]);
    const common = ja.filter((f) => en.includes(f));
    expect(common.length).toBeGreaterThan(0);

    const mismatches = [];
    for (const file of common) {
      const [jaSrc, enSrc] = await Promise.all([
        readFile(resolve(JA_DIR, file), "utf-8"),
        readFile(resolve(EN_DIR, file), "utf-8"),
      ]);
      const a = summarize(jaSrc);
      const b = summarize(enSrc);
      if (a.h2 !== b.h2 || a.h3 !== b.h3 || a.fences !== b.fences) {
        mismatches.push({ file, ja: a, en: b });
      }
    }
    expect(mismatches).toEqual([]);
  });
});
