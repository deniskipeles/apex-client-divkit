package engine.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * The pages an `sdui_nav` block keeps alive, and which one is on screen.
 *
 * A page that has never been rendered is mounted *behind* the visible one and only shown once it
 * reports its first layout — that is what keeps the canvas covered while a tab switches. A page
 * that is already mounted was laid out before, so revisiting it shows it at once: the ready
 * callback only fires on a first render, and waiting for it again left a visited tab unreachable.
 */
class NavPageStack(private val maxMounted: Int = DEFAULT_MAX_MOUNTED) {

    private val pages = mutableStateListOf<String>()

    /** Mounted page ids, back to front: the last one is drawn on top and owns the touch stream. */
    val mounted: List<String> get() = pages

    /** The page the user is looking at. */
    var visible: String by mutableStateOf("")
        private set

    fun start(id: String) {
        if (pages.isEmpty() && id.isNotEmpty()) {
            pages.add(id)
            visible = id
        }
    }

    /**
     * Requests [id]. Returns `true` when the caller has to wait for [ready] before it can be
     * shown, `false` when the page is already on screen.
     */
    fun open(id: String): Boolean {
        if (id.isEmpty()) return false
        if (pages.contains(id)) {
            reveal(id)
            return false
        }
        pages.add(0, id)
        return true
    }

    /** The page finished its first layout; show it if it is still the requested one. */
    fun ready(id: String, requested: String) {
        if (id == requested) reveal(id)
    }

    private fun reveal(id: String) {
        if (!pages.contains(id)) return
        visible = id
        if (pages.lastOrNull() != id) {
            pages.remove(id)
            pages.add(id)
        }
        while (pages.size > maxMounted) {
            val drop = pages.firstOrNull { it != visible } ?: break
            pages.remove(drop)
        }
    }

    companion object {
        const val DEFAULT_MAX_MOUNTED = 4
    }
}
