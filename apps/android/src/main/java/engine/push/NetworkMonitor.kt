package engine.push

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest

/**
 * Tells the push stack when the device is back online.
 *
 * An install that was offline when the gateway buffered an alert has no socket to be poked on,
 * so the drain has to run again the moment a network appears. The callback is registered once
 * from the application and is safe to keep for the process lifetime.
 */
class NetworkMonitor(private val context: Context) {

    private var callback: ConnectivityManager.NetworkCallback? = null

    fun start(onAvailable: () -> Unit) {
        if (callback != null) return
        val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        val registered = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                runCatching { onAvailable() }
            }
        }
        runCatching { manager.registerNetworkCallback(request, registered) }
            .onSuccess { callback = registered }
    }

    fun stop() {
        val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        callback?.let { runCatching { manager?.unregisterNetworkCallback(it) } }
        callback = null
    }
}
