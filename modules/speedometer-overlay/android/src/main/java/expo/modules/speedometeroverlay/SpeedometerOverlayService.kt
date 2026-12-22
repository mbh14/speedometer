package expo.modules.speedometeroverlay

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale
import kotlin.math.roundToInt

class SpeedometerOverlayService : Service(), LocationListener {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var windows: WindowManager
    private lateinit var locations: LocationManager
    private var panel: LinearLayout? = null
    private var reading: TextView? = null
    private var lastFix = 0L
    private var lastSpeed = 0.0
    private var lastBearing: Float? = null
    private var status = "ACQUIRING"
    private var offset = 0.0
    private var percent = 0.0
    private val watch = object : Runnable {
        override fun run() {
            if (!Settings.canDrawOverlays(this@SpeedometerOverlayService)) {
                stopSelf()
                return
            }
            if (lastFix != 0L && SystemClock.elapsedRealtime() - lastFix >= 3500) {
                lastSpeed = 0.0
                lastBearing = null
                status = "GPS LOST"
            }
            paint()
            handler.postDelayed(this, 500)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    @SuppressLint("MissingPermission")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") {
            stopSelf()
            return START_NOT_STICKY
        }
        offset = intent?.getDoubleExtra("offset", 0.0) ?: 0.0
        percent = intent?.getDoubleExtra("percent", 0.0) ?: 0.0
        try {
            startForeground(421, notification())
            if (!Settings.canDrawOverlays(this)) {
                stopSelf()
                return START_NOT_STICKY
            }
            if (panel == null) {
                windows = getSystemService(WindowManager::class.java)
                locations = getSystemService(LocationManager::class.java)
                showPanel()
                locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, this, Looper.getMainLooper())
                handler.post(watch)
                if (!locations.isProviderEnabled(LocationManager.GPS_PROVIDER)) status = "GPS OFF"
                paint()
            }
        } catch (_: Exception) {
            stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun notification(): Notification {
        val channel = "speedometer-overlay"
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(channel, "Speedometer overlay", NotificationManager.IMPORTANCE_LOW))
        }
        val stop = PendingIntent.getService(this, 0, Intent(this, javaClass).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, channel)
            else Notification.Builder(this)
        return builder.setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentTitle("Speedometer overlay").setContentText("GPS is running for the floating display")
            .setOngoing(true).addAction(Notification.Action.Builder(null, "Stop", stop).build()).build()
    }

    private fun px(dp: Int): Int = (dp * resources.displayMetrics.density).roundToInt()

    @SuppressLint("ClickableViewAccessibility")
    private fun showPanel() {
        val view = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(12), px(4), px(4), px(4))
            background = GradientDrawable().apply {
                cornerRadius = px(14).toFloat()
                setColor(Color.rgb(15, 23, 34))
                setStroke(px(1), Color.rgb(85, 110, 134))
            }
            elevation = px(6).toFloat()
        }
        val text = TextView(this).apply {
            setTextColor(Color.rgb(200, 235, 251))
            textSize = 14f
            typeface = Typeface.MONOSPACE
        }
        val stopButton = Button(this).apply {
            this.text = "×"
            contentDescription = "Stop speedometer overlay"
            setTextColor(Color.WHITE)
            textSize = 20f
            setBackgroundColor(Color.TRANSPARENT)
            setOnClickListener { stopSelf() }
        }
        view.addView(text, LinearLayout.LayoutParams(px(140), -2))
        view.addView(stopButton, LinearLayout.LayoutParams(px(48), px(48)))
        val windowType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else WindowManager.LayoutParams.TYPE_PHONE
        val params = WindowManager.LayoutParams(-2, -2, windowType, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT)
        params.gravity = Gravity.TOP or Gravity.LEFT
        params.x = px(12)
        params.y = px(140)
        var startX = 0
        var startY = 0
        var downX = 0f
        var downY = 0f
        text.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> { startX = params.x; startY = params.y; downX = event.rawX; downY = event.rawY }
                MotionEvent.ACTION_MOVE -> {
                    val bounds = resources.displayMetrics
                    params.x = (startX + (event.rawX - downX).toInt()).coerceIn(0, (bounds.widthPixels - view.width).coerceAtLeast(0))
                    params.y = (startY + (event.rawY - downY).toInt()).coerceIn(0, (bounds.heightPixels - view.height).coerceAtLeast(0))
                    windows.updateViewLayout(view, params)
                }
            }
            true
        }
        windows.addView(view, params)
        panel = view
        reading = text
    }

    override fun onLocationChanged(location: Location) {
        if (!location.hasAccuracy() || location.accuracy > 35f) {
            status = if (lastSpeed > 0) "GPS HELD" else "GPS WEAK"
        } else {
            lastFix = SystemClock.elapsedRealtime()
            val speed = if (location.hasSpeed()) location.speed * 3.6 else 0.0
            lastSpeed = if (speed > 0) (speed * (1 + percent / 100) + offset).coerceIn(0.0, 999.9) else 0.0
            lastBearing = if (speed > 0 && location.hasBearing()) location.bearing else null
            status = "GPS LIVE"
        }
        paint()
    }

    override fun onProviderDisabled(provider: String) {
        lastFix = 0L
        lastSpeed = 0.0
        lastBearing = null
        status = "GPS OFF"
        paint()
    }

    override fun onProviderEnabled(provider: String) {
        status = "ACQUIRING"
        paint()
    }

    private fun paint() {
        val bearing = lastBearing?.let {
            val degrees = (it.roundToInt() + 360) % 360
            val points = arrayOf("N", "NE", "E", "SE", "S", "SW", "W", "NW")
            String.format(Locale.US, "%s %03d°", points[((degrees + 22.5) / 45).toInt() % 8], degrees)
        } ?: "—"
        reading?.text = String.format(Locale.US, "%.1f km/h\n%s · %s", lastSpeed, bearing, status)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (::locations.isInitialized) locations.removeUpdates(this)
        panel?.let { windows.removeView(it) }
        panel = null
        super.onDestroy()
    }
}
