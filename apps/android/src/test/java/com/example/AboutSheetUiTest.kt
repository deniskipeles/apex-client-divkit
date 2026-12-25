package com.example

import android.content.Intent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.example.ui.ABOUT_LINKS
import com.example.ui.AboutSheet
import com.example.ui.theme.MyApplicationTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * One sheet, two entry points: the Hub wordmark and `⋮ → About & Support`. It reports the
 * installed build's version and ABI, and every community link is a real ACTION_VIEW intent.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AboutSheetUiTest {

    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun theSheetReportsVersionArchitectureAndPackage() {
        composeRule.setContent { MyApplicationTheme { AboutSheet() } }

        composeRule.onNodeWithTag("about_version_value")
            .assertIsDisplayed()
            .assertTextContains(BuildConfig.VERSION_NAME, substring = true)
        composeRule.onNodeWithTag("about_architecture_value")
            .performScrollTo()
            .assertIsDisplayed()
        composeRule.onNodeWithTag("about_package_value")
            .performScrollTo()
            .assertIsDisplayed()
            .assertTextContains(BuildConfig.APPLICATION_ID, substring = true)
    }

    @Test
    fun everyCommunityLinkIsRenderedAndHandsItsUrlToTheHost() {
        val opened = mutableListOf<String>()
        composeRule.setContent { MyApplicationTheme { AboutSheet(onOpenLink = { opened += it }) } }

        assertEquals(6, ABOUT_LINKS.size)
        ABOUT_LINKS.forEach { link ->
            composeRule.onNodeWithTag("about_link_${link.key}")
                .performScrollTo()
                .assertIsDisplayed()
                .performClick()
        }
        assertEquals(ABOUT_LINKS.map { it.url }, opened)
    }

    @Test
    fun aLinkTapOpensAnActionViewIntentWhenNoHostOverridesIt() {
        composeRule.setContent { MyApplicationTheme { AboutSheet() } }

        composeRule.onNodeWithTag("about_link_website").performScrollTo().performClick()

        val started = shadowOf(RuntimeEnvironment.getApplication()).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW, started.action)
        assertEquals(ABOUT_LINKS.first { it.key == "website" }.url, started.data.toString())
    }

    @Test
    fun theLinksCarryTheAdvertisedDestinations() {
        val byKey = ABOUT_LINKS.associateBy { it.key }
        assertEquals("https://discord.gg/JXfHSW46F6", byKey.getValue("discord").url)
        assertEquals("https://chat.whatsapp.com/BnTvgxKEHAb5rqdVWVBjef", byKey.getValue("whatsapp_community").url)
        assertEquals("https://whatsapp.com/channel/0029Vb8oKCIJuyAHJf3Q893p", byKey.getValue("whatsapp_channel").url)
        assertEquals(
            "https://www.facebook.com/profile.php?id=61598138450153",
            byKey.getValue("facebook_page").url
        )
        assertEquals("https://facebook.com/groups/1539360564755134/", byKey.getValue("facebook_group").url)
        assertEquals("https://apexclient-terminal.pages.dev", byKey.getValue("website").url)
        assertTrue(ABOUT_LINKS.all { it.url.startsWith("https://") })
    }
}
