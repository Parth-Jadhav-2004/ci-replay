import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fingerprint, readTree } from "./distribution.js";

// Each pair covers the tagged Git tree and npm archive (LF/CRLF metadata).
// Never accept a digest supplied by the checkout being updated.
const previous = new Set([
  // v1.0.0
  "e7dc4d3f83e85c0f47afe57cd73eb90921ea735ebc4de6b017fc39a904eae503",
  "09dfb4eda114d33e27691497aeec83f5fcdb156efb4e5e5d5f8748281f9fdc60",
  // v1.1.0
  "f1c9ffc6277b2e2cec983308686ad223f87acc455f27f201495d204f4e70e76c",
  "be3eb458c0d949be9656e74f4630aa1f864838da54dcfce11c099cbc54a7d180",
  // v1.2.0 and v1.2.1
  "7978224c581ce433169f07cc75b69c6cda841974cd9e8a70764ebaf0e0f63af0",
  "4bfb2dc8d01d4b92bd673c74ead08f56c4fb494b8d01dc7498549f781b0f010e",
  // v1.3.0
  "073097868d33d29f3062eb3ff737dd7074eabc17b1a05c050876355a6fd8b076",
]);

const files = [
  "LICENSE",
  "SKILL.md",
  "agents/openai.yaml",
  "assets/config.schema.json",
  "assets/demo.json",
  "assets/demo-multi-pr.json",
  "assets/input.schema.json",
  "references/analysis.md",
  "references/github-actions.md",
  "references/preflight.md",
  "scripts/ZOD-LICENSE",
  "scripts/ci-replay.mjs",
  "scripts/ci-replay.mjs.map",
];
const roots = {
  codex: ".agents",
  "claude-code": ".claude",
  cursor: ".cursor",
};
type Agent = keyof typeof roots;
const agents = Object.keys(roots) as Agent[];
const markers = {
  codex: [".agents", ".codex", "AGENTS.md"],
  "claude-code": [".claude", "CLAUDE.md"],
  cursor: [".cursor", ".cursorrules"],
};
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

function selectAgents(requested: string | undefined, base: string) {
  if (requested === "all") return agents;
  if (requested !== undefined) {
    if (!Object.hasOwn(roots, requested))
      throw new Error("Choose --agent codex, claude-code, cursor or all.");
    return [requested as Agent];
  }
  const found = agents.filter((agent) =>
    markers[agent].some((marker) => stat(join(base, marker))),
  );
  return found.length ? found : ["codex" as const];
}

function directory(path: string) {
  const info = stat(path);
  if (info && !info.isDirectory())
    throw new Error("Expected a directory without symlinks at " + path);
  return !!info;
}

function installed(target: string) {
  const parent = dirname(target);
  if (!directory(dirname(parent)) || !directory(parent) || !directory(target))
    return null;
  return fingerprint(readTree(target, files));
}

function replace(
  target: string,
  contents: Map<string, Buffer>,
  prior: string | null,
) {
  const parent = dirname(target);
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(join(parent, ".ci-replay-"));
  const staged = join(temp, "new");
  const backup = join(temp, "old");
  try {
    for (const [file, data] of contents) {
      const path = join(staged, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data, {
        flag: "wx",
        mode: file.endsWith(".mjs") ? 0o755 : 0o644,
      });
    }
    if (installed(target) !== prior)
      throw new Error("Installation changed during update at " + target);
    if (prior) renameSync(target, backup);
    try {
      renameSync(staged, target);
    } catch (error) {
      if (prior) renameSync(backup, target);
      throw error;
    }
    if (prior) rmSync(backup, { recursive: true });
  } finally {
    // If rollback itself failed, keep the original intact for manual recovery.
    if (stat(backup))
      throw new Error(
        "Previous skill preserved at " +
          backup +
          ". Inspect it before retrying.",
      );
    rmSync(temp, { recursive: true, force: true });
  }
}

export function init(options: {
  agent?: string;
  global?: boolean;
  update?: boolean;
  "dry-run"?: boolean;
}) {
  const base = options.global ? homedir() : process.cwd();
  const scope = options.global ? "global" : "project";
  const source = dirname(import.meta.dirname);
  const contents = new Map(
    files.map((file) => [file, readFileSync(join(source, file))]),
  );
  const current = fingerprint(contents);
  // Resolve conflicts in all destinations before touching any of them.
  const plans = selectAgents(options.agent, base).map((agent) => {
    const target = join(base, roots[agent], "skills", "ci-replay");
    const prior = installed(target);
    if (prior && prior !== current) {
      if (!previous.has(prior))
        throw new Error(
          "Existing skill differs at " +
            target +
            ". Customized, incomplete or unknown copies are never replaced. Back it up and move it aside to reinstall.",
        );
      if (!options.update)
        throw new Error(
          "An unmodified earlier release is installed at " +
            target +
            ". Run init again with --update.",
        );
    }
    return { agent, target, prior };
  });
  const installations = plans.map(({ agent, target, prior }) => {
    const same = prior === current;
    if (!same && !options["dry-run"]) replace(target, contents, prior);
    const status = same
      ? "already installed"
      : options["dry-run"]
        ? prior
          ? "would update"
          : "would install"
        : prior
          ? "updated"
          : "installed";
    return { agent, target, status };
  });
  // Preserve the original single-agent JSON fields for existing consumers.
  return {
    scope,
    files,
    installations,
    ...(installations.length === 1 ? installations[0] : {}),
  };
}

export function initText(result: ReturnType<typeof init>) {
  return result.installations
    .map(({ agent, status, target }) => {
      const prompt = agent === "codex" ? "$ci-replay" : "/ci-replay";
      return [
        "CI Replay · " + agent + " · " + result.scope + " · " + status,
        target,
        status.startsWith("would ")
          ? "No files written. Omit --dry-run to proceed."
          : "Run " +
            prompt +
            " in your agent to audit the last 30 days of CI in this repository.",
      ].join("\n");
    })
    .join("\n\n");
}
