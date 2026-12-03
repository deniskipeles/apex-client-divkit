package engine.state

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Card-local variables (`pos_view`, `qty_1`, `show_add_modal`) live in DivKit's controller, not in
 * [EngineStateBridge], whose names must be `<scope>.<name>`.
 *
 * Blocks still have to read them: `custom_props` is raw JSON that a block evaluates itself, and a
 * `tools://…?out=<name>` action writes a result into one. The renderer therefore mirrors every
 * controller declaration and write here.
 */
object CardVariables {

    private val _state = MutableStateFlow<Map<String, DivVariableValue>>(emptyMap())
    val state: StateFlow<Map<String, DivVariableValue>> = _state.asStateFlow()

    fun put(name: String, value: DivVariableValue) {
        _state.update { it + (name to value) }
    }

    fun putAll(values: Map<String, DivVariableValue>) {
        if (values.isNotEmpty()) _state.update { it + values }
    }

    fun snapshot(): Map<String, DivVariableValue> = _state.value

    fun clear() {
        _state.value = emptyMap()
    }
}
