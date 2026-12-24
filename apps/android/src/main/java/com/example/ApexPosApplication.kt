package com.example

import android.app.Application
import com.example.enginehost.DeviceIdentity
import com.example.enginehost.TenantUsageStore
import com.example.service.AppFirebaseMessagingService
import engine.db.currentAndroidContext
import engine.fs.TempImageStore
import engine.push.AppRegistrationManager
import engine.push.NetworkMonitor
import engine.push.PushInbox
import engine.push.RealtimeHost
import java.io.File
import kotlin.concurrent.thread

/**
 * Application entry point. Publishes the process-wide Android context so the
 * engine layer (databases, signal store, hardware tools) can resolve services
 * without being wired to any particular Activity.
 *
 * It also bounds the vision-tool image cache at start-up, so a cold launch reclaims whatever
 * an earlier session left behind instead of only pruning on the next capture.
 */
class ApexPosApplication : Application() {

    override fun onCreate() {
        super.onCreate()
        currentAndroidContext = { applicationContext }
        // Before anything derives a workspace id: `appId` / `clientId` / `workspaceKey` are
        // HMACs of the platform id and the build's app key.
        DeviceIdentity.install(this)
        PushInbox.install(this)
        RealtimeHost.install(this)
        thread(name = "temp-image-prune", isDaemon = true) {
            runCatching {
                TempImageStore.prune(File(cacheDir, TempImageStore.DIR), keep = 2)
                TempImageStore.pruneLegacy(cacheDir)
            }
        }
        NetworkMonitor(this).start { onNetworkAvailable() }
        thread(name = "push-bootstrap", isDaemon = true) {
            runCatching {
                kotlinx.coroutines.runBlocking {
                    val registration = AppRegistrationManager(applicationContext)
                    registration.registerInstall()
                    registration.syncWorkspaces(TenantUsageStore(applicationContext).disconnectedIds())
                    AppFirebaseMessagingService.drainAndDeliver(applicationContext)
                    RealtimeHost.sync()
                }
            }
        }
    }

    /**
     * Re-registers and drains the moment a network appears: an install that booted offline has
     * never been seen by the gateway, and its buffered alerts wait on a poke that cannot arrive.
     */
    private fun onNetworkAvailable() {
        thread(name = "push-network-recovery", isDaemon = true) {
            runCatching {
                kotlinx.coroutines.runBlocking {
                    val registration = AppRegistrationManager(applicationContext)
                    registration.registerInstall()
                    AppFirebaseMessagingService.drainAndDeliver(applicationContext)
                    RealtimeHost.sync()
                }
            }
        }
    }
}
