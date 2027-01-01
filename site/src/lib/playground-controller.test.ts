import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCALE_SWITCH_EVENT } from "./i18n-toggle";
import { mustQuery } from "./test-dom-helpers";

// WASM・CodeMirror・pan-zoom・共有 URL は collaborator として mock し、
// initPlayground 本体の状態オーケストレーション分岐だけを検証する。
const loadTdslWasm = vi.fn();
const checkTdslSource = vi.fn();
const renderTdslSvgWithOptions = vi.fn();
const renderTdslHtmlWithOptions = vi.fn();
const lintTdslSource = vi.fn();

const setTdslWasmMessages = vi.fn();

vi.mock("./tdsl-wasm", () => ({
  loadTdslWasm: (...args: unknown[]) => loadTdslWasm(...args),
  checkTdslSource: (...args: unknown[]) => checkTdslSource(...args),
  lintTdslSource: (...args: unknown[]) => lintTdslSource(...args),
  renderTdslSvgWithOptions: (...args: unknown[]) =>
    renderTdslSvgWithOptions(...args),
  renderTdslHtmlWithOptions: (...args: unknown[]) =>
    renderTdslHtmlWithOptions(...args),
  setTdslWasmMessages: (...args: unknown[]) => setTdslWasmMessages(...args),
}));

vi.mock("./playground-pan-zoom", () => ({
  createPanZoom: () => ({ applySvg: () => {} }),
}));

const extractSourceFromLocation = vi.fn();

vi.mock("./playground-share", () => ({
  buildShareUrl: vi.fn(),
  extractSourceFromLocation: (...args: unknown[]) =>
    extractSourceFromLocation(...args),
  MAX_SHARE_URL_LENGTH: 8192,
  MAX_DECODED_SOURCE_BYTES: 1_000_000,
}));

const editorDispatch = vi.fn();

const createEditor = vi.fn();

vi.mock("./playground-editor", () => ({
  createPlaygroundEditor: (options: unknown) => {
    createEditor(options);
    return {
      state: { doc: { toString: () => "event x", length: 7, lines: 1 } },
      dispatch: (...args: unknown[]) => editorDispatch(...args),
    };
  },
}));

import {
  buildDiagnosticsFragment,
  createRunLoop,
  initPlayground,
  LOCALE_HANDOFF_KEY,
  wireDownloads,
  wireFileOpen,
  wireScale,
  wireShare,
  wireShowEventLabels,
  wireTooltip,
} from "./playground-controller";

const MSGS = {
  statusInit: "init",
  statusChecking: "checking…",
  statusError: "エラーがあります",
  statusWarn: "警告があります",
  statusOk: "OK",
  statusWasmFailed: "WASM 失敗",
  previewWaiting: "waiting",
  previewPlaceholder: "placeholder",
  previewFixErrors: "エラーを直してください",
  previewRenderFailed: "描画に失敗しました",
  diagnosticsWaiting: "diag waiting",
  diagnosticsEmpty: "問題なし",
  retry: "再試行",
  shareCopySuccess: "copied",
  shareCopyError: "copy error",
  shareTooLong: "too long {limit}",
  shareSourceTooLarge: "source too large {limit}",
  shareLoadFailed: "共有リンクを読み込めませんでした",
  localeHandoffFailed: "引き継げませんでした",
  severityError: "エラー",
  severityWarn: "警告",
  severityInfo: "情報",
  diagnosticsCounts: "エラー {errors} 件 / 警告 {warnings} 件 / 情報 {info} 件",
  diagnosticsGlobal: "全体",
  editorLines: "{count} 行",
  editorAriaLabel: "ソースエディタ",
  previewMetaChecking: "検証中",
  previewMetaKept: "直前のプレビューを保持",
  previewMetaNone: "プレビューなし",
  previewMetaUpdated: "更新済み",
  previewMetaRenderFailed: "描画失敗",
  wasmFallback: "WASM フォールバック",
};

function setupDom() {
  document.body.innerHTML = `
    <div data-playground-root>
      <div data-editor-host></div>
      <p data-status></p>
      <p data-editor-meta></p>
      <p data-preview-meta></p>
      <p data-diagnostics-meta></p>
      <div data-preview>
        <div data-pan-zoom-stage></div>
      </div>
      <div data-diagnostics></div>
      <div data-share-live></div>
      <script type="application/json" id="playground-samples">[{"id":"a","source":"event x"}]</script>
      <script type="application/json" id="playground-i18n">${JSON.stringify(MSGS)}</script>
    </div>
  `;
  return {
    root: mustQuery(document, "[data-playground-root]"),
    status: mustQuery(document, "[data-status]"),
    diagnosticsMeta: mustQuery(document, "[data-diagnostics-meta]"),
    editorMeta: mustQuery(document, "[data-editor-meta]"),
    previewMeta: mustQuery(document, "[data-preview-meta]"),
    shareLive: mustQuery(document, "[data-share-live]"),
  };
}

beforeEach(() => {
  loadTdslWasm.mockReset();
  loadTdslWasm.mockResolvedValue({ status: "ready", api: {} });
  checkTdslSource.mockReset();
  lintTdslSource.mockReset();
  lintTdslSource.mockResolvedValue([]);
  renderTdslSvgWithOptions.mockReset();
  renderTdslHtmlWithOptions.mockReset();
  setTdslWasmMessages.mockReset();
  extractSourceFromLocation.mockReset();
  extractSourceFromLocation.mockResolvedValue({ status: "none" });
  editorDispatch.mockReset();
  createEditor.mockReset();
});

