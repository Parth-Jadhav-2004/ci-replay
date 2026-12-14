import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
export const cli = resolve("skills/ci-replay/scripts/ci-replay.mjs");
export const demo = resolve("skills/ci-replay/assets/demo.json");
export const multi = resolve("skills/ci-replay/assets/demo-multi-pr.json");
export const load = (f = demo) => JSON.parse(readFileSync(f, "utf8"));
export const write = (p, x) => writeFileSync(p, JSON.stringify(x));
export function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "ci-replay-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args, code = 0) => {
    const p = spawnSync(process.execPath, [cli, ...args, "--json"], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: dir + "-home",
        USERPROFILE: dir + "-home",
        GH_TOKEN: "EXAMPLE_NOT_REAL",
        GITHUB_TOKEN: "EXAMPLE_NOT_REAL",
      },
    });
    assert.equal(p.status, code, p.stderr + p.stdout);
    assert.doesNotMatch(p.stdout + p.stderr, /EXAMPLE_NOT_REAL/);
    return JSON.parse(code === 2 ? p.stderr : p.stdout);
  };
  t.after(() => rmSync(dir + "-home", { recursive: true, force: true }));
  return { dir, run, file: (name) => join(dir, name) };
}
