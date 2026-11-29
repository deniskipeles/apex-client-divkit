package engine.divkit

import com.yandex.div.core.DivActionHandler
import com.yandex.div.core.DivViewFacade
import com.yandex.div.core.expression.variables.DivVariableController
import com.yandex.div.json.expressions.ExpressionResolver
import com.yandex.div2.DivAction
import com.yandex.div2.DivActionTyped
import engine.state.EngineStateBridge

/** URL schemes this app handles itself; everything else is DivKit's (web links, `div-action://`). */
internal object EngineActionSchemes {
    private val OWNED = listOf(
        "tools://",
        "local-db://",
        "icons://",
        "hardware://",
        "workspace://",
        "nav://",
        "sheet://",
        "div-action://",
        "app://",
    )

    fun owns(url: String): Boolean = OWNED.any(url::startsWith)
}

/**
 * Splits DivKit's action stream into the two halves this app has.
 *
 * DivKit keeps the typed actions — `set_variable`, `set_state`, timers — and evaluates the
 * expressions around them. The app keeps the URL schemes it owns and every `set_variable`
 * mirror, because tools and the Compose blocks read the same variables out of
 * [EngineStateBridge] rather than out of DivKit's controller.
 */
internal class EngineDivActionHandler(
    private val dispatch: (url: String, payload: String?) -> Unit,
) : DivActionHandler() {

    var controller: DivVariableController? = null

    override fun handleAction(
        action: DivAction,
        divView: DivViewFacade,
        resolver: ExpressionResolver,
    ): Boolean {
        val url = runCatching { action.url?.evaluate(resolver)?.toString() }.getOrNull()
        if (url != null && EngineActionSchemes.owns(url)) {
            // One action may carry both a typed command and a url; run the typed half first so a
            // `set_variable` that feeds the url's payload still lands.
            if (action.typed != null) {
                super.handleAction(action, divView, resolver)
                mirror(action, resolver)
            }
            dispatch(url, action.payload?.toString())
            return true
        }
        val handled = super.handleAction(action, divView, resolver)
        mirror(action, resolver)
        return handled
    }

    private fun mirror(action: DivAction, resolver: ExpressionResolver) {
        val typed = action.typed as? DivActionTyped.SetVariable ?: return
        val name = runCatching { typed.value.variableName.evaluate(resolver) }.getOrNull() ?: return
        val value = controller?.get(name)?.getValue() ?: return
        // A card may write any variable; only workspace-scoped names belong in the bridge.
        runCatching { EngineStateBridge.pushUpdate(name, variableValueToAppValue(value)) }
    }
}
