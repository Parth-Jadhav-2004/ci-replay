import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { workspace } from "./helpers.mjs";

test("init previews, installs a complete standalone Codex skill and repeats safely", (t) => {
  const { run, dir, file } = workspace(t);
  const preview = run(["init", "--dry-run"]);
  assert.equal(preview.status, "would install");
  assert.deepEqual(readdirSync(dir), []);
  const result = run(["init"]);
  assert.equal(result.status, "installed");
  const target = file(".agents/skills/ci-replay");
  const source = resolve("ci-replay");
  const tree = (folder) => readdirSync(folder, { recursive: true }).sort();
  assert.deepEqual(tree(target), tree(source));
  assert.deepEqual(readdirSync(dir), [".agents"]);
  assert.equal(run(["init"]).status, "already installed");
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      [
        join(target, "scripts/ci-replay.mjs"),
        "audit",
        "--input",
        join(target, "assets/demo.json"),
        "--json",
      ],
      { cwd: dir, encoding: "utf8" },
    ),
  );
  assert.equal(report.metrics.runnerMinutes, 22);
  assert.equal(report.timeline.length, 5);
});

test("init leaves customized and partial installs untouched", (t) => {
  const { run, file } = workspace(t);
  const target = file(".agents/skills/ci-replay");
  mkdirSync(target, { recursive: true });
  const skill = join(target, "SKILL.md");
  writeFileSync(skill, "local notes");
  assert.match(run(["init"], 2).error, /Existing skill differs/);
  assert.deepEqual(readdirSync(target), ["SKILL.md"]);
  assert.equal(readFileSync(skill, "utf8"), "local notes");
  assert.match(run(["init", "--agent", "../other"], 2).error, /Choose/);
});

test("init supports user scope and alternative agent folders", (t) => {
  const { run, dir, file } = workspace(t);
  mkdirSync(dir + "-home");
  for (const [agent, folder] of [
    ["codex", ".agents"],
    ["claude-code", ".claude"],
    ["cursor", ".cursor"],
  ]) {
    const result = run(["init", "--agent", agent, "--global"]);
    assert.equal(result.scope, "global");
    assert.ok(
      existsSync(join(dir + "-home", folder, "skills/ci-replay/SKILL.md")),
    );
    assert.ok(!existsSync(file(folder)));
  }
});

test("init refuses redirected parent directories", (t) => {
  const { run, file } = workspace(t);
  mkdirSync(file("other"));
  symlinkSync(
    file("other"),
    file(".agents"),
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.match(run(["init"], 2).error, /symlink/);
  assert.deepEqual(readdirSync(file("other")), []);
});
