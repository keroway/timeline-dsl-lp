import { expect, test } from "playwright/test";
import { freezeVolatileText } from "./freeze-volatile";

const THEMES = [
  { name: "light", colorScheme: "light" as const, highContrast: false },
  { name: "dark", colorScheme: "dark" as const, highContrast: false },
  {
    name: "high-contrast",
    colorScheme: "light" as const,
    highContrast: true,
  },
] as const;

for (const theme of THEMES) {
  test(`Gallery (/gallery/) — ${theme.name}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme.colorScheme });

    await page.goto("/gallery/");
    if (theme.highContrast) {
      const accent = () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue("--color-accent")
            .trim()
        );
      const lightAccent = await accent();
      // 実装の applySettings と同じ属性で高コントラスト配色に切り替える (#853)
      await page.evaluate(() => {
        document.documentElement.setAttribute("data-a11y-contrast", "high");
      });
      // 通常 light と同じ画像を撮らないよう、HC トークンへ切り替わったことを確認する
      await expect.poll(accent).not.toBe(lightAccent);
    }

    await page.waitForLoadState("networkidle");

    // カードは画面内に入ってから遅延描画されるため、1 件ずつ表示して描画完了を
    // 待つ。描画できないカードがあれば撮影前に失敗する (#1003)
    const previews = page.locator("[data-gallery-preview]");
    await expect(previews).toHaveCount(5);
    for (const preview of await previews.all()) {
      await preview.scrollIntoViewIfNeeded();
      await expect(preview).toHaveClass(/\bhas-svg\b/);
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));

    await freezeVolatileText(page);
    await expect(page).toHaveScreenshot(`gallery-${theme.name}.png`, {
      fullPage: true,
    });
  });
}
