# Liquid Glass Verification

Run this focused evidence pass after the ordinary Compose runtime loop. Fix package/activity, device and API, orientation, locale, theme, font scale, source-state identifier, and deterministic data before comparing captures.

## Source-Conditioned Background Matrix

List the backgrounds actually used by the selected source slice. Verify glass over each required class: bright, dark, image, and video. Include a class only when source evidence shows the selected glass over it or the explicit user request requires it; do not create a multi-background or multi-API golden matrix for unrelated states.

For every included class, capture the named source state and matching Android state with the same content and interaction state. Check shape, hierarchy, tint role, highlight, foreground sharpness, and contrast. For image/video, also check that the effect samples the current bounded background rather than a stale or misaligned frame.

## Required Evidence

1. **Active tier:** Expose a debug/test report from the private selector and record `Agsl`, `RenderEffect`, or `TonalFallback`, API/device, background class, and selection reason beside each Android screenshot. Do not expose tier selection in product UI or public composable parameters.
2. **Pressed behavior:** Exercise `GlassButton` and each interactive `GlassSurface`. Confirm native ripple/press feedback, enabled state, role, label, focus, keyboard activation where applicable, and a minimum 48 dp target. Foreground content must remain sharp while pressed.
3. **Scroll behavior:** Scroll the representative list or pager in both directions. Confirm glass remains clipped and aligned, stable keys retain state, no stale background appears, and non-glass rows remain ordinary Compose UI.
4. **Grouped work:** Use a debug renderer counter, allocation log, or focused implementation inspection to prove one shared offscreen/background input per `GlassGroup` and no independent blur or shader allocation on every scrolling item. This is a structural check, not a frame-time profile.
5. **Contrast and semantics:** Check foreground legibility in every source-needed background and state. Capture a fresh UI hierarchy and verify labels, roles, enabled/selected state, focus order, TalkBack meaning, bounds, and observable handles. Confirm system bars/insets, IME, navigation, and system/predictive back still use Android behavior.
6. **Fallback:** Force `TonalFallback` through the private test/debug policy without changing any `GlassSurface`, `GlassGroup`, or `GlassButton` call. Capture a mandatory fallback screenshot and report the trigger. Verify an opaque-enough tonal surface, unchanged hierarchy/semantics, and legible contrast.

Add focused selector tests for API eligibility and for capability failure, power limits, reduced transparency, reduced motion, and illegible contrast choosing `TonalFallback`. Exercise an advanced-tier failure path when that tier exists; it must render fallback rather than blank or preserve a broken effect.

## Scope Boundary

Full profiling is explicitly deferred. Do not add Perfetto, Macrobenchmark, a frame trace, a broad frame-time gate, or a multi-API golden suite to this task. Record a visible or structural failure and open separate performance work only when focused verification exposes a concrete problem.

## Completion Record

Report activation evidence, background classes included and omitted with reasons, active tier per capture, pressed/scroll results, grouped offscreen-work evidence, contrast and hierarchy paths, fallback trigger, and the mandatory fallback screenshot path. A build, preview, active-tier screenshot without fallback, or fallback screenshot without semantics is incomplete.
