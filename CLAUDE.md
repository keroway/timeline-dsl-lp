# CLAUDE.md

> **English summary**: This is the LP / documentation site for Timeline DSL, built with Astro 7 + Starlight and deployed to Cloudflare Workers Static Assets by GitHub Actions. All commands run under `site/`. `pnpm build` runs WASM smoke tests first, then `astro check`, then `astro build`, but it is only the minimum gate — the required CI check `build` (`site-build.yml`) also runs lint, format:check, unit tests, bundle-size, SEO/i18n/Playground/a11y smoke tests, visual regression, and Lighthouse CI (see "Deploy policy"). WASM binaries for the Playground are vendored in `site/public/wasm/`; update them by rebuilding `crates/tdsl-wasm` in the main repo and syncing the output.

Timeline DSL の LP / ドキュメントサイトです。

## Tech stack

- Framework: Astro 7 + Starlight
- Package manager: pnpm 12（`packageManager` フィールドでピン。`cd site` 後に実行。mise.toml でも node 26 / pnpm 12 をピン）
- Node.js: 26
- Deploy: Cloudflare Workers Static Assets（GitHub Actions の `deploy.yml`、設定は `site/cloudflare.config.ts`）
- Site URL: <https://tdsl.keroway.com>

## Commands

```sh
cd site
pnpm install --frozen-lockfile  # 依存インストール
pnpm dev                        # 開発サーバー（localhost:4321）
pnpm build                      # smoke:wasm → astro check → astro build
pnpm check                      # lint → format:check → test:unit → build → bundle-size（CI 主要ゲートのローカル再現）
pnpm check:full                 # check に加え smoke:seo/i18n/playground/a11y も含む完全版（要 preview server, Chromium）
pnpm preview                    # ビルド成果物をローカルプレビュー
pnpm fetch:releases             # GitHub releases を site/src/data/ に取得
pnpm fetch:repo-stats           # GitHub repo stats を site/src/data/repo-stats.generated.json に取得（HeroSection.astro が使用）
pnpm lint                       # Biome lint（.ts/.js/.mjs/.json）
pnpm lint:fix                   # Biome lint + format 自動修正
pnpm format                     # Biome（.ts/.js/.mjs/.json）+ Prettier（.astro/.md/.mdx）で整形
pnpm format:check               # フォーマットチェック（CI 用）
pnpm test:unit                  # vitest 実行
pnpm test:unit:watch            # vitest watch モード
pnpm test:visual                # Playwright ビジュアルリグレッションテスト
pnpm test:visual:update         # ビジュアルリグレッションのスナップショット更新
pnpm bundle-size                # バンドルサイズチェック（pnpm check の一部, CI 実行）
pnpm smoke:wasm                 # WASM 単体 smoke テスト
pnpm smoke:playground           # Playground の HTTP smoke テスト
pnpm smoke:playground:browser   # Playwright ブラウザ smoke テスト
pnpm smoke:i18n                 # i18n（hreflang 等）の HTTP smoke テスト（CI 実行）
pnpm smoke:i18n:browser         # i18n の Playwright ブラウザ smoke テスト
pnpm smoke:seo                  # SEO（title/meta/JSON-LD 等）の smoke テスト（CI 実行）
pnpm smoke:a11y                 # 主要ページの WCAG 2.1 AA 自動監査（axe-core, 要 Chromium）
pnpm lhci                       # Lighthouse CI（perf/a11y/SEO/best-practices baseline, 要 preview server）
```

`pnpm smoke:playground:browser` / `pnpm smoke:a11y` を初回実行する前に、Chromium バイナリの取得が必要:

```sh
pnpm exec playwright install chromium
```

## Parallel dev（portless / 任意）

