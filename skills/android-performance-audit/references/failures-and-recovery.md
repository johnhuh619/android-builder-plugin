# Failures and Recovery

`blocked` means a policy, ownership, layout, device, or compatibility precondition
failed. `failed` means a required command or capture failed; external partial
evidence remains. `inconclusive` means the command completed without stable,
complete comparison evidence. `regressed` is a valid measurement above its
threshold. `passed` is a valid within-threshold measurement (or a reviewed
missing-baseline candidate), not a universal performance guarantee.

Lint is advisory: record it, then continue a valid measurement. Reinspect and
request a fresh plan after any source, token, identity, ownership, or output
collision conflict.
