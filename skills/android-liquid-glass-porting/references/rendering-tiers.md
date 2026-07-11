# Rendering Tiers

Keep the app-facing API stable and select the renderer internally. The declarations below are the required app-owned contract; the three composable signatures are the complete public call-site boundary, and implementation bodies are omitted.

```kotlin
internal enum class GlassRenderingTier { Agsl, RenderEffect, TonalFallback }

@Composable
fun GlassSurface(
    modifier: Modifier = Modifier,
    interactive: Boolean = false,
    content: @Composable BoxScope.() -> Unit,
)

@Composable
fun GlassGroup(
    mergeDistance: Dp,
    content: @Composable () -> Unit,
)

@Composable
fun GlassButton(
    onClick: () -> Unit,
    prominent: Boolean = false,
    content: @Composable RowScope.() -> Unit,
)
```

`GlassRenderingTier` stays internal because renderer capability is an implementation detail, not a product call-site decision. Tier reporting remains debug/test-private so verification can diagnose selection and fallback decisions without making renderer policy a product dependency.

Do not add a tier, shader, blur radius, captured bitmap, platform effect, or Apple API type to the public composable parameters. Keep source tint in app-owned semantic tokens and morph identity in ordinary Compose state/keys so all three tiers render through the same calls.

## Selection Order

1. Select `TonalFallback` first when power limits are active, reduced transparency or reduced motion is requested, current content cannot maintain legible contrast, hardware acceleration/shared input is unavailable, or a required capability has failed.
2. Otherwise select `Agsl` only on Android 13/API 33 or newer after the fixed shader compiles, required uniforms and the single group-owned input bind successfully, and the exact device/background path has passed focused verification.
3. Otherwise select `RenderEffect` only on Android 12/API 31 or newer when the effect reports support and a tested, bounded, group-owned input can be supplied.
4. Select `TonalFallback` for older or unsupported environments. If a selected AGSL or `RenderEffect` path later fails to compile, allocate, bind, or draw, switch directly to `TonalFallback` for that session/state without changing public API calls.

Normal API eligibility is not a failed attempt: API 31-32 may select the supported `RenderEffect` tier without attempting AGSL. Never leave a blank, transparent, stale, or illegible surface while probing capabilities.

## `Agsl`

[AGSL and `RuntimeShader`](https://developer.android.com/develop/ui/views/graphics/agsl) are available from API 33. Use one precompiled, bounded shader treatment per `GlassGroup` only when the app can supply a shared background/input for that group.

The supported treatment may sample that shared input for restrained coordinate displacement/refraction, apply the app-owned tint, and draw a clipped edge highlight. Draw foreground content after the effect so text, icons, ripple, and semantics remain sharp. Bound sampling and uniforms to the group; do not run an independent runtime shader per lazy item or use continuous shader animation when the source has no such motion.

Shader source, uniform names, and compilation are private implementation details. A shader compilation error, missing input, invalid uniform, unsupported draw path, power limit, reduced transparency/motion request, or failed contrast check selects `TonalFallback`.

## `RenderEffect`

Android and Compose [`RenderEffect`](https://developer.android.com/reference/kotlin/androidx/compose/ui/graphics/RenderEffect) support begins at API 31 and includes a capability query. Use one bounded group-owned offscreen/background input, then apply a supported blur treatment plus app-owned tint and clipped highlight/border. Press state may adjust the tonal overlay or highlight while the underlying Material interaction source and ripple remain authoritative.

`RenderEffect` blurs the drawing input it receives. Applying `Modifier.blur` or `graphicsLayer.renderEffect` to `GlassSurface` content alone blurs that content; it does not create a backdrop automatically. If the implementation cannot supply and align a tested shared background input while keeping foreground content separate, select `TonalFallback`. Never capture or blur every row independently during scroll.

## `TonalFallback`

Render the same hierarchy, shape, tint role, spacing, prominence, and controls with a static Material/app tonal surface. Start with an opaque background (`alpha = 1f`) and reduce opacity only when every required background still passes contrast; "static frost" that remains too translucent is not a fallback.

Use tonal elevation, an app-owned border/highlight, and pressed-state color as needed, with no backdrop sampling, blur, refraction, or morph animation. Native ripple, focus, keyboard, TalkBack semantics, touch bounds, and back/system behavior remain unchanged.

## Grouping And Identity

`GlassGroup` shares rendering work and interprets `mergeDistance`; it must not change child layout spacing. Allocate at most one shared offscreen/background input for a group in the selected advanced tier. Lazy children keep stable domain keys and ordinary Compose state. Morph identity and union membership choose transition participants, never rendering resources, accessibility identity, or public API shape.
