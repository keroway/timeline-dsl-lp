import type { PlaygroundSample } from "../data/playground-samples";
import { interpolate, resolveLocaleFromLocation } from "../i18n/index";
import { LOCALE_SWITCH_EVENT, type LocaleSwitchDetail } from "./i18n-toggle";
import { createPlaygroundEditor } from "./playground-editor";
import type { PlaygroundMsgs } from "./playground-messages";
import { createPanZoom } from "./playground-pan-zoom";
import {
  buildShareUrl,
  extractSourceFromLocation,
  MAX_DECODED_SOURCE_BYTES,
  MAX_SHARE_URL_LENGTH,
} from "./playground-share";
import {
  checkTdslSource,
  lintTdslSource,
  loadTdslWasm,
  renderTdslHtmlWithOptions,
  renderTdslSvgWithOptions,
  setTdslWasmMessages,
  type TdslDiagnostic,
  type TdslSvgRenderOptions,
} from "./tdsl-wasm";

export function downloadText(
  filename: string,
  mimeType: string,
  value: string
): void {
  const blob = new Blob([value], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function setSvgContent(target: HTMLElement, svgString: string): void {
  const parsed = new DOMParser().parseFromString(svgString, "image/svg+xml");
  const svgEl = parsed.documentElement;
  target.replaceChildren(svgEl);
}

export function buildDiagnosticsFragment(
  items: TdslDiagnostic[],
  msgs: Pick<
    PlaygroundMsgs,
    | "diagnosticsEmpty"
    | "diagnosticsCounts"
    | "diagnosticsGlobal"
    | "severityError"
    | "severityWarn"
    | "severityInfo"
  >
): { metaText: string; node: Node } {
  const errorCount = items.filter((item) => item.severity === "error").length;
  const warningCount = items.filter(
    (item) => item.severity === "warning"
  ).length;
  const infoCount = items.filter((item) => item.severity === "info").length;
  const metaText = interpolate(msgs.diagnosticsCounts, {
    errors: String(errorCount),
    warnings: String(warningCount),
    info: String(infoCount),
  });

  if (items.length === 0) {
    const empty = document.createElement("p");
    empty.className = "diagnostics-empty";
    empty.textContent = msgs.diagnosticsEmpty;
    return { metaText, node: empty };
  }

  const list = document.createElement("ol");
  list.className = "playground-diagnostic-list";
  for (const item of items) {
    const entry = document.createElement("li");
    entry.className = `playground-diagnostic ${item.severity}`;

    const severity = document.createElement("span");
    severity.textContent =
      item.severity === "error"
        ? msgs.severityError
        : item.severity === "warning"
          ? msgs.severityWarn
          : msgs.severityInfo;

    const location = document.createElement("strong");
    location.textContent =
      item.line <= 0
        ? msgs.diagnosticsGlobal
        : item.col > 0
          ? `${item.line}:${item.col}`
          : String(item.line);

    const message = document.createElement("p");
    message.textContent = item.message;

    entry.append(severity, location, message);
    list.appendChild(entry);
  }
  return { metaText, node: list };
}

export function createRunLoop(opts: { debounceMs: number; run: () => void }): {
  queueRun: () => void;
} {
  let timer: number | undefined;
  const queueRun = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(opts.run, opts.debounceMs);
  };
  return { queueRun };
}

function announceToLiveRegion(
  liveRegion: HTMLElement | null,
  message: string
): void {
  if (!liveRegion) return;
  liveRegion.textContent = "";
  window.requestAnimationFrame(() => {
    liveRegion.textContent = message;
  });
}

// WASM の HTML 出力は表示倍率を受け取れず自動倍率で SVG を埋め込むため、
// 表示中プレビューの SVG（SVG 保存と同一）で埋め込み部分を差し替える。
function embedPreviewSvg(html: string, previewSvg: string): string {
  const start = html.indexOf("<svg");
  const endTag = html.lastIndexOf("</svg>");
  if (!previewSvg || start === -1 || endTag < start) return html;
  return html.slice(0, start) + previewSvg + html.slice(endTag + 6);
}

export function wireDownloads(opts: {
  tdslBtn: HTMLButtonElement | null;
  svgBtn: HTMLButtonElement | null;
  htmlBtn: HTMLButtonElement | null;
  liveRegion: HTMLElement | null;
  msgs: Pick<PlaygroundMsgs, "htmlDownloadError">;
  getSource: () => string;
  getLastSvg: () => string;
  getLastSource: () => string;
  getLastRenderOptions: () => TdslSvgRenderOptions;
}): void {
  opts.tdslBtn?.addEventListener("click", () => {
    downloadText("timeline.tdsl", "text/plain;charset=utf-8", opts.getSource());
  });
  opts.svgBtn?.addEventListener("click", () => {
    const svg = opts.getLastSvg();
    if (svg) downloadText("timeline.svg", "image/svg+xml;charset=utf-8", svg);
  });
  opts.htmlBtn?.addEventListener("click", async () => {
    const source = opts.getLastSource();
    if (!source) return;
    const renderOptions = opts.getLastRenderOptions();
    const previewSvg = opts.getLastSvg();
    try {
      const html = await renderTdslHtmlWithOptions(source, renderOptions);
      downloadText(
        "timeline.html",
        "text/html;charset=utf-8",
        embedPreviewSvg(html, previewSvg)
      );
    } catch (error) {
      console.error("Failed to export Playground HTML", error);
      announceToLiveRegion(opts.liveRegion, opts.msgs.htmlDownloadError);
    }
  });
}

export function wireShare(opts: {
  copyLinkButton: HTMLButtonElement | null;
  shareLive: HTMLElement | null;
  msgs: Pick<
    PlaygroundMsgs,
    | "shareTooLong"
    | "shareSourceTooLarge"
    | "shareCopySuccess"
    | "shareCopyError"
  >;
  getSource: () => string;
}): void {
  const { copyLinkButton, shareLive, msgs } = opts;

  const announceShare = (message: string) =>
    announceToLiveRegion(shareLive, message);

  copyLinkButton?.addEventListener("click", async () => {
    if (!copyLinkButton) return;
    const source = opts.getSource();
    copyLinkButton.disabled = true;
    try {
      const result = await buildShareUrl({
        source,
        origin: window.location.origin,
        pathname: window.location.pathname,
      });
      if (!result.ok) {
        announceShare(
          result.reason === "source_too_large"
            ? interpolate(msgs.shareSourceTooLarge, {
                limit: String(MAX_DECODED_SOURCE_BYTES),
              })
            : interpolate(msgs.shareTooLong, {
                limit: String(MAX_SHARE_URL_LENGTH),
              })
        );
        return;
      }
      await navigator.clipboard.writeText(result.url);
      announceShare(msgs.shareCopySuccess);
    } catch (error) {
      console.error("Failed to copy Playground share link", error);
      announceShare(msgs.shareCopyError);
    } finally {
      copyLinkButton.disabled = false;
    }
  });
}

export function wireFileOpen(opts: {
  openFileButton: HTMLButtonElement | null;
  openFileInput: HTMLInputElement | null;
  sampleSelect: HTMLSelectElement | null;
  liveRegion: HTMLElement | null;
  msgs: Pick<PlaygroundMsgs, "fileOpenError">;
  onApplySource: (source: string) => void;
}): { cancelPendingLoad: () => void } {
  const { openFileButton, openFileInput, sampleSelect } = opts;

  openFileButton?.addEventListener("click", () => openFileInput?.click());

  let generation = 0;

  // サンプル選択もエディタ内容を置き換える操作なので、保留中の読込を無効化する。
  sampleSelect?.addEventListener("change", () => {
    generation++;
  });

  openFileInput?.addEventListener("change", () => {
    const file = openFileInput?.files?.[0];
    if (!file) return;
    const myGeneration = ++generation;
    const isLatest = () => myGeneration === generation;
    const reader = new FileReader();
    reader.onload = () => {
      if (!isLatest()) return;
      if (typeof reader.result === "string") {
        opts.onApplySource(reader.result);
        if (sampleSelect) sampleSelect.value = "";
      }
    };
    reader.onerror = () => {
      if (!isLatest()) return;
      announceToLiveRegion(opts.liveRegion, opts.msgs.fileOpenError);
    };
    reader.onabort = () => {
      if (!isLatest()) return;
      announceToLiveRegion(opts.liveRegion, opts.msgs.fileOpenError);
    };
    reader.readAsText(file, "utf-8");
    openFileInput.value = "";
  });

  // 手入力もエディタ内容を置き換える操作なので、呼び出し側から保留中の読込を無効化できるようにする。
  return {
    cancelPendingLoad: () => {
      generation++;
    },
  };
}

export function wireTooltip(opts: {
  preview: HTMLElement | null;
  tooltipEl: HTMLElement | null;
}): { hide: () => void } {
  const { preview, tooltipEl } = opts;

  // 起点からツールチップへ移る間の隙間（margin 分）を渡れるようにする猶予。
  const HIDE_GRACE_MS = 150;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  const cancelPendingHide = () => {
    if (hideTimer === null) return;
    clearTimeout(hideTimer);
    hideTimer = null;
  };

  const hideTooltip = () => {
    cancelPendingHide();
    if (!tooltipEl) return;
    tooltipEl.removeAttribute("data-visible");
    tooltipEl.setAttribute("aria-hidden", "true");
  };

  const hideTooltipSoon = () => {
    if (hideTimer !== null) return;
    hideTimer = setTimeout(hideTooltip, HIDE_GRACE_MS);
  };

  const isInsideTooltip = (node: EventTarget | null) =>
    node instanceof Node && !!tooltipEl?.contains(node);

  const showTooltip = (text: string, clientX: number, clientY: number) => {
    if (!tooltipEl) return;
    cancelPendingHide();
    tooltipEl.textContent = text;
    tooltipEl.setAttribute("data-visible", "true");
    tooltipEl.setAttribute("aria-hidden", "false");

    const margin = 14;
    const tw = tooltipEl.offsetWidth;
    const th = tooltipEl.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = clientX + margin;
    let top = clientY + margin;
    if (left + tw > vw - margin) left = clientX - tw - margin;
    if (top + th > vh - margin) top = clientY - th - margin;
    // 反転後も画面外へはみ出さないよう、余白込みの範囲へ制限する（画面より大きい場合は左上優先）。
    left = Math.max(margin, Math.min(left, vw - tw - margin));
    top = Math.max(margin, Math.min(top, vh - th - margin));

    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top = `${top}px`;
  };

  preview?.addEventListener("pointermove", (event: PointerEvent) => {
    let target = event.target as Element | null;
    while (target && target !== preview) {
      const text = target.getAttribute("data-tdsl-tooltip");
      if (text) {
        showTooltip(text, event.clientX, event.clientY);
        return;
      }
      target = target.parentElement;
    }
    hideTooltipSoon();
  });

  // WCAG 1.4.13 (Hoverable): 表示内容へポインターを移しても表示を維持する。
  preview?.addEventListener("pointerleave", (event: PointerEvent) => {
    if (isInsideTooltip(event.relatedTarget)) {
      cancelPendingHide();
      return;
    }
    // 境界外の隙間を経由して tooltip へ入れるよう、即時ではなく猶予後に閉じる。
    hideTooltipSoon();
  });

  tooltipEl?.addEventListener("pointerenter", cancelPendingHide);
  tooltipEl?.addEventListener("pointerleave", (event: PointerEvent) => {
    // preview へ戻る場合は、次の pointermove が表示/非表示を決める。
    if (preview?.contains(event.relatedTarget as Node | null)) {
      hideTooltipSoon();
      return;
    }
    hideTooltip();
  });

  // WCAG 1.4.13: ポインターを動かさずに Escape で閉じられること。
  if (preview) {
    document.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Escape") hideTooltip();
    });
  }

  // 起点要素が差し替わるとき、残った表示と保留中の非表示タイマーを後始末できるようにする。
  return { hide: hideTooltip };
}

