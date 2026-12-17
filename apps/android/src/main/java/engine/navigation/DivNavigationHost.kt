package engine.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import com.example.ui.SyncSheetDialogBars
import com.example.ui.rememberMaxSheetHeight
import com.yandex.divkit.multiplatform.DivView
import engine.ui.LocalInsideModalSheet

/**
 * Host-side navigation container over the Compose [DivView] renderer.
 *
 * ### What it owns
 *
 * A [DivCardNavigator] (pointer stack plus bounded LRU of card ids), a [NavigationRouter] bound to
 * it, and one [DivView] composition per live card. It answers the two navigation schemes cards use
 * to move between screens and open a bottom sheet — `nav://push|replace|reset|pop` and
 * `sheet://present|dismiss`. Every other scheme a card can emit (`tools://`, `local-db://`,
 * `icons://`, `hardware://`, `workspace://`, `app://`, `div-action://`) is *not* handled here; see
 * "Action routing" below.
 *
 * ### State model
 *
 * Every live card id stays in the composition tree; only the active one is opaque. Keeping
 * inactive cards composed (rather than dropping them) preserves their remembered state — scroll
 * offsets, field focus, in-flight animations — across push/pop. This is the Compose equivalent of
 * iOS `removeFromSuperview()` / a detached `View` subtree, and of the web host keeping a mounted
 * `<DivKit>` under `display: none` (`DivNavigationContainer`).
 *
 * Which ids stay composed is [DivCardNavigator.liveCardIds]: the LRU, capped at [cacheLimit] and
 * never evicting the visible card. A card that falls out of the LRU leaves the composition, so its
 * state is dropped; it re-enters on the next push. Cards are re-derived from [CardRegistry] and
 * never re-parsed, so a push costs a pointer move.
 *
 * ### Sheets
 *
 * A presented sheet is a second DivKit root ([ModalBottomSheet]) over the current canvas, not a
 * stack entry: the active card stays active underneath, `nav://pop` does not dismiss it, and
 * presenting again replaces the sheet id. Both roots read and write the same variables through
 * [engine.state.EngineStateBridge], so a sheet sees the canvas state and vice versa.
 *
 * ### Recompose trigger
 *
 * [DivCardNavigator] is plain Kotlin with no observable state, so the host keeps a [version]
 * counter and bumps it from [NavigationRouter.onChange]; the active id, the live ids and the sheet
 * id are re-read on each bump. [remember] without keys means [initial] and [cacheLimit] are read
 * **once** — changing them on a later composition has no effect. Restart the host by changing its
 * `key` at the call site.
 *
 * ### Action routing
 *
 * `onAction` forwards the URL only (the payload is discarded), and non-navigation URLs are dropped
 * silently because [NavigationRouter.handle] returns `false` for them. This host therefore suits a
 * card tree that navigates, not one that invokes tools; a host that needs both must route through
 * the engine, as the app does today via `SduiEngineViewModel.dispatchDivKitActionAwait`.
 *
 * ### Caveats
 *
 * - Inactive cards are drawn transparent (`alpha(0f)`) *and* marked `INVISIBLE` on their platform
 *   view. Transparency alone only skips drawing: the hidden card stays hit-testable and can
 *   swallow taps meant for the active card, which is how a background page's modal blocked a
 *   button on the page above it. They are ordered first so the active card is drawn on top.
 * - An id without a [CardRegistry] entry renders nothing (the loop skips it), and a sheet whose card
 *   is not registered renders no sheet. Both are silent, matching [NavigationRouter]'s "unresolvable
 *   id is a no-op" contract.
 * - There is no `BackHandler`: system back is the platform's business, so a card that wants to pop
 *   must emit `nav://pop` itself.
 * - [DivCardNavigator] is not thread-safe; compose and mutate it on the main thread. [CardRegistry]
 *   is `@Synchronized`, so registration from a background loader is safe.
 * - The Android app does not mount this host yet: `PosTerminalTab` renders the active card in
 *   `EngineScreen` plus a `ModalBottomSheet` driven by `SduiEngineViewModel`. The web and desktop
 *   shells do use the equivalent `DivNavigationContainer`.
 *
 * @param initial stack to start from, bottom first; the last entry is active. Must be non-empty
 *   ([DivCardNavigator] rejects an empty stack) and every id must already be in [CardRegistry].
 * @param modifier applied to the full-size [Box] that stacks the cards. The host fills the space it
 *   is given, so size it at the call site.
 * @param cacheLimit how many card ids stay composed at once, active card included. Must be at least
 *   1 and the visible card is never evicted. Raise it when a deep stack must keep its scroll
 *   positions; lower it to bound the number of live DivKit renderers.
 *
 * @see DivCardNavigator
 * @see NavigationRouter
 * @see NavigationUrlParser
 * @see CardRegistry
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DivNavigationHost(
    initial: List<CardEntry>,
    modifier: Modifier = Modifier,
    cacheLimit: Int = 8,
) {
    val navigator = remember { DivCardNavigator(initial, cacheLimit) }
    var version by remember { mutableIntStateOf(0) }
    var sheetCardId by remember { mutableStateOf<String?>(null) }

    val router = remember(navigator) {
        NavigationRouter(navigator).apply {
            onChange = { version++ }
            onSheetPresent = { id, _ -> sheetCardId = id }
            onSheetDismiss = { sheetCardId = null }
        }
    }

    // Reading `version` here re-derives the active id after any stack mutation.
    val activeId = remember(version) { navigator.current?.id }
    val liveIds = remember(version) { navigator.liveCardIds }

    Box(modifier = modifier.fillMaxSize()) {
        // Render inactive cards first so the active card is drawn (and hit-tested) on top.
        val ordered = liveIds.sortedBy { it == activeId }
        for (id in ordered) {
            val card = CardRegistry.card(id) ?: continue
            key(id) {
                val isActive = id == activeId
                DivView(
                    cardId = id,
                    jsonData = card.toString(),
                    modifier = Modifier.fillMaxSize().alpha(if (isActive) 1f else 0f),
                    onAction = { url, _ -> router.handle(url) },
                    visible = isActive,
                )
            }
        }
    }

    val sheetId = sheetCardId
    val sheetCard = sheetId?.let { CardRegistry.card(it) }
    if (sheetId != null && sheetCard != null) {
        ModalBottomSheet(
            onDismissRequest = { sheetCardId = null },
            sheetState = rememberModalBottomSheetState(),
            contentWindowInsets = { BottomSheetDefaults.windowInsets },
            modifier = Modifier.fillMaxWidth(),
        ) {
            SyncSheetDialogBars(MaterialTheme.colorScheme.surface)
            CompositionLocalProvider(LocalInsideModalSheet provides true) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = rememberMaxSheetHeight())
                ) {
                    DivView(
                        cardId = sheetId,
                        jsonData = sheetCard.toString(),
                        modifier = Modifier.fillMaxSize(),
                        onAction = { url, _ -> router.handle(url) },
                    )
                }
            }
        }
    }
}
