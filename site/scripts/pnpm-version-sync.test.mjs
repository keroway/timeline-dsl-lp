import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * pnpm のバージョン指定が package.json と CI で食い違うのを防ぐ (#746)。
 *
 * pnpm-workspace.yaml は pmOnFail: ignore のため、packageManager の値は pnpm 自身では
 * 強制されない。「packageManager と CI の version の双方で担保する」という前提を保つため、
 * 両者の一致をここで検査する。本番デプロイの deploy.yml も対象にする (#979)。
 */

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPTS_DIR, "../..");
const WORKFLOWS = ["site-build.yml", "deploy.yml"];

/** workflow 内の pnpm/action-setup を調べ、pinned と食い違う点を返す。 */
function findProblems(workflow, pinned) {
  const stepCount = [...workflow.matchAll(/uses:\s*pnpm\/action-setup@/g)]
    .length;
  const versions = [
    ...workflow.matchAll(
      /uses:\s*pnpm\/action-setup@[^\n]*\n\s*(?:if:[^\n]*\n\s*)?with:\s*\n\s*version:\s*([^\s#]+)/g
    ),
  ].map((m) => m[1]);

  const problems = [];
  if (stepCount === 0) problems.push("pnpm/action-setup がない");
  if (versions.length < stepCount) {
    problems.push("version 指定のない pnpm/action-setup がある");
  }
  for (const version of versions) {
    if (version !== pinned) problems.push(`version が不一致: ${version}`);
  }
  return problems;
}

describe("pnpm バージョン指定", () => {
  let pinned;
  const workflows = {};

  beforeAll(async () => {
    const packageJsonRaw = await readFile(
      resolve(REPO_ROOT, "site/package.json"),
      "utf-8"
    );
    pinned = JSON.parse(packageJsonRaw).packageManager.match(
      /^pnpm@(\d+\.\d+\.\d+)/
    )?.[1];
    for (const name of WORKFLOWS) {
      workflows[name] = await readFile(
        resolve(REPO_ROOT, ".github/workflows", name),
        "utf-8"
      );
    }
  });

  it("packageManager が pnpm@x.y.z 形式である", () => {
    expect(pinned).toBeTruthy();
  });

  it.each(WORKFLOWS)(
    "%s の pnpm/action-setup が packageManager と一致している",
    (name) => {
      expect(findProblems(workflows[name], pinned)).toEqual([]);
    }
  );

  it("deploy.yml の版だけが変わると検出する", () => {
    const changed = workflows["deploy.yml"].replace(
      `version: ${pinned}`,
      "version: 0.0.0"
    );
    expect(findProblems(changed, pinned)).toEqual(["version が不一致: 0.0.0"]);
  });

  it("deploy.yml の版指定が消えると検出する", () => {
    const removed = workflows["deploy.yml"].replace(
      `version: ${pinned}`,
      "run_install: false"
    );
    expect(findProblems(removed, pinned)).toEqual([
      "version 指定のない pnpm/action-setup がある",
    ]);
  });
});
