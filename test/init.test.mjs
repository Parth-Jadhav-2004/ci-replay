import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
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
  const source = resolve("skills/ci-replay");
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

test("init detects project agents, supports explicit overrides and --agent all", (t) => {
  const { run, dir, file } = workspace(t);
  writeFileSync(file("CLAUDE.md"), "");
  mkdirSync(file(".cursor"));
  assert.deepEqual(
    run(["init", "--dry-run"]).installations.map((i) => i.agent),
    ["claude-code", "cursor"],
  );
  assert.deepEqual(readdirSync(dir).sort(), [".cursor", "CLAUDE.md"]);
  assert.equal(run(["init", "--agent", "cursor"]).agent, "cursor");
  assert.ok(!existsSync(file(".claude")));
  const result = run(["init"]);
  assert.deepEqual(
    result.installations.map((i) => i.status),
    ["installed", "already installed"],
  );
  assert.ok(!existsSync(file(".agents")));
  const all = run(["init", "--agent", "all"]);
  assert.equal(all.installations.length, 3);
  assert.ok(
    existsSync(file(".agents/skills/ci-replay/scripts/ci-replay.mjs.map")),
  );
  assert.deepEqual(
    run(["init", "--update", "--agent", "all"]).installations.map(
      (i) => i.status,
    ),
    Array(3).fill("already installed"),
  );
});

test("a conflicting destination blocks all writes, including --update", (t) => {
  const { run, file } = workspace(t);
  const installed = run(["init", "--agent", "cursor"]).target;
  writeFileSync(join(installed, "SKILL.md"), "my notes");
  assert.match(
    run(["init", "--agent", "all", "--update"], 2).error,
    /Existing skill differs/,
  );
  assert.equal(readFileSync(join(installed, "SKILL.md"), "utf8"), "my notes");
  assert.ok(!existsSync(file(".agents")));
  assert.ok(!existsSync(file(".claude")));
});

function installRelease(t, file, tag, path) {
  const tree = tag + ":" + path;
  let paths;
  try {
    paths = execFileSync("git", ["ls-tree", "-r", "--name-only", tree], {
      stdio: "pipe",
      encoding: "utf8",
    })
      .trim()
      .split("\n");
  } catch (error) {
    if (process.env.GITHUB_ACTIONS) throw error;
    return t.skip("Requires Git tag " + tag);
  }
  const target = file(".agents/skills/ci-replay");
  for (const name of paths) {
    mkdirSync(join(target, name, ".."), { recursive: true });
    writeFileSync(
      join(target, name),
      execFileSync("git", ["show", tree + "/" + name], {
        maxBuffer: 16 * 1024 * 1024,
      }),
    );
  }
  return target;
}
test("update recognizes a real v1.2.1 tree, refuses extra files and preserves edits", (t) => {
  const { run, file } = workspace(t);
  const target = installRelease(t, file, "v1.2.1", "skills");
  if (!target) return;
  const skill = join(target, "SKILL.md");
  const original = readFileSync(skill);
  assert.match(run(["init"], 2).error, /--update/);
  assert.equal(run(["init", "--update", "--dry-run"]).status, "would update");
  assert.deepEqual(readFileSync(skill), original);
  writeFileSync(join(target, "notes"), "keep this");
  run(["init", "--update"], 2);
  assert.equal(readFileSync(join(target, "notes"), "utf8"), "keep this");
  rmSync(join(target, "notes"));
  writeFileSync(skill, "customized");
  run(["init", "--update"], 2);
  assert.equal(readFileSync(skill, "utf8"), "customized");
  writeFileSync(skill, original);
  assert.equal(run(["init", "--update"]).status, "updated");
  assert.deepEqual(
    readFileSync(skill),
    readFileSync("skills/ci-replay/SKILL.md"),
  );
  assert.equal(run(["init"]).status, "already installed");
  assert.deepEqual(readdirSync(file(".agents/skills")), ["ci-replay"]);
});
test("update recognizes a real v1.3.0 tree", (t) => {
  const { run, file } = workspace(t);
  const target = installRelease(t, file, "v1.3.0", "skills/ci-replay");
  if (!target) return;
  assert.match(run(["init"], 2).error, /--update/);
  assert.equal(run(["init", "--update", "--dry-run"]).status, "would update");
  assert.equal(run(["init", "--update"]).status, "updated");
  assert.deepEqual(
    readFileSync(join(target, "SKILL.md")),
    readFileSync("skills/ci-replay/SKILL.md"),
  );
});
