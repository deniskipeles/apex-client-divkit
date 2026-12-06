package com.example

import engine.ui.NavPageStack
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Which `sdui_nav` page is on screen.
 *
 * The ready callback only fires on a page's first render, so a tab that had already been visited
 * could never be shown again — the user was stuck on the last tab they opened.
 */
class NavPageStackTest {

    @Test
    fun revisitingAMountedPageShowsItAgain() {
        val nav = NavPageStack(4)
        nav.start("pos")

        assertTrue("a first visit has to wait for its layout", nav.open("inventory"))
        nav.ready("inventory", "inventory")
        assertEquals("inventory", nav.visible)

        assertFalse("a mounted page is shown at once", nav.open("pos"))
        assertEquals("pos", nav.visible)

        assertFalse(nav.open("inventory"))
        assertEquals("inventory", nav.visible)
        // The visible page is drawn last so it owns the touch stream.
        assertEquals(listOf("pos", "inventory"), nav.mounted)
    }

    @Test
    fun aFirstVisitWaitsForItsOwnLayout() {
        val nav = NavPageStack(4)
        nav.start("pos")

        assertTrue(nav.open("sales"))
        assertEquals("pos", nav.visible)

        nav.ready("sales", "pos")
        assertEquals("a stale callback must not show the page", "pos", nav.visible)

        nav.ready("sales", "sales")
        assertEquals("sales", nav.visible)
    }

    @Test
    fun mountedPagesAreBoundedAndKeepTheVisibleOne() {
        val nav = NavPageStack(2)
        nav.start("a")
        for (id in listOf("b", "c", "d")) {
            nav.open(id)
            nav.ready(id, id)
        }
        assertEquals(2, nav.mounted.size)
        assertTrue("the visible page was dropped: ${nav.mounted}", nav.mounted.contains("d"))
        assertEquals("d", nav.visible)
    }
}
