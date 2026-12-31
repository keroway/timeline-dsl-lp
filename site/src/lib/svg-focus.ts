// WASM が出力する SVG は Playground のツールチップ向けに tabindex="0" を持つ。
// ツールチップの無い埋め込み先（aria-hidden 配下や role="img" の内側）では
// フォーカス可能要素が支援技術に公開されないため除去する。
export function stripSvgTabindex(svg: string): string {
  return svg.replace(/ tabindex="0"/g, "");
}
