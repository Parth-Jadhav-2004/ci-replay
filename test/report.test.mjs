import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { workspace, demo, multi, load, write } from "./helpers.mjs";

test("offline CLI and replay agree on all five pushes", (t) => {
  const { run } = workspace(t);
  const a = run(["audit", "--input", demo]);
  const b = run(["replay", "--pr", "42", "--input", demo]);
  assert.deepEqual(a.timeline, b.timeline);
  assert.equal(a.metrics.runnerMinutes, 22);
  assert.deepEqual(a.metrics.firstFailures[0], {
    job: "typecheck",
    workflow: ".github/workflows/ci.yml",
    pushes: 3,
    runnerMinutes: 13,
  });
  assert.equal(a.metrics.medianPushFeedbackSeconds, 240);
  assert.equal(a.metrics.medianRunFeedbackSeconds, 180);
  assert.equal(a.findings[0].review, false);
  assert.equal(a.timeline[0].attribution, "unknown");
  assert.equal(a.metrics.minutesPerMergedPR, 22);
});
test("two PRs clear the threshold, require exact workflow and job", (t) => {
  const { run, file } = workspace(t);
  const args = ["optimize", "--plan", "--input", multi];
  const a = run(args);
  assert.equal(a.findings[0].review, true);
  assert.equal(a.findings[0].mapping, null);
  assert.deepEqual(a.findings[0].prs, [42, 43]);
  assert.ok(a.findings[0].links.some((url) => url.endsWith("/4300")));
  mkdirSync(file(".ci-replay"));
  const c = {
    checks: [
      {
        id: "web",
        job: "typecheck",
        workflow: ".github/workflows/web.yml",
        paths: ["web/**/*.ts"],
        argv: ["pnpm", "typecheck"],
        timeoutSeconds: 30,
      },
    ],
  };
  write(file(".ci-replay/config.json"), c);
  assert.equal(run(args).findings[0].mapping, null);
  c.checks[0].workflow = ".github/workflows/ci.yml";
  write(file(".ci-replay/config.json"), c);
  assert.equal(run(args).findings[0].mapping, "web");
  c.minPRs = 3;
  write(file(".ci-replay/config.json"), c);
  assert.equal(run(args).findings[0].review, false);
});
test("matrix durations add, duplicate attempts dedupe, rerun success blocks advice", (t) => {
  const { run, file } = workspace(t);
  const x = load(multi),
    r = x.runs[0];
  r.jobs.push({ ...r.jobs[0], id: 777, name: "typecheck (linux)" });
  const rerun = structuredClone(r);
  rerun.attempt = 2;
  rerun.jobs[0].conclusion = "success";
  x.runs.push(r, rerun);
  write(file("in"), x);
  const a = run(["audit", "--input", "in"]);
  assert.equal(a.timeline[0].seconds, 840);
  assert.equal(a.timeline[0].attempts.length, 2);
  assert.equal(a.findings[0].possibleIntermittent, 1);
  assert.equal(a.findings[0].review, false);
  assert.equal(a.metrics.passed, 0);
});
test("missing times, cancelled outcomes, overlap, unlinked runs and malicious names", (t) => {
  const { run, file } = workspace(t);
  const x = load(),
    r = x.runs[0];
  r.jobs[0].conclusion = "cancelled";
  r.jobs[1].startedAt = null;
  r.jobs[0].completedAt = x.runs[2].createdAt;
  x.runs[1].jobs[0].name = "echo unsafe > HACKED";
  x.runs.push({ ...x.runs[2], id: 333, pr: null, headSha: null });
  x.runs.push({ ...x.runs[3], id: 334, event: "push" });
  write(file("in"), x);
  const a = run(["audit", "--input", "in"]);
  assert.equal(a.metrics.overlaps, 1);
  assert.equal(a.metrics.duplicateTriggers, 1);
  assert.equal(a.metrics.firstPushPassRate, null);
  assert.equal(a.metrics.minutesPerMergedPR, null);
  assert.equal(a.coverage.excluded.cancelled, 1);
  assert.equal(a.coverage.unlinkedRuns, 1);
  assert.equal(a.coverage.missingTimes, 1);
  assert.equal(existsSync(file("HACKED")), false);
});
test("privacy, setup failures, incomplete exports, schema errors and empty history", (t) => {
  const { run, file } = workspace(t);
  const x = load(multi);
  x.runs[0].jobs[0].setupFailure = true;
  x.runs[0].logs = "EXAMPLE_NOT_REAL";
  x.gaps = ["History truncated"];
  write(file("in"), x);
  const a = run(["audit", "--input", "in", "--save", "base"]);
  assert.equal(a.coverage.excluded.incomplete, 2);
  assert.equal(a.findings[0].review, false);
  assert.equal("timeline" in load(file("base")), false);
  run(["audit", "--input", "in", "--save", "base"], 2);
  x.runs[0].url = "javascript:alert(1)";
  write(file("in"), x);
  run(["audit", "--input", "in"], 2);
  x.runs = [];
  write(file("in"), x);
  assert.equal(run(["audit", "--input", "in"]).metrics.runnerMinutes, 0);
});
test("brief output keeps failed jobs and caps findings without changing metrics", (t) => {
  const { run } = workspace(t);
  const full = run(["audit", "--input", multi]);
  const brief = run(["audit", "--input", multi, "--brief"]);
  assert.equal(brief.metrics.runnerMinutes, full.metrics.runnerMinutes);
  assert.deepEqual(brief.metrics, full.metrics);
  assert.equal(brief.timeline.length, full.timeline.length);
  assert.ok(brief.findings.length <= 5);
  assert.deepEqual(brief.findings, full.findings.slice(0, 5));
  assert.ok(
    brief.timeline.every((p) =>
      p.attempts.every((a) =>
        a.jobs.every((j) => j.conclusion !== "success" || j.setupFailure),
      ),
    ),
  );
  assert.ok(brief.timeline.some((p) => p.attempts.some((a) => a.jobs.length)));
  assert.ok(
    full.timeline.some((p) =>
      p.attempts.some((a) =>
        a.jobs.some((j) => j.conclusion === "success" && !j.setupFailure),
      ),
    ),
  );
  run(["replay", "--pr", "42", "--input", demo, "--brief"], 2);
});
test("compare disclosed samples and avoid conclusions from small or overlapping groups", (t) => {
  const { run, file } = workspace(t);
  run(["audit", "--input", multi, "--save", "a"]);
  run(["audit", "--input", demo, "--save", "b"]);
  const args = ["compare", "--baseline", "a", "--current", "b"];
  assert.equal(run(args).verdict, "Inconclusive");
  const a = load(file("a"));
  Object.assign(a.metrics, { eligible: 10, passed: 6, firstPushPassRate: 0.6 });
  a.coverage.prs = 10;
  write(file("a"), a);
  a.since = a.until;
  a.until = "2026-01-15T00:00:00Z";
  write(file("b"), a);
  assert.match(run(args).verdict, /Unchanged/);
  a.metrics.firstPushPassRate = 0.9;
  a.metrics.passed = 9;
  write(file("b"), a);
  assert.match(run(args).verdict, /Higher/);
});
