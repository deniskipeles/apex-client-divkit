package engine.state

/**
 * Writes a card-local variable into the DivKit controller of the card on screen.
 *
 * `EngineStateBridge` rejects a name without a scope, which is deliberate: `pos_view` belongs to
 * the card, not to the workspace. A block action and a tool that returns into a card variable —
 * the `tools://scan/scan?out=new_item_sku` form — have no controller of their own, so they ask
 * here. A scoped name still goes to the bridge.
 */
object CardVariableSink {

    /** Installed by the renderer that owns the on-screen controller. */
    @Volatile
    var valueWriter: ((name: String, value: DivVariableValue) -> Boolean)? = null

    /** Installed by the same renderer; evaluates an `@{…}` value before it is applied. */
    @Volatile
    var rawWriter: ((name: String, rawValue: String) -> Boolean)? = null

    fun write(name: String, value: DivVariableValue): Boolean {
        if (WorkspaceVariableScope.isValid(name)) {
            EngineStateBridge.pushUpdate(name, value)
            return true
        }
        return valueWriter?.invoke(name, value) ?: false
    }

    fun write(name: String, rawValue: String): Boolean {
        if (rawWriter?.invoke(name, rawValue) == true) return true
        return write(name, DivVariableValue.Str(rawValue))
    }
}
