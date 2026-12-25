package com.example.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.BuildConfig
import engine.app.AppInfo

/** One outbound link on the About sheet. `key` names its test tag and nothing else. */
data class AboutLink(val key: String, val label: String, val url: String)

val ABOUT_LINKS = listOf(
    AboutLink("discord", "Discord community", "https://discord.gg/JXfHSW46F6"),
    AboutLink("whatsapp_community", "WhatsApp community", "https://chat.whatsapp.com/BnTvgxKEHAb5rqdVWVBjef"),
    AboutLink("whatsapp_channel", "WhatsApp channel", "https://whatsapp.com/channel/0029Vb8oKCIJuyAHJf3Q893p"),
    AboutLink("facebook_page", "Facebook page", "https://www.facebook.com/profile.php?id=61598138450153"),
    AboutLink("facebook_group", "Facebook group", "https://facebook.com/groups/1539360564755134/"),
    AboutLink("website", "Website", "https://apexclient-terminal.pages.dev"),
)

/**
 * What this install is and where to find the project.
 *
 * Opened from the Hub wordmark and from `⋮ → About & Support`, so both surfaces share one
 * document. The architecture is the ABI the APK carries rather than the device's preferred one —
 * a 64-bit phone running the 32-bit split reports `armeabi-v7a`.
 */
@Composable
fun AboutSheet(
    maxHeightFraction: Float = 1f,
    onOpenLink: ((String) -> Unit)? = null,
) {
    val colorScheme = MaterialTheme.colorScheme
    val context = LocalContext.current
    val open: (String) -> Unit = onOpenLink ?: { url -> openInBrowser(context, url) }
    val architecture = AppInfo.architecture(
        nativeLibraryDir = context.applicationInfo.nativeLibraryDir,
        splitNames = runCatching {
            context.packageManager.getPackageInfo(context.packageName, 0).splitNames?.toList()
        }.getOrNull(),
        supportedAbis = Build.SUPPORTED_ABIS.toList(),
    )

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(max = rememberMaxSheetHeight() * maxHeightFraction)
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Surface(
            color = colorScheme.surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, colorScheme.primary.copy(alpha = 0.6f)),
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier.padding(16.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(color = colorScheme.primary, shape = RoundedCornerShape(14.dp), modifier = Modifier.size(48.dp)) {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Icon(
                            imageVector = Icons.Default.Terminal,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(26.dp)
                        )
                    }
                }
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = "ApexClient",
                        fontWeight = FontWeight.Bold,
                        fontSize = 18.sp,
                        color = colorScheme.onSurface
                    )
                    Text(
                        text = "DivKit SDUI POS terminal",
                        fontSize = 12.sp,
                        color = colorScheme.onSurfaceVariant
                    )
                }
            }
        }

        Surface(
            color = colorScheme.surface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(modifier = Modifier.padding(vertical = 4.dp)) {
                AboutRow(
                    label = "Version",
                    value = AppInfo.versionLabel(BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE.toLong()),
                    tag = "about_version_value"
                )
                HorizontalDivider(color = colorScheme.outlineVariant)
                AboutRow(
                    label = "Architecture",
                    value = architecture,
                    tag = "about_architecture_value"
                )
                HorizontalDivider(color = colorScheme.outlineVariant)
                AboutRow(
                    label = "Package",
                    value = BuildConfig.APPLICATION_ID,
                    tag = "about_package_value"
                )
            }
        }

        Text(
            text = "COMMUNITY & UPDATES",
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            color = colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(start = 4.dp)
        )
        ABOUT_LINKS.forEach { link ->
            Surface(
                color = colorScheme.surface,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, colorScheme.outlineVariant),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { open(link.url) }
                    .testTag("about_link_${link.key}")
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = link.label,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colorScheme.onSurface
                        )
                        Text(
                            text = link.url,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            color = colorScheme.primary,
                            maxLines = 1
                        )
                    }
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                        contentDescription = "Open ${link.label}",
                        tint = colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun AboutRow(label: String, value: String, tag: String) {
    val colorScheme = MaterialTheme.colorScheme
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text = label, fontSize = 13.sp, color = colorScheme.onSurfaceVariant)
        Text(
            text = value,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            fontFamily = FontFamily.Monospace,
            color = colorScheme.onSurface,
            modifier = Modifier.testTag(tag)
        )
    }
}

private fun openInBrowser(context: Context, url: String) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    runCatching { context.startActivity(intent) }
        .onFailure { Toast.makeText(context, "No app can open $url", Toast.LENGTH_SHORT).show() }
}
