# Timeline DSL Landing & Docs

[English README →](./README.md)

[![Astro](https://img.shields.io/badge/Astro-BC52EE?logo=astro&logoColor=white)](https://astro.build/)
[![Starlight](https://img.shields.io/badge/Starlight-5A45FF)](https://starlight.astro.build/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![pnpm](https://img.shields.io/badge/pnpm-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![Node.js](https://img.shields.io/badge/Node.js-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare%20Workers-deployed-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Vitest](https://img.shields.io/badge/Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![Lighthouse CI](https://img.shields.io/badge/Lighthouse%20CI-enabled-F44B21?logo=lighthouse&logoColor=white)](https://github.com/GoogleChrome/lighthouse-ci)

公開リポジトリになった [Timeline DSL](https://github.com/keroway/timeline-dsl) の LP / ドキュメントサイトです。Timeline DSL は、年表をテキストで定義し、Wikidata 由来のデータを取り込み、HTML / SVG / PNG / PDF にレンダリングする Rust 製 DSL コンパイラです。

- Site: <https://tdsl.keroway.com>
- Main repository: <https://github.com/keroway/timeline-dsl>
- Playground（このサイト、日本語/英語対応、HTML / SVG / `.tdsl` ダウンロード対応）: <https://tdsl.keroway.com/playground/>
- 代替 WebUI（本体プロジェクト、多言語未対応）: <https://keroway.github.io/timeline-dsl/>
- このサイトが追従している最新リリース: `v3.0.1`（`site/public/wasm/package.json`、生成 changelog）

## 技術スタック

| 領域 | スタック | 補足 |
| --- | --- | --- |
| サイトフレームワーク | Astro 7 + Starlight | LP、Docs、Changelog、Gallery、Showcase、Playground を静的生成します。 |
| 言語 / ランタイム | TypeScript 6、Node.js 26、pnpm 12 | すべてのコマンドは `site/` 配下で実行します。 |
| スタイリング | Astro コンポーネント + CSS トークン | デザイントークンは `site/src/styles/tokens.css` に集約。色の直書きは避けます。 |
| Playground | vendoring した `@keroway/tdsl-wasm` 3.0.1 | ブラウザ内検証と SVG レンダリングは `site/src/lib/tdsl-wasm.ts` 経由に統一します。 |
| 検索 | build 時に生成する Pagefind | サイト全体検索ダイアログで利用します。 |
| 品質管理 | `astro check`、Vitest、Biome、Prettier、axe-core、Playwright、Lighthouse CI | `pnpm build` が最低限の CI ゲート。SEO / i18n / a11y / Playground の smoke も用意しています。 |
| ホスティング | Cloudflare Workers Static Assets | GitHub Actions が `site/` でビルドして `dist/` をデプロイします。 |

## ローカル開発

```sh
cd site
pnpm install --frozen-lockfile
pnpm dev
```

よく使うコマンド:

```sh
pnpm fetch:releases             # keroway/timeline-dsl の GitHub Releases を site/src/data/ に取得
pnpm smoke:wasm                 # vendoring した WASM bridge の smoke test
pnpm smoke:playground           # Playground の HTTP smoke test
pnpm smoke:a11y                 # 主要ページの axe-core 監査（Chromium が必要）
pnpm lint
pnpm format:check
pnpm build                      # smoke:wasm → astro check → astro build → smoke-catalog（vitest: 生成済みルートと検査対象一覧の照合）
pnpm check                      # lint → format:check → test:unit → build → bundle-size（ローカル CI ミラー、ブラウザ不要）
pnpm check:full                 # pnpm check + preview サーバ + 全ブラウザ/a11y/visual/Lighthouse ゲート
pnpm preview
```

## Deploy

GitHub Actions から Cloudflare Workers Static Assets へデプロイします（設定は `site/cloudflare.config.ts`）。

- `pull_request`: `Site build` が全ゲートを実行し、`preview` job がプレビュー版をアップロードします。URL は PR コメントに出ます。
- `push` to `main`: `deploy.yml` が <https://tdsl.keroway.com> へデプロイします。再実行は `workflow_dispatch` を使います。

詳しい手順は[サイトのデプロイ](site/src/content/docs/docs/deployment.mdx)を参照してください。

Workflows:

- `Site build`: PR、`main` push、手動実行で全ゲートを実行する CI。
- `Remove in-progress label on close`: PR が merge されたとき、本文の `Closes #N` / `Fixes #N` / `Resolves #N` で参照された issue から `in-progress` ラベルを除去する。Issue が直接 close されたときも当該 issue から除去する。手動実行時は `issue_number` を指定して任意の issue から除去できる。

## Quality gates (Lighthouse CI)

`Site build` ワークフローは smoke の後に、起動済み preview server を相手に Lighthouse CI (`@lhci/cli`) を実行します。performance / accessibility / SEO / best-practices スコアの劣化を CI で検知します。ローカルでは preview を立ててから実行します:

```sh
cd site
pnpm preview &          # または pnpm dev
pnpm lhci               # 別 origin を対象にする場合は LHCI_BASE_URL を渡す
```

監査対象 (ja / en 両系統からアーキタイプを 1 ページずつ抽出): `/`、`/en/`、`/docs/`、`/playground/`、`/gallery/`、`/showcase/`、`/changelog/`。各ページを 3 回計測し中央値で assertion します。設定: `site/lighthouserc.cjs`。

baseline 閾値と根拠:

| カテゴリ | レベル | 最低スコア | 根拠 |
| --- | --- | --- | --- |
| Performance | `error` | 0.80 | LCP/TBT は共有 CI ランナーの負荷でゆらぐ懸念から当初は非ブロッキングの warn で開始したが、3ヶ月以上・15計測以上で閾値割れゼロだったため error へ昇格した (#663)。 |
| Accessibility | `error` | 0.90 | トークン駆動の静的サイトでは安定して取れる。axe-core の `smoke:a11y` を補完する。 |
| Best practices | `error` | 0.90 | console エラー・安全でないリソース・非推奨 API の混入を検知する。 |
| SEO | `error` | 0.90 | 発見性がサイトの生命線。metadata / hreflang / JSON-LD の劣化は CI で fail させる。 |

Docs サイトはデスクトップ閲覧が主なため desktop preset を使い、performance スコアを安定させています。閾値の変更は `site/lighthouserc.cjs` の `assert.assertions` を編集します。performance が再び不安定になった場合は一旦 `warn` に戻し、安定を確認してから改めて昇格させます。

## WASM bundle

Timeline DSL WASM の呼び出し口は実行環境ごとに 2 つです。Playground（ブラウザ、非同期初期化）は `site/src/lib/tdsl-wasm.ts`、runnable docs（`TimelineEmbed.astro` / `HeroSection.astro` / `ExamplesSection.astro`、ビルド時 Node、`node:fs/promises` で読んだバイナリを `initSync`）は `site/src/lib/tdsl-wasm-node.mts` を経由します。生成済みの `@keroway/tdsl-wasm` ブラウザパッケージを `site/public/wasm/` に vendoring し、本体リポジトリの release pipeline から独立して LP を build できるようにしています。

更新時は本体 repo の `crates/tdsl-wasm` を `wasm-pack build --target web` し、`tdsl_wasm.{js,d.ts}`、`tdsl_wasm_bg.wasm`、`package.json` を `site/public/wasm/` に同期します。版を上げたときは docs の `uses: keroway/timeline-dsl@vX.Y.Z` と `README.md` / `README.ja.md` の「追従している最新リリース」も同じ PR で揃えます（`pnpm test:unit` が不一致を検出します）。`pnpm build` は `check_source` と `render_svg_from_source` の smoke を先に実行します。
