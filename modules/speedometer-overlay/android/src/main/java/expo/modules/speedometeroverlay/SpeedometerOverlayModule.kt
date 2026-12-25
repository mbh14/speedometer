package expo.modules.speedometeroverlay

import android.content.ActivityNotFoundException
import android.content.Intent
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SpeedometerOverlayModule : Module() {
    private val flashHandler = Handler(Looper.getMainLooper())
    private var lastFlashAt: Long? = null

    override fun definition() = ModuleDefinition {
        Name("SpeedometerOverlay")

        AsyncFunction("pulseWeatherFlash") {
            flashHandler.post { pulseWeatherFlash() }
        }

        AsyncFunction("start") { offset: Double, percent: Double ->
            startOverlay(offset, percent, "digital", "compact", 90, true, 120)
        }

        AsyncFunction("startConfigured") {
            offset: Double, percent: Double, layout: String, size: String, opacity: Int, showHeading: Boolean, topSpeed: Int ->
            startOverlay(offset, percent, layout, size, opacity, showHeading, topSpeed)
        }

        AsyncFunction("openMaps") {
            openMaps("geo:0,0", "https://www.google.com/maps")
        }

        AsyncFunction("navigateTo") { destination: String ->
            val encoded = Uri.encode(destination)
            openMaps(
                "google.navigation:q=$encoded&mode=d",
                "https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=$encoded"
            )
        }

        AsyncFunction("stop") {
            appContext.reactContext?.let { it.stopService(Intent(it, SpeedometerOverlayService::class.java)) }
        }
    }

    private fun pulseWeatherFlash() {
        val activity = appContext.currentActivity ?: return
        if (!activity.hasWindowFocus()) return
        val now = SystemClock.elapsedRealtime()
        if (lastFlashAt?.let { now - it < 1800 } == true) return
        lastFlashAt = now
        val manager = activity.getSystemService(CameraManager::class.java) ?: return
        runCatching {
            val rearFlash = manager.cameraIdList.firstOrNull { id ->
                val camera = manager.getCameraCharacteristics(id)
                camera.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK &&
                    camera.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            } ?: return
            manager.setTorchMode(rearFlash, true)
            flashHandler.postDelayed({ runCatching { manager.setTorchMode(rearFlash, false) } }, 90)
        }
    }

    private fun openMaps(appUrl: String, webUrl: String): String {
        val activity = appContext.currentActivity ?: return "Open Speedometer to launch Maps."
        val maps = Intent(Intent.ACTION_VIEW, Uri.parse(appUrl)).setPackage("com.google.android.apps.maps")
        try {
            activity.startActivity(maps)
        } catch (_: ActivityNotFoundException) {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(webUrl)))
            } catch (_: ActivityNotFoundException) {
                return "Google Maps is unavailable on this device."
            }
        }
        return ""
    }

    private fun startOverlay(
        offset: Double, percent: Double, layout: String, size: String,
        opacity: Int, showHeading: Boolean, topSpeed: Int
    ): String {
        val activity = appContext.currentActivity ?: return "Open Speedometer to start the overlay."
        if (!Settings.canDrawOverlays(activity)) {
            activity.startActivity(
                Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + activity.packageName))
            )
            return "Allow Display over other apps, then return and tap Start overlay again."
        }
        val intent = Intent(activity, SpeedometerOverlayService::class.java)
            .putExtra("offset", offset)
            .putExtra("percent", percent)
            .putExtra("round", layout == "round")
            .putExtra("size", size)
            .putExtra("opacity", opacity.coerceIn(55, 100))
            .putExtra("showHeading", showHeading)
            .putExtra("topSpeed", topSpeed.coerceIn(20, 400))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) activity.startForegroundService(intent)
        else activity.startService(intent)
        return "Overlay requested. Tap Open Google Maps to navigate."
    }
}
