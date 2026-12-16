import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { delimiter, isAbsolute, join, matchesGlob, sep } from "node:path";
import { homedir } from "node:os";
import {
  config,
  readJSON,
  parse,
  sample,
  type Check,
  type Sample,
  type Config,
} from "./schema.js";

const win = process.platform === "win32";
const root = realpathSync.native(process.cwd());
const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
const state = join(homedir(), ".ci-replay-state", hash(root));
const history = join(state, "history.jsonl");
function localFile(file: string) {
  const resolved = realpathSync.native(file);
  if (!resolved.startsWith(root + sep) || !statSync(resolved).isFile())
    throw new Error("Expected regular file inside the checkout.");
  return resolved;
}
export function settings(): Config {
  const path = ".ci-replay/config.json";
  if (!existsSync(path)) return { checks: [] };
  return parse(
    config,
    readJSON(readFileSync(localFile(path), "utf8")),
    "config",
  );
}
export function samples(): Sample[] {
  if (!existsSync(history)) return [];
  const result: Sample[] = [];
  for (const [index, line] of readFileSync(history, "utf8")
    .split("\n")
    .entries()) {
    if (!line) continue;
    try {
      result.push(parse(sample, readJSON(line), "history"));
    } catch (error) {
      throw new Error(
        "Invalid local history at " +
          history +
          " line " +
          (index + 1) +
          ": " +
          (error instanceof Error ? error.message : "Invalid entry"),
      );
    }
  }
  return result;
}
function git(...args: string[]) {
  try {
    return execFileSync("git", ["-c", "core.fsmonitor=false", ...args], {
      encoding: "utf8",
      stdio: "pipe",
      maxBuffer: 32 * 1024 * 1024,
      timeout: 15000,
    });
  } catch (error) {
    if (
      args[0] === "config" &&
      args[1] === "--get" &&
      (error as { status?: number }).status === 1
    )
      return "";
    throw new Error(
      "Cannot determine Git changes. Check the repository and fetch the base commit if the clone is shallow.",
    );
  }
}
function files(...args: string[]) {
  return git(...args)
    .split("\0")
    .filter(Boolean);
}
function changed(base?: string) {
  const paths = new Set(
    files("ls-files", "-z", "--others", "--exclude-standard"),
  );
  const diff = (...revs: string[]) =>
    files(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      "--name-only",
      "-z",
      ...revs,
      "--",
    );
  for (const path of [...diff(), ...diff("--cached")]) paths.add(path);
  if (!base) {
    const branch = git("branch", "--show-current").trim();
    const tracked =
      branch && git("config", "--get", "branch." + branch + ".merge");
    try {
      base = git(
        "rev-parse",
        "--verify",
        "--end-of-options",
        (tracked ? "@{upstream}" : "refs/remotes/origin/HEAD") + "^{commit}",
      ).trim();
    } catch {
      if (tracked)
        throw new Error(
          "Cannot resolve the configured upstream. Fetch it or specify --base.",
        );
    }
  }
  if (base) {
    const ref = git(
      "rev-parse",
      "--verify",
      "--end-of-options",
      base + "^{commit}",
    ).trim();
    for (const path of diff(ref + "...HEAD")) paths.add(path);
  }
  return { paths: [...paths], base: base ?? null };
}
function command(c: Check) {
  const [tool, ...args] = c.argv;
  if (
    tool === "node" &&
    args.length &&
    /\.[cm]?js$/.test(args[0]) &&
    !args[0].startsWith("-")
  ) {
    return {
      exe: process.execPath,
      args: [localFile(args[0]), ...args.slice(1)],
      scripts: {},
      entry: localFile(args[0]),
    };
  }
  const name = args[0] === "run" ? args[1] : args[0];
  if (
    !["npm", "pnpm", "yarn"].includes(tool) ||
    !name ||
    !/^\w[\w:.-]*$/.test(name) ||
    args.length !== (args[0] === "run" ? 2 : 1)
  )
    throw new Error(
      "Use node <file.js> [args] or npm, pnpm or yarn with one package script.",
    );
  const scripts = readJSON(readFileSync(localFile("package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  if (typeof scripts?.scripts?.[name] !== "string")
    throw new Error("Package script missing for " + c.id);
  const hooks = Object.fromEntries(
    ["pre" + name, name, "post" + name]
      .filter((k) => Object.hasOwn(scripts.scripts!, k))
      .map((k) => [k, scripts.scripts![k]]),
  );
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
  for (const dir of dirs) {
    const entries = win
      ? [
          tool + ".exe",
          "node_modules/" +
            tool +
            "/bin/" +
            (
              {
                npm: "npm-cli.js",
                pnpm: "pnpm.cjs",
                yarn: "yarn.js",
              } as Record<string, string>
            )[tool],
          "node_modules/corepack/dist/" + tool + ".js",
        ]
      : [tool];
    for (const file of entries) {
      const path = join(dir, file);
      if (!existsSync(path) || !statSync(path).isFile()) continue;
      const entry = realpathSync(path);
      const viaNode = win && /\.[cm]?js$/.test(entry);
      return {
        exe: viaNode ? process.execPath : entry,
        args: [...(viaNode ? [entry] : []), "run", name],
        scripts: hooks,
        entry,
      };
    }
  }
  throw new Error(
    tool + " unavailable. Install a trusted package manager and retry.",
  );
}
function review(c: Check) {
  const cmd = command(c);
  const paths = new Set(
    files(
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
    ).filter((f) =>
      /(^|\/)(package\.json|.*lock.*\b(?:json|yaml|yml)|yarn\.lock|\.npmrc|\.yarnrc.*|pnpm-workspace.yaml|tsconfig.*\.json|.*\.config\.[\w.]+|scripts\/.*|\.github\/workflows\/.*)$/.test(
        f,
      ),
    ),
  );
  for (const f of [
    "package.json",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "node_modules/.package-lock.json",
    "node_modules/.pnpm/lock.yaml",
    ".npmrc",
    c.workflow,
  ])
    if (existsSync(f)) paths.add(f);
  for (const script of Object.values(cmd.scripts)) {
    if (typeof script !== "string") throw new Error("Invalid package script.");
    for (const part of script.matchAll(
      /(?:^|\s)(?:node|tsx|ts-node|bash|sh|pwsh)\s+['"]?([\w./-]+\.(?:[cm]?[jt]s|sh|ps1))(?=$|[\s'"])/g,
    )) {
      if (!isAbsolute(part[1]) && !part[1].includes("..")) paths.add(part[1]);
    }
  }
  const dependencies = [...paths]
    .sort()
    .map((f) => [f, existsSync(f) ? hash(readFileSync(localFile(f))) : null]);
  const fingerprint = hash(
    JSON.stringify([
      root,
      c,
      cmd,
      hash(readFileSync(cmd.exe)),
      cmd.entry === cmd.exe ? null : hash(readFileSync(cmd.entry)),
      dependencies,
      process.env.PATH,
    ]),
  );
  const file = join(state, hash(c.id) + ".approval");
  return {
    cmd,
    fingerprint,
    file,
    approved: existsSync(file) && readFileSync(file, "utf8") === fingerprint,
  };
}
function execute(
  cmd: ReturnType<typeof command>,
  seconds: number,
): Promise<string> {
  const env: NodeJS.ProcessEnv = {
    CI: "true",
    COREPACK_ENABLE_NETWORK: "0",
    npm_config_offline: "true",
  };
  for (const name of [
    "PATH",
    "SystemRoot",
    "WINDIR",
    "PATHEXT",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
    "HOME",
    "USERPROFILE",
    "LOCALAPPDATA",
    "APPDATA",
    "ComSpec",
  ])
    if (process.env[name]) env[name] = process.env[name];
  return new Promise((resolve) => {
    const child = spawn(cmd.exe, cmd.args, {
      env,
      cwd: root,
      shell: false,
      windowsHide: true,
      detached: !win,
      stdio: ["ignore", 2, 2],
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (!child.pid) return;
      try {
        if (win)
          execFileSync(
            join(process.env.SystemRoot!, "System32", "taskkill.exe"),
            ["/pid", String(child.pid), "/t", "/f"],
            { windowsHide: true, stdio: "ignore", timeout: 5000 },
          );
        else process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, seconds * 1000);
    child.once("error", () => {
      clearTimeout(timer);
      resolve("could not start");
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve(timedOut ? "timed out" : code === 0 ? "passed" : "failed");
    });
  });
}
export async function preflight(
  cfg: Config,
  options: {
    base?: string;
    approve?: string;
    revoke?: string;
    "dry-run"?: boolean;
    record?: boolean;
  },
) {
  // Git and Node can spell the same Windows path with long and short names.
  let atRoot = false;
  try {
    atRoot =
      !git("rev-parse", "--show-prefix").trim() &&
      git("rev-parse", "--is-inside-work-tree").trim() === "true";
  } catch {}
  if (!atRoot) throw new Error("Run preflight at the repository root.");
  if (state.startsWith(root + sep))
    throw new Error("Approval storage must be outside the checkout.");
  if (options.revoke) {
    rmSync(join(state, hash(options.revoke) + ".approval"), { force: true });
    return {
      root,
      base: null,
      checks: [],
      message: "Approval removed.",
      ok: true,
    };
  }
  const { paths, base } = changed(options.base);
  const checks = [];
  for (const c of cfg.checks) {
    const matched = paths.filter((path) =>
      c.paths.some((pattern) => matchesGlob(path, pattern)),
    );
    if (!matched.length) continue;
    const { cmd, fingerprint, file, approved } = review(c);
    let status = approved ? "approved" : "needs approval";
    let seconds: number | null = null;
    if (options.approve === fingerprint) {
      mkdirSync(state, { recursive: true, mode: 0o700 });
      writeFileSync(file, fingerprint, { mode: 0o600 });
      status = "approval saved";
    } else if (approved && !options["dry-run"] && !options.approve) {
      const start = performance.now();
      status = await execute(cmd, c.timeoutSeconds);
      seconds = Math.round(performance.now() - start) / 1000;
      if (options.record)
        appendFileSync(
          history,
          JSON.stringify({
            id: c.id,
            at: new Date().toISOString(),
            seconds,
            passed: status === "passed",
          }) + "\n",
          { mode: 0o600 },
        );
    }
    checks.push({
      id: c.id,
      matched,
      patterns: c.paths,
      argv: [cmd.exe, ...cmd.args],
      scripts: cmd.scripts,
      timeoutSeconds: c.timeoutSeconds,
      fingerprint,
      status,
      seconds,
    });
  }
  if (options.approve && !checks.some((c) => c.status === "approval saved"))
    throw new Error("No matching fingerprint. Review a fresh --dry-run.");
  return {
    root,
    base,
    checks,
    message: !checks.length
      ? "No matching checks."
      : options["dry-run"]
        ? "Review the resolved command and script before approval."
        : options.approve
          ? "Approval saved for the matching fingerprint."
          : checks.some((c) => c.status === "needs approval")
            ? "Some matching checks need approval before execution."
            : checks.every((c) => c.status === "passed")
              ? "Approved checks passed."
              : "Some approved checks failed or could not complete.",
    ok:
      !!options["dry-run"] ||
      !!options.approve ||
      checks.every((c) => c.status === "passed"),
  };
}
