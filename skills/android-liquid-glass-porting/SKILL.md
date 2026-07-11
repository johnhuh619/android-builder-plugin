---
name: android-liquid-glass-porting
description: Use when SwiftUI source code or evidence contains glassEffect, GlassEffectContainer, interactive or prominent glass, glassEffectID, glass unions or morphing, or the user explicitly requests Liquid Glass.
---

# Android Liquid Glass Porting

Activate only when source code/evidence contains glassEffect,
GlassEffectContainer, interactive/prominent glass, glassEffectID, glass unions
or morphing, or when the user explicitly requests Liquid Glass. Otherwise
return to `android-compose-ui-patterns`.

## Porting Contract

1. Read [Source intent mapping](references/source-mapping.md). Record the source evidence and intent before choosing an Android effect. Translucency, blur, or a glass-like screenshot alone does not activate this skill.
2. Build the ordinary hierarchy, layout, state, navigation, and accessibility behavior with `android-compose-ui-patterns`. Wrap glass surfaces and controls only within code-confirmed or exact user-requested boundaries; never expand to adjacent surfaces.
3. Use only the focused app-owned boundary `GlassSurface`, `GlassGroup`, and `GlassButton`. Do not replace it with a general `VisualMaterial`, `MaterialBackdropHost`, or renderer-specific public API.
4. Read [Rendering tiers](references/rendering-tiers.md). Keep `Agsl`, `RenderEffect`, and `TonalFallback` selection private so capability and fallback changes never alter call sites.
5. Read [Verification](references/verification.md). Report the active tier and prove the required source states, interaction, grouping, semantics, contrast, and fallback screenshot. Full profiling is deferred.

## Invariants

- `GlassGroup` owns effect grouping and merge distance; layout containers continue to own arrangement spacing. Share offscreen work across the group and never install independent blur on every scrolling item.
- Keep foreground text, icons, and controls sharp. Effects render behind content and preserve source hierarchy, shape, tint intent, and prominence.
- Capability failure, power limits, reduced transparency, reduced motion, or illegible contrast select `TonalFallback` without changing `GlassSurface`, `GlassGroup`, or `GlassButton` usage.
- Preserve Material or project-native ripple, focus, keyboard, TalkBack semantics, 48 dp touch targets, system bars and insets, IME behavior, navigation, and system/predictive back. A glass wrapper must not replace or intercept these Android behaviors.

## Platform And Asset Safety

Never copy or redistribute Apple frameworks, Apple fonts, SF Symbols, or protected Apple design assets. Recreate only the observed app-owned intent with Android code, Android typography, Material or appropriately licensed icons, and app-owned or licensed assets.

## Completion Record

Report the activation evidence, source-to-Android intent decisions, wrapped surfaces/groups/buttons, active rendering tier and selection reason, fallback triggers exercised, grouped offscreen-work result, pressed and scroll behavior, contrast and semantics result, and paths to the active-tier and mandatory fallback screenshots.
