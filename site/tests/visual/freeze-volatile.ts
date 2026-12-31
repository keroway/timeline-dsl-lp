import { expect, type Locator, type Page } from "playwright/test";

/**
 * リリース同期や年替わりで変わる文字列を固定値に置き換える (#1004)。
 * mask は要素の文字幅が変わると塗りつぶし範囲も変わるため、文字列ごと差し替える。
 */
export async function freezeVolatileText(page: Page) {
  // 全ページ共通: フッターの版番号と著作権年
  await replaceText(
    page.locator('.footer-meta a[href*="/releases"]'),
    "v0.0.0"
  );
  await replaceText(
    page.locator(".footer-copyright"),
    "© 2000 Timeline DSL contributors"
  );

  // LP Hero: 最新リリースの要約と GitHub の統計
  if ((await page.locator(".release-summary").count()) > 0) {
    await replaceText(page.locator(".release-summary strong"), "v0.0.0");
    await replaceText(page.locator(".release-summary time"), "2000年1月1日");
    // リリース名の span は版番号と異なるときだけ出力されるので、常に取り除く
    await page
      .locator(".release-summary span:not(.release-label)")
      .evaluateAll((elements) => {
        for (const element of elements) element.remove();
      });
    await page.locator(".trust-item strong").evaluateAll((elements) => {
      for (const element of elements) {
        if (/^[\d,]+$/.test(element.textContent?.trim() ?? "")) {
          element.textContent = "0";
        }
      }
    });
  }

  // Changelog: 版番号、リリース名、公開日、取得日
  if ((await page.locator(".release-item").count()) > 0) {
    await keepOldestReleases(page.locator(".release-item"));
    await replaceText(page.locator(".release-version"), "v0.0.0");
    await replaceText(page.locator(".release-item-header h3"), "v0.0.0");
    await replaceText(page.locator(".release-item-header time"), "2000-01-01");
    await replaceText(page.locator("p.release-meta"), "2000-01-01");
  }
}

const KEPT_RELEASES = 10;

/**
 * リリースが増えると項目数とページ高が変わるため、古い側の固定件数だけを撮る (#1013)。
 * 新しいリリースは先頭に並ぶので、末尾側は同期しても変わらない。
 */
async function keepOldestReleases(items: Locator) {
  // 取り除く対象が 0 件なら、セレクタかデータが想定と変わっている
  expect(await items.count()).toBeGreaterThan(KEPT_RELEASES);
  await items.evaluateAll((elements, kept) => {
    for (const element of elements.slice(0, -kept)) element.remove();
  }, KEPT_RELEASES);
}

// 対象が見つからなければ失敗させ、セレクタが古くなったことに気づけるようにする
async function replaceText(locator: Locator, text: string) {
  await expect(locator).not.toHaveCount(0);
  await locator.evaluateAll((elements, value) => {
    for (const element of elements) element.textContent = value;
  }, text);
}
