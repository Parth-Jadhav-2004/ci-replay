<div align="center">

# CI Replay

**Find the GitHub Actions failures that keep coming back, and catch them before you push.**

[![npm](https://img.shields.io/npm/v/ci-replay?color=cb3837&logo=npm)](https://www.npmjs.com/package/ci-replay)
[![CI](https://github.com/Parth-Jadhav-2004/ci-replay/actions/workflows/ci.yml/badge.svg)](https://github.com/Parth-Jadhav-2004/ci-replay/actions/workflows/ci.yml)
[![Node](https://img.shields.io/node/v/ci-replay?color=339933&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An agent skill for **Codex**, **Claude Code** and **Cursor**.

</div>

## Install

```sh
npx ci-replay@latest init
```

CI Replay detects which agents your project uses and installs the skill for each one. If it finds no agent files, it defaults to Codex. Add `--global` to detect agents in your home directory and install the skill for all your projects.

Requires Node.js 22.20 or later. To pick an agent yourself, use `--agent codex`, `--agent claude-code`, `--agent cursor` or `--agent all`.

To upgrade an unmodified installation, run `npx ci-replay@latest init --update`. CI Replay leaves customized copies untouched.

## Use it

Ask your agent to run CI Replay from your project root.

| Agent               | Prompt       |
| ------------------- | ------------ |
| Claude Code, Cursor | `/ci-replay` |
| Codex               | `$ci-replay` |

It reviews the last 30 days of pull requests and answers three questions.

- **What fails first?** Which checks break on the first push of a PR.
- **Did a rerun pass?** Whether the same check passed on the same commit, a sign the failure may be intermittent.
- **What does it cost?** How much runner time those pushes used.

When a pattern repeats, it suggests one check you could run before your next push.

## Example

Condensed output from the bundled synthetic demo data.

```text
CI Replay · example/tiny-web

First pushes: 0/1 passed (0%)
Runner time:  22 min

- typecheck failed first on 3/5 pushes (13 runner min across all jobs)
- lint      failed first on 1/5 pushes  (3 runner min across all jobs)
```

## Safe by default

- The audit reads GitHub metadata. It changes no files and runs none of your project's code.
- It uses a GitHub login or token you already have. It never starts a login or prints credentials.
- A local pre-push check runs only after you approve that exact command.

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up. Report security issues [privately](SECURITY.md).

## License

[MIT](LICENSE) © Parth Jadhav
