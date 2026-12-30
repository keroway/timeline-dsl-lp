import { rename, rmdir } from "node:fs/promises";
import { unified } from "@astrojs/markdown-remark";
import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLlmsTxt from "starlight-llms-txt";
import starlightMdTxt from "starlight-md-txt";
import { rehypeScrollableTables } from "./src/lib/rehype-scrollable-tables.ts";
import tdslGrammar from "./src/lib/tdsl.tmLanguage.json" with { type: "json" };

// dev / preview のリッスンポート。PORT env があればそれを使い (portless が割り当てる
// エフェメラルポートに追従)、無ければ従来通り 4321。
const devServerPort = process.env.PORT ? Number(process.env.PORT) : 4321;

// Astro が `<name>.html` で出力するのはルートの /404 だけで、src/pages/en/404.astro は
// en/404/index.html になる。Cloudflare の 404-page は en/404.html を探すので移し替える。
const en404Output = {
  name: "en-404-output",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      await rename(
        new URL("en/404/index.html", dir),
        new URL("en/404.html", dir)
      );
      await rmdir(new URL("en/404/", dir));
    },
  },
};

export default defineConfig({
  site: "https://tdsl.keroway.com",
  // Starlight 0.42 までは integration 側で "where" を強制していたが 0.43 で外れ、
  // Astro 既定の "attribute" になると scoped style の詳細度が上がって
  // グローバル CSS との優先順位が変わる（showcase のフッター位置ずれ等）。従来どおり明示する。
  scopedStyleStrategy: "where",
  // dev / preview 両方に適用される。host を 127.0.0.1 に固定して
  // preview が ::1 のみ bind する問題 (127.0.0.1 で ECONNREFUSED) も回避する。
  server: {
    host: "127.0.0.1",
    port: devServerPort,
  },
  vite: {
    // 同一 worktree から複数の dev/preview を同時起動すると、既定の cacheDir
    // (node_modules/.vite) を共有してしまい、後発プロセスの dependency 再最適化が
    // /public 配下の WASM (/wasm/tdsl_wasm.js) 解決と競合して WASM ロードが失敗する
    // (#294)。ポートごとに cacheDir を分離してプロセス間の競合を断つ。
    cacheDir: `node_modules/.vite-${devServerPort}`,
    build: {
      rollupOptions: {
        external: ["/pagefind/pagefind-ui.js"],
      },
    },
  },
  markdown: {
    shikiConfig: {
      themes: {
        light: "github-light",
        dark: "github-dark",
      },
      defaultColor: false,
      langs: [tdslGrammar],
    },
    processor: unified({
      rehypePlugins: [rehypeScrollableTables],
    }),
  },
  integrations: [
    sitemap({
      i18n: {
        defaultLocale: "ja",
        locales: {
          ja: "ja",
          en: "en",
        },
      },
    }),
    starlight({
      title: "Timeline DSL",
      description: "Timeline DSL の LP とドキュメント",
      locales: {
        root: { label: "日本語", lang: "ja" },
        en: { label: "English" },
      },
      favicon: "/favicon.svg",
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/keroway/timeline-dsl",
        },
      ],
      components: {
        SocialIcons: "./src/components/DocsA11yMenu.astro",
        Head: "./src/components/StarlightHead.astro",
        Search: "./src/components/DocsSearch.astro",
        Footer: "./src/components/StarlightFooter.astro",
        Header: "./src/components/StarlightHeader.astro",
      },
      customCss: ["./src/styles/starlight.css"],
      // AI エージェント / LLM がドキュメントを直接読める形で公開する。
      // - starlight-llms-txt: /llms.txt, /llms-full.txt (サイト全体のインデックス)
      // - starlight-md-txt: 各ページの /<slug>.md (生 Markdown)
      // どちらも docs コレクション配下のみが対象で、LP/Playground/Gallery/Showcase/
      // Changelog (src/pages 直下の非 docs ページ) には影響しない。
      plugins: [
        starlightLlmsTxt({
          projectName: "Timeline DSL",
          // サイトのデプロイ手順は Timeline DSL 自体の使い方ではないため、
          // 要約版（llms-small.txt）からは除外する。
          exclude: ["docs/deployment", "en/docs/deployment"],
        }),
        starlightMdTxt(),
      ],
      sidebar: [
        {
          // Docs 内のモバイルサイドバー先頭にサイト共通ナビ(Playground/Gallery/Showcase/Changelog)を置く。
          // デスクトップの TOP_NAV は StarlightHeader.astro が担うため、こちらはモバイル幅での回遷性確保用(Docs レビュー統一)。
          label: "サイト",
          translations: { en: "Site" },
          items: [
            { label: "Playground", link: "/playground/" },
            { label: "Gallery", link: "/gallery/" },
            { label: "Showcase", link: "/showcase/" },
            { label: "Changelog", link: "/changelog/" },
          ],
        },
        {
          label: "はじめる",
          translations: { en: "Get Started" },
          items: [
            { label: "概要", translations: { en: "Overview" }, slug: "docs" },
            { label: "Playground", slug: "docs/playground" },
            {
              label: "インストール",
              translations: { en: "Installation" },
              slug: "docs/installation",
            },
            { label: "Quick Start", slug: "docs/quick-start" },
          ],
        },
        {
          label: "文法",
          translations: { en: "Grammar" },
          items: [
            {
              label: "文法とサンプル",
              translations: { en: "Grammar & Examples" },
              slug: "docs/grammar",
            },
            {
              label: "プロパティリファレンス",
              translations: { en: "Properties Reference" },
              slug: "docs/properties",
            },
            {
              label: "日付・時刻表現リファレンス",
              translations: { en: "Date & Time Reference" },
              slug: "docs/date-time",
            },
            {
              label: "Wikidataインポート/マッピングリファレンス",
              translations: { en: "Wikidata Import & Mapping Reference" },
              slug: "docs/wikidata-mapping",
            },
            {
              label: "スタイリング",
              translations: { en: "Styling" },
              slug: "docs/styling",
            },
          ],
        },
        {
          label: "CLI",
          items: [
            { label: "Commands", slug: "docs/commands" },
            {
              label: "CLIリファレンス",
              translations: { en: "CLI Reference" },
              slug: "docs/cli-reference",
            },
            { label: "Configuration", slug: "docs/configuration" },
            {
              label: "CIで検証",
              translations: { en: "Validate in CI" },
              slug: "docs/github-actions",
            },
            { label: "Homebrew", slug: "docs/homebrew" },
          ],
        },
        {
          label: "コントリビュート",
          translations: { en: "Contribute" },
          items: [
            {
              label: "コントリビューター向け",
              translations: { en: "Contributing" },
              slug: "docs/contributing",
            },
          ],
        },
        {
          // Timeline DSL の利用者向けドキュメントとは別の、このサイト自体を保守する
          // サイト運用者向けの手順。Timeline DSL CLI/本体の使い方とは無関係。
          label: "サイト運用者向け",
          translations: { en: "Site Maintainers Only" },
          items: [
            {
              label: "サイトのデプロイ",
              translations: { en: "Site Deployment" },
              slug: "docs/deployment",
            },
          ],
        },
        {
          label: "サポート",
          translations: { en: "Support" },
          items: [
            { label: "Troubleshooting", slug: "docs/troubleshooting" },
            {
              label: "エラーコードリファレンス",
              translations: { en: "Error Code Reference" },
              slug: "docs/errors",
            },
            { label: "FAQ", slug: "docs/faq" },
            {
              label: "データ利用とライセンス",
              translations: { en: "Data Usage & Licensing" },
              slug: "docs/data-and-licensing",
            },
          ],
        },
      ],
    }),
    en404Output,
  ],
});
