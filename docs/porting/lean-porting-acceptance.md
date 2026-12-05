# Lean Porting Acceptance

**Status:** PASS
**Run date:** 2026-07-12
**Run ID:** `20260712-060529`

This acceptance run proves the Lean Porting Core against one real SwiftUI screen. It is a representative vertical-slice proof, not a claim that the complete product has been ported.

> Recorded with plugin 0.1.0. Its runner also called the session-default tools that 0.2.0 removed; with 0.2.0 the same flow passes `cwd`, `deviceId`, and output paths explicitly. The 0.2.0 change was not re-run against this source screen.

## Scope

| Item | Value |
| --- | --- |
| Source Git root | `/Users/johnhuh619/projects/sm-dokilabs-v2/frontend2` |
| Read-only iOS root | `/Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/IOS` |
| Source screen | `dokilabs/Views/SettingsDetailView.swift` |
| Source support | `dokilabs/Theme/AppTheme.swift`, `dokilabs/Models/Models.swift` |
| Source state IDs | `settings-detail-initial`, `settings-detail-scrolled` |
| Source device | iPhone 17 Pro, iOS 26.5, portrait, light theme, Korean content |
| Temporary target | `LeanPortAcceptance`, outside the product repository |
| Target package | `com.dokilabs.portacceptance` |
| Target device | `phase2_api36`, portrait |
| Interaction | One upward swipe through the settings list |
| Liquid Glass | Not present in this source slice; glass guidance was not activated |

Build iOS Apps built and launched the existing `dokilabs` scheme, continued through the existing guest route, navigated to Settings Detail, and captured the top and scrolled source states without changing iOS source. The Xcode build completed with non-blocking warnings.

## Reproduction

The temporary target was created through `handleScaffoldComposeApp`. A fresh control invocation with the same scaffold inputs retained its handler result, exact 17-file inventory, and successful untouched build result. The accepted Android run used the same-process runner stored with the ignored evidence:

```bash
npm --prefix mcp-server run build
source .superpowers/acceptance/current.env
PLUGIN_ROOT="$PWD" \
TARGET_ROOT="$TARGET" \
OUTPUT_DIR="$OUT" \
AVD_NAME=phase2_api36 \
node "$OUT/android-acceptance.mjs"
```

The runner calls the plugin handlers for doctor, session defaults, owned-emulator startup, build, APK discovery, install, launch, screenshots, UI hierarchies, swipe, logcat, session cleanup, and owned-emulator shutdown. The final `android-acceptance.log` records `PASS` for all 14 reported stages, including cleanup.

## Results

| Check | Result |
| --- | --- |
| Read-only iOS source build and two-state capture | PASS |
| Fresh exact 17-file Compose control scaffold in a temporary directory | PASS |
| Fresh untouched control-scaffold build | PASS |
| Settings Detail Compose implementation build | PASS |
| API 23-compatible package launch, install, and foreground UI | PASS |
| Fresh hierarchy package equals `com.dokilabs.portacceptance` | PASS |
| Initial Android screenshot and fresh hierarchy | PASS |
| Upward swipe and scrolled screenshot with fresh hierarchy | PASS |
| Header, three sections, and nine rows in source order | PASS |
| Source colors, visible borders, 16 dp corners, and circular icon wells | PASS |
| Scroll semantics, stable test tags, and 48 dp-class touch targets | PASS |
| Material substitutions for Apple-owned SF Symbols | PASS |
| Bounded package-filtered logcat capture | PASS |
| MCP registry remains exactly 38 tools | PASS |
| iOS source status and all 7,065 file hashes unchanged | PASS |
| `frontend2/AND` absent before and after | PASS |
| No ADB device or `phase2_api36` process after cleanup | PASS |

The two Android hierarchies expose `settings-list` as scrollable. Their visible row tags cover `settings-row-0` through `settings-row-8` across the initial and interacted states, and no bottom-navigation labels remain in the target. The source images are 368 x 800; target images are 1080 x 2400. All four states were inspected for structure, spacing, color, typography hierarchy, content, and interaction intent.

The desktop image surface intermittently displayed black overlays while presenting otherwise identical PNG bytes. `image-pixel-audit.txt` decodes the actual files with AppKit: all four have zero non-opaque samples, zero rows with at least 80% near-black pixels, and light background/card RGB values at normalized midpoints. The retained PNG files, rather than the transient conversation rendering, are the acceptance artifacts.

## Evidence

Runtime evidence is intentionally ignored by Git and remains under:

```text
.superpowers/acceptance/20260712-060529/
```

The primary evidence files are:

- `source-initial.png` and `source-scrolled.png`
- `target-initial.png` and `target-scrolled.png`
- `target-initial.xml` and `target-scrolled.xml`
- `port-manifest.yaml`
- `android-acceptance.mjs` and `android-acceptance.log`
- `scaffold-control-result.json`, `scaffold-control-files.txt`, and `scaffold-control-build.json`
- `image-pixel-audit.swift` and `image-pixel-audit.txt`
- `hierarchy-package-audit.mjs` and `hierarchy-package-audit.json`
- `ios-before.txt`, `ios-after.txt`, and full before/after iOS hash lists
- `and-presence-before.txt`, `and-presence-after.txt`, and empty AND status/hash baselines
- `adb-before.txt`, `adb-after.txt`, `emulator-before.txt`, and `emulator-after.txt`

The product repository's actual Git root is `frontend2`, not its parent. The safety commands use paths relative to that root. Because `frontend2/AND` did not exist at either boundary, the acceptance condition is stronger than an unchanged working tree: no product Android directory was created at all.

## Intentional Differences

- Android system font metrics replace SF Pro metrics.
- Material icons replace Apple SF Symbols.
- Android status and navigation bars remain platform-native.
- Android system back, ripple, focus, and accessibility semantics remain Android-owned.
- The toolbar back action is a no-op fixture event because navigation was outside this slice.
- The bottom navigation visible in the running source app belongs to its surrounding app shell, not `SettingsDetailView`, and is excluded from this fixture.
- No backend, authentication, networking, billing, release signing, or store workflow was added.

## Findings Resolved

Android 36.1 exposed a real launch defect: a package-only Monkey launch could select a physical system-key event and exit with code 251 on the physical-keyless AVD. Package-only launch now sets `--pct-syskeys 0`, preserving the Android 6/API 23-compatible Monkey path; an explicitly supplied Activity uses `am start -W`. Unit tests lock both command forms, and the final live run proves the package-only path on Android 36.1.

The temporary port also exposed an unnecessary explicit `weight` import during its first feature build. Removing that target-only import restored compilation; no plugin scaffold or product source was changed for that correction. A transient iOS source capture was discarded and recaptured before comparison.

## Acceptance Boundary

This run establishes that the plugin can scaffold native Compose, consume real Build iOS Apps evidence, port one representative SwiftUI slice, preserve the source tree, and produce reviewable Android evidence. Full-app parity still requires repeating the manifest and evidence gate slice by slice, with API contracts and product navigation added only when those scopes are approved.
