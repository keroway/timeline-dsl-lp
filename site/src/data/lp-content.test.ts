// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getFeatures } from "./lp-content";

// errors.mdx の `**メッセージ**: ...` を、{id} などを任意の値とみなす正規表現にする。
function documentedMessages(path: string): RegExp[] {
  const source = readFileSync(join(process.cwd(), path), "utf8");
  const lines = source.matchAll(/^\*\*(?:メッセージ|Message)\*\*: `([^`]+)`/gm);
  return Array.from(lines, ([, message]) => {
    const pattern = message
      .split(/\{[^}]*\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".+");
    return new RegExp(`^${pattern}$`);
  });
}

describe("getFeatures の tdsl check 出力例", () => {
  it.each([
    ["ja", "src/content/docs/docs/errors.mdx"],
    ["en", "src/content/docs/en/docs/errors.mdx"],
  ] as const)("%s の警告とエラーは診断一覧にある", (locale, docPath) => {
    const messages = documentedMessages(docPath);
    const diagnostics = getFeatures(locale).flatMap((feature) =>
      feature.visual.type === "validate" ? feature.visual.diagnostics : []
    );
    const problems = diagnostics.filter((item) => item.tone !== "ok");

    expect(problems.length).toBeGreaterThan(0);
    for (const { text } of problems) {
      expect(
        messages.some((message) => message.test(text)),
        text
      ).toBe(true);
    }
  });
});
