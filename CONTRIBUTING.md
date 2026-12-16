# Contributing

Use Node 22.20+ with npm and Git. Run from the repository root.

```sh
npm ci
npm run format:check
npm test
npm run demo
```

The TypeScript sources live in `src/`. Run `npm run format`, then `npm run build`. Commit the readable CLI, source map and JSON schemas with the source. The skill is self-contained in `skills/ci-replay/`. Avoid relying on a development checkout in its instructions.

## Verification

The automated tests use the shipped CLI, disposable Git repositories and a simulated GitHub API. No credentials are required. GitHub Actions also runs the demo before dependency installation on Windows, macOS and Linux.

For a manual acceptance pass, run `npm run demo` and ask Codex to “Use $ci-replay to replay PR 42 from the bundled offline demo.” Confirm five pushes, 22 total minutes and 13 minutes on pushes with type checking first. Check the two-PR fixture separately with `node skills/ci-replay/scripts/ci-replay.mjs optimize --plan --input skills/ci-replay/assets/demo-multi-pr.json`. A generic request such as “add a toolbar button” should leave CI Replay idle.

Run `$ci-replay` with no arguments in a public GitHub checkout. Expect a read-only 30-day audit without questions. Repeat in a scratch repository without a remote and verify that the agent describes the missing history, inspects available workflows and never substitutes the demo. Check that a requested preflight leaves unapproved commands untouched.

To exercise local approval in a disposable empty folder with the released CLI installed, run these commands.

```sh
git init
npm init -y
npm install --save-dev typescript
npm pkg set "scripts.typecheck=tsc --noEmit --skipLibCheck src/index.ts"
mkdir src
mkdir .ci-replay
```

Copy the [example mapping](skills/ci-replay/references/preflight.md) into `.ci-replay/config.json` and set `argv` to `["npm", "run", "typecheck"]`. Add `node_modules/` to `.gitignore` and create `src/index.ts` containing `const n: number = 1;`. Stage and commit this disposable project. A new README file alone should leave `ci-replay preflight --dry-run` empty.

Change the line to `const n: number = "wrong";`. Follow the [preflight review and approval steps](skills/ci-replay/references/preflight.md). Run `ci-replay preflight --record` and confirm a type error and exit 1. Change the value to `2` and repeat to see a pass. Edit the package script and confirm approval becomes stale. Revoke the rule and remove the mapping. The automated exercise also checks comparison summaries, timeouts, credential filtering and rollback.

For live validation, use a public TypeScript repository with recent PR activity and a small window. Reconcile at least three PR numbers, historical heads, attempts, job IDs, conclusions and timestamps against the Actions API. Never commit live exports or credentials.

## Packaging

Run `npm pack` for the standalone CLI. For a skill archive, use `git archive --format=zip --prefix=ci-replay/ -o ci-replay.zip HEAD:skills/ci-replay`. Extract in a clean directory and run `node ci-replay/scripts/ci-replay.mjs audit --input ci-replay/assets/demo.json` before release. Keep real identifiers and logs out of examples.

## Upgrades and releases

1. Fetch tags so the upgrade tests can reconstruct v1.2.1 and v1.3.0. Before changing a released bundle, compute its fingerprint from the verified release archive and npm package with `npm run fingerprint -- path/to/ci-replay`. Register each distinct digest in `src/init.ts` with its release number. Never derive these values from a user's installed copy. Older releases used different line endings in some archives.
2. Update the version in the package and lockfile, update [CHANGELOG.md](CHANGELOG.md), and run the checks above. Test `init --update --dry-run` and `init --update` on an untouched old installation and a customized copy. Verify that the customized copy stays intact.
3. The npm trusted publisher for `ci-replay` uses owner `Parth-Jadhav-2004`, repository `ci-replay`, workflow `publish.yml` and direct publish permission. No environment or npm token is required. Only maintainers should push release tags.
4. After CI passes on the intended commit, push its matching stable version tag (for example `v1.3.0`). The [release workflow](.github/workflows/publish.yml) tests the tag, verifies the version, rebuilds and checks the bundle, and runs `npm publish --provenance` on a GitHub-hosted runner. Verify the package version, attestations and clean installation after registry processing. Publish the ZIP, npm tarball and SHA-256 checksums as GitHub release assets.
