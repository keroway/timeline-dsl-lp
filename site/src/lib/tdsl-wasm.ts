export type TdslDiagnosticSeverity = "error" | "warning" | "info";

export interface TdslDiagnostic {
  severity: TdslDiagnosticSeverity;
  message: string;
  line: number;
  col: number;
}

/** Render options wrapping WASM's JsRenderOptions class (subset used by the LP). */
export interface TdslSvgRenderOptions {
  /** When true, always draw labels next to Event/EventRange items (v1.17.0〜). @default false */
  showEventLabels?: boolean;
  /**
   * Locale for structural ARIA label text (#815, v2.1.0〜): `"en"` or `"ja"`.
   * Only affects the `Event:` / `Span:` / `Event range:` / `Lane:` prefixes in
   * SVG `<g aria-label="…">` attributes; source-derived text (titles, lane
   * names, years, ids) is unaffected. @default "en"
   */
  locale?: "en" | "ja";
}

export interface TdslWasmApi {
  renderSvgFromSource(source: string, scale?: number): string;
  renderSvgFromSourceWithOptions(
    source: string,
    scale: number | undefined,
    options: TdslSvgRenderOptions
  ): string;
  renderHtmlFromSource(source: string): string;
  renderHtmlFromSourceWithOptions(
    source: string,
    options: TdslSvgRenderOptions
  ): string;
  checkSource(source: string): TdslDiagnostic[];
  lintSource(source: string, checked: TdslDiagnostic[]): TdslDiagnostic[];
}

export type TdslWasmLoadResult =
  | { status: "ready"; api: TdslWasmApi }
  | { status: "unavailable"; message: string; cause?: unknown };

import type { InitInput } from "../../public/wasm/tdsl_wasm";

interface RawJsRenderOptions {
  show_event_labels: boolean;
  locale: string;
  free: () => void;
}

interface RawTdslWasmModule {
  default: (
    moduleOrPath?:
      | { module_or_path: InitInput | Promise<InitInput> }
      | InitInput
      | Promise<InitInput>
  ) => Promise<unknown>;
  compile_to_ir(source: string): string;
  render_svg_from_source(source: string, scale: number): string;
  render_svg_from_source_with_options(
    source: string,
    scale: number,
    opts: RawJsRenderOptions
  ): string;
  render_html_from_source(source: string): string;
  render_html_from_source_with_options(
    source: string,
    opts: RawJsRenderOptions
  ): string;
  check_source(source: string): string;
  lint_source(source: string): string;
  JsRenderOptions: new () => RawJsRenderOptions;
}

const RENDER_SVG_AUTO_SCALE = 0;

export interface TdslWasmMessages {
  fallback: string;
}

// locale 依存の文言は呼び出し側 (PlaygroundPage.astro の getT) から注入する。
// 注入前の早期参照には英語の安全側デフォルトを返す。
const DEFAULT_TDSL_WASM_MESSAGES: TdslWasmMessages = {
  fallback:
    "The browser build of Timeline DSL could not be loaded. Reload in an up-to-date browser, or use the local `tdsl check` / `tdsl render` CLI.",
};

let tdslWasmMessages: TdslWasmMessages = DEFAULT_TDSL_WASM_MESSAGES;

export function setTdslWasmMessages(messages: TdslWasmMessages): void {
  tdslWasmMessages = messages;
}

const TDSL_WASM_JS_URL = "/wasm/tdsl_wasm.js";
const TDSL_WASM_BINARY_URL = "/wasm/tdsl_wasm_bg.wasm";

let loadPromise: Promise<TdslWasmLoadResult> | undefined;

export function loadTdslWasm(): Promise<TdslWasmLoadResult> {
  if (!loadPromise) {
    const pending = loadTdslWasmModule().then((result) => {
      // 失敗結果を固定しない: 次の呼び出し（再試行）で初期化をやり直せるようにする。
      if (result.status !== "ready" && loadPromise === pending) {
        loadPromise = undefined;
      }
      return result;
    });
    loadPromise = pending;
  }
  return loadPromise;
}

export async function checkTdslSource(
  source: string
): Promise<TdslDiagnostic[]> {
  const loaded = await loadTdslWasm();
  if (loaded.status !== "ready") {
    return [toDiagnostic(loaded.message)];
  }

  return loaded.api.checkSource(source);
}

/**
 * Lint findings to show on top of `checked` (the `checkTdslSource` result).
 * Never throws for a lint failure: the preview must not depend on lint.
 */
export async function lintTdslSource(
  source: string,
  checked: TdslDiagnostic[]
): Promise<TdslDiagnostic[]> {
  const loaded = await loadTdslWasm();
  if (loaded.status !== "ready") {
    return [toDiagnostic(loaded.message)];
  }

  try {
    return loaded.api.lintSource(source, checked);
  } catch (cause) {
    console.error("Failed to lint Playground source", cause);
    return [toDiagnostic("WASM lint failed.", cause)];
  }
}

export async function renderTdslSvg(
  source: string,
  scale?: number
): Promise<string> {
  const loaded = await loadTdslWasm();
  if (loaded.status !== "ready") {
    throw new Error(loaded.message, { cause: loaded.cause });
  }

  return loaded.api.renderSvgFromSource(source, scale);
}

/**
 * Render SVG from TDSL source with explicit render options (e.g. "always show event labels",
 * useful for print / listing views). Falls back to plain `renderTdslSvg` semantics when no
 * option differs from the WASM default.
 */
export async function renderTdslSvgWithOptions(
  source: string,
  scale: number | undefined,
  options: TdslSvgRenderOptions
): Promise<string> {
  const loaded = await loadTdslWasm();
  if (loaded.status !== "ready") {
    throw new Error(loaded.message, { cause: loaded.cause });
  }

  return loaded.api.renderSvgFromSourceWithOptions(source, scale, options);
}

