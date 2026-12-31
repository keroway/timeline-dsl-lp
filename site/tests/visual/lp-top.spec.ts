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
  test(`LP top (/) — ${theme.name}`, async ({ page }) => {
    // reduced motion なら initMotion がスクロール表示 (opacity: 0 始まり) を
    // 有効にせず、fullPage でも Hero より下の区画が写る (#1003)
    await page.emulateMedia({
      colorScheme: theme.colorScheme,
      reducedMotion: "reduce",
    });

    await page.goto("/");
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

    // 非表示のままの区画があれば、空白を撮る前に失敗させる (#1003)
    const reveals = page.locator(
      ".section-header, .feature, .workflow-step, .usecase"
    );
    expect(await reveals.count()).toBeGreaterThan(0);
    for (const reveal of await reveals.all()) {
      await expect(reveal).toHaveCSS("opacity", "1");
    }

    await freezeVolatileText(page);
    await expect(page).toHaveScreenshot(`lp-top-${theme.name}.png`, {
      fullPage: true,
    });
  });
}
