# Interpreting CI Replay

Group by repository, PR and recorded head SHA. Order pushes by the earliest associated run creation. Multiple runs of the same head are grouped, so pushing an identical SHA twice cannot be distinguished. Each run ID, attempt and job ID counts once. Matrix jobs remain separate. Unknown or mixed attribution stays unknown unless explicit consistent labels are supplied in the export.

- **First-push pass rate** uses each PR's first observed head and attempt one across all linked workflows. Only completed successes pass. Missing, skipped, cancelled and incomplete outcomes are excluded and counted. Live coverage uses a conservative proxy for the opening push, a linked run created within two minutes of PR creation inside the window. This cannot prove no push was missed. A collection gap suppresses first-push and merged-PR denominators. Imported histories can explicitly set `firstKnown` and `complete`.
- **Runner minutes** sum valid job intervals across all attempts, including parallel jobs, divided by 60. Missing and reversed times are excluded and counted. Per merged PR uses only linked complete histories. Live scans also require an observed current head. These are execution times, never an invoice or recoverable savings.
- **Feedback** ends at the earliest recorded failed completion or the last success of a passing first attempt. Report median seconds from recorded push and from workflow creation separately. Missing timestamps can hide an earlier failure. Concurrent failures may have independent causes.
- **Recurrence** groups exact workflow path and job name. Confirm package, matrix options and command equivalence before treating a name as a common check. Count distinct first-attempt failing heads and PRs. Reruns are separate. A same-SHA recovery or setup/other failure warrants investigation and blocks automatic recommendations. Review possible overlapping pushes and duplicate triggers without presuming waste. Preserve deployments and releases.

## One action

Start with at least three qualifying pushes on at least two PRs. Override with positive `minPushes` and `minPRs` in the config. Prefer one confirmed fast mapping with local measurements. For a name-only lead, inspect the command, working directory, versions, prerequisites, relevant paths and scripts yourself. If equivalence remains uncertain, report what is missing and leave the mapping unapproved. If no pattern qualifies, explain the observation without adding a permanent rule.

## Follow-up

On request, save a baseline and compare with the next complete week of equal length, using the same selected workflows and equivalent PR populations. Use `preflight --record` during the trial if authorized. A summary includes local measurements dated inside the window at the current checkout. A missing measurement is unknown. Review counts, median seconds and failure rate, including whether local failures were relevant. A directional change does not establish causation.

The CLI marks different targets, unequal, overlapping or reversed periods, incomplete coverage, fewer than five eligible PRs per period, or a sample shrinking below 75% of the larger one as inconclusive. Extend small samples. If a check adds time without catching useful failures, suggest narrowing or retiring it and show a diff reverting only the trial.
