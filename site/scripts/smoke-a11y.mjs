// 全ページ横断の WCAG 2.1 AA 自動スキャン (axe-core)。
// 既存 smoke は特定シナリオの ARIA を点検するが、これは主要ページを巡回して
// axe-core の violations=0 を assert し、色・マークアップ変更による a11y 回帰を体系的に防ぐ。
//
// ブラウザ (Chromium) が必須。preview server (既定 127.0.0.1:4321) 相手に実行する。
//   pnpm smoke:a11y
//   A11Y_BASE_URL=http://127.0.0.1:4321 pnpm smoke:a11y
//   pnpm smoke:a11y -- --base-url https://example.localhost

import {
  ALLOWED_EXCEPTIONS,
  excludeExceptedNodes,
} from "./lib/a11y-exceptions.mjs";
import { A11Y_PAGES } from "./lib/site-routes.mjs";
import {
  DEFAULT_BASE_URL,
  normalizeBaseUrl,
  parseArgs,
} from "./lib/smoke-helpers.mjs";

// WCAG 2.0/2.1 の A / AA を対象タグとする (axe-core のルールタグ)。
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

// #587: デスクトップ幅 (Playwright 既定, 1280x720 相当) だけでは横スクロール発生時の
// キーボード操作性違反 (例: scrollable-region-focusable) を検知できない。狭幅でも
// 同じ axe スキャンを回す。
const VIEWPORTS = [
  { name: "desktop", viewport: null },
  { name: "375px", viewport: { width: 375, height: 812 } },
];

// #1007: 色トークンは light / dark と通常 / 高コントラストの 4 組あるので、すべて走査する。
// 配色は画面幅にほぼ依存しないため、4 組の走査は desktop だけにして CI 時間を抑え、
// 375px は幅依存の違反を見る light のみ (THEMES の先頭) とする。
const THEMES = [
  { name: "light", colorScheme: "light", highContrast: false },
  { name: "dark", colorScheme: "dark", highContrast: false },
  { name: "light-hc", colorScheme: "light", highContrast: true },
  { name: "dark-hc", colorScheme: "dark", highContrast: true },
];
const SCANS = VIEWPORTS.flatMap((viewport) =>
  (viewport.viewport ? THEMES.slice(0, 1) : THEMES).map((theme) => ({
    ...viewport,
    ...theme,
    label: `${viewport.name} ${theme.name}`,
  }))
);

const args = parseArgs(process.argv.slice(2), { booleanFlags: [] });
const baseUrl = normalizeBaseUrl(
  args.baseUrl ?? process.env.A11Y_BASE_URL ?? DEFAULT_BASE_URL
);

await smokeA11y(baseUrl);
await smokeMobileNav(baseUrl);
await smokeA11yMenu(baseUrl);
await smokeDocsDrawerMenu(baseUrl);
await smokeDocsTextScale(baseUrl);

