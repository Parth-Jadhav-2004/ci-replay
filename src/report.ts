import { z } from "zod";
import { parse, repoName } from "./schema.js";
import type { Report } from "./analyze.js";
import type { preflight } from "./preflight.js";

const count = z.int().nonnegative(),
  seconds = z.number().nonnegative().nullable(),
  rate = z.number().min(0).max(1).nullable();
const summary = z
  .object({
    version: z.literal(1),
    repo: repoName,
    repoId: count,
    since: z.iso.datetime({ offset: true }),
    until: z.iso.datetime({ offset: true }),
    pr: count.nullable(),
    coverage: z.object({
      prs: count,
      runs: count,
      unlinkedRuns: count,
      missingTimes: count,
      gaps: z.array(z.string()),
      excluded: z.object({
        incomplete: count,
        cancelled: count,
        missing: count,
      }),
    }),
    metrics: z.object({
      eligible: count,
      passed: count,
      firstPushPassRate: rate,
      runnerMinutes: z.number().nonnegative(),
      merged: count,
      minutesPerMergedPR: seconds,
    }),
    local: z.array(
      z.object({
        id: z.string().regex(/^[\w-]+$/),
        runs: count,
        failureRate: rate,
        medianSeconds: seconds,
      }),
    ),
  })
  .refine(
    (s) =>
      Date.parse(s.until) > Date.parse(s.since) &&
      s.metrics.passed <= s.metrics.eligible,
  );
export function baseline(report: Report) {
  return parse(summary, report, "baseline");
}
type Summary = z.infer<typeof summary>;
export function compare(before: unknown, after: unknown) {
  const a = parse(summary, before, "baseline"),
    b = parse(summary, after, "current");
  const issues: string[] = [];
  const duration = (s: Summary) => Date.parse(s.until) - Date.parse(s.since);
  const size = (s: Summary) => s.metrics.eligible;
  if (a.repoId !== b.repoId || a.pr !== b.pr) issues.push("different targets");
  if (duration(a) !== duration(b)) issues.push("unequal windows");
  if (Date.parse(b.since) < Date.parse(a.until))
    issues.push("overlapping or reversed windows");
  if (
    [a, b].some(
      (s) =>
        s.coverage.gaps.length ||
        s.coverage.missingTimes ||
        s.coverage.unlinkedRuns ||
        Object.values(s.coverage.excluded).some(Boolean),
    )
  )
    issues.push("incomplete coverage");
  if (Math.min(size(a), size(b)) < 5)
    issues.push("fewer than five eligible PRs");
  if (Math.min(size(a), size(b)) < 0.75 * Math.max(size(a), size(b)))
    issues.push("materially different samples");
  const delta =
    (b.metrics.firstPushPassRate ?? 0) - (a.metrics.firstPushPassRate ?? 0);
  const verdict = issues.length
    ? "Inconclusive"
    : delta > 0
      ? "Higher first-push pass rate"
      : delta < 0
        ? "Lower first-push pass rate"
        : "Unchanged first-push pass rate";
  return { baseline: a, current: b, issues, verdict };
}
const value = (n: number | null) => (n === null ? "unknown" : String(n));
const percent = (n: number | null) =>
  n === null ? "unknown" : Math.round(n * 100) + "%";
