package engine.divkit

import android.content.Context
import coil.ImageLoader
import coil.request.ImageRequest
import com.yandex.div.core.images.DivImageDownloadCallback
import com.yandex.div.core.images.DivImageLoader
import com.yandex.div.core.images.LoadReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Loads `image_url` sources through Coil.
 *
 * DivKit needs a loader for every `image` node; Coil is already the app's image stack, so tool
 * output (generated QR PNGs, camera captures, `content://` picks) renders with the same cache
 * the Compose screens use.
 */
internal class CoilDivImageLoader(context: Context) : DivImageLoader {

    private val appContext = context.applicationContext
    private val loader by lazy { ImageLoader(appContext) }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun loadImage(url: String, callback: DivImageDownloadCallback): LoadReference {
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
}
