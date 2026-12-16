import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
const bundle = await build({
  entryPoints: ["src/github.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { collect, currentRepo } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].text).toString("base64")
);
const sha = "a".repeat(40),
  merge = "b".repeat(40);
const pr = {
  number: 12,
  head: { sha },
  merged: true,
  created_at: "2026-01-01T00:00:00Z",
  merge_commit_sha: merge,
};
const run = {
  id: 2,
  workflow_id: 3,
  path: ".github/workflows/ts.yml",
  run_attempt: 2,
  event: "pull_request",
  head_sha: merge,
  created_at: pr.created_at,
  html_url: "https://github.com/org/repo/actions/runs/2",
  pull_requests: [pr],
};
const job = {
  id: 1,
  name: "test",
  status: "completed",
  conclusion: "success",
  started_at: null,
  completed_at: null,
};
const scan = (get) =>
  collect("org/repo", 1, undefined, get, Date.parse("2026-01-02T00:00:00Z"));

test("public metadata works without a GitHub session or an interactive login", async (t) => {
  const previous = process.env;
  process.env = { ...previous, PATH: "", GH_TOKEN: "", GITHUB_TOKEN: "" };
  t.after(() => {
    process.env = previous;
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, headers: options.headers });
    return Response.json(
      requests.length === 1
        ? { id: 123 }
        : { total_count: 0, workflow_runs: [] },
    );
  });
  const result = await scan();
  assert.equal(result.repoId, 123);
  assert.deepEqual(result.gaps, []);
  assert.equal(requests.length, 2);
  assert.ok(
    requests.every((r) => !new Headers(r.headers).has("Authorization")),
  );
});

test("an existing GitHub credential is preferred and access errors stay explicit", async (t) => {
  const previous = process.env;
  process.env = { ...previous, GH_TOKEN: "fake-test-session" };
  t.after(() => {
    process.env = previous;
  });
  const remote = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 404 }),
  );
  await assert.rejects(scan(), /HTTP 404.*read access.*--input/);
  assert.equal(remote.mock.callCount(), 1);
  assert.equal(
    remote.mock.calls[0].arguments[1].headers.Authorization,
    "Bearer fake-test-session",
  );
});

test("split capped ranges, paginate attempts, reconcile merge heads and fork associations", async () => {
  let pages = 0;
  const paths = [];
  const s = await scan(async (path) => {
    paths.push(path);
    if (!path) return { id: 123 };
    if (path.startsWith("/actions/runs?")) {
      pages++;
      if (pages === 1) return { total_count: 1000, workflow_runs: [] };
      if (pages === 2)
        return {
          total_count: 3,
          workflow_runs: [
            run,
            { ...run, id: 4, pull_requests: [], head_sha: sha },
            { ...run, id: 5, pull_requests: [pr, pr] },
          ],
        };
      return { total_count: 0, workflow_runs: [] };
    }
    if (path.startsWith("/commits")) return [pr];
    if (path.startsWith("/pulls")) return pr;
    return {
      total_count: 101,
      jobs: path.endsWith("page=2")
        ? [{ ...job, id: 101 }]
        : Array.from({ length: 100 }, (_, i) => ({ ...job, id: i + 1 })),
    };
  });
  assert.deepEqual(s.gaps, []);
  assert.equal(pages, 3);
  assert.equal(s.runs.length, 6);
  assert.equal(s.runs[0].headSha, sha);
  assert.equal(s.runs[2].pr, 12);
  assert.equal(s.runs[4].pr, null);
  assert.equal(s.runs[0].jobs.length, 101);
  assert.ok(
    paths.includes("/actions/runs/2/attempts/2/jobs?per_page=100&page=2"),
  );
});
test("duplicate pages and rate limits preserve usable first attempt", async () => {
  const s = await scan(async (path) => {
    if (!path) return { id: 123 };
    if (path.startsWith("/actions/runs?"))
      return { total_count: 101, workflow_runs: [run] };
    if (path.startsWith("/pulls")) return pr;
    if (path.includes("attempts/2")) throw new Error("GitHub rate limit");
    return { total_count: 1, jobs: [job] };
  });
  assert.equal(s.runs[0].jobs.length, 1);
  assert.match(s.gaps.join(" "), /duplicate/);
  assert.match(s.gaps.join(" "), /rate limit/);
});
test("rate limits stop pending retries and only label the fatal gap", async (t) => {
  const previous = process.env;
  process.env = { ...previous, GH_TOKEN: "fake-test-session" };
  t.after(() => {
    process.env = previous;
  });
  let transientRequests = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/org/repo")) return Response.json({ id: 123 });
    if (url.includes("/actions/runs?"))
      return Response.json({
        total_count: 3,
        workflow_runs: [2, 3, 4].map((id) => ({
          ...run,
          id,
          event: "push",
          pull_requests: [],
          run_attempt: 1,
        })),
      });
    if (url.includes("/runs/2/")) {
      transientRequests++;
      return new Response(null, { status: 503 });
    }
    if (url.includes("/runs/3/")) return new Response(null, { status: 429 });
    await new Promise((resolve) => setImmediate(resolve));
    return new Response(null, { status: 404 });
  });
  const result = await scan();
  assert.equal(transientRequests, 1);
  assert.deepEqual(result.gaps, [
    "Jobs 3/1 - GitHub rate limit or access denied (HTTP 429). Collection stopped.",
    "Jobs 4/1 - GitHub HTTP 404",
  ]);
});
test("replay fails fast when the requested PR cannot be read", async () => {
  const paths = [];
  await assert.rejects(
    collect(
      "org/repo",
      1,
      99,
      async (path) => {
        paths.push(path);
        if (!path) return { id: 123 };
        if (path === "/pulls/99") throw new Error("GitHub HTTP 404");
        throw new Error("Unexpected request " + path);
      },
      Date.parse("2026-01-02T00:00:00Z"),
    ),
    /PR 99.*404.*read access/,
  );
  assert.deepEqual(paths, ["", "/pulls/99"]);
});
test("currentRepo uses a single GitHub remote when origin is absent", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ci-replay-remote-"));
  const previous = process.cwd();
  t.after(() => {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  });
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init");
  process.chdir(dir);
  assert.throws(() => currentRepo(), /Specify --repo/);
  git("remote", "add", "upstream", "git@github.com:Owner/Repo.git");
  assert.equal(currentRepo(), "Owner/Repo");
  git("remote", "add", "other", "https://github.com/owner/other/");
  assert.throws(() => currentRepo(), /Specify --repo/);
  git("remote", "remove", "other");
  git(
    "remote",
    "set-url",
    "upstream",
    "https://user:secret@github.com/owner/repo.git",
  );
  assert.throws(
    () => currentRepo(),
    (error) => !String(error.message).includes("secret"),
  );
});