// initPlayground は内容の変更から 420ms 後に runPlayground を実行する。待たずに終わるテストが
// あるため、残ったタイマーを止める。止めないと、jsdom の片付け後に発火して
// 「document is not defined」の unhandled error になり、全テストが通っても失敗する。
const realSetTimeout = window.setTimeout;
const startedTimers = new Set<number>();

beforeEach(() => {
  window.setTimeout = ((...args: Parameters<typeof window.setTimeout>) => {
    const timer = realSetTimeout(...args);
    startedTimers.add(timer);
    return timer;
  }) as typeof window.setTimeout;
});

afterEach(() => {
  for (const timer of startedTimers) window.clearTimeout(timer);
  startedTimers.clear();
  window.setTimeout = realSetTimeout;
  document.body.innerHTML = "";
});

describe("initPlayground runPlayground の状態分岐", () => {
  it("起動時に setTdslWasmMessages へ i18n 化された WASM 文言を注入する", async () => {
    setupDom();
    checkTdslSource.mockResolvedValue([]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    expect(setTdslWasmMessages).toHaveBeenCalledWith({
      fallback: MSGS.wasmFallback,
    });
  });

  it("エディタへ i18n 化された aria-label を渡す", () => {
    setupDom();
    checkTdslSource.mockResolvedValue([]);

    initPlayground();

    expect(createEditor).toHaveBeenCalledWith(
      expect.objectContaining({ ariaLabel: MSGS.editorAriaLabel })
    );
  });

  it("診断なし＆描画成功なら ready 状態になる", async () => {
    const dom = setupDom();
    checkTdslSource.mockResolvedValue([]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.root.getAttribute("data-playground-state")).toBe("ready");
    });
    expect(dom.status.textContent).toBe(MSGS.statusOk);
    expect(dom.diagnosticsMeta.textContent).toBe(
      "エラー 0 件 / 警告 0 件 / 情報 0 件"
    );
    expect(dom.editorMeta.textContent).toBe("1 行");
    expect(dom.previewMeta.textContent).toBe(MSGS.previewMetaUpdated);
    expect(renderTdslSvgWithOptions).toHaveBeenCalledWith("event x", 0, {
      showEventLabels: false,
      locale: "ja",
    });
  });

  it('URL パスが /en/ なら renderTdslSvgWithOptions に locale: "en" を渡す', async () => {
    const dom = setupDom();
    window.history.pushState({}, "", "/en/playground/");
    checkTdslSource.mockResolvedValue([]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.root.getAttribute("data-playground-state")).toBe("ready");
    });
    expect(renderTdslSvgWithOptions).toHaveBeenCalledWith("event x", 0, {
      showEventLabels: false,
      locale: "en",
    });

    window.history.pushState({}, "", "/");
  });

  it("warning のみなら warn 状態になり描画は実行する", async () => {
    const dom = setupDom();
    checkTdslSource.mockResolvedValue([
      { severity: "warning", message: "w", line: 1, col: 1 },
    ]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.root.getAttribute("data-playground-state")).toBe("warn");
    });
    expect(dom.status.textContent).toBe(MSGS.statusWarn);
    expect(renderTdslSvgWithOptions).toHaveBeenCalledOnce();
  });

  it("lint の error は診断に出しつつ、プレビューは描画する", async () => {
    const dom = setupDom();
    checkTdslSource.mockResolvedValue([]);
    lintTdslSource.mockResolvedValue([
      {
        severity: "error",
        message: "label must not be empty",
        line: 3,
        col: 0,
      },
    ]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.root.getAttribute("data-playground-state")).toBe("warn");
    });
    expect(dom.diagnosticsMeta.textContent).toBe(
      "エラー 1 件 / 警告 0 件 / 情報 0 件"
    );
    expect(renderTdslSvgWithOptions).toHaveBeenCalledOnce();
  });

  it("error があれば error 状態になり描画は実行しない", async () => {
    const dom = setupDom();
    checkTdslSource.mockResolvedValue([
      { severity: "error", message: "e", line: 2, col: 3 },
    ]);

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.root.getAttribute("data-playground-state")).toBe("error");
    });
    expect(dom.status.textContent).toBe(MSGS.statusError);
    expect(renderTdslSvgWithOptions).not.toHaveBeenCalled();
    expect(lintTdslSource).not.toHaveBeenCalled();
  });

  it("info-only 診断（error も warning も無い）なら ready 状態になり描画は実行する", async () => {
    const dom = setupDom();
    checkTdslSource.mockResolvedValue([
      { severity: "info", message: "i", line: 1, col: 1 },
    ]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.root.getAttribute("data-playground-state")).toBe("ready");
    });
    expect(dom.status.textContent).toBe(MSGS.statusOk);
    expect(renderTdslSvgWithOptions).toHaveBeenCalledOnce();
  });

  it("描画が throw したら WASM 失敗ステータスの error 状態になる", async () => {
    const dom = setupDom();
    checkTdslSource.mockResolvedValue([]);
    renderTdslSvgWithOptions.mockRejectedValue(new Error("render boom"));

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.status.textContent).toBe(MSGS.statusWasmFailed);
    });
    expect(dom.root.getAttribute("data-playground-state")).toBe("error");
  });

  it("WASM 初期化失敗は再試行ボタンを表示し、押下で初期化をやり直して回復する", async () => {
    const dom = setupDom();
    loadTdslWasm.mockResolvedValueOnce({
      status: "unavailable",
      message: "init failed",
    });
    checkTdslSource.mockResolvedValue([]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.status.textContent).toBe(MSGS.statusWasmFailed);
    });
    expect(checkTdslSource).not.toHaveBeenCalled();
    const retry = mustQuery<HTMLButtonElement>(document, ".preview-retry-btn");

    retry.click();

    await vi.waitFor(() => {
      expect(dom.root.getAttribute("data-playground-state")).toBe("ready");
    });
    expect(loadTdslWasm).toHaveBeenCalledTimes(2);
  });

  it("DSL の構文エラーでは再試行ボタンを出さない", async () => {
    const dom = setupDom();
    checkTdslSource.mockResolvedValue([
      { severity: "error", message: "e", line: 2, col: 3 },
    ]);

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.status.textContent).toBe(MSGS.statusError);
    });
    expect(document.querySelector(".preview-retry-btn")).toBeNull();
  });

  it("壊れた共有URL（status=invalid）はデフォルトサンプルへフォールバックしつつ shareLive に通知する", async () => {
    const dom = setupDom();
    extractSourceFromLocation.mockResolvedValue({ status: "invalid" });
    checkTdslSource.mockResolvedValue([]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    await vi.waitFor(() => {
      expect(dom.shareLive.textContent).toBe(MSGS.shareLoadFailed);
    });
    await vi.waitFor(() => {
      expect(dom.root.getAttribute("data-playground-state")).toBe("ready");
    });
  });

  it("共有URL復元待ちにサンプルを選択したら、遅れて完了した復元結果は適用されない", async () => {
    setupDom();
    document.body.insertAdjacentHTML(
      "beforeend",
      '<select data-sample-select><option value="a">a</option><option value="b">b</option></select>'
    );
    mustQuery(document, "#playground-samples").textContent = JSON.stringify([
      { id: "a", source: "event x" },
      { id: "b", source: "event b" },
    ]);
    let resolveRestore: (value: unknown) => void = () => {};
    extractSourceFromLocation.mockReturnValue(
      new Promise((resolve) => {
        resolveRestore = resolve;
      })
    );
    checkTdslSource.mockResolvedValue([]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    initPlayground();

    const select = mustQuery<HTMLSelectElement>(
      document,
      "[data-sample-select]"
    );
    select.value = "b";
    select.dispatchEvent(new Event("change"));
    expect(editorDispatch).toHaveBeenCalledTimes(1);

    resolveRestore({ status: "ok", source: "stale shared A" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(editorDispatch).toHaveBeenCalledTimes(1);
    expect(select.value).toBe("b");
  });
});

describe("initPlayground 言語切り替え時の編集内容の引き継ぎ (#879)", () => {
  const switchLocale = (targetPath: string) => {
    const event = new CustomEvent(LOCALE_SWITCH_EVENT, {
      cancelable: true,
      detail: { targetPath },
    });
    window.dispatchEvent(event);
    return event;
  };

  beforeEach(() => {
    sessionStorage.clear();
    checkTdslSource.mockResolvedValue([]);
    renderTdslSvgWithOptions.mockResolvedValue(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.pushState({}, "", "/");
  });

  it("切り替え時に現在のエディタ内容を遷移先パス宛てに保存する", () => {
    setupDom();
    initPlayground();

    const event = switchLocale("/en/playground/");

    expect(event.defaultPrevented).toBe(false);
    expect(
      JSON.parse(sessionStorage.getItem(LOCALE_HANDOFF_KEY) ?? "null")
    ).toEqual({ path: "/en/playground/", source: "event x" });
  });

  it("遷移先では引き継いだソースを URL の共有ソースより優先して一度だけ復元する", async () => {
    setupDom();
    window.history.pushState({}, "", "/en/playground/?src=abc");
    sessionStorage.setItem(
      LOCALE_HANDOFF_KEY,
      JSON.stringify({ path: "/en/playground/", source: "edited" })
    );

    initPlayground();

    expect(editorDispatch).toHaveBeenCalledWith({
      changes: { from: 0, to: 7, insert: "edited" },
    });
    expect(sessionStorage.getItem(LOCALE_HANDOFF_KEY)).toBeNull();
    await Promise.resolve();
    expect(extractSourceFromLocation).not.toHaveBeenCalled();
  });

  it("別パス宛ての引き継ぎは使わずに破棄し、URL から復元する", async () => {
    setupDom();
    window.history.pushState({}, "", "/playground/");
    sessionStorage.setItem(
      LOCALE_HANDOFF_KEY,
      JSON.stringify({ path: "/en/playground/", source: "edited" })
    );

    initPlayground();

    expect(sessionStorage.getItem(LOCALE_HANDOFF_KEY)).toBeNull();
    await vi.waitFor(() => {
      expect(extractSourceFromLocation).toHaveBeenCalled();
    });
    expect(editorDispatch).not.toHaveBeenCalled();
  });

  it("保存できないときは1回目だけ遷移を止めて通知し、2回目は切り替えを許す", async () => {
    const dom = setupDom();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    initPlayground();

    expect(switchLocale("/en/playground/").defaultPrevented).toBe(true);
    await vi.waitFor(() => {
      expect(dom.shareLive.textContent).toBe(MSGS.localeHandoffFailed);
    });
    expect(switchLocale("/en/playground/").defaultPrevented).toBe(false);
  });
});

describe("buildDiagnosticsFragment", () => {
  const msgs = {
    diagnosticsEmpty: "問題なし",
    diagnosticsCounts: MSGS.diagnosticsCounts,
    diagnosticsGlobal: MSGS.diagnosticsGlobal,
    severityError: "エラー",
    severityWarn: "警告",
    severityInfo: "情報",
  };

  it("items が空のとき diagnostics-empty な p を返し metaText は 0/0/0", () => {
    const { metaText, node } = buildDiagnosticsFragment([], msgs);
    expect(metaText).toBe("エラー 0 件 / 警告 0 件 / 情報 0 件");
    const p = node as HTMLParagraphElement;
    expect(p.tagName).toBe("P");
    expect(p.className).toBe("diagnostics-empty");
    expect(p.textContent).toBe(msgs.diagnosticsEmpty);
  });

  it("error と warning が混在するとき ol で返し metaText に正しい件数が入る", () => {
    const items = [
      { severity: "error" as const, message: "e1", line: 1, col: 1 },
      { severity: "warning" as const, message: "w1", line: 2, col: 2 },
      { severity: "error" as const, message: "e2", line: 3, col: 3 },
    ];
    const { metaText, node } = buildDiagnosticsFragment(items, msgs);
    expect(metaText).toBe("エラー 2 件 / 警告 1 件 / 情報 0 件");
    const ol = node as HTMLOListElement;
    expect(ol.tagName).toBe("OL");
    expect(ol.children).toHaveLength(3);
  });

  it("line が 0 のとき location テキストは辞書の全体診断ラベルになる", () => {
    const items = [
      { severity: "error" as const, message: "global err", line: 0, col: 0 },
    ];
    const { node } = buildDiagnosticsFragment(items, msgs);
    const ol = node as HTMLOListElement;
    const strong = ol.querySelector("strong");
    expect(strong?.textContent).toBe("全体");
  });

  it("英語辞書を渡すと英語の件数・全体診断ラベルになる", () => {
    const enMsgs = {
      ...msgs,
      diagnosticsCounts: "{errors} errors / {warnings} warnings / {info} info",
      diagnosticsGlobal: "global",
    };
    const items = [
      { severity: "error" as const, message: "e", line: 0, col: 0 },
    ];
    const { metaText, node } = buildDiagnosticsFragment(items, enMsgs);
    expect(metaText).toBe("1 errors / 0 warnings / 0 info");
    expect(
      (node as HTMLOListElement).querySelector("strong")?.textContent
    ).toBe("global");
  });
});

describe("createRunLoop", () => {
  it("queueRun を呼ぶと debounceMs 後に run が実行される", async () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const { queueRun } = createRunLoop({ debounceMs: 100, run });

    queueRun();
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledOnce();

    vi.useRealTimers();
  });

  it("連続して queueRun を呼ぶと最後の 1 回だけ run が実行される", async () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const { queueRun } = createRunLoop({ debounceMs: 100, run });

    queueRun();
    queueRun();
    queueRun();
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledOnce();

    vi.useRealTimers();
  });
});

describe("wireDownloads", () => {
  it("tdslBtn クリックで getSource の内容が downloadText に渡される", () => {
    const tdslBtn = document.createElement("button");
    const svgBtn = document.createElement("button");
    const htmlBtn = document.createElement("button");
    const getSource = vi.fn().mockReturnValue("source content");
    const getLastSvg = vi.fn().mockReturnValue("");
    const getLastSource = vi.fn().mockReturnValue("");

    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(window, "URL", {
      value: { createObjectURL, revokeObjectURL },
      writable: true,
    });

    wireDownloads({
      tdslBtn,
      svgBtn,
      htmlBtn,
      liveRegion: null,
      msgs: { htmlDownloadError: "html download error" },
      getSource,
      getLastSvg,
      getLastSource,
      getLastRenderOptions: vi.fn().mockReturnValue({}),
    });
    tdslBtn.click();

    expect(getSource).toHaveBeenCalled();
    expect(createObjectURL).toHaveBeenCalled();
  });

  it("svgBtn クリックで getLastSvg が空のとき downloadText は呼ばれない", () => {
    const tdslBtn = document.createElement("button");
    const svgBtn = document.createElement("button");
    const htmlBtn = document.createElement("button");
    const getSource = vi.fn().mockReturnValue("");
    const getLastSvg = vi.fn().mockReturnValue("");
    const getLastSource = vi.fn().mockReturnValue("");

    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(window, "URL", {
      value: { createObjectURL, revokeObjectURL },
      writable: true,
    });

    wireDownloads({
      tdslBtn,
      svgBtn,
      htmlBtn,
      liveRegion: null,
      msgs: { htmlDownloadError: "html download error" },
      getSource,
      getLastSvg,
      getLastSource,
      getLastRenderOptions: vi.fn().mockReturnValue({}),
    });
    svgBtn.click();

    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("htmlBtn クリックで renderTdslHtml が失敗すると liveRegion にエラーメッセージを通知する", async () => {
    const tdslBtn = document.createElement("button");
    const svgBtn = document.createElement("button");
    const htmlBtn = document.createElement("button");
    const liveRegion = document.createElement("div");
    const getSource = vi.fn().mockReturnValue("");
    const getLastSvg = vi.fn().mockReturnValue("");
    const getLastSource = vi.fn().mockReturnValue("source content");

    renderTdslHtmlWithOptions.mockRejectedValueOnce(
      new Error("wasm not loaded")
    );

    wireDownloads({
      tdslBtn,
      svgBtn,
      htmlBtn,
      liveRegion,
      msgs: { htmlDownloadError: "html download error" },
      getSource,
      getLastSvg,
      getLastSource,
      getLastRenderOptions: vi.fn().mockReturnValue({}),
    });
    htmlBtn.click();

    await vi.waitFor(() => {
      expect(liveRegion.textContent).toBe("html download error");
    });
  });

  it("htmlBtn クリックで getLastRenderOptions の値が renderTdslHtmlWithOptions に渡される", async () => {
    const tdslBtn = document.createElement("button");
    const svgBtn = document.createElement("button");
    const htmlBtn = document.createElement("button");
    const getSource = vi.fn().mockReturnValue("");
    const getLastSvg = vi.fn().mockReturnValue("");
    const getLastSource = vi.fn().mockReturnValue("source content");
    const getLastRenderOptions = vi
      .fn()
      .mockReturnValue({ showEventLabels: true, locale: "ja" });

    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(window, "URL", {
      value: { createObjectURL, revokeObjectURL },
      writable: true,
    });

    renderTdslHtmlWithOptions.mockResolvedValueOnce("<html></html>");

    wireDownloads({
      tdslBtn,
      svgBtn,
      htmlBtn,
      liveRegion: null,
      msgs: { htmlDownloadError: "html download error" },
      getSource,
      getLastSvg,
      getLastSource,
      getLastRenderOptions,
    });
    htmlBtn.click();

    await vi.waitFor(() => {
      expect(renderTdslHtmlWithOptions).toHaveBeenCalledWith("source content", {
        showEventLabels: true,
        locale: "ja",
      });
    });
  });

  it("htmlBtn クリックで HTML 内の SVG が getLastSvg（表示倍率反映済み）に差し替わる", async () => {
    const tdslBtn = document.createElement("button");
    const svgBtn = document.createElement("button");
    const htmlBtn = document.createElement("button");
    const previewSvg = '<svg width="188"><g>preview</g></svg>';

    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(window, "URL", {
      value: { createObjectURL, revokeObjectURL },
      writable: true,
    });

    renderTdslHtmlWithOptions.mockResolvedValueOnce(
      '<html><body><svg width="740"><g>auto</g></svg><p>after</p></body></html>'
    );

    wireDownloads({
      tdslBtn,
      svgBtn,
      htmlBtn,
      liveRegion: null,
      msgs: { htmlDownloadError: "html download error" },
      getSource: vi.fn().mockReturnValue(""),
      getLastSvg: vi.fn().mockReturnValue(previewSvg),
      getLastSource: vi.fn().mockReturnValue("source content"),
      getLastRenderOptions: vi.fn().mockReturnValue({}),
    });
    htmlBtn.click();

    await vi.waitFor(() => {
      expect(createObjectURL).toHaveBeenCalled();
    });
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(await blob.text()).toBe(
      `<html><body>${previewSvg}<p>after</p></body></html>`
    );
  });

  it("htmlBtn のレンダリング待機中に getLastSvg の戻り値が変わってもクリック時点の SVG を使う", async () => {
    const htmlBtn = document.createElement("button");
    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    Object.defineProperty(window, "URL", {
      value: { createObjectURL, revokeObjectURL: vi.fn() },
      writable: true,
    });

    let resolveHtml: (html: string) => void = () => {};
    renderTdslHtmlWithOptions.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveHtml = resolve;
      })
    );
    const getLastSvg = vi.fn().mockReturnValue("<svg>A</svg>");

    wireDownloads({
      tdslBtn: null,
      svgBtn: null,
      htmlBtn,
      liveRegion: null,
      msgs: { htmlDownloadError: "html download error" },
      getSource: vi.fn().mockReturnValue(""),
      getLastSvg,
      getLastSource: vi.fn().mockReturnValue("source A"),
      getLastRenderOptions: vi.fn().mockReturnValue({}),
    });
    htmlBtn.click();
    getLastSvg.mockReturnValue("<svg>B</svg>");
    resolveHtml("<html><svg>A</svg><table>A</table></html>");

    await vi.waitFor(() => {
      expect(createObjectURL).toHaveBeenCalled();
    });
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(await blob.text()).toBe("<html><svg>A</svg><table>A</table></html>");
  });
});

