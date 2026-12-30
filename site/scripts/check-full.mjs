// `pnpm check:full` — the local mirror of the site-build CI workflow's
// `RUN_FULL == 'true'` path. Not called from CI itself: CI keeps its own
// named steps (see .github/workflows/site-build.yml) so failures stay
// individually diagnosable and artifacts stay per-step. This script exists
// so a contributor can run the same gates locally with one command and a
// guaranteed-clean preview server lifecycle (started, health-polled, and
// always torn down — success, failure, or Ctrl-C).
//
// Requires Chromium for Playwright: `pnpm exec playwright install chromium`.

import { spawn } from "node:child_process";

const PORT = process.env.PORT ? Number(process.env.PORT) : 4321;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const READY_TIMEOUT_MS = 30_000;
const READY_POLL_INTERVAL_MS = 500;

const STEPS = [
  {
    name: "pnpm check (lint / format / unit / build / bundle-size)",
    cmd: ["pnpm", ["check"]],
  },
  {
    name: "smoke:seo",
    cmd: ["pnpm", ["smoke:seo"]],
    env: { SEO_BASE_URL: BASE_URL },
  },
  {
    name: "smoke:i18n",
    cmd: ["pnpm", ["smoke:i18n"]],
    env: { I18N_BASE_URL: BASE_URL },
  },
  {
    name: "smoke:i18n:browser",
    cmd: ["pnpm", ["smoke:i18n:browser"]],
    env: { I18N_BASE_URL: BASE_URL },
  },
  {
    name: "smoke:playground",
    cmd: ["pnpm", ["smoke:playground"]],
    env: { PLAYGROUND_BASE_URL: BASE_URL },
  },
  {
    name: "smoke:playground:browser",
    cmd: ["pnpm", ["smoke:playground:browser"]],
    env: { PLAYGROUND_BASE_URL: BASE_URL },
  },
  {
    name: "smoke:a11y",
    cmd: ["pnpm", ["smoke:a11y"]],
    env: { A11Y_BASE_URL: BASE_URL },
  },
  {
    name: "test:visual (LP screenshot regression)",
    cmd: ["pnpm", ["test:visual"]],
    env: { PORT: String(PORT) },
  },
  {
    name: "lhci (Lighthouse CI)",
    cmd: ["pnpm", ["lhci"]],
    env: { LHCI_BASE_URL: BASE_URL },
  },
];

// Conventional exit codes for signal termination (128 + signal number).
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 };

// Every live child (the running gate step and the preview server), so a
// signal can tear them all down — the `finally` in main() never runs when the
// process is interrupted.
const children = new Set();

function track(child) {
  children.add(child);
  child.once("exit", () => children.delete(child));
  return child;
}

for (const signal of Object.keys(SIGNAL_EXIT_CODES)) {
  process.once(signal, async () => {
    console.error(`\n✖ check:full interrupted (${signal})`);
    await Promise.all([...children].map(terminate));
    process.exit(SIGNAL_EXIT_CODES[signal]);
  });
}

async function main() {
  // `pnpm check` doesn't need the preview server, so run it before starting one.
  const [checkStep, ...browserSteps] = STEPS;
  await runStep(checkStep);

  await assertPortFree();
  const preview = startPreview();
  try {
    await waitForReady(preview);
    for (const step of browserSteps) {
      await runStep(step);
    }
  } finally {
    await stopPreview(preview);
  }

  console.log("\ncheck:full passed — all local CI-equivalent gates are green.");
}

function runStep({ name, cmd: [command, args], env }) {
  console.log(`\n▶ ${name}`);
  return new Promise((resolve, reject) => {
    const child = track(
      spawn(resolveCommand(command), args, {
        stdio: "inherit",
        env: { ...process.env, ...env },
      })
    );
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${name} failed (exit code ${code})`));
      }
    });
  });
}

// `--ignore-lock` は astro の lock 確認も省くため、使用中のポートはここで弾く。
// preview は別ポートへ移るだけなので、放置すると既存サーバーを検査してしまう。
async function assertPortFree() {
  try {
    await fetch(BASE_URL, {
      redirect: "manual",
      signal: AbortSignal.timeout(READY_POLL_INTERVAL_MS),
    });
  } catch (error) {
    // 応答が遅いだけの既存サーバーはタイムアウトになるので、使用中とみなす。
    if (error.name !== "TimeoutError") {
      return;
    }
  }
  throw new Error(
    `${BASE_URL} is already in use; stop that server or set PORT to a free port`
  );
}

function startPreview() {
  console.log(`\n▶ Starting preview server on ${BASE_URL}`);
  // AI エージェントから実行すると astro preview は自動でバックグラウンド化し、
  // SIGTERM が実サーバーに届かない。--ignore-lock でフォアグラウンドに固定する (#973)。
  return track(
    spawn(
      resolveCommand("pnpm"),
      ["preview", "--port", String(PORT), "--ignore-lock"],
      {
        stdio: "inherit",
        env: { ...process.env, PORT: String(PORT) },
      }
    )
  );
}

async function waitForReady(previewProcess) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      break;
    }
    assertPreviewRunning(previewProcess);
    let response;
    try {
      // 応答待ちも残り時間で打ち切り、締切後に届いた応答は ready と扱わない。
      response = await fetch(BASE_URL, {
        redirect: "manual",
        signal: AbortSignal.timeout(remaining),
      });
    } catch {
      // not up yet — keep polling
    }
    // 応答待ちに preview が終了していれば、応答は別のサーバーのもの (#954)。
    assertPreviewRunning(previewProcess);
    if (
      response?.status >= 200 &&
      response.status < 300 &&
      Date.now() <= deadline
    ) {
      console.log("Preview server ready.");
      return;
    }
    await sleep(READY_POLL_INTERVAL_MS);
  }
  throw new Error(
    `Preview server failed to become ready within ${READY_TIMEOUT_MS}ms`
  );
}

function assertPreviewRunning({ exitCode, signalCode }) {
  if (exitCode !== null || signalCode !== null) {
    throw new Error(
      `Preview server exited early (code ${exitCode}, signal ${signalCode})`
    );
  }
}

function stopPreview(child) {
  console.log("\n▶ Stopping preview server");
  return terminate(child);
}

function terminate(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
    // Force-kill if it doesn't exit cleanly within a few seconds.
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }, 5000).unref();
  });
}

// Windows installs pnpm as a `.cmd` shim; spawn() without a shell needs the
// exact executable name (no PATHEXT-style resolution), so resolve it
// explicitly instead of passing `shell: true` (a command-injection smell —
// unnecessary here since every argument is a static literal, but avoiding
// it entirely is one less thing to reason about).
function resolveCommand(command) {
  if (command === "pnpm" && process.platform === "win32") {
    return "pnpm.cmd";
  }
  return command;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let exitCode = 0;
try {
  await main();
} catch (error) {
  console.error(`\n✖ check:full failed: ${error.message}`);
  exitCode = 1;
}
process.exit(exitCode);
