# Baselines

Comparisons use only the same target, scenario, device fingerprint, ABI, SDK,
display, metric set, and reviewed relative threshold. Over-threshold evidence
is `regressed`, not a command failure. Missing or unstable metrics are
`inconclusive`; a present incompatible baseline is `blocked`.

First-baseline updates require an external `passed` summary. Existing config
replacement is manual-only in this runtime, so review the exact preview and
commit it deliberately. Never normalize a regression by replacing its
baseline.