describe("wireShare", () => {
  it("copyLinkButton クリックで buildShareUrl が呼ばれる", async () => {
    const { buildShareUrl: mockBuildShareUrl } = await import(
      "./playground-share"
    );
    const bsu = mockBuildShareUrl as ReturnType<typeof vi.fn>;
    bsu.mockResolvedValue({ ok: true, url: "https://example.com/share" });

    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      writable: true,
    });

    const copyLinkButton = document.createElement("button");
    const shareLive = document.createElement("div");
    const msgs = {
      shareTooLong: "too long {limit}",
      shareSourceTooLarge: "source too large {limit}",
      shareCopySuccess: "copied",
      shareCopyError: "copy error",
    };
    const getSource = vi.fn().mockReturnValue("source");

    wireShare({ copyLinkButton, shareLive, msgs, getSource });
    copyLinkButton.click();

    await vi.waitFor(() => {
      expect(bsu).toHaveBeenCalled();
    });
  });

  it("buildShareUrl が source_too_large を返すと shareSourceTooLarge を告知する", async () => {
    const { buildShareUrl: mockBuildShareUrl } = await import(
      "./playground-share"
    );
    const bsu = mockBuildShareUrl as ReturnType<typeof vi.fn>;
    bsu.mockResolvedValue({
      ok: false,
      reason: "source_too_large",
      length: 1_000_001,
    });

    const copyLinkButton = document.createElement("button");
    const shareLive = document.createElement("div");
    const msgs = {
      shareTooLong: "too long {limit}",
      shareSourceTooLarge: "source too large {limit}",
      shareCopySuccess: "copied",
      shareCopyError: "copy error",
    };
    const getSource = vi.fn().mockReturnValue("source");

    wireShare({ copyLinkButton, shareLive, msgs, getSource });
    copyLinkButton.click();

    await vi.waitFor(() => {
      expect(shareLive.textContent).toBe("source too large 1000000");
    });
  });
});