async function smokeA11y(rootUrl) {
  const { chromium } = await importPlaywright();
  const { default: AxeBuilder } = await import("@axe-core/playwright");

  const browser = await chromium.launch();
  const failures = [];

  try {
    for (const { label, viewport, colorScheme, highContrast } of SCANS) {
      for (const path of A11Y_PAGES) {
        const context = await browser.newContext({
          colorScheme,
          ...(viewport ? { viewport } : {}),
        });
        await context.addInitScript((enabled) => {
          localStorage.setItem(
            "tdsl-a11y-settings",
            JSON.stringify({ highContrast: enabled })
          );
        }, highContrast);
        const page = await context.newPage();

        try {
          await page.goto(`${rootUrl}${path}`, { waitUntil: "networkidle" });

          // 設定が反映されないまま走査すると light のまま緑になるので先に確認する。
          const applied = await page.evaluate(() => ({
            theme: document.documentElement.dataset.theme,
            contrast: document.documentElement.dataset.a11yContrast ?? null,
          }));
          const expectedContrast = highContrast ? "high" : null;
          if (
            applied.theme !== colorScheme ||
            applied.contrast !== expectedContrast
          ) {
            throw new Error(
              `a11y smoke: ${path} [${label}] theme not applied (data-theme=${applied.theme}, data-a11y-contrast=${applied.contrast})`
            );
          }

          // Expressive Code は横スクロールする pre への tabindex を ResizeObserver +
          // debounce + requestIdleCallback で遅れて付けるので、走査前に付与を待つ。
          // 付かなければ timeout 後にそのまま走査し、axe に違反として報告させる。
          await page
            .waitForFunction(
              () =>
                [...document.querySelectorAll(".expressive-code pre")].every(
                  (pre) =>
                    pre.scrollWidth <= pre.clientWidth ||
                    pre.hasAttribute("tabindex")
                ),
              null,
              { timeout: 5000 }
            )
            .catch(() => {});

          const results = await new AxeBuilder({ page })
            .withTags(WCAG_TAGS)
            .analyze();

          const violations = results.violations
            .map((violation) => excludeExceptedNodes(path, violation))
            .filter((violation) => violation.nodes.length > 0);

          if (violations.length) {
            for (const violation of violations) {
              const targets = violation.nodes
                .map((node) => node.target.join(" "))
                .slice(0, 5)
                .join(", ");
              failures.push(
                `${path} [${label}] —[${violation.impact ?? "n/a"}] ${violation.id}: ${violation.help} (${violation.nodes.length} node(s): ${targets})`
              );
            }
          } else {
            console.log(
              `a11y smoke: ${path} [${label}] has noWCAG 2.1 AA violations. ✓`
            );
          }
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }

  if (failures.length) {
    console.error(
      `\na11y smoke: ${failures.length} WCAG 2.1 AA violation group(s) found:`
    );
    for (const failure of failures) console.error(`  - ${failure}`);
    throw new Error(
      "a11y smoke failed: axe-core reported WCAG 2.1 AA violations."
    );
  }

  console.log(
    `\na11y smoke: all ${A11Y_PAGES.length} pages pass WCAG 2.1 AA in ${SCANS.length} viewport/theme combination(s) (axe-core ${WCAG_TAGS.join(", ")}). ✓`
  );
  if (ALLOWED_EXCEPTIONS.length) {
    console.log(
      `a11y smoke: ${ALLOWED_EXCEPTIONS.length} documented exception(s) suppressed.`
    );
  }
}

// #432: 375px モバイルビューポートでのハンバーガーメニュー (disclosure) 検査。
// 横スクロールなしで全ナビ項目に到達でき、フォーカストラップ・Esc クローズ・
// aria-expanded の同期が壊れていないことを回帰ガードする。
async function smokeMobileNav(rootUrl) {
  const { chromium } = await importPlaywright();
  const browser = await chromium.launch();

  try {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
    });
    const page = await context.newPage();
    await page.goto(`${rootUrl}/`, { waitUntil: "networkidle" });

    const menuBtn = page.locator("#mobile-menu-btn");
    const dialog = page.locator("#mobile-nav-dialog");
    const navLinks = page.locator("#mobile-nav-dialog .mobile-nav-links a");

    // 375px 幅で横スクロールなしに到達できる: ハンバーガーボタンが可視で、
    // 旧横スクロールナビ (.nav-links) は非表示になっている。
    if (!(await menuBtn.isVisible())) {
      throw new Error(
        "mobile nav: hamburger toggle should be visible at 375px viewport"
      );
    }
    const navLinksDisplay = await page
      .locator(".nav-links")
      .first()
      .evaluate((el) => getComputedStyle(el).display);
    if (navLinksDisplay !== "none") {
      throw new Error(
        "mobile nav: desktop .nav-links should be hidden at 375px viewport"
      );
    }

    // タッチターゲット 44x44px 相当の確保
    const box = await menuBtn.boundingBox();
    if (!box || box.width < 44 || box.height < 44) {
      throw new Error(
        `mobile nav: hamburger toggle should be at least 44x44px (got ${box?.width}x${box?.height})`
      );
    }

    // 初期状態: aria-expanded=false, dialog は閉じている
    if ((await menuBtn.getAttribute("aria-expanded")) !== "false") {
      throw new Error(
        "mobile nav: hamburger toggle should start with aria-expanded=false"
      );
    }

    // 開く → aria-expanded=true, dialog が開く, 全ナビ項目が到達可能
    await menuBtn.click();
    if ((await menuBtn.getAttribute("aria-expanded")) !== "true") {
      throw new Error(
        "mobile nav: hamburger toggle should have aria-expanded=true after click"
      );
    }
    if (!(await dialog.isVisible())) {
      throw new Error(
        "mobile nav: dialog should be visible after hamburger click"
      );
    }
    const navLinkCount = await navLinks.count();
    if (navLinkCount === 0) {
      throw new Error("mobile nav: dialog should contain reachable nav links");
    }
    for (let i = 0; i < navLinkCount; i += 1) {
      if (!(await navLinks.nth(i).isVisible())) {
        throw new Error(
          `mobile nav: nav link at index ${i} should be reachable without scrolling`
        );
      }
    }

    // フォーカストラップ: ネイティブ <dialog>.showModal() は Tab を自動的に
    // ダイアログ内に閉じ込める。ダイアログ外の要素へフォーカスが漏れないことを確認する。
    const focusInsideDialog = await page.evaluate(() => {
      const dialog = document.getElementById("mobile-nav-dialog");
      return !!dialog && dialog.contains(document.activeElement);
    });
    if (!focusInsideDialog) {
      throw new Error(
        "mobile nav: focus should be trapped inside the dialog when open"
      );
    }

    // Escape で閉じる → aria-expanded=false, フォーカスがトグルに戻る
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    if ((await menuBtn.getAttribute("aria-expanded")) !== "false") {
      throw new Error(
        "mobile nav: Escape should close the dialog (aria-expanded=false)"
      );
    }
    const toggleHasFocus = await page.evaluate(
      () =>
        document.activeElement === document.getElementById("mobile-menu-btn")
    );
    if (!toggleHasFocus) {
      throw new Error(
        "mobile nav: focus should return to the hamburger toggle after Escape"
      );
    }

    console.log(
      "a11y smoke: mobile nav (375px) hamburger disclosure — focus trap / Escape close / aria-expanded all pass. ✓"
    );
    await context.close();
  } finally {
    await browser.close();
  }
}

// #734: アクセシビリティ設定トグルは設定フォームを開く disclosure であり、menu ではない。
// 開いた状態で aria-haspopup が対象要素の role と食い違わないことを回帰ガードする。
async function smokeA11yMenu(rootUrl) {
  const { chromium } = await importPlaywright();
  const browser = await chromium.launch();

  try {
    const page = await browser.newPage();
    await page.goto(`${rootUrl}/`, { waitUntil: "networkidle" });

    const toggle = page.locator(".a11y-toggle").first();
    await toggle.click();

    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      throw new Error(
        "a11y menu: toggle should have aria-expanded=true after click"
      );
    }

    const menuId = await toggle.getAttribute("aria-controls");
    const panel = page.locator(`[id="${menuId}"]`);
    if (!(await panel.isVisible())) {
      throw new Error("a11y menu: aria-controls target should be visible");
    }

    const haspopup = await toggle.getAttribute("aria-haspopup");
    const panelRole = await panel.getAttribute("role");
    // aria-haspopup="true" は "menu" の別名 (WAI-ARIA 1.2)
    const popupRole = haspopup === "true" ? "menu" : haspopup;
    if (popupRole && popupRole !== panelRole) {
      throw new Error(
        `a11y menu: aria-haspopup="${haspopup}" does not match panel role="${panelRole}"`
      );
    }

    console.log(
      "a11y smoke: a11y settings toggle — aria-expanded / aria-controls / aria-haspopup consistency pass. ✓"
    );
  } finally {
    await browser.close();
  }
}

