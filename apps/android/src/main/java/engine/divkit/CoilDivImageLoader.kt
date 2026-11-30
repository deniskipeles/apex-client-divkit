package engine.divkit

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.drawable.BitmapDrawable
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.VectorGroup
import androidx.compose.ui.graphics.vector.VectorPath
import coil.ImageLoader
import coil.request.ImageRequest
import com.yandex.div.core.images.DivImageDownloadCallback
import com.yandex.div.core.images.DivImageLoader
import com.yandex.div.core.images.LoadReference
import engine.icons.CustomIconRegistry
import engine.icons.NativeIconCatalog
import engine.icons.NativeIconVectors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Loads `image_url` sources through Coil, resolving the app's `icons://` scheme first.
 *
 * DivKit needs a loader for every `image` node; Coil is already the app's image stack, so tool
 * output (generated QR PNGs, camera captures, `content://` picks) renders with the same cache
 * the Compose screens use. `icons://native/<name>` is not a network URL, so it is resolved from
 * the bundled catalog (custom registry PNGs, then Material vectors) before Coil sees it.
 */
internal class CoilDivImageLoader(context: Context) : DivImageLoader {

    private val appContext = context.applicationContext
    private val loader by lazy { ImageLoader(appContext) }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun loadImage(url: String, callback: DivImageDownloadCallback): LoadReference {
        if (NativeIconCatalog.isIconUri(url)) {
            resolveIconDrawable(url)?.let { drawable ->
                callback.onSuccess(drawable)
                return LoadReference { }
            }
        }
        val request = ImageRequest.Builder(appContext)
            .data(url)
            .allowHardware(false)
            .build()
        val job = scope.launch {
            val result = runCatching { loader.execute(request) }
            withContext(Dispatchers.Main) {
                val drawable = result.getOrNull()?.drawable
                if (drawable != null) {
                    callback.onSuccess(drawable)
                } else {
                    callback.onError(result.exceptionOrNull())
                }
            }
        }
        return LoadReference { job.cancel() }
    }

    private fun resolveIconDrawable(url: String): BitmapDrawable? {
        val key = NativeIconCatalog.normalize(url) ?: return null
        CustomIconRegistry.bytes(key)?.let { bytes ->
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
            return BitmapDrawable(appContext.resources, bmp)
        }
        val icon = NativeIconCatalog.find(key) ?: return null
        val vector = NativeIconVectors.resolve(icon.material) ?: return null
        return BitmapDrawable(appContext.resources, renderVector(vector, 96))
    }

    private fun renderVector(vector: ImageVector, px: Int): Bitmap {
        val bitmap = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.scale(px / vector.viewportWidth, px / vector.viewportHeight)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = android.graphics.Color.WHITE
            style = Paint.Style.FILL
        }
        fun drawGroup(group: VectorGroup) {
            for (node in group) {
                when (node) {
                    is VectorGroup -> drawGroup(node)
                    is VectorPath -> {
                        val path = PathParser().addPathNodes(node.pathData).toPath().asAndroidPath()
                        canvas.drawPath(path, paint)
                    }
                }
            }
        }
        drawGroup(vector.root)
        return bitmap
    }
}