describe("wireFileOpen", () => {
  const msgs = { fileOpenError: "file open error" };

  it("openFileButton クリックで openFileInput の click が呼ばれる", () => {
    const openFileButton = document.createElement("button");
    const openFileInput = document.createElement("input");
    openFileInput.type = "file";
    const inputClick = vi.spyOn(openFileInput, "click");
    const onApplySource = vi.fn();

    wireFileOpen({
      openFileButton,
      openFileInput,
      sampleSelect: null,
      liveRegion: null,
      msgs,
      onApplySource,
    });
    openFileButton.click();

    expect(inputClick).toHaveBeenCalled();
  });

  it("読込に成功すると onApplySource にファイル内容が渡される", async () => {
    const openFileInput = document.createElement("input");
    openFileInput.type = "file";
    const liveRegion = document.createElement("div");
    const onApplySource = vi.fn();
    const file = new File(["event x"], "sample.tdsl", {
      type: "text/plain",
    });
    Object.defineProperty(openFileInput, "files", { value: [file] });

    wireFileOpen({
      openFileButton: null,
      openFileInput,
      sampleSelect: null,
      liveRegion,
      msgs,
      onApplySource,
    });
    openFileInput.dispatchEvent(new Event("change"));

    await vi.waitFor(() => {
      expect(onApplySource).toHaveBeenCalledWith("event x");
    });
    expect(liveRegion.textContent).toBe("");
  });

  it("FileReader が失敗すると liveRegion に通知し、onApplySource は呼ばれない", async () => {
    const openFileInput = document.createElement("input");
    openFileInput.type = "file";
    const liveRegion = document.createElement("div");
    const onApplySource = vi.fn();
    const file = new File(["unreadable"], "broken.tdsl", {
      type: "text/plain",
    });
    Object.defineProperty(openFileInput, "files", { value: [file] });

    const readAsText = vi
      .spyOn(FileReader.prototype, "readAsText")
      .mockImplementation(function (this: FileReader) {
        this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>);
      });

    wireFileOpen({
      openFileButton: null,
      openFileInput,
      sampleSelect: null,
      liveRegion,
      msgs,
      onApplySource,
    });
    openFileInput.dispatchEvent(new Event("change"));

    await vi.waitFor(() => {
      expect(liveRegion.textContent).toBe("file open error");
    });
    expect(onApplySource).not.toHaveBeenCalled();

    readAsText.mockRestore();
  });

  it("A→B と選択し B→A の順に読込が完了しても、最後に選んだ B の内容が適用される", () => {
    const openFileInput = document.createElement("input");
    openFileInput.type = "file";
    const onApplySource = vi.fn();
    const fileA = new File(["A source"], "A.tdsl", { type: "text/plain" });
    const fileB = new File(["B source"], "B.tdsl", { type: "text/plain" });
    let current = fileA;
    Object.defineProperty(openFileInput, "files", {
      get: () => [current],
    });

    const readers: FileReader[] = [];
    const readAsText = vi
      .spyOn(FileReader.prototype, "readAsText")
      .mockImplementation(function (this: FileReader) {
        readers.push(this);
      });

    wireFileOpen({
      openFileButton: null,
      openFileInput,
      sampleSelect: null,
      liveRegion: null,
      msgs,
      onApplySource,
    });
    openFileInput.dispatchEvent(new Event("change"));
    current = fileB;
    openFileInput.dispatchEvent(new Event("change"));

    const [readerA, readerB] = readers;
    const complete = (reader: FileReader, text: string) => {
      Object.defineProperty(reader, "result", { value: text });
      reader.onload?.(new ProgressEvent("load") as ProgressEvent<FileReader>);
    };
    complete(readerB, "B source");
    complete(readerA, "A source");

    expect(onApplySource).toHaveBeenCalledTimes(1);
    expect(onApplySource).toHaveBeenCalledWith("B source");

    readAsText.mockRestore();
  });

  it("ファイル読込待ちにサンプルを選択したら、遅れて完了した読込は適用も通知もされない", () => {
    const openFileInput = document.createElement("input");
    openFileInput.type = "file";
    const sampleSelect = document.createElement("select");
    const liveRegion = document.createElement("div");
    const onApplySource = vi.fn();
    const file = new File(["A source"], "A.tdsl", { type: "text/plain" });
    Object.defineProperty(openFileInput, "files", { value: [file] });

    const readers: FileReader[] = [];
    const readAsText = vi
      .spyOn(FileReader.prototype, "readAsText")
      .mockImplementation(function (this: FileReader) {
        readers.push(this);
      });

    wireFileOpen({
      openFileButton: null,
      openFileInput,
      sampleSelect,
      liveRegion,
      msgs,
      onApplySource,
    });
    openFileInput.dispatchEvent(new Event("change"));
    sampleSelect.dispatchEvent(new Event("change"));

    Object.defineProperty(readers[0], "result", { value: "A source" });
    readers[0].onload?.(new ProgressEvent("load") as ProgressEvent<FileReader>);
    readers[0].onerror?.(
      new ProgressEvent("error") as ProgressEvent<FileReader>
    );

    expect(onApplySource).not.toHaveBeenCalled();
    expect(liveRegion.textContent).toBe("");

    readAsText.mockRestore();
  });

  it("ファイル読込待ちに cancelPendingLoad が呼ばれたら、遅れて完了した読込は適用も通知もされない", () => {
    const openFileInput = document.createElement("input");
    openFileInput.type = "file";
    const liveRegion = document.createElement("div");
    const onApplySource = vi.fn();
    const file = new File(["A source"], "A.tdsl", { type: "text/plain" });
    Object.defineProperty(openFileInput, "files", { value: [file] });

    const readers: FileReader[] = [];
    const readAsText = vi
      .spyOn(FileReader.prototype, "readAsText")
      .mockImplementation(function (this: FileReader) {
        readers.push(this);
      });

    const { cancelPendingLoad } = wireFileOpen({
      openFileButton: null,
      openFileInput,
      sampleSelect: null,
      liveRegion,
      msgs,
      onApplySource,
    });
    openFileInput.dispatchEvent(new Event("change"));
    cancelPendingLoad();

    Object.defineProperty(readers[0], "result", { value: "A source" });
    readers[0].onload?.(new ProgressEvent("load") as ProgressEvent<FileReader>);
    readers[0].onerror?.(
      new ProgressEvent("error") as ProgressEvent<FileReader>
    );

    expect(onApplySource).not.toHaveBeenCalled();
    expect(liveRegion.textContent).toBe("");

    readAsText.mockRestore();
  });

  it("cancelPendingLoad の後に新しく選択したファイルは適用される", () => {
    const openFileInput = document.createElement("input");
    openFileInput.type = "file";
    const onApplySource = vi.fn();
    const file = new File(["B source"], "B.tdsl", { type: "text/plain" });
    Object.defineProperty(openFileInput, "files", { value: [file] });

    const readers: FileReader[] = [];
    const readAsText = vi
      .spyOn(FileReader.prototype, "readAsText")
      .mockImplementation(function (this: FileReader) {
        readers.push(this);
      });

    const { cancelPendingLoad } = wireFileOpen({
      openFileButton: null,
      openFileInput,
      sampleSelect: null,
      liveRegion: null,
      msgs,
      onApplySource,
    });
    cancelPendingLoad();
    openFileInput.dispatchEvent(new Event("change"));

    Object.defineProperty(readers[0], "result", { value: "B source" });
    readers[0].onload?.(new ProgressEvent("load") as ProgressEvent<FileReader>);

    expect(onApplySource).toHaveBeenCalledWith("B source");

    readAsText.mockRestore();
  });

  it("旧選択の読込失敗は最新の選択が進行中なら通知しない", () => {
    const openFileInput = document.createElement("input");
    openFileInput.type = "file";
    const liveRegion = document.createElement("div");
    const file = new File(["x"], "A.tdsl", { type: "text/plain" });
    Object.defineProperty(openFileInput, "files", { value: [file] });

    const readers: FileReader[] = [];
    const readAsText = vi
      .spyOn(FileReader.prototype, "readAsText")
      .mockImplementation(function (this: FileReader) {
        readers.push(this);
      });

    wireFileOpen({
      openFileButton: null,
      openFileInput,
      sampleSelect: null,
      liveRegion,
      msgs,
      onApplySource: vi.fn(),
    });
    openFileInput.dispatchEvent(new Event("change"));
    openFileInput.dispatchEvent(new Event("change"));

    readers[0].onerror?.(
      new ProgressEvent("error") as ProgressEvent<FileReader>
    );

    expect(liveRegion.textContent).toBe("");

    readAsText.mockRestore();
  });
});

