import type { Scan, Config, Run, Job, Sample } from "./schema.js";

const time = Date.parse;
export const round = (n: number) => Math.round(n * 100) / 100;
const ratio = (n: number, d: number) => (d ? round(n / d) : null);
function median(ns: number[]) {
  const a = ns.sort((a, b) => a - b);
  return a.length
    ? round(
        (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2,
      )
    : null;
}
function duration(j: Job) {
  if (!j.startedAt || !j.completedAt) return null;
  const seconds = (time(j.completedAt) - time(j.startedAt)) / 1000;
  return seconds >= 0 ? seconds : null;
}
const failed = (j: Job) =>
  j.status === "completed" &&
  ["failure", "timed_out", "startup_failure", "action_required"].includes(
    j.conclusion ?? "",
  );
const key = (r: Run, j: Job) => JSON.stringify([r.workflow, j.name]);
function unique(runs: Run[]) {
  const m = new Map<string, Run>();
  const seen = new Set<string>();
  for (const r of runs) {
    const k = r.id + "/" + r.attempt;
    if (!m.has(k)) m.set(k, { ...r, jobs: [] });
    for (const j of r.jobs) {
      const jk = k + "/" + j.id;
      if (!seen.has(jk)) m.get(k)!.jobs.push(j);
      seen.add(jk);
    }
  }
  return [...m.values()].sort(
    (a, b) =>
      time(a.createdAt) - time(b.createdAt) ||
      a.id - b.id ||
      a.attempt - b.attempt,
  );
}
function summarize(attempts: Run[]) {
  const original = attempts.filter((r) => r.attempt === 1);
  const jobs = original.flatMap((r) => r.jobs);
  const failures = jobs
    .filter(failed)
    .filter((j) => j.completedAt)
    .sort((a, b) => time(a.completedAt!) - time(b.completedAt!));
  const incomplete =
    !original.length ||
    original.some((r) => !r.jobs.length) ||
    jobs.some(
      (j) =>
        j.status !== "completed" ||
        (!failed(j) && !["success", "cancelled"].includes(j.conclusion ?? "")),
    );
  const outcome = jobs.some((j) => j.conclusion === "cancelled")
    ? "cancelled"
    : incomplete
      ? "missing"
      : jobs.some(failed)
        ? "failed"
        : "passed";
  const first = failures[0];
  const end = first
    ? time(first.completedAt!)
    : outcome === "passed" && jobs.every((j) => j.completedAt)
      ? Math.max(...jobs.map((j) => time(j.completedAt!)))
      : null;
  const pushed = original.find((r) => r.pushedAt)?.pushedAt;
  const start = time(pushed || attempts[0].createdAt);
  const identities = new Set(attempts.map((r) => r.attribution ?? "unknown"));
  return {
    pr: attempts[0].pr!,
    sha: attempts[0].headSha!,
    createdAt: attempts[0].createdAt,
    attribution: identities.size === 1 ? [...identities][0] : "unknown",
    outcome,
    firstFailure: first?.name ?? null,
    firstWorkflow: first
      ? original.find((r) => r.jobs.includes(first))!.workflow
      : null,
    runFeedbackSeconds:
      end !== null && end >= time(attempts[0].createdAt)
        ? (end - time(attempts[0].createdAt)) / 1000
        : null,
    seconds: attempts
      .flatMap((r) => r.jobs)
      .reduce((n, j) => n + (duration(j) ?? 0), 0),
    feedbackSeconds: end !== null && end >= start ? (end - start) / 1000 : null,
    feedbackFrom: pushed ? "push" : "run creation",
    duplicateTrigger:
      new Set(original.map((r) => r.workflowId)).size < original.length,
    attempts,
  };
}
type Push = ReturnType<typeof summarize>;
function rank(
  pushes: Push[],
  settings: Config,
  history: ReturnType<typeof overhead>,
  complete: boolean,
) {
  const groups = new Map<
    string,
    {
      workflow: string;
      job: string;
      prs: Set<number>;
      pushes: Set<string>;
      first: Set<string>;
      reruns: number;
      intermittent: number;
      setup: number;
      links: Set<string>;
      examples: Map<number, string>;
    }
  >();
  for (const p of pushes) {
    const all = p.attempts.flatMap((r) => r.jobs.map((j) => ({ r, j })));
    for (const { r, j } of all) {
      if (!failed(j)) continue;
      const k = key(r, j);
      if (!groups.has(k))
        groups.set(k, {
          workflow: r.workflow,
          job: j.name,
          prs: new Set(),
          pushes: new Set(),
          first: new Set(),
          reruns: 0,
          intermittent: 0,
          setup: 0,
          links: new Set(),
          examples: new Map(),
        });
      const g = groups.get(k)!;
      g.links.add(r.url);
      if (r.attempt > 1) g.reruns++;
      if (j.setupFailure || j.conclusion !== "failure") {
        g.setup++;
        continue;
      }
      if (
        all.some(
          ({ r: s, j: b }) =>
            key(s, b) === k &&
            s.sha === r.sha &&
            b.conclusion === "success" &&
            ((s.id === r.id && s.attempt > r.attempt) ||
              (b.completedAt &&
                j.completedAt &&
                time(b.completedAt) > time(j.completedAt))),
        )
      ) {
        g.intermittent++;
        continue;
      }
      if (r.attempt > 1) continue;
      g.prs.add(p.pr);
      g.pushes.add(p.pr + "/" + p.sha);
      if (!g.examples.has(p.pr)) g.examples.set(p.pr, r.url);
      if (p.firstFailure === j.name && p.firstWorkflow === r.workflow)
        g.first.add(p.pr + "/" + p.sha);
    }
  }
  const thresholds = {
    pushes: settings.minPushes ?? 3,
    prs: settings.minPRs ?? 2,
  };
  const findings = [...groups.values()]
    .map((g) => {
      const matches = settings.checks.filter(
        (c) => c.workflow === g.workflow && c.job === g.job,
      );
      const mapping = matches.length === 1 ? matches[0] : null;
      const eligible =
        complete &&
        !g.intermittent &&
        !g.setup &&
        g.pushes.size >= thresholds.pushes &&
        g.prs.size >= thresholds.prs;
      const review =
        eligible && (!!mapping || /type[ -]?check|\btsc\b|lint/i.test(g.job));
      return {
        workflow: g.workflow,
        job: g.job,
        prs: [...g.prs],
        pushes: g.pushes.size,
        firstFailures: g.first.size,
        failedReruns: g.reruns,
        possibleIntermittent: g.intermittent,
        setupOrOther: g.setup,
        links: [...new Set([...g.examples.values(), ...g.links])].slice(0, 3),
        review,
        mapping: mapping?.id ?? null,
        localSeconds:
          history.find((h) => h.id === mapping?.id)?.medianSeconds ?? null,
      };
    })
    .sort(
      (a, b) =>
        Number(b.review) - Number(a.review) ||
        Number(!!b.mapping) - Number(!!a.mapping) ||
        (a.localSeconds ?? Infinity) - (b.localSeconds ?? Infinity) ||
        b.pushes - a.pushes ||
        b.prs.length - a.prs.length,
    );
  const candidate = findings.find((f) => f.review);
  const action = candidate
    ? candidate.mapping
      ? "Review scoped preflight " + candidate.mapping + " for " + candidate.job
      : "Verify the local equivalent of " +
        candidate.job +
        " in " +
        candidate.workflow +
        " before proposing a rule."
    : "No repository-wide rule supported.";
  return { thresholds, findings, action };
}
function overhead(samples: Sample[]) {
  return [...new Set(samples.map((s) => s.id))].sort().map((id) => {
    const group = samples.filter((s) => s.id === id);
    return {
      id,
      runs: group.length,
      medianSeconds: median(group.map((s) => s.seconds)),
      failureRate: ratio(group.filter((s) => !s.passed).length, group.length),
    };
  });
}
export function analyze(
  scan: Scan,
  settings: Config,
  samples: Sample[] = [],
  pr?: number,
) {
  const gaps = new Set(scan.gaps);
  const pulls = new Map(
    scan.pulls.filter((p) => !pr || p.number === pr).map((p) => [p.number, p]),
  );
  const runs = unique(scan.runs).filter((r) => !pr || r.pr === pr);
  const groups = new Map<string, Run[]>(),
    unlinked = new Set<number>();
  const attempts = new Map<number, number>();
  for (const r of runs) {
    if ((attempts.get(r.id) ?? 0) + 1 !== r.attempt)
      gaps.add("Missing attempt for run " + r.id);
    attempts.set(r.id, r.attempt);
    if (!r.jobs.length)
      gaps.add("No jobs for run " + r.id + " attempt " + r.attempt);
    if (!r.pr || !r.headSha || !pulls.has(r.pr)) {
      unlinked.add(r.id);
      continue;
    }
    const k = r.pr + "/" + r.headSha;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  const timeline = [...groups.values()].map(summarize);
  const jobs = runs.flatMap((r) => r.jobs);
  const seconds = jobs.reduce((n, j) => n + (duration(j) ?? 0), 0);
  const excluded = { incomplete: 0, cancelled: 0, missing: 0 };
  let passed = 0,
    eligible = 0,
    merged = 0,
    mergedSeconds = 0,
    overlaps = 0;
  for (const pull of pulls.values()) {
    const pushes = timeline.filter((p) => p.pr === pull.number);
    let lastEnd = 0;
    for (const p of pushes) {
      if (lastEnd > time(p.createdAt)) overlaps++;
      for (const r of p.attempts)
        for (const j of r.jobs)
          if (j.completedAt && r.attempt === 1)
            lastEnd = Math.max(lastEnd, time(j.completedAt));
    }
    const first = pushes[0];
    if (!first) excluded.missing++;
    else if (!pull.firstKnown || gaps.size) excluded.incomplete++;
    else if (first.outcome === "cancelled" || first.outcome === "missing")
      excluded[first.outcome]++;
    else {
      eligible++;
      if (first.outcome === "passed") passed++;
    }
    if (
      pull.merged &&
      pull.complete &&
      pull.firstKnown &&
      pushes.length &&
      !gaps.size &&
      pushes.every((p) =>
        p.attempts.every((r) =>
          r.jobs.every((j) => duration(j) !== null && j.status === "completed"),
        ),
      )
    ) {
      merged++;
      mergedSeconds += pushes.reduce((n, p) => n + p.seconds, 0);
    }
  }
  const feedback = (from: string) =>
    median(
      timeline.flatMap((p) =>
        p.feedbackFrom === from && p.feedbackSeconds !== null
          ? [p.feedbackSeconds]
          : [],
      ),
    );
  const local = overhead(
    samples.filter(
      (s) => time(s.at) >= time(scan.since) && time(s.at) < time(scan.until),
    ),
  );
  const firstFailures = [
    ...new Set(
      timeline
        .filter((p) => p.firstFailure)
        .map((p) => JSON.stringify([p.firstFailure, p.firstWorkflow])),
    ),
  ]
    .map((pair) => {
      const [job, workflow] = JSON.parse(pair) as [string, string];
      const pushes = timeline.filter(
        (p) => p.firstFailure === job && p.firstWorkflow === workflow,
      );
      return {
        job,
        workflow,
        pushes: pushes.length,
        runnerMinutes: round(pushes.reduce((n, p) => n + p.seconds, 0) / 60),
      };
    })
    .sort((a, b) => b.pushes - a.pushes || b.runnerMinutes - a.runnerMinutes);
  return {
    version: 1 as const,
    repo: scan.repo,
    repoId: scan.repoId,
    since: scan.since,
    until: scan.until,
    pr: pr ?? null,
    coverage: {
      gaps: [...gaps],
      prs: pulls.size,
      runs: new Set(runs.map((r) => r.id)).size,
      unlinkedRuns: unlinked.size,
      attempts: runs.length,
      missingTimes: jobs.filter((j) => duration(j) === null).length,
      excluded,
    },
    metrics: {
      runnerMinutes: round(seconds / 60),
      pushes: timeline.length,
      passed,
      eligible,
      firstPushPassRate: ratio(passed, eligible),
      merged,
      minutesPerMergedPR: ratio(mergedSeconds / 60, merged),
      medianPushFeedbackSeconds: feedback("push"),
      medianRunFeedbackSeconds: median(
        timeline.flatMap((p) =>
          p.runFeedbackSeconds === null ? [] : [p.runFeedbackSeconds],
        ),
      ),
      overlaps,
      duplicateTriggers: timeline.filter((p) => p.duplicateTrigger).length,
      firstFailures,
    },
    local,
    ...rank(timeline, settings, local, !gaps.size),
    timeline,
  };
}
export type Report = ReturnType<typeof analyze>;
