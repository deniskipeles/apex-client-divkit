package com.example

import com.example.ui.DoubleBackExit
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Back at the workspace root asks for a second press instead of finishing the activity: the first
 * press only arms the gate, so a single tap can no longer close the app.
 */
class DoubleBackExitTest {

    @Test
    fun theFirstPressOnlyArms() {
        val gate = DoubleBackExit(2_000)
        assertFalse(gate.press(1_000))
    }

    @Test
    fun aSecondPressInsideTheWindowExits() {
        val gate = DoubleBackExit(2_000)
        assertFalse(gate.press(1_000))
        assertTrue(gate.press(2_500))
    }

    @Test
    fun aPressAfterTheWindowStartsOver() {
        val gate = DoubleBackExit(2_000)
        assertFalse(gate.press(1_000))
        assertFalse(gate.press(3_001))
        assertTrue(gate.press(4_000))
    }

    @Test
    fun exitingRearmsTheGate() {
        val gate = DoubleBackExit(2_000)
        assertFalse(gate.press(1_000))
        assertTrue(gate.press(1_500))
        assertFalse("a fresh press must not exit", gate.press(1_600))
        assertTrue(gate.press(2_000))
    }
}
