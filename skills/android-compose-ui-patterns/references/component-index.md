# App Shell And Component Index

Use this reference to choose the app shell, inset owner, and closest Android component before implementing a SwiftUI observation.

## Shell Ownership

System insets are applied once at the app shell, not copied from iOS values.

- Call `enableEdgeToEdge()` in the host activity and keep system-bar icon appearance consistent with the active Android theme.
- Put global top bars, bottom navigation, snackbars, and safe-drawing inset policy in one `Scaffold` owner.
- Pass `Scaffold`'s `innerPadding` into the navigation host once. Destination screens must not add another `safeDrawingPadding()` or copy source safe-area numbers.
- Let a form container add `imePadding()` when needed; IME movement is input behavior, not a second system-bar inset policy.
- Keep host bottom navigation outside a feature screen when it was outside the observed SwiftUI view.

```kotlin
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            AppTheme {
                AppShell()
            }
        }
    }
}

@Composable
fun AppShell() {
    val navController = rememberNavController()

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        contentWindowInsets = WindowInsets.safeDrawing,
        topBar = { AppTopBar() },
        bottomBar = { AppBottomBar(navController) },
    ) { innerPadding ->
        AppNavHost(
            navController = navController,
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        )
    }
}
```

If the existing host already consumes insets, preserve that policy and do not introduce this shell again. Verify edge-to-edge on the target API level, orientation, theme, and navigation mode.

## Component Decisions

| Observed SwiftUI concern | Compose starting point | Decision |
| --- | --- | --- |
| `NavigationStack` / destination | `NavHost` and typed `composable` | Keep route parsing and `NavController` at the host boundary. |
| `TabView` navigation | `NavigationBar` plus top-level graphs | Preserve one history per tab and restore selected destinations. |
| Page-style `TabView` | `HorizontalPager` | Key pages by domain identity; expose settled page as state. |
| `ScrollView` with a short fixed body | `Column.verticalScroll` | Use only when all children should compose eagerly. |
| Long or dynamic collection | `LazyColumn`, `LazyRow`, or grid | Supply stable keys and useful content types. |
| `List` sections | Lazy container with explicit headers | Preserve app grouping; use Android dividers and interaction feedback. |
| `Form` / text entry | Material text fields and screen-owned focus | Model value, validation, focus, and IME events explicitly. |
| `sheet` | `ModalBottomSheet`, `Dialog`, or destination | Choose by task semantics, not the source presentation name. |
| `alert` / confirmation | `AlertDialog` | Keep destructive confirmation and dismissal as events. |
| `safeAreaInset` | App-shell bars or Android `WindowInsets` | Never translate measured iOS padding literally. |
| `GeometryReader` | Constraints, arrangement, or window class | Use the smallest Android adaptation primitive that explains the layout. |
| `AsyncImage` | Existing project image loader | Preserve loading, content, empty, and error states. |

## Identity And Platform Differences

Preserve source copy, ordering, color roles, spacing relationships, shape intent, and asset meaning. Record Android-native font metrics, Material interaction feedback, system icons, keyboard behavior, and back handling as platform substitutions when they visibly differ. Do not imitate iOS system chrome, fonts, symbols, or gesture regions inside app content.

Before leaving the shell decision, identify exactly which layer owns top/bottom bars, safe drawing, IME movement, and destination content. Two owners for any inset are a defect.