// #928: Docs はアクセシビリティ設定と言語切替をヘッダーとモバイルドロワーの 2 箇所に描画する。
// モバイル幅で見えるドロワー内の両ボタンが実際に動くことを ja / en で確認する。
async function smokeDocsDrawerMenu(rootUrl) {
  const { chromium } = await importPlaywright();
  const browser = await chromium.launch();

  try {
    for (const [path, targetPath] of [
      ["/docs/faq/", "/en/docs/faq/"],
      ["/en/docs/faq/", "/docs/faq/"],
    ]) {
      const context = await browser.newContext({
        viewport: { width: 375, height: 812 },
      });
      try {
        const page = await context.newPage();
        await page.goto(`${rootUrl}${path}`, { waitUntil: "networkidle" });
        await page.locator("button.sl-menu-button").click();

        const drawer = page.locator(".mobile-preferences");
        const toggle = drawer.locator(".a11y-toggle");
        await toggle.click();
        const menuId = await toggle.getAttribute("aria-controls");
        const panel = page.locator(`[id="${menuId}"]`);
        if (!(await panel.isVisible())) {
          throw new Error(
            `docs drawer ${path}: a11y panel should open from the drawer toggle`
          );
        }
        // ドロワー内でパネルが画面外へはみ出すと操作できない。
        const box = await panel.boundingBox();
        if (!box || box.x < 0 || box.x + box.width > 375) {
          throw new Error(
            `docs drawer ${path}: a11y panel is outside the viewport (x=${box?.x}, width=${box?.width})`
          );
        }
        await panel.locator("[data-a11y-high-contrast]").check();
        const contrast = await page
          .locator("html")
          .getAttribute("data-a11y-contrast");
        if (contrast !== "high") {
          throw new Error(
            `docs drawer ${path}: high contrast should apply (got ${contrast})`
          );
        }
        await page.keyboard.press("Escape");

        await drawer.locator(".docs-lang-toggle").click();
        await page.waitForURL(`${rootUrl}${targetPath}`);
        console.log(
          `a11y smoke: ${path} [375px] drawer a11y settings and language toggle work. ✓`
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

// #929: Docs は root font-size の拡大だけで文字サイズ設定を反映する。--text-* を使う部品が
// 本文との比率を保つ (二重に拡大されない) ことを、全サイズで確認する。
async function smokeDocsTextScale(rootUrl) {
  const { chromium } = await importPlaywright();
  const browser = await chromium.launch();

  try {
    const ratios = [];
    for (const textSize of ["normal", "large", "extra-large", "xx-large"]) {
      const context = await browser.newContext();
      try {
        await context.addInitScript((size) => {
          localStorage.setItem(
            "tdsl-a11y-settings",
            JSON.stringify({ textSize: size })
          );
        }, textSize);
        const page = await context.newPage();
        await page.goto(`${rootUrl}/docs/faq/`, { waitUntil: "networkidle" });
        const { applied, ratio } = await page.evaluate(() => {
          const sizeOf = (selector) =>
            Number.parseFloat(
              getComputedStyle(document.querySelector(selector)).fontSize
            );
          return {
            applied: document.documentElement.dataset.a11yTextSize,
            ratio: sizeOf(".footer-inner") / sizeOf(".sl-markdown-content p"),
          };
        });
        if (applied !== textSize) {
          throw new Error(
            `docs text scale: expected data-a11y-text-size=${textSize}, got ${applied}`
          );
        }
        ratios.push({ textSize, ratio });
      } finally {
        await context.close();
      }
    }

    const [normal, ...scaled] = ratios;
    for (const { textSize, ratio } of scaled) {
      if (Math.abs(ratio - normal.ratio) > 0.01) {
        throw new Error(
          `docs text scale: footer/body ratio at ${textSize} is ${ratio.toFixed(3)}, expected ${normal.ratio.toFixed(3)} (normal)`
        );
      }
    }
    console.log(
      "a11y smoke: docs footer keeps its ratio to body text at every text size. ✓"
    );
  } finally {
    await browser.close();
  }
}

async function importPlaywright() {
  try {
    return await import("playwright");
  } catch (cause) {
    throw new Error(
      "Playwright module is installed but the Chromium binary is missing.\n" +
        "Run: pnpm exec playwright install chromium\n" +
        "Then rerun: pnpm smoke:a11y -- --base-url <url>",
      { cause }
    );
  }
}
