package com.example

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import engine.divkit.DivKitRenderer
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * A card modal is a full-screen scrim with a centred panel. The panel must wrap its content — a
 * panel pinned to the scrim's height leaves a band of empty background under a short form — while
 * a form taller than the screen must stay inside the scrim and scroll.
 *
 * The two halves are easy to trade against each other (making either the panel or its gallery
 * `match_parent` fixes overflow and adds the blank band), so both are pinned here on the shape
 * `scrollPanel()` emits: `wrap_content` on the panel and on its vertical gallery. DivKit measures
 * a `wrap_content` box under the parent's AT_MOST height, so the gallery clamps to the scrim and
 * scrolls instead of clipping.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ModalPanelSizingTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var activity: ComponentActivity

    private val viewportHeight = 800

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    }

    @After
    fun tearDown() {
        engine.state.EngineStateBridge.clear()
        activity.finish()
    }

    @Test
    fun aShortFormWrapsInsteadOfFillingTheScrim() {
        val (panel, gallery) = render(rowCount = 2)

        assertTrue(
            "a two-row panel must wrap its content, not fill the ${viewportHeight}px scrim " +
                "(panel ${panel.height}px)",
            panel.height < viewportHeight / 2,
        )
        assertTrue(
            "a short form must not need to scroll (gallery ${gallery.height}px, " +
                "content ${scrollRange(gallery)}px)",
            scrollRange(gallery) <= gallery.height,
        )
    }

    @Test
    fun aTallFormStaysInTheScrimAndScrolls() {
        val (panel, gallery) = render(rowCount = 40)

        assertTrue(
            "the gallery must clamp to the scrim instead of running past it (gallery ${gallery.height}px)",
            gallery.height <= viewportHeight,
        )
        assertTrue(
            "the panel must stay inside the scrim, its own paddings included (panel ${panel.height}px)",
            panel.height <= viewportHeight + 64,
        )
        assertTrue(
            "the rows must overflow the gallery so it can scroll " +
                "(content ${scrollRange(gallery)}px, gallery ${gallery.height}px)",
            scrollRange(gallery) > gallery.height,
        )
    }

    /** Renders a scrim + panel + vertical gallery and returns `(panel, gallery)`. */
    private fun render(rowCount: Int): Pair<View, View> {
        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(cardJson(rowCount))
        shadowOf(android.os.Looper.getMainLooper()).idle()
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(600, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(viewportHeight, View.MeasureSpec.EXACTLY),
        )
        renderer.view.layout(0, 0, 600, viewportHeight)
        shadowOf(android.os.Looper.getMainLooper()).idle()

        val gallery = views(renderer.view).firstOrNull { it.javaClass.simpleName == "DivRecyclerView" }
            ?: error("no gallery in the rendered card: ${views(renderer.view).map { it.javaClass.simpleName }}")
        return (gallery.parent as View) to gallery
    }

    /** `View.computeVerticalScrollRange` is protected; it is the content extent of a scroller. */
    private fun scrollRange(view: View): Int = runCatching {
        View::class.java.getDeclaredMethod("computeVerticalScrollRange")
            .apply { isAccessible = true }
            .invoke(view) as Int
    }.getOrDefault(0)

    private fun views(root: View): List<View> = buildList {
        add(root)
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(views(root.getChildAt(index)))
    }

    private fun cardJson(rows: Int): String {
        val items = (1..rows).joinToString(",") { index ->
            """{"type":"text","text":"Row $index","font_size":14,"text_color":"#111827"}"""
        }
        return """
        {
          "log_id": "modal_panel_sizing",
          "states": [
            {
              "state_id": 0,
              "div": {
                "type": "container",
                "orientation": "vertical",
                "height": {"type": "match_parent"},
                "width": {"type": "match_parent"},
                "background": [{"type": "solid","color": "#990F172A"}],
                "content_alignment_horizontal": "center",
                "content_alignment_vertical": "center",
                "paddings": {"left": 16,"right": 16,"top": 18,"bottom": 18},
                "items": [
                  {
                    "type": "container",
                    "orientation": "vertical",
                    "width": {"type": "match_parent"},
                    "height": {"type": "wrap_content"},
                    "background": [{"type": "solid","color": "#FFFFFF"}],
                    "paddings": {"left": 14,"right": 14,"top": 16,"bottom": 16},
                    "items": [
                      {
                        "type": "gallery",
                        "orientation": "vertical",
                        "width": {"type": "match_parent"},
                        "height": {"type": "wrap_content"},
                        "items": [$items]
                      }
                    ]
                  }
                ]
              }
            }
          ]
        }
        """.trimIndent()
    }
}
