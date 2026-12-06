package com.example.ui

/**
 * The "press back again to exit" gate.
 *
 * Back inside a workspace never finishes the activity on the first press: the first one arms the
 * gate and only a second press inside [windowMs] returns `true`. A press after the window starts
 * over, so a stray tap a minute later does not close the app.
 */
class DoubleBackExit(private val windowMs: Long = 2_000L) {

    private var armedAt: Long? = null

    /** Returns `true` when this press should exit. */
    fun press(now: Long): Boolean {
        val armed = armedAt
        val exit = armed != null && now - armed <= windowMs
        armedAt = if (exit) null else now
        return exit
    }
}
