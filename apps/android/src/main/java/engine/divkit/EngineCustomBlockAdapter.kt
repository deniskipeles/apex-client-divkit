package engine.divkit

import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import com.example.ui.theme.MyApplicationTheme
import com.yandex.div.core.DivCustomContainerViewAdapter
import com.yandex.div.core.state.DivStatePath
import com.yandex.div.core.view2.Div2View
import com.yandex.div.json.expressions.ExpressionResolver
import com.yandex.div2.DivCustom
import engine.state.EngineStateBridge
import engine.ui.SduiCustomBlocks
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
    private val dispatch: (url: String, payload: String?) -> Unit,
) : DivCustomContainerViewAdapter {

    /** Set by [DivKitRenderer]: a ComposeView carries no MaterialTheme of its own. */
    val isDark = mutableStateOf(false)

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
            MyApplicationTheme(darkTheme = isDark.value) {
                CustomBlockContent(node, dispatch)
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

@Composable
private fun CustomBlockContent(node: MutableState<DivCustom?>, dispatch: (url: String, payload: String?) -> Unit) {
    val div = node.value ?: return
    val variables by EngineStateBridge.state.collectAsState()
    SduiCustomBlocks.Content(
        customType = div.customType ?: return,
        props = div.customProps.toJsonObject(),
        variables = variables,
        dispatch = dispatch,
    )
}

/** `custom_props` is an `org.json` bag; the blocks read kotlinx JSON like the rest of the engine. */
internal fun org.json.JSONObject?.toJsonObject(): JsonObject =
    this?.let { runCatching { Json.parseToJsonElement(it.toString()).jsonObject }.getOrNull() }
        ?: JsonObject(emptyMap())
