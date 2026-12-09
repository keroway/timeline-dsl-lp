import { describe, expect, it } from "vitest";

import { checkSource, renderSvgFromSource } from "../lib/tdsl-wasm-node.mts";
import gallerySamples from "./gallery-samples.json";
import { getPlaygroundSamples } from "./playground-samples";

// Gallery / Playground の組み込みサンプルはブラウザ側で描画され、失敗しても
// 画面内のエラー表示になるだけで build は通る。同梱 WASM で全件を検査する (#923)。
const samples = [
  ...gallerySamples.map(({ id, source }) => ({
    name: `gallery/${id}`,
    source,
  })),
  ...(["ja", "en"] as const).flatMap((locale) =>
    getPlaygroundSamples(locale).map(({ id, source }) => ({
      name: `playground/${locale}/${id}`,
      source,
    }))
  ),
];

describe("組み込みサンプル", () => {
  it.each(samples)(
    "$name は error 診断が無く SVG を描画できる",
    async ({ source }) => {
      // import ブロックを含むサンプルの info 診断は許容し、error のみ失敗にする。
      const errors = (await checkSource(source)).filter(
        (d) => d.severity === "error"
      );
      expect(errors).toEqual([]);
      await expect(renderSvgFromSource(source)).resolves.toContain("<svg");
    }
  );
});
