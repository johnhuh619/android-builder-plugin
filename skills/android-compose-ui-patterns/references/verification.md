# Runtime Verification

Use this reference after implementing a Compose state or interaction. Previews and `assembleDebug` alone are not runtime proof.

## Fix The Comparison Context

Record the package, activity, device profile, API level, orientation, locale, theme, font scale, and source-state identifier. Use deterministic fixture data for both the initial and interacted state. A comparison with different context is inconclusive.

## Required Runtime Loop

1. Run `detect_project`; confirm the intended project, module, variant, package, and launch activity.
2. Run `list_devices`; require an explicit device when more than one is available.
3. Run `build_install_launch`, or `assemble_debug`, `find_apk`, and `install_apk` separately when the module, package, or APK must be chosen explicitly. Stop if the intended artifact was not installed.
4. Run `launch_app`. Capture a bounded `capture_logcat` window for launch failures or crashes; do not treat the launch result as package or activity evidence.
5. After launch, capture a fresh `dump_ui_hierarchy` and verify the hierarchy package equals the detected `applicationId` before foreground/evidence PASS and before interaction. Stop if it does not match. Then navigate to the named initial fixture state and capture `screenshot` plus another fresh `dump_ui_hierarchy` after the UI settles.
6. Inspect the screenshot for layout, content, typography, color, assets, system bars/insets, and visible state. Inspect hierarchy for labels, roles/states where exposed, bounds, 48 dp targets, and stable automation handles.
7. Locate a representative control with `find_ui_element` and act with `tap_element` or the matching input tool. Prefer visible text/content descriptions and exposed test tags over coordinates.
8. Call `wait_for_ui` for the expected observable state with a new `outputPath`, then capture a second `screenshot`. Never reuse the initial hierarchy after interaction.
9. Verify the behavior transition and compare both Android visual states with their named source evidence. Exercise system back, keyboard/IME, scrolling, reduced motion, rotation/window adaptation, deep links, or playback when the implemented slice includes them.
10. Refine the implementation and repeat the same fixed-context loop. Keep before/after artifacts from the successful run.

Use `android-debugger-agent` for the durable build, install, launch, screenshot, hierarchy, and interaction evidence. Use `record_screen` when a transition or animation is part of the slice. `android-emulator-browser` can show the device beside the chat, but mirror frames do not replace saved artifacts.

## Evidence Gate

A state passes only when all are true:

- The expected package is installed and launched without a blocking crash.
- A fresh post-launch hierarchy proves that its package equals the detected `applicationId` before any interaction.
- The screenshot shows the named visual state under the recorded context.
- The fresh hierarchy exposes required user-facing semantics and repeatable handles.
- The representative action reaches the expected second state.
- The second screenshot and hierarchy prove both behavior and visual output.
- Intentional Android substitutions are recorded with a reason.

On failure, report the exact failed step, tool classification/output, and artifact paths. Do not claim runtime verification from a preview, compilation, a stale hierarchy, or a single unexercised screenshot.
