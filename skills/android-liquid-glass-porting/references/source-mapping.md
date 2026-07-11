# Source Intent Mapping

Use this reference only after the root activation gate passes. Record source intent here; do not choose AGSL, `RenderEffect`, blur radii, shader uniforms, or fallback opacity while reading SwiftUI evidence.

## Evidence Before Rendering

Inspect source code and named runtime evidence together. Record the exact view or control, its non-glass hierarchy, shape, visual priority, interaction, transition state, and background. When code markers are absent but the user explicitly requests Liquid Glass, treat the request as activation evidence. Record the exact requested target boundaries and states before mapping Android wrappers. Use visual evidence to describe those requested targets, and do not return solely because visual evidence is the only available artifact. When neither code markers nor an explicit user request activates the skill, an ordinary translucent material, blur, highlight, or glass-like screenshot is not activation; return that work to `android-compose-ui-patterns`.

| SwiftUI evidence | Source intent to preserve | Stable Android mapping before rendering |
| --- | --- | --- |
| `glassEffect` | A specific surface receives glass treatment; record its shape and content boundary. | Keep the content hierarchy intact and wrap only that boundary with `GlassSurface`. |
| `GlassEffectContainer(spacing:)` | Related surfaces share glass composition and may merge within a distance. The value is merge distance, not layout spacing. | Use one `GlassGroup(mergeDistance)` around the related surfaces. Keep `Row`, `Column`, or lazy-container spacing as a separate layout decision. |
| `.interactive()` or other explicit interactive glass | The surface responds to touch, pointer, focus, or press. | Set `GlassSurface(interactive = true)` or use `GlassButton`; retain the native Android control, interaction source, ripple, role, state, and target size. |
| `.buttonStyle(.glass)` | A glass action has ordinary visual priority. | Use `GlassButton(prominent = false)` without changing the action label or semantics. |
| `.buttonStyle(.glassProminent)` or explicit prominent glass | A glass action has stronger visual priority. Prominence is styling, not a new action role. | Use `GlassButton(prominent = true)` while preserving the same Android button semantics and event. |
| `glassEffectID` | A stable source identity participates in a transition. | Carry the same domain identity into Compose state, lazy keys, and the project's transition API. Do not use a list index or renderer object as identity. |
| Glass unions or morphing | Multiple identified surfaces visually join, split, or replace one another across a state change. | Record the participating identities, group, start/end hierarchy, and interruption behavior. Keep that transition outside the rendering-tier API and disable the morph under reduced motion. |
| `.tint(...)` | The source assigns a semantic tint or emphasis to the glass, not a license to copy a platform color resource. | Map it to an app-owned semantic color token consumed by the wrapper implementation. Keep the same token across every rendering tier. |
| Earlier-version or non-glass source branch | The source reveals the required content, ordering, shape, spacing, and interaction when glass is unavailable. | Preserve that hierarchy in all tiers. Use it as fallback intent, but let Android capability and contrast policy choose `TonalFallback`. |

## Intent Record

For every activated element, record:

- source file/state and the exact activating evidence;
- explicit user request and its exact requested target boundaries and states when code markers are absent;
- surface boundary and shape;
- group membership, merge distance, and separately owned layout spacing;
- interactive state and ordinary/prominent priority;
- stable morph identity, participating union, and start/end state when present;
- semantic tint token and foreground content colors;
- the non-glass fallback hierarchy; and
- source-needed bright, dark, image, or video backgrounds.

Do not silently expand an explicit request to adjacent cards, rows, sheets, or bars. Do not invent glass outside code-confirmed or exact user-requested boundaries. A `GlassEffectContainer` fragment does not make the whole screen glass. Do not translate `glassEffectID` into a test tag, accessibility label, shader handle, or public tier parameter; it is transition identity.

## Handoff

After the intent record is complete, use [Rendering tiers](rendering-tiers.md) for the private Android treatment and [Verification](verification.md) for source-conditioned proof. Rendering may degrade; hierarchy, interaction meaning, stable identity, tint role, and Android semantics may not.
