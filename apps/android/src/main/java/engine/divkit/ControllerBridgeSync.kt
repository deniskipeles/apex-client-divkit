package engine.divkit

import com.yandex.div.core.expression.variables.DivVariableController
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.state.WorkspaceVariableScope
import java.util.WeakHashMap

/**
 * Diff state between one [DivVariableController] and [EngineStateBridge].
 *
 * DivKit writes what the operator types straight into its own controller — a `DivInput` binds
 * `text_variable` — and never tells the app. The engine, meanwhile, re-applies the whole bridge
 * map after every action, so copying every key back reset each untouched field to its last bridge
 * value: a typed client name vanished the moment a payment pill was tapped.
 *
 * The rule is a three-way comparison per name — bridge value, controller value, and the value the
 * two last agreed on ([lastSynced]):
 *
 *  - the bridge moved → push it into the controller (the engine produced something new);
 *  - only the controller moved → the operator typed; leave it alone, and flush it to the bridge
 *    before the next action reads it;
 *  - neither moved → nothing to do.
 *
 * Keyed by controller, because a card and every `sdui_nav` page and `json_list` row inside it
 * share one controller and therefore must share one baseline.
 */
internal class ControllerBridgeSync {

    /** Last value the bridge and the controller were known to agree on. */
    private val lastSynced = HashMap<String, DivVariableValue>()

    /** Names declared on the controller, so a `DivInput` edit can be found and flushed. */
    private val declaredNames = LinkedHashSet<String>()

    /** Records a value the controller holds after `adoptVariables` declared or updated it. */
    fun recordDeclared(name: String, value: DivVariableValue) {
        declaredNames.add(name)
        // The live controller value is the truth here: an operator may already have typed into a
        // field that this document re-declares, and that text is the new baseline.
        lastSynced[name] = value
    }

    /** Records a value written straight to the controller (`writeCardValue`, a typed action). */
    fun recordApplied(name: String, value: DivVariableValue) {
        declaredNames.add(name)
        lastSynced[name] = value
    }

    /**
     * Pushes the keys of [state] that moved since the last sync, and leaves every other key in
     * [controller] alone — an untouched key there is a live `DivInput` the operator is editing.
     */
    fun pushBridgeDiff(controller: DivVariableController, state: Map<String, DivVariableValue>) {
        if (state.isEmpty()) {
            // A cleared bridge (workspace switch, test reset) is a new baseline, not a diff.
            lastSynced.clear()
            return
        }
        val mirrored = CardVariables.snapshot()
        val changed = mutableMapOf<String, DivVariableValue>()
        for ((name, value) in state) {
            if (lastSynced[name] == value) continue
            val next = value.toDivVariable(name)
            runCatching {
                val current = if (controller.isDeclared(name)) controller.get(name) else null
                if (current == null) controller.declare(next) else applyVariableUpdate(current, next)
            }
            declaredNames.add(name)
            lastSynced[name] = value
            if (mirrored[name] != value) changed[name] = value
        }
        if (changed.isNotEmpty()) CardVariables.putAll(changed)
    }

    /**
     * Copies controller-only edits (notably `DivInput` text) into [EngineStateBridge] and
     * [CardVariables], so the action about to run reads what the operator actually typed.
     *
     * A name whose bridge value has moved past the baseline is skipped: the engine wrote it and
     * the push into the controller has not landed yet, so the controller is the stale side there.
     */
    fun flushControllerEdits(controller: DivVariableController) {
        if (declaredNames.isEmpty()) return
        val bridge = EngineStateBridge.state.value
        val scoped = mutableMapOf<String, DivVariableValue>()
        val cardLocal = mutableMapOf<String, DivVariableValue>()

        for (name in declaredNames.toList()) {
            val live = controller.get(name) ?: continue
            val liveValue = variableValueToAppValue(live.getValue())
            val baseline = lastSynced[name]
            if (liveValue == baseline) continue
            val bridgeValue = bridge[name]
            if (bridgeValue != null && bridgeValue != baseline) continue
            lastSynced[name] = liveValue
            cardLocal[name] = liveValue
            if (WorkspaceVariableScope.isValid(name)) scoped[name] = liveValue
        }

        if (cardLocal.isNotEmpty()) CardVariables.putAll(cardLocal)
        if (scoped.isNotEmpty()) EngineStateBridge.pushBatch(scoped)
    }

    companion object {
        private val byController = WeakHashMap<DivVariableController, ControllerBridgeSync>()

        fun forController(controller: DivVariableController): ControllerBridgeSync =
            byController.getOrPut(controller) { ControllerBridgeSync() }
    }
}
