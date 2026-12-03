package engine.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LocalLifecycleOwner
import engine.divkit.DivKitRenderer
import engine.divkit.LocalDivVariableController
import engine.state.EngineStateBridge
import kotlinx.serialization.json.JsonObject
import org.json.JSONArray
import org.json.JSONObject
import androidx.compose.runtime.collectAsState

/**
 * Renders a subtree of card JSON through DivKit.
 *
 * A `custom` block owns layout DivKit cannot express — a pinned footer, a sheet, a list whose
 * rows come from a variable — but its *content* is still card JSON. Handing that content back to
 * DivKit keeps one renderer: the block decides where the children go, DivKit decides what they
 * look like.
 */
@Composable
fun NestedDiv(
    items: List<JsonObject>,
    dispatch: (url: String, payload: String?) -> Unit,
    modifier: Modifier = Modifier,
    variables: Map<String, engine.state.DivVariableValue> = emptyMap(),
    matchParentHeight: Boolean = false,
) {
    if (items.isEmpty()) return
    val document = remember(items, variables, matchParentHeight) {
        containerDocument(
            JSONArray().apply { items.forEach { put(JSONObject(it.toString())) } },
            matchParentHeight = matchParentHeight,
        )
    }
    NestedDivDocument(document, dispatch, modifier)
}

/** Renders one already-built DivKit document through a nested `Div2View`. */
@Composable
fun NestedDivDocument(
    document: JSONObject,
    dispatch: (url: String, payload: String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val dispatchState = rememberUpdatedState(dispatch)
    // The page is part of the card that contains it, so it renders against that card's variable
    // controller. A fresh controller knows none of the card's variables and every `@{…}` in the
    // page falls back to its DivKit default.
    val parentController = LocalDivVariableController.current
    val renderer = remember(context, lifecycleOwner, parentController) {
        DivKitRenderer(
            context = context,
            lifecycleOwner = lifecycleOwner,
            dispatch = { url, payload -> dispatchState.value(url, payload) },
            sharedController = parentController,
        )
    }
    DisposableEffect(renderer) { onDispose { renderer.release() } }

    val bridgeState by EngineStateBridge.state.collectAsState()
    AndroidView(factory = { renderer.view }, modifier = modifier)
    LaunchedEffect(document) { renderer.setDocument(document) }
    LaunchedEffect(bridgeState) { renderer.pushVariables(bridgeState) }
}

/** Wraps a list of nodes into the smallest document DivKit accepts: `log_id` is mandatory. */
fun containerDocument(items: JSONArray, matchParentHeight: Boolean = false): JSONObject {
    val root = JSONObject().put("type", "container").put("items", items)
    root.put("width", JSONObject().put("type", "match_parent"))
    if (matchParentHeight) {
        root.put("height", JSONObject().put("type", "match_parent"))
    }
    return JSONObject()
        .put("log_id", "apex_nested")
        .put(
            "states",
            JSONArray().put(
                JSONObject()
                    .put("state_id", 0)
                    .put("div", root)
            )
        )
}
