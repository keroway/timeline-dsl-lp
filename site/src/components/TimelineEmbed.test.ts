// @vitest-environment node
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { describe, expect, it } from "vitest";
import TimelineEmbed from "./TimelineEmbed.astro";

const valid = `timeline "Sample" {
    title "Sample";
    unit year;
    range 2025..2027;
    calendar proleptic_gregorian;
}

lane "Project" as project { kind custom; order 10; }

event project 2026 "Kickoff" { id "event:kickoff"; };
`;

async function render(source: string) {
  const container = await AstroContainer.create();
  return container.renderToString(TimelineEmbed, { props: { source } });
}

describe("TimelineEmbed", () => {
  it("描画できる DSL は SVG を埋め込む", async () => {
    await expect(render(valid)).resolves.toContain('class="tdsl-root"');
  });

  it("フォーカスは role=img でない枠だけに置き、SVG 内には残さない", async () => {
    const html = await render(valid);
    const wrap = html.match(/<div[^>]*class="timeline-svg-wrap[^>]*>/)?.[0];
    expect(wrap).toContain('role="group"');
    expect(wrap).toContain('tabindex="0"');
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html.slice(html.indexOf('class="tdsl-root"'))).not.toContain(
      "tabindex"
    );
  });

  // 握り潰すと作例ページがエラー表示のまま公開される（#922）
  it("構文が壊れた DSL は例外を投げて build を失敗させる", async () => {
    await expect(render('timeline "Sample" {')).rejects.toThrow();
  });

  it("未定義 lane を参照する DSL も例外を投げる", async () => {
    await expect(
      render(valid.replace("event project", "event missing"))
    ).rejects.toThrow();
  });
});
