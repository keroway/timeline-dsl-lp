const counters = new WeakMap<object, number>();

/**
 * 同じコンポーネントが 1 ページに複数回描画される場合の id 重複を避ける。
 * scope にはページごとに作られるオブジェクト（`Astro.locals`）を渡す。
 * 1 件目は base のまま、2 件目以降は `base-2`, `base-3` になる。
 */
export function nextInstanceId(scope: object, base: string): string {
  const count = (counters.get(scope) ?? 0) + 1;
  counters.set(scope, count);
  return count === 1 ? base : `${base}-${count}`;
}