export function wireScale(opts: {
  scaleSelect: HTMLSelectElement | null;
  onRun: () => void;
}): void {
  opts.scaleSelect?.addEventListener("change", opts.onRun);
}

const SHOW_EVENT_LABELS_STORAGE_KEY = "tdsl-playground-show-event-labels";

/** Wires the "show event labels" toggle, restoring the last choice from localStorage. */
export function wireShowEventLabels(opts: {
  toggle: HTMLInputElement | null;
  onRun: () => void;
}): {
  getShowEventLabels: () => boolean;
} {
  const { toggle } = opts;

  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(SHOW_EVENT_LABELS_STORAGE_KEY);
  } catch {
    // localStorage 無効環境（プライベートモード等）ではデフォルト値のまま続行する。
  }
  if (toggle) toggle.checked = stored === "true";

  toggle?.addEventListener("change", () => {
    try {
      window.localStorage.setItem(
        SHOW_EVENT_LABELS_STORAGE_KEY,
        String(toggle.checked)
      );
    } catch {
      // 保存に失敗しても描画自体は継続する。
    }
    opts.onRun();
  });

  return { getShowEventLabels: () => toggle?.checked ?? false };
}

// 言語切り替え時に編集中のソースを遷移先へ引き渡す sessionStorage キー（#879）。
// URL の ?src= は共有時点のソースのままなので、編集内容はこちらで運ぶ。
export const LOCALE_HANDOFF_KEY = "tdsl-playground-locale-handoff";

