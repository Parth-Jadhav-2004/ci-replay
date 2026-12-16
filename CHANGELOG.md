# Changelog

## [1.4.0](https://github.com/Parth-Jadhav-2004/ci-replay/compare/v1.3.0...v1.4.0)

- Add `--brief` to `audit` and `optimize` for smaller agent reports, and use it in the default skill workflow.
- Collect GitHub Actions metadata with bounded concurrency, cached PR and commit lookups, fail-fast `--pr` validation and deterministic gaps and pull request ordering. Accept a single GitHub remote when `origin` is absent.
- Improve preflight root and local-history errors, fall back to `origin/HEAD` for committed changes and clarify preflight result messages.
- Recognize v1.3.0 installations in `init --update`, cache npm dependencies in CI and detect untracked distribution files during bundle verification.

## [1.3.0](https://github.com/Parth-Jadhav-2004/ci-replay/compare/v1.2.1...v1.3.0)

- Detect Codex, Claude Code and Cursor from project markers. Use `--agent all` to install all three.
- Add `init --update` for unmodified earlier releases. Modified, incomplete and unknown installations remain untouched.
- Move the distribution to `skills/ci-replay/`. Installed skill locations and the CLI name stay the same.
- Ship readable JavaScript with a source map. Add formatting checks, Dependabot, private security reporting and a tag-triggered npm workflow with provenance.

## [1.2.1](https://github.com/Parth-Jadhav-2004/ci-replay/compare/v1.2.0...v1.2.1)

- Simplify installation instructions on GitHub and npm.

## [1.2.0](https://github.com/Parth-Jadhav-2004/ci-replay/releases/tag/v1.2.0)

- Start a 30-day audit on bare invocation. Try anonymous public GitHub reads and report blocked checks without prompting.

## [1.1.0](https://github.com/Parth-Jadhav-2004/ci-replay/releases/tag/v1.1.0)

- Add project and global skill installation with `ci-replay init` and publish the first npm release.

## [1.0.0](https://github.com/Parth-Jadhav-2004/ci-replay/releases/tag/v1.0.0)

- Introduce GitHub Actions audit, PR replay, local preflight, comparison reports and offline examples.
