import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/**
 * bundle-size.mjs の検査漏れ防止（#786）。
 * 一時ディレクトリに dist fixture を作り、実スクリプトを子プロセスで実行して
 * 終了コードと出力を検証する。
 */

const SCRIPT_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "bundle-size.mjs"
);

const tmpDirs = [];

function makeDist(files, wasmSize = 100) {
  const root = mkdtempSync(join(tmpdir(), "bundle-size-"));
  tmpDirs.push(root);
  mkdirSync(join(root, "wasm"), { recursive: true });
  writeFileSync(
    join(root, "wasm", "tdsl_wasm_bg.wasm"),
    Buffer.alloc(wasmSize)
  );
  mkdirSync(join(root, "_astro"), { recursive: true });
  for (const [rel, size] of Object.entries(files)) {
    const path = join(root, "_astro", rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.alloc(size));
  }
  return root;
}

// CI 上の GITHUB_ACTIONS を引き継がないよう、既定では空にする。
function run(distDir, { githubActions = "" } = {}) {
  return spawnSync(process.execPath, [SCRIPT_PATH], {
    env: {
      ...process.env,
      GITHUB_ACTIONS: githubActions,
      BUNDLE_SIZE_DIST_DIR: distDir,
    },
    encoding: "utf-8",
  });
}

/** 出力から GitHub Actions の warning 注釈の行だけを取り出す。 */
function annotations(stdout) {
  return stdout.split("\n").filter((line) => line.startsWith("::warning "));
}

/** 合計 total bytes を count 個のファイルに分ける（単体上限を超えないように）。 */
function split(total, count, ext) {
  const base = Math.floor(total / count);
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `part${i}.${ext}`,
      i === 0 ? total - base * (count - 1) : base,
    ])
  );
}

const SMALL_JS = { "a.js": 1000 };
const SMALL_CSS = { "style.css": 100 };

const LABELS = ["WASM", "Total JS", "Max JS file", "Total CSS", "Max CSS file"];

/** 出力から指標ごとの判定（PASS / WARN / FAIL）を取り出す。 */
function verdicts(stdout) {
  return Object.fromEntries(
    LABELS.map((label) => [
      label,
      stdout.match(new RegExp(`^ {2}(PASS|WARN|FAIL) {2}${label}`, "m"))?.[1],
    ])
  );
}

// 閾値は実装から import せず、ここに書いて独立に固定する。
// build は target の指標だけが閾値に達する fixture を作る。
const METRICS = [
  {
    target: "WASM",
    warn: 810_000,
    fail: 860_000,
    build: (size) => makeDist({ ...SMALL_JS, ...SMALL_CSS }, size),
  },
  {
    target: "Total JS",
    warn: 550_000,
    fail: 650_000,
    build: (size) => makeDist({ ...split(size, 2, "js"), ...SMALL_CSS }),
  },
  {
    target: "Max JS file",
    warn: 370_000,
    fail: 420_000,
    build: (size) => makeDist({ "big.js": size, ...SMALL_CSS }),
  },
  {
    target: "Total CSS",
    warn: 180_000,
    fail: 220_000,
    build: (size) => makeDist({ ...SMALL_JS, ...split(size, 4, "css") }),
  },
  {
    target: "Max CSS file",
    warn: 70_000,
    fail: 90_000,
    build: (size) => makeDist({ ...SMALL_JS, "big.css": size }),
  },
];

const BOUNDARIES = METRICS.flatMap(({ target, warn, fail, build }) =>
  [
    { size: warn - 1, verdict: "PASS", status: 0, summary: "within budget" },
    { size: warn, verdict: "WARN", status: 0, summary: "WARNED" },
    { size: fail - 1, verdict: "WARN", status: 0, summary: "WARNED" },
    { size: fail, verdict: "FAIL", status: 1, summary: "FAILED" },
  ].map((boundary) => ({ target, build, ...boundary }))
);

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("bundle-size.mjs", () => {
  it("直下の JS/CSS が予算内なら成功する", () => {
    const result = run(makeDist({ "a.js": 1000, "style.css": 100 }));

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("all metrics within budget");
  });

  it("JS/CSS が 0 件なら失敗する", () => {
    const result = run(makeDist({}));

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("No JS files found");
  });

  it("CSS だけ 0 件でも失敗する", () => {
    const result = run(makeDist({ "a.js": 1000 }));

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("No CSS files found");
  });

  it("サブディレクトリ内の閾値超過 JS を検出する", () => {
    const result = run(
      makeDist({ "chunks/large.js": 900_000, "style.css": 100 })
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("FAIL");
    expect(result.stdout).toContain("chunks/large.js");
  });

  it.each(BOUNDARIES)(
    "$target が $size bytes なら $verdict（他の指標は PASS）",
    ({ target, build, size, verdict, status, summary }) => {
      const result = run(build(size));

      expect(verdicts(result.stdout)).toEqual({
        ...Object.fromEntries(LABELS.map((label) => [label, "PASS"])),
        [target]: verdict,
      });
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(summary);
    }
  );

  it.each(BOUNDARIES)(
    "GitHub Actions では $target が $size bytes（$verdict）のとき warn なら注釈を出す",
    ({ target, build, size, verdict, status }) => {
      const result = run(build(size), { githubActions: "true" });

      expect(annotations(result.stdout)).toEqual(
        verdict === "WARN"
          ? [expect.stringContaining(`::warning title=bundle-size::${target}`)]
          : []
      );
      expect(result.status).toBe(status);
    }
  );

  it("GitHub Actions 以外では warn でも注釈を出さない", () => {
    const result = run(makeDist({ ...SMALL_JS, ...SMALL_CSS }, 810_000));

    expect(result.stdout).toContain("WARN");
    expect(annotations(result.stdout)).toEqual([]);
  });
});