/** 遷移先パス宛てにソースを保存する。保存できなければ false。 */
export function saveLocaleHandoff(targetPath: string, source: string): boolean {
  try {
    sessionStorage.setItem(
      LOCALE_HANDOFF_KEY,
      JSON.stringify({ path: targetPath, source })
    );
    return true;
  } catch {
    return false;
  }
}

/** 現在パス宛てに引き渡されたソースを一度だけ取り出す。無ければ null。 */
export function takeLocaleHandoff(pathname: string): string | null {
  try {
    const raw = sessionStorage.getItem(LOCALE_HANDOFF_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(LOCALE_HANDOFF_KEY);
    const data: unknown = JSON.parse(raw);
    if (
      typeof data === "object" &&
      data !== null &&
      "path" in data &&
      "source" in data &&
      data.path === pathname &&
      typeof data.source === "string"
    ) {
      return data.source;
    }
  } catch {
    // ストレージ無効・壊れた値は引き渡し無しとして扱う。
  }
  return null;
}

export function initPlayground(): void {
  const root = document.querySelector<HTMLElement>("[data-playground-root]");
  const editorHost = document.querySelector<HTMLElement>("[data-editor-host]");
  const sampleSelect = document.querySelector<HTMLSelectElement>(
    "[data-sample-select]"
  );
  const status = document.querySelector<HTMLElement>("[data-status]");
  const preview = document.querySelector<HTMLElement>("[data-preview]");
  const panZoomStage = document.querySelector<HTMLElement>(
    "[data-pan-zoom-stage]"
  );
  const panZoomReset = document.querySelector<HTMLButtonElement>(
    "[data-pan-zoom-reset]"
  );
  const diagnostics = document.querySelector<HTMLElement>("[data-diagnostics]");
  const editorMeta = document.querySelector<HTMLElement>("[data-editor-meta]");
  const previewMeta = document.querySelector<HTMLElement>(
    "[data-preview-meta]"
  );
  const diagnosticsMeta = document.querySelector<HTMLElement>(
    "[data-diagnostics-meta]"
  );
  const downloadTdslButton = document.querySelector<HTMLButtonElement>(
    "[data-download-tdsl]"
  );
  const downloadSvgButton = document.querySelector<HTMLButtonElement>(
    "[data-download-svg]"
  );
  const downloadHtmlButton = document.querySelector<HTMLButtonElement>(
    "[data-download-html]"
  );
  const openFileButton =
    document.querySelector<HTMLButtonElement>("[data-open-file]");
  const openFileInput = document.querySelector<HTMLInputElement>(
    "[data-open-file-input]"
  );
  const copyLinkButton =
    document.querySelector<HTMLButtonElement>("[data-copy-link]");
  const shareLive = document.querySelector<HTMLElement>("[data-share-live]");
  const scaleSelect = document.querySelector<HTMLSelectElement>(
    "[data-scale-select]"
  );
  const showEventLabelsToggle = document.querySelector<HTMLInputElement>(
    "[data-show-event-labels-toggle]"
  );
  const sampleDataElement = document.getElementById("playground-samples");
  const samples = JSON.parse(
    sampleDataElement?.textContent || "[]"
  ) as PlaygroundSample[];
  const i18nEl = document.getElementById("playground-i18n");
  const msgs = JSON.parse(i18nEl?.textContent || "{}") as PlaygroundMsgs;

  setTdslWasmMessages({
    fallback: msgs.wasmFallback,
  });

  const panZoom =
    preview && panZoomStage
      ? createPanZoom({
          surface: preview,
          stage: panZoomStage,
          resetButton: panZoomReset,
          tooltipEl: document.getElementById("tdsl-tooltip"),
        })
      : null;

  let latestRunId = 0;
  let lastSvg = "";
  let lastSource = "";
  let lastRenderOptions: TdslSvgRenderOptions = { showEventLabels: false };

  const setText = (element: HTMLElement | null, value: string) => {
    if (element) element.textContent = value;
  };

  const setStatus = (
    message: string,
    state: "loading" | "ready" | "error" | "warn"
  ) => {
    setText(status, message);
    root?.setAttribute("data-playground-state", state);
  };

  const updateEditorMeta = () => {
    setText(
      editorMeta,
      interpolate(msgs.editorLines, { count: String(view.state.doc.lines) })
    );
  };

  const renderDiagnostics = (items: TdslDiagnostic[]) => {
    if (!diagnostics) return;
    const { metaText, node } = buildDiagnosticsFragment(items, msgs);
    setText(diagnosticsMeta, metaText);
    diagnostics.replaceChildren(node);
  };

  let hideTooltip = () => {};

  const runPlayground = async () => {
    if (!preview) return;

    const stage = panZoomStage ?? preview;

    const runId = ++latestRunId;
    const source = view.state.doc.toString();
    updateEditorMeta();
    setStatus(msgs.statusChecking, "loading");
    setText(previewMeta, msgs.previewMetaChecking);

    try {
      // 初期化失敗は DSL の診断エラーと区別し、再試行 UI のある catch 経路へ流す。
      const loaded = await loadTdslWasm();
      if (runId !== latestRunId) return;
      if (loaded.status !== "ready") {
        throw new Error(loaded.message, { cause: loaded.cause });
      }

      const checked = await checkTdslSource(source);
      if (runId !== latestRunId) return;

      const hasErrors = checked.some(
        (item: TdslDiagnostic) => item.severity === "error"
      );
      // lint の error はプレビューを止めないので、hasErrors には含めない。
      const linted = hasErrors ? [] : await lintTdslSource(source, checked);
      if (runId !== latestRunId) return;
      renderDiagnostics([...checked, ...linted]);

      if (hasErrors) {
        setStatus(msgs.statusError, "error");
        setText(
          previewMeta,
          lastSvg ? msgs.previewMetaKept : msgs.previewMetaNone
        );
        if (!lastSvg) {
          stage.replaceChildren(
            Object.assign(document.createElement("p"), {
              textContent: msgs.previewFixErrors,
            })
          );
        }
        return;
      }

      const hasWarnings =
        linted.length > 0 ||
        checked.some((item: TdslDiagnostic) => item.severity === "warning");
      const renderScale = parseFloat(scaleSelect?.value ?? "0");
      const renderOptions: TdslSvgRenderOptions = {
        showEventLabels: showEventLabels.getShowEventLabels(),
        locale: resolveLocaleFromLocation(),
      };
      const svg = await renderTdslSvgWithOptions(
        source,
        renderScale,
        renderOptions
      );
      if (runId !== latestRunId) return;

      lastSvg = svg;
      lastSource = source;
      lastRenderOptions = renderOptions;
      setSvgContent(stage, svg);
      hideTooltip();
      panZoom?.applySvg();
      downloadSvgButton?.removeAttribute("disabled");
      downloadHtmlButton?.removeAttribute("disabled");
      setText(previewMeta, msgs.previewMetaUpdated);
      setStatus(
        hasWarnings ? msgs.statusWarn : msgs.statusOk,
        hasWarnings ? "warn" : "ready"
      );
    } catch (error) {
      if (runId !== latestRunId) return;

      const message = error instanceof Error ? error.message : String(error);
      renderDiagnostics([{ severity: "error", message, line: 0, col: 0 }]);
      setStatus(msgs.statusWasmFailed, "error");
      setText(
        previewMeta,
        lastSvg ? msgs.previewMetaKept : msgs.previewMetaRenderFailed
      );
      if (!lastSvg) {
        const errMsg = document.createElement("p");
        errMsg.textContent = msgs.previewRenderFailed;
        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "preview-retry-btn";
        retryBtn.textContent = msgs.retry;
        retryBtn.addEventListener("click", () => queueRun());
        stage.replaceChildren(errMsg, retryBtn);
      }
    }
  };

  const { queueRun } = createRunLoop({ debounceMs: 420, run: runPlayground });

  // プログラムによる内容適用（読込・サンプル・共有 URL）と手入力を区別するためのフラグ。
  let applyingSource = false;
  let cancelPendingFileLoad = () => {};
  // 共有 URL の復元待ちの間にユーザー操作（サンプル選択・手入力・ファイル適用）が
  // 起きたら立てる。立っていれば遅れて完了した復元結果は適用しない。
  let shareRestoreSuperseded = false;

  const applySource = (source: string) => {
    shareRestoreSuperseded = true;
    applyingSource = true;
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: source },
      });
    } finally {
      applyingSource = false;
    }
    updateEditorMeta();
    queueRun();
  };

  if (!editorHost) return;

  const view = createPlaygroundEditor({
    host: editorHost,
    doc: samples[0].source,
    ariaLabel: msgs.editorAriaLabel,
    onDocChange: () => {
      if (!applyingSource) {
        shareRestoreSuperseded = true;
        cancelPendingFileLoad();
      }
      queueRun();
    },
  });

  // 保存できないときは1回目だけ遷移を止めて通知し、2回目は編集内容を破棄して切り替える。
  let handoffFailureAnnounced = false;
  window.addEventListener(LOCALE_SWITCH_EVENT, (event) => {
    if (!root?.isConnected) return;
    const { targetPath } = (event as CustomEvent<LocaleSwitchDetail>).detail;
    if (saveLocaleHandoff(targetPath, view.state.doc.toString())) return;
    if (handoffFailureAnnounced) return;
    handoffFailureAnnounced = true;
    event.preventDefault();
    announceToLiveRegion(shareLive, msgs.localeHandoffFailed);
  });

  const handedOffSource = takeLocaleHandoff(window.location.pathname);
  if (handedOffSource !== null) {
    applySource(handedOffSource);
    if (sampleSelect) {
      sampleSelect.value =
        samples.find((item) => item.source === handedOffSource)?.id ?? "";
    }
  }

  void (async () => {
    // 言語切り替えで引き継いだ編集内容は、URL の共有ソースより優先する。
    if (handedOffSource !== null) return;
    const result = await extractSourceFromLocation(window.location.search);
    if (shareRestoreSuperseded) return;
    if (result.status === "ok") {
      applySource(result.source);
      if (sampleSelect) sampleSelect.value = "";
      return;
    }
    if (result.status === "invalid") {
      announceToLiveRegion(shareLive, msgs.shareLoadFailed);
    }
    updateEditorMeta();
    runPlayground();
  })();

  sampleSelect?.addEventListener("change", () => {
    const sample = samples.find(
      (item: PlaygroundSample) => item.id === sampleSelect.value
    );
    if (sample) applySource(sample.source);
  });

  wireDownloads({
    tdslBtn: downloadTdslButton,
    svgBtn: downloadSvgButton,
    htmlBtn: downloadHtmlButton,
    liveRegion: shareLive,
    msgs,
    getSource: () => view.state.doc.toString(),
    getLastSvg: () => lastSvg,
    getLastSource: () => lastSource,
    getLastRenderOptions: () => lastRenderOptions,
  });

  wireShare({
    copyLinkButton,
    shareLive,
    msgs,
    getSource: () => view.state.doc.toString(),
  });

  ({ cancelPendingLoad: cancelPendingFileLoad } = wireFileOpen({
    openFileButton,
    openFileInput,
    sampleSelect,
    liveRegion: shareLive,
    msgs,
    onApplySource: applySource,
  }));

  ({ hide: hideTooltip } = wireTooltip({
    preview,
    tooltipEl: document.getElementById("tdsl-tooltip"),
  }));

  wireScale({
    scaleSelect,
    onRun: queueRun,
  });

  const showEventLabels = wireShowEventLabels({
    toggle: showEventLabelsToggle,
    onRun: queueRun,
  });
}