複数ブランチ・worktree を同時に動かすときの 4321 衝突を避けたい場合、
[portless](https://github.com/vercel-labs/portless) で名前付き `.localhost` URL を使える。
**任意ツール**であり、未導入なら従来通り `pnpm dev`（4321）で動く。CI / Cloudflare デプロイには一切影響しない。

```sh
npm i -g portless                # 一度だけ。初回 portless 実行時に 443番/ローカルCA のため管理者権限へ自動昇格
cd site && portless              # https://timeline-dsl.localhost で起動（ポートは自動割当）
```

仕組み: `astro.config.mjs` の `server.port` は `process.env.PORT` を読むため、portless が渡す
エフェメラルポートに追従する。worktree のブランチ名は URL に自動で前置される（`branch.timeline-dsl.localhost`）。

smoke を portless URL に向ける場合は各 `*_BASE_URL` を渡す:

```sh
PLAYGROUND_BASE_URL=https://timeline-dsl.localhost pnpm smoke:playground
I18N_BASE_URL=https://timeline-dsl.localhost pnpm smoke:i18n
SEO_BASE_URL=https://timeline-dsl.localhost pnpm smoke:seo
```

注意: portless の URL は HTTPS + ローカル CA。node fetch / Playwright が CA を信頼できず browser smoke が
証明書エラーになる場合は、従来の `http://127.0.0.1:4321`（`pnpm preview` / `pnpm dev`）にフォールバックする。

## Project structure

```
site/
  src/
    components/   # Astro コンポーネント
    content/      # ドキュメント MDX（Starlight）
    data/         # 生成データ（releases.generated.json 等）
    lib/          # WASM ラッパー（tdsl-wasm.ts）等
    pages/        # ルーティング
    styles/       # グローバル CSS（デザイントークン）
  public/wasm/    # Vendoring した WASM バイナリ
```

## WASM bundling

ブラウザの対話的 Playground（`playground-controller.ts`）は `site/src/lib/tdsl-wasm.ts` 経由、
ビルド時に Node.js から WASM を初期化する runnable docs（`TimelineEmbed.astro` /
`HeroSection.astro` / `ExamplesSection.astro` が使う Showcase/Gallery/Examples ページ）は
`site/src/lib/tdsl-wasm-node.mts` 経由で WASM を呼ぶ。両者は初期化方式・エラーハンドリングが
非対称な別モジュール（#732）。バイナリは `site/public/wasm/` に vendoring 済み。更新時は
本体リポジトリの `crates/tdsl-wasm` を `wasm-pack build --target web` し、生成物を
`site/public/wasm/` に同期する。版を上げるときは docs の `uses: keroway/timeline-dsl@vX.Y.Z` と README（ja/en）の「追従している最新リリース」も同じ PR で揃える
（`site/scripts/action-ref-version-sync.test.mjs` が不一致を検出する）。

## AI エージェント / LLM 向け公開

Starlight の `plugins` に `starlight-llms-txt` と `starlight-md-txt` を導入済み（docs コレクションのみ対象、LP/Playground/Gallery/Showcase/Changelog には影響しない）。

- `/llms.txt` `/llms-full.txt` `/llms-small.txt` — サイト全体のインデックス/全文/要約
- `/docs/<slug>.md`（各言語）— 各ドキュメントページの生 Markdown

設定・運用ルールは `.claude/skills/starlight-authoring/SKILL.md` の §4 を参照。

## Git hooks（pre-commit）

`pnpm install` を実行すると `prepare` スクリプトが `lefthook install` を実行し、
リポジトリルートの `lefthook.yml` から `.git/hooks/pre-commit` を自動同期する。

| ステップ | 対象 | 内容 |
|---------|------|------|
| biome check | ステージ済み `.ts` / `.js` / `.mjs` / `.json` | Biome lint + format 自動修正 |
| prettier | ステージ済み `.astro` / `.md` / `.mdx` | Prettier フォーマット |
| astro check | ステージ済み `.astro` / `.ts` / `.mts` / `.tsx` / `.mdx`（`site/` 配下のみ） | 型チェック |

フックの再インストールが必要な場合:

```sh
cd site && pnpm prepare
```

## Deploy policy

- `main` push は `deploy.yml` が `cf deploy dist`、PR は `site-build.yml` の `preview` がプレビュー版をアップロード
- `pnpm build` は最低限のゲート。CI の必須ステータスチェック `build`（`.github/workflows/site-build.yml`）は
  lint / format:check / test:unit / build / bundle-size / smoke:seo / smoke:i18n / smoke:i18n:browser /
  smoke:playground / smoke:playground:browser / smoke:a11y / test:visual / lhci をすべて通す必要がある
  （非ブラウザ系のローカル再現は `pnpm check`、ブラウザ系ゲート込みの完全版は `pnpm check:full`。
  詳細はこのファイルの Commands 節、または `site-build.yml` 冒頭コメント参照）
- デプロイ再実行は `deploy.yml` を `workflow_dispatch` で実行する

## Design

デザイン決定は `DESIGN.md` に記述（カラートークン・タイポグラフィ・レイアウト原則）。
新しい色は `site/src/styles/tokens.css` の既存 CSS 変数を優先して使う。

## Issue workflow

- 着手: assignees + `in-progress` ラベル + 着手コメントの 3 点セット
- CLOSED issue には触らない

## Claude Code setup

このリポジトリは Claude Code 専用に以下を整備している。実装に入る前に必ず参照する。

- **実装ルール**: `.claude/rules/implementation-policy.md` — 変更の最小性、root-cause 修正、デザイントークン、i18n ペア同期、SEO/JSON-LD、smoke 拡充、Issue 運用などを定義。
- **Starlight 執筆スキル**: `.claude/skills/starlight-authoring/SKILL.md` — ドキュメント追加/更新・サイドバー編集・コンポーネント上書き・AI/LLM 向け公開（`llms.txt` / 各ページの `.md` 出力）のルール。`site/src/content/docs/` や `astro.config.mjs` の `starlight({...})` を触る前に必ず読む。
- **Web ディレクター agent**: `.claude/agents/web-director.md` — UX/a11y/ブランド整合性と SEO/i18n/hreflang/JSON-LD の最終判定担当。実装方針の事前相談 / PR 直前の最終チェックに `Agent` ツールで `subagent_type: web-director` を指定して呼ぶ。
- **Hooks** (`.claude/hooks/`):
  - `astro-check-on-edit.sh` — PostToolUse (Edit/Write/MultiEdit) で `site/src/` 配下の `.astro` / `.ts` / `.tsx` / `.mdx` / `.mjs` 編集後に `astro check` を実行。型エラー時は exit 2 で feedback。
  - `stop-checks.sh` — Stop 時に (1) i18n ペアドリフト (ja/en の片方しか変更されていない) を検知して通知、(2) 現在ブランチの PR で失敗している GitHub checks があれば一覧表示。
  - `detect-stale-dev-servers.sh` — Stop 時に残留した dev/preview サーバプロセスを検知して警告（自動 kill はしない）。
- 設定本体: `.claude/settings.json`

## Codex 向け運用ルール

Codex 向けの横断運用ルールは `keroway/CLAUDE.md` ではなく
[agent-assets `docs/codex-common-instructions.md`](https://github.com/keroway/agent-assets/blob/main/docs/codex-common-instructions.md)
を正典とする（Codex は git ルートより上の AGENTS.md を読まないため）。

## Multi-agent claim protocol (all agents, including cloud agents)

Before working on any GitHub issue in this repository:

1. Skip issues that have an assignee, or any of these labels:
   `in-progress` / `needs-refinement` / `blocked` / `needs-human` /
   `needs-triage` / `needs-info`, or an `agent:<other-agent>` label
   (one not matching your own name). Do not comment on or relabel them.
2. To claim an issue: assign yourself, add `in-progress` plus your
   attribution label — `agent:claude`, `agent:codex`, `agent:pi`,
   `agent:goose`, or `agent:dots` for OpenAI cloud agents — and leave a
   comment with your branch name.
3. On finish or abort: remove `in-progress` and your `agent:*` label.
4. Re-check labels, assignee, and open PRs right before opening a PR;
   if another agent claimed the issue meanwhile, withdraw your work.
5. Never touch issues labeled `needs-human`. Never force-push.

Canonical: agent-assets/docs/agents/claim-protocol.md
