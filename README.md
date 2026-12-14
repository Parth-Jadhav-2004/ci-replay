# CI Replay

CI Replay is a skill for Codex, Claude Code, and Cursor that finds recurring GitHub Actions failures in TypeScript projects.

By default, it reviews the last 30 days of pull requests without changing your repository. It shows which checks failed first, whether reruns passed on the same commit, and how much runner time those pushes used. When a pattern repeats, it suggests one check that could catch the problem before your next push.

## Install the skill

Use Node.js 22.20 or later. Run the command for your agent from the project root.

**Codex**

```sh
npx --yes ci-replay init
```

**Claude Code**

```sh
npx --yes ci-replay init --agent claude-code
```

**Cursor**

```sh
npx --yes ci-replay init --agent cursor
```

Add `--global` to any command to install the skill for all your projects.
