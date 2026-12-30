# Timeline DSL Landing & Docs

[日本語 README →](./README.ja.md)

[![Astro](https://img.shields.io/badge/Astro-BC52EE?logo=astro&logoColor=white)](https://astro.build/)
[![Starlight](https://img.shields.io/badge/Starlight-5A45FF)](https://starlight.astro.build/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![pnpm](https://img.shields.io/badge/pnpm-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![Node.js](https://img.shields.io/badge/Node.js-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare%20Workers-deployed-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Vitest](https://img.shields.io/badge/Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![Lighthouse CI](https://img.shields.io/badge/Lighthouse%20CI-enabled-F44B21?logo=lighthouse&logoColor=white)](https://github.com/GoogleChrome/lighthouse-ci)

LP / documentation site for the public [Timeline DSL](https://github.com/keroway/timeline-dsl) project. Timeline DSL is a Rust-based DSL compiler for defining timelines as text, importing Wikidata-backed data, and rendering the result as HTML / SVG / PNG / PDF.

- Site: <https://tdsl.keroway.com>
- Main repository: <https://github.com/keroway/timeline-dsl>
- Playground (this site, localized, HTML/SVG/`.tdsl` downloads): <https://tdsl.keroway.com/playground/>
- Alternate WebUI (main project, unlocalized): <https://keroway.github.io/timeline-dsl/>
- Latest tracked release in this site: `v3.0.1` (`site/public/wasm/package.json`, generated changelog)

## Tech stack

| Area | Stack | Notes |
| --- | --- | --- |
| Site framework | Astro 7 + Starlight | Static LP, docs, changelog, gallery, showcase, and playground routes. |
| Language/runtime | TypeScript 6, Node.js 26, pnpm 12 | All commands run under `site/`. |
| Styling | Astro components + CSS tokens | Global design tokens live in `site/src/styles/tokens.css`; avoid ad-hoc colors. |
| Playground | Vendored `@keroway/tdsl-wasm` 3.0.1 | Browser validation and SVG rendering go through `site/src/lib/tdsl-wasm.ts`. |
| Search | Pagefind generated at build time | Used by the site-wide search dialog. |
| Quality | `astro check`, Vitest, Biome, Prettier, axe-core, Playwright, Lighthouse CI | `pnpm build` is the minimum CI gate; extra smoke scripts cover SEO/i18n/a11y/playground. |
| Hosting | Cloudflare Workers Static Assets | GitHub Actions builds from `site/` and deploys `dist/`. |

## Local development

```sh
cd site
pnpm install --frozen-lockfile
pnpm dev
```

Common commands:

```sh
pnpm fetch:releases             # Fetch keroway/timeline-dsl GitHub Releases into site/src/data/
pnpm smoke:wasm                 # Smoke-test the vendored WASM bridge
pnpm smoke:playground           # HTTP smoke test for Playground
pnpm smoke:a11y                 # axe-core audit for key pages (requires Chromium)
pnpm lint
pnpm format:check
pnpm build                      # smoke:wasm → astro check → astro build → smoke-catalog (vitest: built routes vs. smoke catalogs)
pnpm check                      # lint → format:check → test:unit → build → bundle-size (local CI mirror, non-browser)
pnpm check:full                 # pnpm check + preview server + all browser/a11y/visual/Lighthouse gates
pnpm preview
```

## Deploy

GitHub Actions deploys the site to Cloudflare Workers Static Assets (configured in `site/cloudflare.config.ts`).

- `pull_request`: `Site build` runs the full gate, and the `preview` job uploads a preview version. The URL is posted as a PR comment.
- `push` to `main`: `deploy.yml` deploys to <https://tdsl.keroway.com>. Use `workflow_dispatch` to re-run it.

See [Site Deployment](site/src/content/docs/en/docs/deployment.mdx) for details.

Workflows:

- `Site build`: Runs the full CI gate on PR, `main` push, and manual dispatch.
- `Remove in-progress label on close`: When a PR is merged, removes the `in-progress` label from issues referenced by `Closes #N` / `Fixes #N` / `Resolves #N` in the PR body. Also removes the label when an issue is directly closed. On manual dispatch, specify `issue_number` to remove the label from any issue.

## Quality gates (Lighthouse CI)

The `Site build` workflow runs Lighthouse CI (`@lhci/cli`) against the running preview server after the smoke tests, guarding against silent regressions in performance, accessibility, SEO, and best-practices scores. Run it locally with the preview server up:

```sh
cd site
pnpm preview &          # or pnpm dev
pnpm lhci               # set LHCI_BASE_URL to target a non-default origin
```

Audited pages (one per archetype, across both locales): `/`, `/en/`, `/docs/`, `/playground/`, `/gallery/`, `/showcase/`, `/changelog/`. Each is measured 3 times and the median is asserted. Config: `site/lighthouserc.cjs`.

Baseline thresholds and their rationale:

| Category | Level | Min score | Rationale |
| --- | --- | --- | --- |
| Performance | `error` | 0.80 | LCP/TBT vary with shared CI runner load, which is why it originally started as a non-blocking warning; promoted to `error` after 3+ months and 15+ runs showed zero threshold breaches (#663). |
| Accessibility | `error` | 0.90 | A static, token-driven site clears this reliably; complements the axe-core `smoke:a11y` audit. |
| Best practices | `error` | 0.90 | Catches console errors, insecure resources, and deprecated APIs introduced by future changes. |
| SEO | `error` | 0.90 | The site lives or dies by discoverability; metadata/hreflang/JSON-LD regressions must fail CI. |

Desktop preset is used (the docs site is primarily read on desktop, and it keeps the performance score stable). To change a threshold, edit the `assert.assertions` block in `site/lighthouserc.cjs`. If performance becomes unstable again, move it back to `warn` until it proves stable.

## WASM bundle

The Timeline DSL WASM is called through two modules, one per runtime: the Playground (browser, async init) goes through `site/src/lib/tdsl-wasm.ts`, and runnable docs (`TimelineEmbed.astro` / `HeroSection.astro` / `ExamplesSection.astro`, build-time Node, `initSync` after reading the binary with `node:fs/promises`) go through `site/src/lib/tdsl-wasm-node.mts`. The generated `@keroway/tdsl-wasm` browser package is vendored in `site/public/wasm/` so the LP can build independently of the main repository release pipeline.

To update: build `crates/tdsl-wasm` in the main repo with `wasm-pack build --target web`, then sync `tdsl_wasm.{js,d.ts}`, `tdsl_wasm_bg.wasm`, and `package.json` into `site/public/wasm/`. When the version changes, also update `uses: keroway/timeline-dsl@vX.Y.Z` in the docs and the "Latest tracked release" line in `README.md` / `README.ja.md` in the same PR (`pnpm test:unit` detects a mismatch). `pnpm build` runs `check_source` and `render_svg_from_source` smoke tests before the main build.
