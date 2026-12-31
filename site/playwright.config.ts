import { defineConfig, devices } from "playwright/test";

// check:full が渡す PORT に追従する (astro.config.mjs の devServerPort と同じ規約)。
// 未指定なら従来通り 4321。
const previewPort = process.env.PORT ? Number(process.env.PORT) : 4321;
const baseURL = `http://127.0.0.1:${previewPort}`;

export default defineConfig({
  testDir: "./tests/visual",
  snapshotDir: ".playwright-snapshots",
  snapshotPathTemplate: "{snapshotDir}/{testFilePath}/{arg}{ext}",
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: "list",
  expect: {
    // 比率だと fullPage では 1 万ピクセル以上を許容し、数字 1 文字の差を
    // 見逃すため、絶対値で指定する (#1004)
    toHaveScreenshot: { maxDiffPixels: 0 },
  },
  use: {
    baseURL,
    trace: "off",
    screenshot: "off",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
        colorScheme: "light",
      },
    },
  ],
  webServer: {
    // エージェント実行時の自動バックグラウンド化を防ぐ (#973)。
    command: `pnpm preview --port ${previewPort} --ignore-lock`,
    url: baseURL,
    reuseExistingServer: true,
    timeout: 30000,
  },
});
