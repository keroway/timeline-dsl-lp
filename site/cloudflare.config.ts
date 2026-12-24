// Cloudflare Workers Static Assets の設定。手順は src/content/docs/docs/deployment.mdx。
// 配信ディレクトリはここではなく cf の引数（cf deploy dist）で指定する。
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "timeline-dsl-lp",
    compatibilityDate: "2026-11-01",
    // 本番はカスタムドメインだけで公開する。PR プレビューは previewUrls を使う。
    workersDev: false,
    previewUrls: true,
    domains: ["tdsl.keroway.com"],
    assets: { notFoundHandling: "404-page" },
  },
});
