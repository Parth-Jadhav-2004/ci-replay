import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { analyze, type Report } from "./analyze.js";
import { collect, currentRepo } from "./github.js";
import { init, initText } from "./init.js";
import { preflight, samples, settings } from "./preflight.js";
import {
  baseline,
  compare,
  comparison,
  markdown,
  preflightText,
} from "./report.js";
import { input, parse, readJSON } from "./schema.js";

const usage = `CI Replay
  init      [--agent codex|claude-code|cursor|all] [--global] [--update] [--dry-run]
            Detect agents in the target directory, defaulting to Codex.
            --update replaces only recognized, unmodified earlier releases.
  audit     [--input export.json | --repo owner/repo] [--days 30] [--brief] [--save summary.json] [--export runs.json]
  replay    --pr NUMBER [same sources as audit]
  optimize  --plan [same sources as audit] [--brief]
  preflight [--base REF] [--dry-run | --approve FINGERPRINT | --revoke ID | --record]
  compare   --baseline before.json --current after.json
Add --json to any command. Live reads use GitHub.com credentials. Run at the repository root.`;
const string = { type: "string" } as const,
  flag = { type: "boolean" } as const;
const read = (file: string) => readJSON(readFileSync(file, "utf8"));
function integer(value: string | undefined, name: string) {
  if (
    !value ||
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(+value) ||
    +value < 1
  )
    throw new Error("Expected a positive --" + name + ".");
  return +value;
}
function brief(report: Report): Report {
  return {
    ...report,
    findings: report.findings.slice(0, 5),
    timeline: report.timeline.map((push) => ({
      ...push,
      attempts: push.attempts.map((attempt) => ({
        ...attempt,
        jobs: attempt.jobs.filter(
          (job) => job.conclusion !== "success" || job.setupFailure,
        ),
      })),
    })),
  };
}
async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (!mode || mode === "--help" || args.includes("--help"))
    return console.log(usage);
  const { values: v } = parseArgs({
    args,
    options: {
      agent: string,
      global: flag,
      update: flag,
      repo: string,
      days: string,
      pr: string,
      input: string,
      json: flag,
      brief: flag,
      plan: flag,
      "dry-run": flag,
      record: flag,
      approve: string,
      revoke: string,
      base: string,
      baseline: string,
      current: string,
      save: string,
      export: string,
    },
  });
  const allowed: Record<string, string[]> = {
    init: ["agent", "global", "update", "dry-run"],
    audit: ["brief"],
    replay: ["pr"],
    optimize: ["plan", "brief"],
    preflight: ["base", "dry-run", "approve", "revoke", "record"],
    compare: ["baseline", "current"],
  };
  if (!Object.hasOwn(allowed, mode)) throw new Error(usage);
  const permitted = [
    "json",
    ...allowed[mode],
    ...(["audit", "replay", "optimize"].includes(mode)
      ? ["input", "repo", "days", "export", "save"]
      : []),
  ];
  for (const k of Object.keys(v))
    if (!permitted.includes(k) || v[k as keyof typeof v] === "")
      throw new Error("Invalid --" + k + " for " + mode);
  function print<T>(report: T, render: (report: T) => string) {
    console.log(v.json ? JSON.stringify(report, null, 2) : render(report));
  }
  if (mode === "init") return print(init(v), initText);
  if (mode === "preflight") {
    if (
      [v.approve, v.revoke, v.record, v["dry-run"]].filter(Boolean).length > 1
    )
      throw new Error("Select one preflight action.");
    const r = await preflight(settings(), v);
    print(r, preflightText);
    if (!r.ok) process.exitCode = 1;
    return;
  }
  if (mode === "compare") {
    if (!v.baseline || !v.current)
      throw new Error("Provide --baseline and --current.");
    return print(compare(read(v.baseline), read(v.current)), comparison);
  }
  if (mode === "optimize" && !v.plan)
    throw new Error("Use optimize --plan for a read-only recommendation.");
  if (v.input && (v.repo || v.days))
    throw new Error(
      "An offline input already specifies the repository and window.",
    );
  const pr = mode === "replay" ? integer(v.pr, "pr") : undefined;
  const days = integer(v.days ?? "30", "days");
  if (days > 3650) throw new Error("Choose a window up to 3650 days.");
  const data = v.input
    ? parse(input, read(v.input), "export")
    : await collect(v.repo ?? currentRepo(), days, pr);
  const report = analyze(data, settings(), samples(), pr);
  const save = (file: string, x: unknown) =>
    writeFileSync(file, JSON.stringify(x, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  if (v.export) save(v.export, data);
  if (v.save) save(v.save, baseline(report));
  print(v.brief ? brief(report) : report, markdown);
}
main().catch((e) => {
  const message = e instanceof Error ? e.message : "Unexpected error";
  if (process.argv.includes("--json"))
    console.error(JSON.stringify({ error: message }));
  else console.error("ci-replay: " + message);
  process.exitCode = 2;
});
