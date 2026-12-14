import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { input, parse, repoName, type Scan, type Run } from "./schema.js";

export function currentRepo() {
  let remote = "";
  try {
    remote = execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  } catch {}
  const match = remote.match(
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/i,
  );
  if (!match)
    throw new Error("Specify --repo owner/repo or --input export.json.");
  return match[1];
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
function client(repo: string): Get {
  const auth = token();
  return async (path) => {
    for (let retry = 0; ; retry++) {
      let res: Response | undefined;
      try {
        res = await fetch("https://api.github.com/repos/" + repo + path, {
          headers: {
            ...(auth ? { Authorization: "Bearer " + auth } : {}),
            Accept: "application/vnd.github+json",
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
export async function collect(
  name: string,
  days: number,
  pr?: number,
  get?: Get,
  now = Date.now(),
): Promise<Scan> {
  const repo = parse(repoName, name, "repository");
  const request = get ?? client(repo);
  const until = Math.floor(now / 1000) * 1000,
    since = until - days * 86400000;
  const gaps = new Set<string>();
  let halted = false;
  async function read<T>(path: string, label: string): Promise<T | null> {
    if (halted) return null;
    try {
      return (await request(path)) as T;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Request failed";
      if (/rate limit|401|Network error/.test(msg)) halted = true;
      gaps.add(label + " - " + msg + (halted ? ". Collection stopped." : ""));
      return null;
    }
  }
  const meta = await read<{ id: number }>("", "Repository");
  if (!meta)
    throw new Error(
      [...gaps].join(" ") +
        ". Verify the repository and existing GitHub read access or use --input export.json offline.",
    );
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
  const pulls = new Map<number, RawPR | null>();
  const runs: Run[] = [];
  const ordered = [...raw.values()].sort((a, b) =>
    a.created_at.localeCompare(b.created_at),
  );
  async function detail(n: number) {
    if (!pulls.has(n))
      pulls.set(n, await read<RawPR>("/pulls/" + n, "PR " + n));
    return pulls.get(n);
  }
  if (pr) await detail(pr);
  for (const r of ordered) {
    if (halted) break;
    let refs = r.pull_requests ?? [];
    if (
      !refs.length &&
      r.event === "pull_request" &&
      /^[a-f0-9]{40,64}$/.test(r.head_sha)
    ) {
      const candidates = await read<RawPR[]>(
        "/commits/" + r.head_sha + "/pulls?per_page=100",
        "Commit for run " + r.id,
      );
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
    if (pr && number !== pr) continue;
    if (!r.run_attempt) {
      gaps.add("Missing attempt for run " + r.id);
      continue;
    }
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
      runs.push({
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
  }
  const summaries: Scan["pulls"] = [];
  for (const [number, p] of pulls) {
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
      gaps: [...gaps],
    },
    "GitHub metadata",
  );
}
