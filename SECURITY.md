# Security policy

## Report a vulnerability

[Report privately through GitHub Security Advisories](https://github.com/Parth-Jadhav-2004/ci-replay/security/advisories/new). Please avoid posting sensitive details in a public issue.

Include the CI Replay version, operating system, Node.js version, affected command or agent, expected behavior and what happened. A minimal reproduction with synthetic data is useful. Remove tokens, logs, private URLs and identifying details before sharing anything. If a credential may have been exposed, revoke it with its provider.

## What CI Replay can access

- Audits request GitHub metadata using existing credentials when available. Use read access for Actions and pull requests. Commit lookups may need Contents read access. An offline export stays local.
- Reports can contain private repository names, job names, paths and run links. Keep real reports outside source control.
- Preflight runs approved commands with your operating system permissions. Review the checkout, resolved command, package scripts, hooks and dependencies. Environment filtering does not isolate a process from files or network access. Revoke an approval with `ci-replay preflight --revoke CHECK_ID`.
- Only install releases from the [official repository](https://github.com/Parth-Jadhav-2004/ci-replay) or [npm package](https://www.npmjs.com/package/ci-replay). The installer refuses to update customized or unrecognized copies.

Use the latest release when checking whether an issue is still present. Security fixes are published for the current release line.