/**
 * Render standalone HTML from TDSL source with explicit render options, mirroring
 * `renderTdslSvgWithOptions` so downloads can match the last successful preview.
 */
export async function renderTdslHtmlWithOptions(
  source: string,
  options: TdslSvgRenderOptions
): Promise<string> {
  const loaded = await loadTdslWasm();
  if (loaded.status !== "ready") {
    throw new Error(loaded.message, { cause: loaded.cause });
  }

  return loaded.api.renderHtmlFromSourceWithOptions(source, options);
}

async function loadTdslWasmModule(): Promise<TdslWasmLoadResult> {
  if (typeof window === "undefined" || typeof WebAssembly === "undefined") {
    return { status: "unavailable", message: tdslWasmMessages.fallback };
  }

  try {
    const rawModule = (await import(
      /* @vite-ignore */ TDSL_WASM_JS_URL
    )) as RawTdslWasmModule;
    await rawModule.default({ module_or_path: TDSL_WASM_BINARY_URL });

    return {
      status: "ready",
      api: {
        renderSvgFromSource: (source, scale) =>
          rawModule.render_svg_from_source(
            source,
            scale ?? RENDER_SVG_AUTO_SCALE
          ),
        renderSvgFromSourceWithOptions: (source, scale, options) => {
          const opts = new rawModule.JsRenderOptions();
          // NOTE: render_svg_from_source_with_options consumes `opts` internally
          // (__destroy_into_raw); do not call opts.free() afterwards.
          if (options.showEventLabels !== undefined) {
            opts.show_event_labels = options.showEventLabels;
          }
          if (options.locale !== undefined) {
            opts.locale = options.locale;
          }
          return rawModule.render_svg_from_source_with_options(
            source,
            scale ?? RENDER_SVG_AUTO_SCALE,
            opts
          );
        },
        renderHtmlFromSource: rawModule.render_html_from_source,
        renderHtmlFromSourceWithOptions: (source, options) => {
          const opts = new rawModule.JsRenderOptions();
          // NOTE: render_html_from_source_with_options consumes `opts` internally
          // (__destroy_into_raw); do not call opts.free() afterwards.
          if (options.showEventLabels !== undefined) {
            opts.show_event_labels = options.showEventLabels;
          }
          if (options.locale !== undefined) {
            opts.locale = options.locale;
          }
          return rawModule.render_html_from_source_with_options(source, opts);
        },
        checkSource(source) {
          return parseDiagnostics(rawModule.check_source(source));
        },
        lintSource(source, checked) {
          return parseLintDiagnostics(rawModule.lint_source(source), checked);
        },
      },
    };
  } catch (cause) {
    return { status: "unavailable", message: tdslWasmMessages.fallback, cause };
  }
}

export function parseDiagnostics(raw: string): TdslDiagnostic[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [toDiagnostic("WASM diagnostic response was not an array.")];
    }

    const valid = parsed.filter(isDiagnostic);
    if (valid.length !== parsed.length) {
      return [
        ...valid,
        toDiagnostic("WASM diagnostic response contained malformed entries."),
      ];
    }
    return valid;
  } catch (cause) {
    return [
      toDiagnostic("WASM diagnostic response could not be parsed.", cause),
    ];
  }
}

// 表示する lint code。missing_id は組み込みサンプルの大半に出るため含めない（#1024）。
const SHOWN_LINT_CODES = new Set([
  "invalid_calendar_date",
  "empty_label",
  "invalid_tags",
  "unused_lane",
]);

interface TdslLintIssue {
  code: string;
  severity: "error" | "warning";
  line: number;
  message: string;
}

function isLintIssue(value: unknown): value is TdslLintIssue {
  if (!value || typeof value !== "object") {
    return false;
  }

  const item = value as Record<string, unknown>;
  return (
    typeof item.code === "string" &&
    (item.severity === "error" || item.severity === "warning") &&
    typeof item.line === "number" &&
    typeof item.message === "string"
  );
}

/** `lint_source` の応答を診断に変換する。lint は列を返さないので col は 0。 */
export function parseLintDiagnostics(
  raw: string,
  checked: TdslDiagnostic[] = []
): TdslDiagnostic[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    return [toDiagnostic("WASM lint response could not be parsed.", cause)];
  }
  if (!Array.isArray(parsed)) {
    return [toDiagnostic("WASM lint response was not an array.")];
  }

  const valid = parsed.filter(isLintIssue);
  const shown = valid
    .filter(
      (issue) =>
        SHOWN_LINT_CODES.has(issue.code) &&
        !checked.some(
          (item) => item.line === issue.line && item.message === issue.message
        )
    )
    .map(({ severity, message, line }) => ({
      severity,
      message,
      line,
      col: 0,
    }));

  return valid.length === parsed.length
    ? shown
    : [
        ...shown,
        toDiagnostic("WASM lint response contained malformed entries."),
      ];
}

export function isDiagnostic(value: unknown): value is TdslDiagnostic {
  if (!value || typeof value !== "object") {
    return false;
  }

  const item = value as Record<string, unknown>;
  return (
    (item.severity === "error" ||
      item.severity === "warning" ||
      item.severity === "info") &&
    typeof item.message === "string" &&
    typeof item.line === "number" &&
    typeof item.col === "number"
  );
}

export function toDiagnostic(
  message: string,
  severityOrCause: TdslDiagnosticSeverity | unknown = "error"
): TdslDiagnostic {
  return {
    severity: severityOrCause === "warning" ? "warning" : "error",
    message,
    line: 0,
    col: 0,
  };
}
