import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

// pnpm rejects immature exact picks while generating artifacts. Keep Renovate's
// selection gate at least as strict, even if pnpm's cooldown changes later.
describe("Renovate / pnpm release-age policy", () => {
  it("filters npm candidates before artifact generation using pnpm's cooldown", async () => {
    const config = JSON.parse(
      await readFile(
        new URL("../../.github/renovate.json", import.meta.url),
        "utf8"
      )
    );
    const workspace = await readFile(
      new URL("../pnpm-workspace.yaml", import.meta.url),
      "utf8"
    );
    const cooldown = workspace.match(/^minimumReleaseAge: (\d+)$/m);
    expect(cooldown).not.toBeNull();
    expect(workspace).toMatch(/^minimumReleaseAgeStrict: true$/m);

    const rule = config.packageRules.find(
      (entry) =>
        entry.matchDatasources?.includes("npm") &&
        entry.minimumReleaseAge !== undefined
    );
    expect(rule).toBeDefined();
    // Apply to all npm candidates, including overrides and packageManager pins.
    expect(rule.matchManagers).toBeUndefined();
    expect(rule.matchUpdateTypes).toBeUndefined();
    expect(rule.matchPackageNames).toBeUndefined();
    expect(rule.internalChecksFilter).toBe("strict");
    expect(rule.minimumReleaseAgeBehaviour).toBe("timestamp-required");
    const days = rule.minimumReleaseAge.match(/^(\d+) days$/);
    expect(days).not.toBeNull();
    expect(Number(days[1]) * 24 * 60).toBeGreaterThanOrEqual(
      Number(cooldown[1])
    );
    expect(rule.minimumReleaseAgeBuffer).toBe("30 minutes");
  });
});
