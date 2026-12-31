import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

// A leftover allowedVersions cap silently stops Renovate from proposing updates
// once package.json has moved past it (#1014).

const COMPARATORS = {
  "<": (diff) => diff < 0,
  "<=": (diff) => diff <= 0,
  ">": (diff) => diff > 0,
  ">=": (diff) => diff >= 0,
};

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

// Only plain comparator ranges and exact package names are understood. Anything
// else throws, so that a new rule form cannot pass unchecked.
function allows(range, version) {
  return range
    .trim()
    .split(/\s+/)
    .every((part) => {
      const match = part.match(/^(<=|>=|<|>)(\d+)\.(\d+)\.(\d+)$/);
      if (!match) throw new Error(`unsupported allowedVersions: ${range}`);
      const bound = match.slice(2).map(Number);
      return COMPARATORS[match[1]](compare(version, bound));
    });
}

function excludedCurrentVersions(config, manifest) {
  const declared = { ...manifest.dependencies, ...manifest.devDependencies };
  return config.packageRules
    .filter((rule) => rule.allowedVersions !== undefined)
    .flatMap((rule) => {
      const names = rule.matchPackageNames;
      if (!names?.every((name) => /^(@[\w.-]+\/)?[\w.-]+$/.test(name))) {
        throw new Error("allowedVersions rule needs exact matchPackageNames");
      }
      return names.filter((name) => {
        if (!(name in declared)) return false;
        const current = declared[name].match(/^[\^~]?(\d+)\.(\d+)\.(\d+)$/);
        if (!current) throw new Error(`unsupported version: ${declared[name]}`);
        return !allows(rule.allowedVersions, current.slice(1).map(Number));
      });
    });
}

async function readJson(path) {
  return JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
}

describe("Renovate allowedVersions", () => {
  it("does not exclude a version that package.json already uses", async () => {
    const config = await readJson("../../.github/renovate.json");
    const manifest = await readJson("../package.json");
    expect(excludedCurrentVersions(config, manifest)).toEqual([]);
  });

  it("reports a cap below the current version", () => {
    const manifest = { devDependencies: { "@lhci/cli": "^0.18.0" } };
    const rule = (allowedVersions) => ({
      packageRules: [{ matchPackageNames: ["@lhci/cli"], allowedVersions }],
    });
    expect(excludedCurrentVersions(rule("<0.16.0"), manifest)).toEqual([
      "@lhci/cli",
    ]);
    expect(excludedCurrentVersions(rule("<0.19.0"), manifest)).toEqual([]);
  });
});
