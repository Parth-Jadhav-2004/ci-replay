import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  realpathSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { cli, demo, workspace, load, write } from "./helpers.mjs";

function repo(t) {
  const w = workspace(t),
    { dir, file, run } = w;
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.org",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir, stdio: "pipe" },
    );
  git("init");
  mkdirSync(file(".ci-replay"));
  mkdirSync(file("src"));
  const check = {
    id: "web",
    workflow: ".github/workflows/test.yml",
    job: "typecheck",
    paths: ["src/**/*.ts"],
    argv: ["npm", "run", "typecheck"],
    timeoutSeconds: 30,
  };
  const configure = () =>
    write(file(".ci-replay/config.json"), { checks: [check] });
  configure();
  writeFileSync(file("src/app.ts"), "const value: string = 'hello';");
  write(file("package.json"), {
    scripts: {
      typecheck:
        'node "' +
        resolve("node_modules/typescript/bin/tsc") +
        '" --noEmit --skipLibCheck src/app.ts',
    },
  });
  git("add", ".");
  git("commit", "-m", "start");
  const pre = (args = [], code = 0) => run(["preflight", ...args], code);
  return { ...w, git, pre, check, configure };
}
test("preflight still refuses a nested working directory", (t) => {
  const { file } = repo(t);
  assert.throws(
    () =>
      execFileSync(process.execPath, [cli, "preflight", "--dry-run"], {
        cwd: file("src"),
        stdio: "pipe",
      }),
    /repository root/,
  );
});
test("preflight refuses a directory outside Git with a clear message", (t) => {
  const { run } = workspace(t);
  assert.match(run(["preflight", "--dry-run"], 2).error, /repository root/);
});
test("invalid local history names the file and line", (t) => {
  const { dir, run } = workspace(t);
  const state = join(
    dir + "-home",
    ".ci-replay-state",
    createHash("sha256").update(realpathSync.native(dir)).digest("hex"),
  );
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "history.jsonl"), "{}\n");
  assert.match(
    run(["audit", "--input", demo], 2).error,
    /history\.jsonl line 1/,
  );
});
test("preflight falls back to origin/HEAD when a branch has no upstream", (t) => {
  const { file, pre, git } = repo(t);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  writeFileSync(file("src/app.ts"), "const value: string = 1;");
  git("add", "src/app.ts");
  git("commit", "-m", "committed change");
  const preview = pre(["--dry-run"]);
  assert.equal(preview.checks.length, 1);
  assert.match(preview.base, /^[a-f0-9]{40}$/);
});
test("a pruned upstream requires an explicit base even with origin/HEAD", (t) => {
  const { pre, git } = repo(t);
  git("remote", "add", "origin", ".");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  git("update-ref", "refs/remotes/origin/topic", "HEAD");
  git("branch", "--set-upstream-to=origin/topic");
  assert.match(pre(["--dry-run"]).base, /^[a-f0-9]{40}$/);
  git("update-ref", "-d", "refs/remotes/origin/topic");
  assert.match(pre(["--dry-run"], 2).error, /configured upstream.*--base/);
  assert.equal(pre(["--dry-run", "--base", "origin/main"]).base, "origin/main");
});
test("review, approve, catch seeded error, repair, measure and revoke", (t) => {
  const { file, pre, git, run } = repo(t);
  writeFileSync(file("docs.md"), "unrelated");
  assert.deepEqual(pre(["--dry-run"]).checks, []);
  writeFileSync(file("src/app.ts"), "const value: string = 1;");
  const preview = pre(["--dry-run"]).checks[0];
  assert.equal(pre([], 1).checks[0].status, "needs approval");
  assert.equal(
    pre(["--approve", preview.fingerprint]).checks[0].status,
    "approval saved",
  );
  assert.equal(pre(["--record"], 1).checks[0].status, "failed");
  writeFileSync(file("src/app.ts"), "const value: string = 'ok';");
  assert.equal(pre(["--record"]).checks[0].status, "passed");
  git("add", "src/app.ts");
  git("commit", "-m", "edit");
  assert.equal(pre(["--dry-run", "--base", "HEAD~1"]).checks.length, 1);
  pre(["--base", "missing-base"], 2);
  const x = load();
  const now = Date.now();
  x.since = new Date(now - 60000).toISOString();
  x.until = new Date(now + 60000).toISOString();
  write(file("fixture"), x);
  const a = run(["audit", "--input", "fixture", "--save", "before"]);
  assert.equal(a.local[0].failureRate, 0.5);
  assert.ok(a.local[0].medianSeconds > 0);
  run(["audit", "--input", "fixture", "--save", "after"]);
  assert.equal(
    run(["compare", "--baseline", "before", "--current", "after"]).current
      .local[0].runs,
    2,
  );
  writeFileSync(file("src/app.ts"), "const value: string = 'updated';");
  write(file("package-lock.json"), { lockfileVersion: 3 });
  assert.equal(pre([], 1).checks[0].status, "needs approval");
  rmSync(file("package-lock.json"));
  write(file("package.json"), { scripts: { typecheck: "echo changed" } });
  assert.equal(pre([], 1).checks[0].status, "needs approval");
  git("restore", "package.json");
  assert.equal(pre(["--dry-run"]).checks[0].status, "approved");
  pre(["--revoke", "web"]);
  assert.equal(pre([], 1).checks[0].status, "needs approval");
  rmSync(file(".ci-replay/config.json"));
  assert.deepEqual(pre().checks, []);
});
test("dry run never executes, GH credentials stripped, timeout enforced and missing entry rejected", (t) => {
  const { check, file, configure, pre } = repo(t);
  check.argv = ["node", "script.js"];
  check.timeoutSeconds = 1;
  configure();
  writeFileSync(file("src/app.ts"), "export {};");
  pre(["--dry-run"], 2);
  writeFileSync(
    file("script.js"),
    "if(process.env.GH_TOKEN||process.env.GITHUB_TOKEN)process.exit(1);require('fs').writeFileSync('ran','ok');",
  );
  function approve() {
    pre(["--approve", pre(["--dry-run"]).checks[0].fingerprint]);
  }
  approve();
  assert.equal(existsSync(file("ran")), false);
  assert.equal(pre().checks[0].status, "passed");
  assert.ok(existsSync(file("ran")));
  writeFileSync(file("script.js"), "setInterval(()=>{},5000);");
  assert.equal(pre([], 1).checks[0].status, "needs approval");
  approve();
  assert.equal(pre([], 1).checks[0].status, "timed out");
});
