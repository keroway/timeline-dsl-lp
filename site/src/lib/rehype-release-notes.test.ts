// @vitest-environment node
import {
  createMarkdownProcessor,
  rehypeHeadingIds,
} from "@astrojs/markdown-remark";
import rehypeSanitize from "rehype-sanitize";
import { describe, expect, it } from "vitest";

import { rehypeReleaseNotes } from "./rehype-release-notes";

async function render(markdown: string, tagName: string) {
  const processor = await createMarkdownProcessor({
    gfm: true,
    rehypePlugins: [rehypeSanitize, rehypeHeadingIds, rehypeReleaseNotes],
    syntaxHighlight: false,
  });
  const { code } = await processor.render(markdown, {
    frontmatter: { tagName },
  });
  return code;
}

describe("rehypeReleaseNotes", () => {
  it("id に tagName を接頭辞として付け、見出しを h4 以下にずらす", async () => {
    const html = await render("## What's Changed\n\n### Fixes", "v1.0.0");

    expect(html).toContain('<h4 id="v1.0.0-whats-changed">');
    expect(html).toContain('<h5 id="v1.0.0-fixes">');
  });

  it("本文内で同じ見出しが続いても id が重複しない", async () => {
    const html = await render("## Notes\n\n## Notes", "v1.0.0");

    expect(html).toContain('id="v1.0.0-notes"');
    expect(html).toContain('id="v1.0.0-notes-1"');
  });

  it("本文内のフラグメントリンクを新しい id に追従させる", async () => {
    const html = await render("## Notes\n\n[top](#notes)", "v1.0.0");

    expect(html).toContain('href="#v1.0.0-notes"');
  });

  it("h1 から始まる本文も h4 にそろえ、h6 を超えない", async () => {
    const html = await render("# A\n\n#### B", "v1.0.0");

    expect(html).toContain("<h4 ");
    expect(html).toContain("<h6 ");
  });
});
