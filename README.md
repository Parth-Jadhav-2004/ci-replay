<div align="center">

<img src=".github/branding/readme-header.svg" alt="CI Replay" width="696">

# Replay GitHub Actions failures, push by push

Find the check that fails first, see whether it passes on a rerun, and surface one local check worth trying before your next push.

[![npm version](https://img.shields.io/npm/v/ci-replay?style=flat-square&logo=npm)](https://www.npmjs.com/package/ci-replay)
[![CI](https://github.com/Parth-Jadhav-2004/ci-replay/actions/workflows/ci.yml/badge.svg)](https://github.com/Parth-Jadhav-2004/ci-replay/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-51607a?style=flat-square)](LICENSE)

**Codex, Claude Code, Cursor, or a standalone CLI**

[Quick start](#quick-start) · [See a replay](#see-a-replay) · [Releases](https://github.com/Parth-Jadhav-2004/ci-replay/releases)

</div>

## Quick start

From your project root, with **Node.js 22.20 or later**:

```sh
npx ci-replay@latest init
```

Then run `$ci-replay` in **Codex**, or `/ci-replay` in **Claude Code** or **Cursor**. CI Replay detects your project's agents and defaults to Codex when it finds no agent files.

<details>
<summary>Choose an agent, install globally, or update</summary>

- Choose an agent with `--agent codex`, `--agent claude-code`, `--agent cursor`, or `--agent all`.
- Pass `--global` to install for all your projects using the agents detected in your home directory.
- Run `npx ci-replay@latest init --update` to update an unmodified installation. Customized copies are left untouched.

</details>

**CLI only?** Run `npx ci-replay@latest audit` from your Git repository. A live audit uses an existing GitHub login or a read-only token.

## See a replay

**PR #42 · synthetic TypeScript example**

| Push | 01 | 02 | 03 | 04 | 05 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| First failed check | `typecheck` | `typecheck` | `lint` | `typecheck` | All passed |
| Runner time, all jobs | 4 min | 5 min | 3 min | 4 min | 6 min |

**What stands out:** `typecheck` failed first on **3 of 5 pushes**. Those pushes used **13 of 22 runner minutes** across all jobs. That is a place to investigate, not a savings estimate or proof that the failures share a cause.

From a clone of this repository, replay the [bundled fixture](skills/ci-replay/assets/demo.json) offline without a GitHub login:

```sh
node skills/ci-replay/scripts/ci-replay.mjs replay --pr 42 --input skills/ci-replay/assets/demo.json
```

## What CI Replay tells you

| Question | What you get |
| :--- | :--- |
| What keeps failing? | A timeline of PR pushes and the first failed check on each. |
| Did a rerun pass? | Rerun results on the same commit, so you can spot intermittent failures. |
| What might I catch earlier? | One candidate check to try locally when the same pattern repeats. |

By default a live audit looks back 30 days. It reads GitHub metadata without changing files, fetching logs, or running project code. CI Replay uses the GitHub credentials you already have and never starts a login. A local pre-push check runs only after you approve the exact command.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up. Report security issues [privately](SECURITY.md). Released under the [MIT license](LICENSE).