describe("wireTooltip", () => {
  it("preview が null でもエラーにならない", () => {
    expect(() => wireTooltip({ preview: null, tooltipEl: null })).not.toThrow();
  });

  it("pointerleave で tooltipEl の data-visible が削除される", () => {
    vi.useFakeTimers();
    const preview = document.createElement("div");
    const tooltipEl = document.createElement("div");
    tooltipEl.setAttribute("data-visible", "true");
    tooltipEl.setAttribute("aria-hidden", "false");

    wireTooltip({ preview, tooltipEl });
    preview.dispatchEvent(new PointerEvent("pointerleave"));
    vi.runAllTimers();

    expect(tooltipEl.hasAttribute("data-visible")).toBe(false);
    expect(tooltipEl.getAttribute("aria-hidden")).toBe("true");
    vi.useRealTimers();
  });

  it("反転配置後も左右上下が画面内（余白 14px）に収まる", () => {
    const preview = document.createElement("div");
    const target = document.createElement("span");
    target.setAttribute("data-tdsl-tooltip", "Long event detail");
    preview.appendChild(target);
    const tooltipEl = document.createElement("div");
    Object.defineProperty(tooltipEl, "offsetWidth", { value: 320 });
    Object.defineProperty(tooltipEl, "offsetHeight", { value: 80 });
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(375);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    wireTooltip({ preview, tooltipEl });

    target.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: 100,
        clientY: 200,
      })
    );

    expect(tooltipEl.style.left).toBe("14px");
    target.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: 100,
        clientY: 790,
      })
    );
    expect(tooltipEl.style.top).toBe("696px");
    vi.restoreAllMocks();
  });

  describe("表示内容へのホバー移動 (WCAG 1.4.13 Hoverable)", () => {
    const setup = () => {
      const preview = document.createElement("div");
      const target = document.createElement("span");
      target.setAttribute("data-tdsl-tooltip", "Details");
      preview.appendChild(target);
      const tooltipEl = document.createElement("div");
      document.body.append(preview, tooltipEl);
      wireTooltip({ preview, tooltipEl });
      target.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: 10,
          clientY: 10,
        })
      );
      return { preview, target, tooltipEl };
    };

    afterEach(() => {
      vi.useRealTimers();
      document.body.replaceChildren();
    });

    it("relatedTarget が tooltipEl の pointerleave では閉じない", () => {
      const { preview, tooltipEl } = setup();
      expect(tooltipEl.getAttribute("data-visible")).toBe("true");

      preview.dispatchEvent(
        new PointerEvent("pointerleave", { relatedTarget: tooltipEl })
      );

      expect(tooltipEl.getAttribute("data-visible")).toBe("true");
    });

    it("relatedTarget が領域外の pointerleave では猶予後に閉じる", () => {
      vi.useFakeTimers();
      const { preview, tooltipEl } = setup();

      preview.dispatchEvent(
        new PointerEvent("pointerleave", { relatedTarget: document.body })
      );
      expect(tooltipEl.getAttribute("data-visible")).toBe("true");
      vi.runAllTimers();

      expect(tooltipEl.hasAttribute("data-visible")).toBe(false);
    });

    it("境界の隙間へ出ても猶予内に tooltipEl へ入れば維持される", () => {
      vi.useFakeTimers();
      const { preview, tooltipEl } = setup();

      preview.dispatchEvent(
        new PointerEvent("pointerleave", { relatedTarget: document.body })
      );
      tooltipEl.dispatchEvent(new PointerEvent("pointerenter"));
      vi.runAllTimers();

      expect(tooltipEl.getAttribute("data-visible")).toBe("true");
    });

    it("起点外の pointermove 後も猶予内に tooltipEl へ入れば維持される", () => {
      vi.useFakeTimers();
      const { preview, tooltipEl } = setup();

      preview.dispatchEvent(new PointerEvent("pointermove"));
      tooltipEl.dispatchEvent(new PointerEvent("pointerenter"));
      vi.runAllTimers();

      expect(tooltipEl.getAttribute("data-visible")).toBe("true");
    });

    it("起点外の pointermove で猶予後に閉じる", () => {
      vi.useFakeTimers();
      const { preview, tooltipEl } = setup();

      preview.dispatchEvent(new PointerEvent("pointermove"));
      expect(tooltipEl.getAttribute("data-visible")).toBe("true");
      vi.runAllTimers();

      expect(tooltipEl.hasAttribute("data-visible")).toBe(false);
    });

    it("tooltipEl の pointerleave で領域外へ出ると閉じる", () => {
      const { tooltipEl } = setup();

      tooltipEl.dispatchEvent(
        new PointerEvent("pointerleave", { relatedTarget: document.body })
      );

      expect(tooltipEl.hasAttribute("data-visible")).toBe(false);
    });
  });

  it("hide() で表示中の tooltipEl が閉じ、保留中の非表示タイマーも破棄される", () => {
    vi.useFakeTimers();
    const preview = document.createElement("div");
    const target = document.createElement("span");
    target.setAttribute("data-tdsl-tooltip", "OLD");
    preview.appendChild(target);
    const tooltipEl = document.createElement("div");
    document.body.append(preview, tooltipEl);

    const { hide } = wireTooltip({ preview, tooltipEl });
    target.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: 10,
        clientY: 10,
      })
    );
    expect(tooltipEl.getAttribute("data-visible")).toBe("true");

    hide();

    expect(tooltipEl.hasAttribute("data-visible")).toBe(false);
    expect(tooltipEl.getAttribute("aria-hidden")).toBe("true");
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("Escape キーで tooltipEl の data-visible が削除される", () => {
    const preview = document.createElement("div");
    const tooltipEl = document.createElement("div");
    tooltipEl.setAttribute("data-visible", "true");
    tooltipEl.setAttribute("aria-hidden", "false");

    wireTooltip({ preview, tooltipEl });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(tooltipEl.hasAttribute("data-visible")).toBe(false);
    expect(tooltipEl.getAttribute("aria-hidden")).toBe("true");
  });

  it("Escape 以外のキーでは tooltipEl を閉じない", () => {
    const preview = document.createElement("div");
    const tooltipEl = document.createElement("div");
    tooltipEl.setAttribute("data-visible", "true");
    tooltipEl.setAttribute("aria-hidden", "false");

    wireTooltip({ preview, tooltipEl });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));

    expect(tooltipEl.getAttribute("data-visible")).toBe("true");
  });
});

