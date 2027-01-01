import { describe, expect, it } from "vitest";
import { renderSvgFromSource } from "./tdsl-wasm-node.mts";

// properties / styling / grammar (ja・en) が説明する色の優先順位を、同梱 WASM の出力で固定する。
const ITEM = "#111111";
const TAG = "#222222";
const LANE = "#333333";

async function spanFill(colors: {
  item?: string;
  tag?: string;
  lane?: string;
}): Promise<string | undefined> {
  const svg = await renderSvgFromSource(`timeline "T" {
    title "T";
    unit year;
    range 2025..2027;
    calendar proleptic_gregorian;
    ${colors.tag ? `color_map { war: "${colors.tag}"; }` : ""}
}

lane "L" as l { kind custom; order 10; ${colors.lane ? `color "${colors.lane}";` : ""} }

span l 2025..2026 "S" { tags ["war"]; ${colors.item ? `color "${colors.item}";` : ""} };
`);
  return svg.match(/<rect class="tdsl-span" style="fill:([^;"]+)/)?.[1];
}

describe("色の優先順位", () => {
  it("item の color が最優先", async () => {
    expect(await spanFill({ item: ITEM, tag: TAG, lane: LANE })).toBe(ITEM);
  });

  it("次が color_map のタグ色", async () => {
    expect(await spanFill({ tag: TAG, lane: LANE })).toBe(TAG);
  });

  it("次が lane の color", async () => {
    expect(await spanFill({ lane: LANE })).toBe(LANE);
  });

  it("どれも無ければ lane パレット色", async () => {
    expect(await spanFill({})).toMatch(/^var\(--tdsl-lane-0/);
  });

  it("lane の color は item の color と同じ書式を受け付ける", async () => {
    expect(await spanFill({ lane: "#abc" })).toBe("#abc");
    expect(await spanFill({ lane: "tomato" })).toBe("tomato");
  });
});
