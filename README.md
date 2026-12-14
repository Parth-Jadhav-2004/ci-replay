# CI Replay

[![CI](https://github.com/Parth-Jadhav-2004/ci-replay/actions/workflows/ci.yml/badge.svg)](https://github.com/Parth-Jadhav-2004/ci-replay/actions/workflows/ci.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Find recurring GitHub Actions failures in TypeScript pull requests. Replay each push, try one reviewed local check and measure what happens next. CI Replay works as a **Codex skill** or a **standalone CLI**.

[Download the skill ZIP](https://github.com/Parth-Jadhav-2004/ci-replay/releases/latest/download/ci-replay.zip) · [Latest release](https://github.com/Parth-Jadhav-2004/ci-replay/releases/latest) · [How the numbers work](ci-replay/references/analysis.md)

## Quick start

Use Node.js 22.20 or later. From your project root, install the skill for Codex with the npm CLI.

```sh
npx --package=https://github.com/Parth-Jadhav-2004/ci-replay/releases/download/v1.1.0/ci-replay-1.1.0.tgz ci-replay init
```

The installer copies the skill, compiled CLI, references and demos into `.agents/skills/ci-replay/`. Try **“Use $ci-replay to replay PR 42 from the bundled offline demo.”** No GitHub credentials are needed for this example.

After [installing the CLI](#install-the-cli), use the shorter commands below.

| To install or preview | Command |
| --- | --- |
| Preview without writing files | `ci-replay init --dry-run` |
| Codex for your user account | `ci-replay init --global` |
| Claude Code in this project | `ci-replay init --agent claude-code` |
| Cursor in this project | `ci-replay init --agent cursor` |

Use `--global` with any agent to install under your home directory. Claude Code uses `.claude/skills/` and Cursor uses `.cursor/skills/`. Repeating the command leaves identical files alone. If an earlier version or custom copy exists, back it up and move it aside before installing an update. Installation never creates approvals, Git hooks or repository rules.

You can also install the skill straight from GitHub with `npx skills add Parth-Jadhav-2004/ci-replay -a codex`.

## Try it offline

Use Node.js 22.20 or later. Extract the download and run these commands from the folder containing `ci-replay/`. The same commands work from a clone of this repository. The compiled script includes its runtime dependencies.

```sh
node ci-replay/scripts/ci-replay.mjs audit --input ci-replay/assets/demo.json
node ci-replay/scripts/ci-replay.mjs replay --pr 42 --input ci-replay/assets/demo.json
node ci-replay/scripts/ci-replay.mjs optimize --plan --input ci-replay/assets/demo-multi-pr.json
```

The synthetic PR shows how a first failure differs from total runner usage.

| Push | First failed check | Runner minutes across all jobs |
| --- | --- | ---: |
| 1 | typecheck | 4 |
| 2 | typecheck | 5 |
| 3 | lint | 3 |
| 4 | typecheck | 4 |
| 5 | All passed | 6 |

Type checking failed first on **3 of 5 pushes**. Those pushes used **13 of 22 runner minutes**. The failures could have different causes, and the minutes don't establish savings. One PR provides too little evidence for a permanent rule. The second fixture adds PR 43, which brings type checking to four affected pushes across two PRs. Verify the equivalent local command before trying it.

## Manual installation for Codex

Extract the ZIP and place the entire `ci-replay` folder under `~/.agents/skills/` for your account, or `.agents/skills/` in a trusted project. On Windows the user folder is `%USERPROFILE%\.agents\skills\ci-replay`. Check that `SKILL.md` sits directly in that folder. Restart Codex if discovery needs a refresh. See [Codex skills](https://developers.openai.com/codex/skills/).

Alternatively, ask Codex to install from the repository.

```text
Use $skill-installer to install https://github.com/Parth-Jadhav-2004/ci-replay/tree/main/ci-replay
```

Try these prompts in Codex.

> Use $ci-replay to replay PR 42 from the bundled offline demo. Explain the first failure on each push.

> Audit the last 30 days of GitHub Actions here. Propose one local check and leave the repository unchanged.

> Use $ci-replay to compare before.json and after.json. Should we keep the trial?

Installation adds no Git hooks, scheduled tasks or repository rules. Remove the installed folder to uninstall the skill.

## Install the CLI

Install the CLI globally with npm. The CLI and skill run the same bundled file.

```sh
npm install --global https://github.com/Parth-Jadhav-2004/ci-replay/releases/download/v1.1.0/ci-replay-1.1.0.tgz
ci-replay --help
```

For an offline installation, download the CLI tarball from [GitHub Releases](https://github.com/Parth-Jadhav-2004/ci-replay/releases) and pass its local path to `npm install --global`. Uninstall with `npm uninstall --global ci-replay`.

## Audit your repository

Run at the Git root with an existing GitHub CLI login or a read-only GitHub.com token in `GH_TOKEN` or `GITHUB_TOKEN`. Use Actions and Pull requests read access, plus Contents read for the commit fallback. The default target is the current origin over 30 days. Prefer a narrow window on busy repositories.

```sh
ci-replay audit
ci-replay audit --repo owner/repo --days 7 --export ../runs.json --save ../before.json
ci-replay replay --input ../runs.json --pr 42
ci-replay optimize --plan --input ../runs.json --json
```

All commands support `--json`. Audit, replay and optimize read metadata without checking out historical code, retrieving logs or starting workflows. The report flags missing data and keeps unlinked runs in repository totals. GitHub does not always prove the opening push. The live first-push metric uses an opening-run timing proxy. See [data sources and limitations](ci-replay/references/github-actions.md).

Use `--export` for a reusable [metadata input](ci-replay/assets/input.schema.json) and `--save` for a smaller comparison summary. Keep both outside the repository. Use synthetic fixtures for public examples. No telemetry or upload is performed.

## Try one local check

Confirm the exact workflow, job name, working directory and package script first. In a trusted checkout, add a mapping to `.ci-replay/config.json`. This example assumes a root `typecheck` script.

```json
{
  "checks": [{
    "id": "web-typecheck",
    "workflow": ".github/workflows/ci.yml",
    "job": "typecheck",
    "paths": ["src/**/*.ts", "src/**/*.tsx", "tsconfig*.json", "package.json", "package-lock.json"],
    "argv": ["npm", "run", "typecheck"],
    "timeoutSeconds": 120
  }]
}
```

1. Change a matching file and run `ci-replay preflight --dry-run`. For committed changes without an upstream, pass `--base origin/main` throughout.
2. Inspect the executable, script, package hooks, dependencies, timeout and matching files. If you trust them, replace `FINGERPRINT` in `ci-replay preflight --approve FINGERPRINT` with the displayed digest. Approval is local and runs nothing.
3. Run `ci-replay preflight`. Add `--record` to keep timing and outcome history for the trial. A docs-only change should match nothing.
4. After the next full week, run `ci-replay audit --days 7 --save ../after.json`, then `ci-replay compare --baseline ../before.json --current ../after.json`. Review sample sizes, coverage and local overhead. Extend small trials.

Checks run as your OS user. Review changes to scripts and dependencies even with a saved approval. A clean environment cannot isolate untrusted code. See [preflight and recovery](ci-replay/references/preflight.md) and the [configuration schema](ci-replay/assets/config.schema.json).

To undo the trial, run `ci-replay preflight --revoke web-typecheck` and remove only the rule and any instruction you added. Hosted checks stay in place.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for builds, tests and a disposable end-to-end exercise. Released under the [MIT license](LICENSE). The bundled CLI includes [Zod](ci-replay/scripts/ZOD-LICENSE).
