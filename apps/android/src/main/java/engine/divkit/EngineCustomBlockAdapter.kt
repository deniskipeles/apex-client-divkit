package engine.divkit

import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.runtime.staticCompositionLocalOf
import engine.ui.WorkspaceTheme
import com.yandex.div.core.DivCustomContainerViewAdapter
import com.yandex.div.core.expression.variables.DivVariableController
import com.yandex.div.core.state.DivStatePath
import com.yandex.div.core.view2.Div2View
import com.yandex.div.json.expressions.ExpressionResolver
import com.yandex.div2.DivCustom
import engine.state.CardVariables
import engine.state.EngineStateBridge
import engine.ui.SduiCustomBlocks
import engine.ui.blockVariables
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.util.WeakHashMap

/**
 * Renders the `custom` blocks DivKit has no primitive for.
 *
 * DivKit hands over a [DivCustom] and expects a `View`; a block is a Compose composable, so the
 * view is a [ComposeView]. `custom_props` is raw JSON — DivKit only evaluates expressions in the
 * typed fields it knows — so a block evaluates its own props against the same variables DivKit
 * renders with.
 */
internal class EngineCustomBlockAdapter(
    private val dispatch: suspend (url: String, payload: String?) -> Unit,
    private val controller: () -> DivVariableController,
) : DivCustomContainerViewAdapter {

    /** `DivCustom` per hosted view. ComposeView is final, so the model lives beside it. */
    private val nodes = WeakHashMap<View, MutableState<DivCustom?>>()

    override fun isCustomTypeSupported(customType: String): Boolean = SduiCustomBlocks.supports(customType)

    override fun createView(
        div: DivCustom,
        divView: Div2View,
        resolver: ExpressionResolver,
        state: DivStatePath,
    ): View {
        val view = ComposeView(divView.context)
        val node = mutableStateOf<DivCustom?>(div)
        nodes[view] = node
        view.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
        view.setContent {
            // A block that renders card JSON (a nav page, a sheet) hands the controller down, so
            // the nested view resolves the card's own variables instead of an empty controller.
            CompositionLocalProvider(LocalDivVariableController provides controller()) {
                WorkspaceTheme {
                    CustomBlockContent(node, dispatch)
                }
            }
        }
        return view
    }

    override fun bindView(
        view: View,
        div: DivCustom,
        divView: Div2View,
        resolver: ExpressionResolver,
        state: DivStatePath,
    ) {
        nodes[view]?.value = div
    }

    override fun release(view: View, div: DivCustom) {
        nodes.remove(view)
        // DivKit recycles custom views; a composition left running would keep animating (and, in
        // tests, keep the main looper busy) after the block is gone.
        (view as? ComposeView)?.disposeComposition()
    }
}

/** The controller of the card the block is rendered in; null outside a card. */
val LocalDivVariableController = staticCompositionLocalOf<DivVariableController?> { null }

@Composable
private fun CustomBlockContent(
    node: MutableState<DivCustom?>,
    dispatch: suspend (url: String, payload: String?) -> Unit,
) {
    val div = node.value ?: return
    // `custom_props` is re-parsed only when DivKit hands over a different node; every variable
    // tick otherwise rebuilt the whole block tree, list rows included.
    val props = remember(div) { div.customProps.toJsonObject() }
    val bridgeState by EngineStateBridge.state.collectAsState()
    val cardState by CardVariables.state.collectAsState()
    SduiCustomBlocks.Content(
        customType = div.customType ?: return,
        props = props,
        // `custom_props` is raw JSON a block evaluates itself, so it needs the card's variables
        // too — `pos_view` and `qty_1` never reach `EngineStateBridge`, which is scoped. The
        // bridge wins for a name both maps hold: it is what the engine last wrote, while the
        // mirror keeps the value the card declared until the next controller sync — a stale
        // `'[]'` there left a `json_list` showing the previous cart after an add.
        variables = blockVariables(bridgeState, cardState),
        dispatch = dispatch,
    )
}

/** `custom_props` is an `org.json` bag; the blocks read kotlinx JSON like the rest of the engine. */
internal fun org.json.JSONObject?.toJsonObject(): JsonObject =
    this?.let { runCatching { Json.parseToJsonElement(it.toString()).jsonObject }.getOrNull() }
        ?: JsonObject(emptyMap())
