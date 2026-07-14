# Device Qualification

Supply one physical `deviceId`; the workflow never selects one for you.
Qualification rejects emulators, offline devices, locked screens, insufficient
battery unless the reviewed policy permits charging, thermal state above the
policy, display mismatches, and baseline fingerprint/ABI/SDK mismatches.

An AVD is useful for source/write-boundary fixture work only. It cannot produce
a comparable baseline, `passed`, or `regressed` quantitative claim.
