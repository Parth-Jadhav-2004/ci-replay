import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { input, parse, repoName, type Scan, type Run } from "./schema.js";

function githubRepo(remote: string) {
  return remote
    .trim()
    .match(
      /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com(?::\d+)?\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i,
    )?.[1];
}
function remoteUrl(name: string) {
  try {
    return execFileSync("git", ["remote", "get-url", name], {
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  } catch {
    return "";
  }
}
export function currentRepo() {
  const fromOrigin = githubRepo(remoteUrl("origin"));
  if (fromOrigin) return fromOrigin;
  let remotes: string[] = [];
  try {
    remotes = execFileSync("git", ["remote"], {
      encoding: "utf8",
      stdio: "pipe",
    })
      .split(/\r?\n/)
      .filter(Boolean);
  } catch {}
  if (remotes.includes("origin"))
    throw new Error("Specify --repo owner/repo or --input export.json.");
  const found = new Map<string, string>();
  for (const remote of remotes) {
    const repo = githubRepo(remoteUrl(remote));
    if (repo) found.set(repo.toLowerCase(), repo);
  }
  if (found.size === 1) return [...found.values()][0];
  throw new Error("Specify --repo owner/repo or --input export.json.");
}
function token(): string | undefined {
  const env = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (env) return env;
  try {
    return (
      execFileSync("gh", ["auth", "token", "--hostname", "github.com"], {
        encoding: "utf8",
        stdio: "pipe",
        env: { ...process.env, GH_PROMPT_DISABLED: "1" },
        timeout: 10000,
      }).trim() || undefined
    );
  } catch {
    // GitHub also serves public Actions metadata without a login.
    return undefined;
  }
}
type Ref = { number: number; head?: { sha: string } };
type RawRun = {
  id: number;
  workflow_id: number;
  path: string;
  run_attempt: number;
  event: string;
  head_sha: string;
  created_at: string;
  html_url: string;
  pull_requests: Ref[];
};
type RawJob = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  steps?: { name: string; conclusion: string | null }[];
};
type RawPR = Ref & {
  created_at: string;
  merged: boolean;
  merge_commit_sha: string | null;
  head: { sha: string };
};
type Get = (path: string) => Promise<unknown>;
function client(repo: string, stopped: () => boolean): Get {
  const auth = token();
  return async (path) => {
    for (let retry = 0; ; retry++) {
      if (stopped()) return null;
      let res: Response | undefined;
      try {
        res = await fetch("https://api.github.com/repos/" + repo + path, {
          headers: {
            ...(auth ? { Authorization: "Bearer " + auth } : {}),
            Accept: "application/vnd.github+json",
            "User-Agent": "ci-replay",
          },
          redirect: "error",
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) return await res.json();
      } catch {}
      if (res?.status === 403 || res?.status === 429)
        throw new Error(
          "GitHub rate limit or access denied (HTTP " + res.status + ")",
        );
      if (retry >= 2 || (res && res.status < 500))
        throw new Error(res ? "GitHub HTTP " + res.status : "Network error");
      await delay(500 * 2 ** retry);
    }
  };
}
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await run(items[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}
export async function collect(
  name: string,
  days: number,
  pr?: number,
  get?: Get,
  now = Date.now(),
): Promise<Scan> {
  const repo = parse(repoName, name, "repository");
  if (pr !== undefined && (!Number.isSafeInteger(pr) || pr < 1))
    throw new Error("Expected a positive --pr.");
  let halted = false;
  const request = get ?? client(repo, () => halted);
  const until = Math.floor(now / 1000) * 1000,
    since = until - days * 86400000;
  const gaps = new Set<string>();
  async function read<T>(path: string, label: string): Promise<T | null> {
    if (halted) return null;
    try {
      return (await request(path)) as T;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Request failed";
      const fatal = /rate limit|401|Network error/.test(msg);
      if (fatal) halted = true;
      gaps.add(label + " - " + msg + (fatal ? ". Collection stopped." : ""));
      return null;
    }
  }
  const meta = await read<{ id: number }>("", "Repository");
  if (!meta)
    throw new Error(
      [...gaps].sort().join(" ") +
        ". Verify the repository and existing GitHub read access or use --input export.json offline.",
    );
  const pulls = new Map<number, Promise<RawPR | null>>();
  function cachedRead<K, V>(
    cache: Map<K, Promise<V | null>>,
    key: K,
    path: string,
    label: string,
  ) {
    let pending = cache.get(key);
    if (!pending) {
      pending = read<V>(path, label);
      cache.set(key, pending);
    }
    return pending;
  }
  function detail(n: number) {
    return cachedRead(pulls, n, "/pulls/" + n, "PR " + n);
  }
  let targetCreatedAt = NaN;
  if (pr) {
    const target = await detail(pr);
    if (!target) {
      const reason = [...gaps].sort().join(" ");
      throw new Error(
        (reason ? reason + ". " : "") +
          "Verify the pull request and existing GitHub read access or use --input export.json offline.",
      );
    }
    targetCreatedAt = Date.parse(target.created_at);
  }
  const raw = new Map<number, RawRun>();
  async function window(start: number, end: number): Promise<void> {
    const range = iso(start) + ".." + iso(end);
    const initialSize = raw.size;
    for (let page = 1; !halted; page++) {
      const data = await read<{ total_count: number; workflow_runs: RawRun[] }>(
        "/actions/runs?created=" +
          encodeURIComponent(range) +
          "&per_page=100&page=" +
          page,
        "Runs " + range,
      );
      if (!data) return;
      if (data.total_count >= 1000 && start < end) {
        const midpoint = start + Math.floor((end - start) / 2000) * 1000;
        await window(start, midpoint);
        await window(midpoint + 1000, end);
        return;
      }
      if (data.total_count >= 1000) gaps.add("Search limit at " + range);
      for (const r of data.workflow_runs) raw.set(r.id, r);
      if (page * 100 >= data.total_count || page === 10) {
        if (raw.size - initialSize < data.total_count)
          gaps.add("Incomplete or duplicate run pages for " + range);
        return;
      }
      if (data.workflow_runs.length === 0) {
        gaps.add("Short page for " + range);
        return;
      }
    }
  }
  await window(since, until - 1000);
  const commits = new Map<string, Promise<RawPR[] | null>>();
  function commitPulls(sha: string) {
    return cachedRead(
      commits,
      sha,
      "/commits/" + sha + "/pulls?per_page=100",
      "Commit " + sha,
    );
  }
  const ordered = [...raw.values()].sort((a, b) =>
    a.created_at.localeCompare(b.created_at),
  );
  async function processRun(r: RawRun): Promise<Run[]> {
    if (halted) return [];
    let refs = r.pull_requests ?? [];
    if (
      !refs.length &&
      r.event === "pull_request" &&
      /^[a-f0-9]{40,64}$/.test(r.head_sha) &&
      !(Date.parse(r.created_at) < targetCreatedAt)
    ) {
      const candidates = await commitPulls(r.head_sha);
      refs =
        candidates?.length === 1 && candidates[0].head.sha === r.head_sha
          ? candidates
          : [];
    }
    // The run's historical PR head may differ from its synthetic merge SHA.
    const ref = refs.length === 1 ? refs[0] : null;
    let number: number | null = null,
      headSha: string | null = null;
    if (ref && (!pr || ref.number === pr) && Number.isSafeInteger(ref.number)) {
      const p = await detail(ref.number);
      const head = ref.head?.sha;
      if (
        p &&
        head &&
        (r.head_sha === head ||
          r.event === "pull_request" ||
          p.merge_commit_sha === r.head_sha)
      ) {
        number = ref.number;
        headSha = head;
      }
    }
    if (pr && number !== pr) return [];
    if (!r.run_attempt) {
      gaps.add("Missing attempt for run " + r.id);
      return [];
    }
    const result: Run[] = [];
    for (let a = 1; a <= r.run_attempt && !halted; a++) {
      const jobs = new Map<number, RawJob>();
      for (let page = 1; !halted; page++) {
        const data = await read<{ total_count: number; jobs: RawJob[] }>(
          "/actions/runs/" +
            r.id +
            "/attempts/" +
            a +
            "/jobs?per_page=100&page=" +
            page,
          "Jobs " + r.id + "/" + a,
        );
        if (!data) break;
        for (const j of data.jobs) jobs.set(j.id, j);
        if (page * 100 >= data.total_count || !data.jobs.length) {
          if (jobs.size < data.total_count)
            gaps.add("Incomplete job pages for run " + r.id);
          break;
        }
      }
      result.push({
        id: r.id,
        workflowId: r.workflow_id,
        workflow: r.path.split("@")[0],
        event: r.event,
        attempt: a,
        sha: r.head_sha,
        url: r.html_url,
        pr: number,
        headSha,
        createdAt: r.created_at,
        jobs: [...jobs.values()].map((j) => ({
          id: j.id,
          name: j.name,
          status: j.status,
          conclusion: j.conclusion,
          startedAt: j.started_at,
          completedAt: j.completed_at,
          setupFailure: j.steps?.some(
            (s) =>
              s.conclusion === "failure" &&
              /^(set up job|setup\b|install\b|checkout\b|run actions\/(checkout|setup-))/i.test(
                s.name,
              ),
          ),
        })),
      });
    }
    return result;
  }
  const runs = (await mapLimit(ordered, 4, processRun)).flat();
  const resolvedPulls = await Promise.all(
    [...pulls.entries()].map(
      async ([number, pending]) => [number, await pending] as const,
    ),
  );
  const summaries: Scan["pulls"] = [];
  for (const [number, p] of resolvedPulls) {
    if (!p) continue;
    const linked = runs.filter((r) => r.pr === number);
    const elapsed = Date.parse(linked[0]?.createdAt) - Date.parse(p.created_at);
    const firstKnown =
      elapsed >= 0 && elapsed <= 120000 && Date.parse(p.created_at) >= since;
    summaries.push({
      number,
      createdAt: p.created_at,
      merged: p.merged,
      firstKnown,
      complete: firstKnown && linked.some((r) => r.headSha === p.head.sha),
    });
  }
  summaries.sort((a, b) => a.number - b.number);
  return parse(
    input,
    {
      version: 1,
      repo,
      repoId: meta.id,
      since: iso(since),
      until: iso(until),
      runs,
      pulls: summaries,
      gaps: [...gaps].sort(),
    },
    "GitHub metadata",
  );
}
