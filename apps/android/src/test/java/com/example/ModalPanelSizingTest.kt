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
 * A card modal is a full-screen scrim with a centred panel, and the panel is the only thing that
 * scrolls. `scrollPanel()` emits two shapes and both are pinned here:
 *
 *  - a short form wraps (`wrap_content` panel + `wrap_content` gallery): the panel hugs its fields
 *    and the scrim's padding is the air above and below it;
 *  - a form whose height is data-driven fills the scrim (`match_parent` panel + `match_parent`
 *    gallery): the panel stops at the scrim's padding and the gallery scrolls inside it.
 *
 * The second shape is not optional for a panel around a list. DivKit does not clamp a
 * `wrap_content` child to its parent's height — a wrapping gallery reports its whole content — so
 * a wrapping panel around a long list is laid out taller than the screen and clipped at both
 * ends, which is how the kinyozi "New Walk-in" sheet shipped.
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

    @Test
    fun aFilledPanelStaysInsideTheScrimAndScrolls() {
        val (panel, gallery) = render(rowCount = 40, filled = true)

        assertTrue(
            "a filled panel must stop at the scrim's padding (panel ${panel.height}px, " +
                "scrim $viewportHeight px)",
            panel.height <= viewportHeight,
        )
        assertTrue(
            "a filled panel must still be worth scrolling (gallery ${gallery.height}px in a " +
                "${panel.height}px panel)",
            gallery.height in 1..panel.height,
        )
        assertTrue(
            "the rows must overflow the gallery so it can scroll " +
                "(content ${scrollRange(gallery)}px, gallery ${gallery.height}px)",
            scrollRange(gallery) > gallery.height,
        )
    }

    /** Renders a scrim + panel + vertical gallery and returns `(panel, gallery)`. */
    private fun render(rowCount: Int, filled: Boolean = false): Pair<View, View> {
        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(cardJson(rowCount, filled))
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

    private fun cardJson(rows: Int, filled: Boolean = false): String {
        val panelHeight = if (filled) """{"type":"match_parent"}""" else """{"type":"wrap_content"}"""
        val galleryHeight = panelHeight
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
                    "height": $panelHeight,
                    "background": [{"type": "solid","color": "#FFFFFF"}],
                    "paddings": {"left": 14,"right": 14,"top": 16,"bottom": 16},
                    "items": [
                      {
                        "type": "gallery",
                        "orientation": "vertical",
                        "width": {"type": "match_parent"},
                        "height": $galleryHeight,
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