describe("wireScale", () => {
  it("scaleSelect の change で onRun が呼ばれる", () => {
    const scaleSelect = document.createElement("select");
    const onRun = vi.fn();

    wireScale({ scaleSelect, onRun });
    scaleSelect.dispatchEvent(new Event("change"));

    expect(onRun).toHaveBeenCalledOnce();
  });

  it("scaleSelect が null でもエラーにならない", () => {
    const onRun = vi.fn();
    expect(() => wireScale({ scaleSelect: null, onRun })).not.toThrow();
  });
});

describe("wireShowEventLabels", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("初回は localStorage に保存値がなければ false にする", () => {
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    const onRun = vi.fn();

    const { getShowEventLabels } = wireShowEventLabels({ toggle, onRun });

    expect(toggle.checked).toBe(false);
    expect(getShowEventLabels()).toBe(false);
  });

  it("localStorage に true が保存されていれば初期値を checked にする", () => {
    window.localStorage.setItem("tdsl-playground-show-event-labels", "true");
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    const onRun = vi.fn();

    const { getShowEventLabels } = wireShowEventLabels({ toggle, onRun });

    expect(toggle.checked).toBe(true);
    expect(getShowEventLabels()).toBe(true);
  });

  it("change で onRun を呼び、選択を localStorage に永続化する", () => {
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    const onRun = vi.fn();

    const { getShowEventLabels } = wireShowEventLabels({ toggle, onRun });
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change"));

    expect(onRun).toHaveBeenCalledOnce();
    expect(getShowEventLabels()).toBe(true);
    expect(
      window.localStorage.getItem("tdsl-playground-show-event-labels")
    ).toBe("true");
  });

  it("toggle が null でもエラーにならず false を返す", () => {
    const onRun = vi.fn();
    const { getShowEventLabels } = wireShowEventLabels({ toggle: null, onRun });
    expect(getShowEventLabels()).toBe(false);
  });
});
