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

// Only copy distribution files, even when invoked from a customized skill.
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
];
const roots = {
  codex: ".agents",
  "claude-code": ".claude",
  cursor: ".cursor",
};

function directory(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && !info.isDirectory())
    throw new Error("Expected a directory without symlinks at " + path);
  return !!info;
}

export function init(options: {
  agent?: string;
  global?: boolean;
  "dry-run"?: boolean;
}) {
  const agent = options.agent ?? "codex";
  if (!Object.hasOwn(roots, agent))
    throw new Error("Choose --agent codex, claude-code or cursor.");
  const base = options.global ? homedir() : process.cwd();
  const root = join(base, roots[agent as keyof typeof roots]);
  const parent = join(root, "skills");
  const target = join(parent, "ci-replay");
  const scope = options.global ? "global" : "project";
  const details = { agent, scope, target, files };
  const source = dirname(import.meta.dirname);
  const contents = files.map((file) => ({
    file,
    data: readFileSync(join(source, file)),
  }));

  // Check each component before following any path in an existing checkout.
  if (directory(root) && directory(parent) && directory(target)) {
    for (const { file, data } of contents) {
      const path = join(target, file);
      if (
        !directory(dirname(path)) ||
        !lstatSync(path, { throwIfNoEntry: false })?.isFile() ||
        !data.equals(readFileSync(path))
      ) {
        throw new Error(
          "Existing skill differs at " +
            path +
            ". Back up the installed folder and move it aside before retrying.",
        );
      }
    }
    return { ...details, status: "already installed" };
  }
  if (options["dry-run"]) return { ...details, status: "would install" };

  mkdirSync(parent, { recursive: true });
  const stage = mkdtempSync(join(parent, ".ci-replay-"));
  try {
    for (const { file, data } of contents) {
      const path = join(stage, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data, {
        flag: "wx",
        mode: file.endsWith(".mjs") ? 0o755 : 0o644,
      });
    }
    renameSync(stage, target);
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
  return { ...details, status: "installed" };
}

export function initText(result: ReturnType<typeof init>) {
  const prompt = result.agent === "codex" ? "$ci-replay" : "/ci-replay";
  return [
    "CI Replay · " +
      result.agent +
      " · " +
      result.scope +
      " · " +
      result.status,
    result.target,
    result.status === "would install"
      ? "No files written. Omit --dry-run to install."
      : "Run " +
        prompt +
        " in your agent to audit the last 30 days of CI in this repository.",
  ].join("\n");
}
