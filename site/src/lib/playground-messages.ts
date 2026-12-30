import type { getT } from "../i18n/index";

/** Playground の i18n メッセージを辞書から構築する。
 * - `PlaygroundPage.astro` frontmatter から呼び、JSON 化して `<script>` に渡す。
 * - `playground-controller.ts` は JSON parse 後の値を `PlaygroundMsgs` 型で受け取る。
 * 辞書キーの一覧がここに集約されるため、キー追加漏れが型エラーで検知される。
 */
export function buildPlaygroundMsgs(t: ReturnType<typeof getT>) {
  return {
    statusInit: t("playground.status.init"),
    statusChecking: t("playground.status.checking"),
    statusError: t("playground.status.error"),
    statusWarn: t("playground.status.warn"),
    statusOk: t("playground.status.ok"),
    statusWasmFailed: t("playground.status.wasm_failed"),
    previewWaiting: t("playground.preview.waiting"),
    previewPlaceholder: t("playground.preview.placeholder"),
    previewFixErrors: t("playground.preview.fix_errors"),
    previewRenderFailed: t("playground.preview.render_failed"),
    diagnosticsWaiting: t("playground.diagnostics.waiting"),
    diagnosticsEmpty: t("playground.diagnostics.empty"),
    retry: t("playground.retry"),
    shareCopySuccess: t("playground.share.copy_success"),
    shareCopyError: t("playground.share.copy_error"),
    shareTooLong: t("playground.share.too_long"),
    shareSourceTooLarge: t("playground.share.source_too_large"),
    shareLoadFailed: t("playground.share.load_failed"),
    localeHandoffFailed: t("playground.locale.handoff_failed"),
    htmlDownloadError: t("playground.download.html_error"),
    fileOpenError: t("playground.file.open_error"),
    severityError: t("playground.diagnostics.severity_error"),
    severityWarn: t("playground.diagnostics.severity_warn"),
    severityInfo: t("playground.diagnostics.severity_info"),
    diagnosticsCounts: t("playground.diagnostics.counts"),
    diagnosticsGlobal: t("playground.diagnostics.global"),
    editorLines: t("playground.editor.lines"),
    editorAriaLabel: t("playground.editor.aria_label"),
    previewMetaChecking: t("playground.preview.meta_checking"),
    previewMetaKept: t("playground.preview.meta_kept"),
    previewMetaNone: t("playground.preview.meta_none"),
    previewMetaUpdated: t("playground.preview.meta_updated"),
    previewMetaRenderFailed: t("playground.preview.meta_render_failed"),
    wasmFallback: t("playground.wasm.fallback"),
  };
}

export type PlaygroundMsgs = ReturnType<typeof buildPlaygroundMsgs>;
