package expo.modules.speedometeroverlay

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SpeedometerOverlayModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("SpeedometerOverlay")

        AsyncFunction("start") { offset: Double, percent: Double ->
            val activity = appContext.currentActivity ?: return@AsyncFunction "Open Speedometer to start the overlay."
            if (!Settings.canDrawOverlays(activity)) {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + activity.packageName)))
                return@AsyncFunction "Allow Display over other apps, then return and tap Start overlay again."
            }
            val intent = Intent(activity, SpeedometerOverlayService::class.java)
                .putExtra("offset", offset).putExtra("percent", percent)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) activity.startForegroundService(intent)
            else activity.startService(intent)
            "Overlay started. Open Google Maps to use it."
        }

        AsyncFunction("stop") {
            appContext.reactContext?.let { it.stopService(Intent(it, SpeedometerOverlayService::class.java)) }
        }
    }
}