const safe = (s: string) =>
  s
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/[\\<>`|*_\[\]]/g, "\\$&");
function local(s: Summary) {
  return s.local.length
    ? s.local
        .map(
          (h) =>
            "- " +
            safe(h.id) +
            ": " +
            h.runs +
            " local runs, median " +
            value(h.medianSeconds) +
            " s, " +
            percent(h.failureRate) +
            " failed",
        )
        .join("\n")
    : "Local overhead unknown.";
}
function metrics(s: Summary) {
  const m = s.metrics,
    c = s.coverage;
  return [
    s.since + " to " + s.until,
    "Coverage: " +
      c.prs +
      " PRs, " +
      c.runs +
      " runs, " +
      c.unlinkedRuns +
      " unlinked, " +
      c.missingTimes +
      " missing durations.",
    ...c.gaps.map((g) => "- Gap: " + safe(g)),
    "First pushes: " +
      m.passed +
      "/" +
      m.eligible +
      " passed (" +
      percent(m.firstPushPassRate) +
      "). Excluded: " +
      c.excluded.incomplete +
      " incomplete, " +
      c.excluded.cancelled +
      " cancelled, " +
      c.excluded.missing +
      " missing.",
    "Runner time: " +
      m.runnerMinutes +
      " min. Per merged PR: " +
      value(m.minutesPerMergedPR) +
      " min (" +
      m.merged +
      " PRs).",
    local(s),
  ];
}
export function comparison(c: ReturnType<typeof compare>) {
  return [
    "# " + c.verdict,
    ...c.issues.map((i) => "- " + i),
    "## Baseline",
    ...metrics(c.baseline),
    "## Current",
    ...metrics(c.current),
    "Descriptive comparison only. Extend small samples before changing a rule.",
  ].join("\n\n");
}
export function markdown(r: Report) {
  const m = r.metrics;
  const lines = [
    "# CI Replay · " + safe(r.repo) + (r.pr ? " · PR #" + r.pr : ""),
    ...metrics(r),
    "Feedback medians (s): from push " +
      value(m.medianPushFeedbackSeconds) +
      ", from run creation " +
      value(m.medianRunFeedbackSeconds) +
      ".",
    "Review " +
      m.overlaps +
      " overlapping pushes and " +
      m.duplicateTriggers +
      " possible duplicate triggers.",
    "Qualifies at " +
      r.thresholds.pushes +
      " qualifying pushes across " +
      r.thresholds.prs +
      " PRs.",
    ...m.firstFailures.map(
      (f) =>
        "- " +
        safe(f.job) +
        " in " +
        safe(f.workflow) +
        " failed first on " +
        f.pushes +
        "/" +
        m.pushes +
        " pushes (" +
        f.runnerMinutes +
        " runner min across all jobs).",
    ),
    "## " + safe(r.action),
    ...r.findings
      .slice(0, 5)
      .map(
        (f) =>
          "- " +
          safe(f.workflow) +
          " / " +
          safe(f.job) +
          " · " +
          f.pushes +
          " qualifying pushes across " +
          f.prs.length +
          " PRs, " +
          f.failedReruns +
          " failed reruns, " +
          f.possibleIntermittent +
          " possible intermittent, " +
          f.setupOrOther +
          " setup or other. " +
          f.links.map((u) => "[Run](" + u + ")").join(" "),
      ),
    "Job names cannot establish a shared cause. Runner minutes are observed usage, not savings.",
  ];
  if (r.pr) {
    if (!r.timeline.length)
      lines.push("No reliably linked pushes in this window.");
    for (const [i, p] of r.timeline.entries()) {
      lines.push(
        "## Push " +
          (i + 1) +
          " · " +
          p.sha +
          " · " +
          p.outcome +
          " · first failure: " +
          safe(p.firstFailure ?? "none observed"),
      );
      for (const a of p.attempts) {
        lines.push(
          "- [" +
            safe(a.workflow) +
            " · " +
            safe(a.event) +
            " · attempt " +
            a.attempt +
            "](" +
            a.url +
            ") " +
            a.createdAt,
          ...a.jobs.map(
            (j) =>
              "  - " +
              safe(j.name) +
              " #" +
              j.id +
              " · " +
              safe(j.conclusion ?? j.status) +
              " · " +
              (j.startedAt ?? "?") +
              " to " +
              (j.completedAt ?? "?"),
          ),
        );
      }
    }
  }
  return lines.join("\n\n");
}
export function preflightText(r: Awaited<ReturnType<typeof preflight>>) {
  return [
    "# Local checks in " + safe(r.root),
    "Base: " + safe(r.base ?? "working tree and index only"),
    r.message,
    ...r.checks.flatMap((c) => [
      "## " +
        c.id +
        " · " +
        c.status +
        (c.seconds !== null ? " (" + c.seconds + " s)" : ""),
      "Matched " +
        JSON.stringify(c.matched) +
        " against " +
        JSON.stringify(c.patterns),
      "Command " +
        JSON.stringify(c.argv) +
        " · timeout " +
        c.timeoutSeconds +
        " s",
      "Scripts " + JSON.stringify(c.scripts),
      "Fingerprint " + c.fingerprint,
    ]),
  ].join("\n\n");
}
