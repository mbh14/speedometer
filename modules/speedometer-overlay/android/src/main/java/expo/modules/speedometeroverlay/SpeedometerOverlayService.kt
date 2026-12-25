package expo.modules.speedometeroverlay

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.Rect
import android.graphics.RectF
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
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

class SpeedometerOverlayService : Service(), LocationListener {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var windows: WindowManager
    private lateinit var locations: LocationManager
    private var panel: LinearLayout? = null
    private var dismissTarget: TextView? = null
    private var reading: TextView? = null
    private var dial: MiniDial? = null
    private var position: WindowManager.LayoutParams? = null
    private val preferences by lazy { getSharedPreferences("speedometer-overlay", MODE_PRIVATE) }
    private var overlayDisplay = OverlayDisplay()
    private enum class OverlaySize(val value: String, val dialDp: Int, val speedSp: Float) {
        MICRO("micro", 76, 13f),
        COMPACT("compact", 108, 18f),
        SMALL("small", 120, 20f),
        LARGE("large", 132, 23f),
        VERY_LARGE("very-large", 168, 29f);

        companion object {
            fun fromValue(value: String?): OverlaySize = entries.firstOrNull { it.value == value } ?: COMPACT
        }
    }

    private data class OverlayDisplay(
        val round: Boolean = false,
        val size: OverlaySize = OverlaySize.COMPACT,
        val opacity: Int = 90,
        val showHeading: Boolean = true,
        val topSpeed: Int = 120
    )
    private var lastFix = 0L
    private var lastSpeed = 0.0
    private var lastBearing: Float? = null
    private var status = "ACQUIRING"
    private var glowChangedAt = 0L
    private var glowAtChange = 0f
    private var glowTarget = 0f
    private val hasSpeedReading: Boolean
        get() = status == "GPS LIVE" || status == "GPS HELD"

    private fun needleGlow(now: Long): Float {
        val progress = ((now - glowChangedAt) / 650f).coerceIn(0f, 1f)
        return glowAtChange + (glowTarget - glowAtChange) * progress
    }
    private var offset = 0.0
    private var percent = 0.0
    private val watch = object : Runnable {
        override fun run() {
            if (!Settings.canDrawOverlays(this@SpeedometerOverlayService)) {
                stopSelf()
                return
            }
            if (lastFix != 0L && SystemClock.elapsedRealtime() - lastFix >= 3500) {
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
        val requested = OverlayDisplay(
            round = intent?.getBooleanExtra("round", false) ?: false,
            size = OverlaySize.fromValue(intent?.getStringExtra("size")),
            opacity = (intent?.getIntExtra("opacity", 90) ?: 90).coerceIn(55, 100),
            showHeading = intent?.getBooleanExtra("showHeading", true) ?: true,
            topSpeed = (intent?.getIntExtra("topSpeed", 120) ?: 120).coerceIn(20, 400)
        )
        val changed = requested != overlayDisplay
        overlayDisplay = requested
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
            } else if (changed) {
                hideDismissTarget()
                panel?.let { windows.removeView(it) }
                panel = null
                showPanel()
            }
            paint()
            // Android can restore the active overlay with the same settings after a system kill.
            return START_REDELIVER_INTENT
        } catch (_: Exception) {
            stopSelf()
            return START_NOT_STICKY
        }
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
            if (!overlayDisplay.round) setPadding(px(8), px(2), px(8), px(2))
            if (!overlayDisplay.round) background = GradientDrawable().apply {
                cornerRadius = px(16).toFloat()
                setColor(Color.argb((overlayDisplay.opacity * 2.55).roundToInt(), 10, 21, 34))
                setStroke(px(1), Color.rgb(85, 110, 134))
            }
            elevation = px(6).toFloat()
        }
        if (overlayDisplay.round) {
            MiniDial().also {
                dial = it
                reading = null
                val size = px(overlayDisplay.size.dialDp)
                view.addView(it, LinearLayout.LayoutParams(size, size))
            }
        } else {
            TextView(this).apply {
                setTextColor(Color.rgb(218, 245, 255))
                textSize = overlayDisplay.size.speedSp
                typeface = Typeface.create("sans-serif-condensed", Typeface.BOLD)
                maxLines = 2
                setShadowLayer(px(2).toFloat(), 0f, 1f, Color.BLACK)
                reading = this
                dial = null
                view.addView(this, LinearLayout.LayoutParams(-2, -2))
            }
        }
        val params = WindowManager.LayoutParams(-2, -2, overlayWindowType(), WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT)
        params.gravity = Gravity.TOP or Gravity.LEFT
        params.x = position?.x ?: preferences.getInt("x", px(12))
        params.y = position?.y ?: preferences.getInt("y", px(140))
        position = params

        fun place(x: Int, y: Int) {
            val bounds = resources.displayMetrics
            val nextX = x.coerceIn(0, (bounds.widthPixels - view.width).coerceAtLeast(0))
            val nextY = y.coerceIn(0, (bounds.heightPixels - view.height).coerceAtLeast(0))
            if (nextX == params.x && nextY == params.y) return
            params.x = nextX
            params.y = nextY
            if (panel === view) windows.updateViewLayout(view, params)
        }
        var startX = 0
        var startY = 0
        var downX = 0f
        var downY = 0f
        var dragged = false
        val slop = ViewConfiguration.get(this).scaledTouchSlop
        val visibleFrame = Rect()
        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startX = params.x
                    startY = params.y
                    downX = event.rawX
                    downY = event.rawY
                    dragged = false
                    view.getWindowVisibleDisplayFrame(visibleFrame)
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - downX).toInt()
                    val dy = (event.rawY - downY).toInt()
                    dragged = dragged || kotlin.math.abs(dx) > slop || kotlin.math.abs(dy) > slop
                    if (dragged) {
                        place(startX + dx, startY + dy)
                        if (event.rawY >= visibleFrame.bottom - visibleFrame.height() * 0.30f) {
                            showDismissTarget()
                            dismissTarget?.alpha = if (isOverDismissTarget(event.rawX, event.rawY)) 1f else 0.85f
                        } else {
                            hideDismissTarget()
                        }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    val droppedOnTarget = dragged && event.actionMasked == MotionEvent.ACTION_UP &&
                        isOverDismissTarget(event.rawX, event.rawY)
                    hideDismissTarget()
                    if (droppedOnTarget) {
                        stopSelf()
                    } else if (dragged) {
                        preferences.edit().putInt("x", params.x).putInt("y", params.y).apply()
                    }
                }
            }
            true
        }
        windows.addView(view, params)
        panel = view
        view.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> place(params.x, params.y) }
    }

    private fun overlayWindowType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else WindowManager.LayoutParams.TYPE_PHONE

    private fun showDismissTarget() {
        if (dismissTarget != null || !Settings.canDrawOverlays(this)) return
        val target = TextView(this).apply {
            text = "×"
            contentDescription = "Drop here to stop the speedometer overlay"
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            textSize = 32f
            alpha = 0.85f
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.rgb(91, 24, 30))
                setStroke(px(2), Color.rgb(249, 129, 136))
            }
        }
        val params = WindowManager.LayoutParams(
            px(64), px(64), overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = px(24)
        }
        windows.addView(target, params)
        dismissTarget = target
    }

    private fun isOverDismissTarget(rawX: Float, rawY: Float): Boolean {
        val target = dismissTarget ?: return false
        if (target.width == 0 || target.height == 0) return false
        val location = IntArray(2)
        target.getLocationOnScreen(location)
        val radius = target.width / 2f
        val dx = rawX - (location[0] + radius)
        val dy = rawY - (location[1] + target.height / 2f)
        return dx * dx + dy * dy <= radius * radius
    }

    private fun hideDismissTarget() {
        dismissTarget?.let { windows.removeView(it) }
        dismissTarget = null
    }

    private inner class MiniDial : View(this@SpeedometerOverlayService) {
        private val brush = Paint(Paint.ANTI_ALIAS_FLAG)
        private val digits = Typeface.create("sans-serif-condensed", Typeface.BOLD)
        private val ring = RectF(12f, 12f, 108f, 108f)
        private val readout = RectF(40f, 69f, 80f, 94f)
        private val bezelBrush = LinearGradient(
            10f, 10f, 110f, 110f,
            intArrayOf(Color.rgb(166, 190, 215), Color.rgb(63, 86, 112), Color.rgb(11, 18, 30),
                Color.rgb(112, 139, 169), Color.rgb(37, 53, 74)),
            floatArrayOf(0f, .25f, .52f, .78f, 1f), Shader.TileMode.CLAMP
        )
        private val faceBrush = RadialGradient(
            60f, 45f, 64f,
            intArrayOf(Color.rgb(41, 59, 83), Color.rgb(19, 34, 53), Color.rgb(7, 14, 25)),
            floatArrayOf(0f, .62f, 1f), Shader.TileMode.CLAMP
        )

        override fun onDraw(canvas: Canvas) {
            canvas.save()
            canvas.scale(width / 120f, height / 120f)
            brush.style = Paint.Style.STROKE
            brush.strokeWidth = 3f
            brush.color = Color.rgb(11, 18, 28)
            canvas.drawCircle(60f, 60f, 58f, brush)
            brush.strokeWidth = 5f
            brush.shader = bezelBrush
            canvas.drawCircle(60f, 60f, 55f, brush)
            brush.style = Paint.Style.FILL
            brush.shader = faceBrush
            brush.alpha = (overlayDisplay.opacity * 2.55).roundToInt()
            canvas.drawCircle(60f, 60f, 52f, brush)
            brush.shader = null
            brush.alpha = 255

            brush.style = Paint.Style.STROKE
            brush.strokeWidth = 1f
            brush.color = Color.argb(135, 166, 190, 215)
            canvas.drawArc(ring, 135f, 270f, false, brush)
            brush.strokeWidth = 2f
            brush.color = Color.rgb(238, 98, 92)
            canvas.drawArc(ring, 10f, 35f, false, brush)
            for (index in 0..12) {
                val angle = Math.toRadians(135.0 + index * 270.0 / 12)
                val x = cos(angle).toFloat()
                val y = sin(angle).toFloat()
                val inner = if (index % 3 == 0) 42f else 45f
                brush.color = Color.rgb(214, 233, 246)
                brush.strokeWidth = if (index % 3 == 0) 1.6f else 1f
                brush.strokeCap = Paint.Cap.ROUND
                canvas.drawLine(60 + x * inner, 60 + y * inner, 60 + x * 48, 60 + y * 48, brush)
            }
            drawText(canvas, "0", 32f, 86f, 9f)
            drawText(canvas, (overlayDisplay.topSpeed / 2).toString(), 60f, 28f, 9f)
            drawText(canvas, overlayDisplay.topSpeed.toString(), 87f, 86f, 9f)
            val fraction = (lastSpeed / overlayDisplay.topSpeed).coerceIn(0.0, 1.0)
            val angle = Math.toRadians(135 + fraction * 270)
            val now = SystemClock.elapsedRealtime()
            val glow = needleGlow(now)
            if (glow != glowTarget) postInvalidateOnAnimation()
            brush.style = Paint.Style.FILL
            brush.color = Color.rgb(
                (137 + 118 * glow).roundToInt(),
                (54 + 63 * glow).roundToInt(),
                (47 + 59 * glow).roundToInt()
            )
            brush.strokeWidth = 2.7f
            if (glow > 0f) brush.setShadowLayer(4f * glow, 0f, 0f, Color.argb((200 * glow).roundToInt(), 255, 68, 59))
            canvas.drawLine(60f, 61f, 60 + cos(angle).toFloat() * 41, 61 + sin(angle).toFloat() * 41, brush)
            brush.clearShadowLayer()
            brush.color = Color.rgb(137, 162, 189)
            canvas.drawCircle(60f, 61f, 5f, brush)
            brush.color = Color.rgb(16, 27, 45)
            canvas.drawCircle(60f, 61f, 4f, brush)
            brush.color = Color.rgb(255, 117, 106)
            canvas.drawCircle(60f, 61f, 2f, brush)
            brush.color = Color.argb(225, 4, 9, 17)
            canvas.drawRoundRect(readout, 4f, 4f, brush)
            drawText(canvas, if (hasSpeedReading) String.format(Locale.US, "%.0f", lastSpeed) else "-", 60f, 84f, 15f)
            drawText(canvas, if (status == "GPS LIVE") "km/h" else status, 60f, 92f, 8f)
            if (overlayDisplay.showHeading) drawText(canvas, bearingText(compact = true), 60f, 104f, 9f)
            canvas.restore()
        }

        private fun drawText(canvas: Canvas, text: String, x: Float, y: Float, size: Float) {
            brush.color = Color.rgb(224, 244, 255)
            brush.textAlign = Paint.Align.CENTER
            brush.textSize = size
            brush.typeface = digits
            brush.style = Paint.Style.FILL
            brush.setShadowLayer(1.5f, 0f, 1f, Color.BLACK)
            canvas.drawText(text, x, y, brush)
            brush.clearShadowLayer()
        }
    }

    override fun onLocationChanged(location: Location) {
        if (!location.hasAccuracy() || location.accuracy > 35f) {
            val age = SystemClock.elapsedRealtime() - lastFix
            status = when {
                lastFix == 0L -> "GPS WEAK"
                age >= 3500 -> "GPS LOST"
                else -> "GPS HELD"
            }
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
        lastBearing = null
        status = "GPS OFF"
        paint()
    }

    override fun onProviderEnabled(provider: String) {
        status = "ACQUIRING"
        paint()
    }

    private fun bearingText(compact: Boolean = false): String {
        val bearing = lastBearing ?: return "—"
        val degrees = (bearing.roundToInt() + 360) % 360
        val points = arrayOf("N", "NE", "E", "SE", "S", "SW", "W", "NW")
        val point = points[((degrees + 22.5) / 45).toInt() % 8]
        return if (compact) point else String.format(Locale.US, "%s %03d°", point, degrees)
    }

    private fun paint() {
        val target = if (hasSpeedReading) 1f else 0f
        if (target != glowTarget) {
            val now = SystemClock.elapsedRealtime()
            glowAtChange = needleGlow(now)
            glowChangedAt = now
            glowTarget = target
        }
        val speed = if (hasSpeedReading) String.format(Locale.US, "%.1f km/h", lastSpeed) else "-"
        val secondary = when {
            status != "GPS LIVE" -> status
            overlayDisplay.showHeading -> bearingText()
            else -> null
        }
        reading?.text = if (secondary == null) speed else speed + "\n" + secondary
        dial?.let {
            it.contentDescription = if (secondary == null) speed else "$speed, $secondary"
            it.invalidate()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (::locations.isInitialized) locations.removeUpdates(this)
        hideDismissTarget()
        panel?.let { windows.removeView(it) }
        panel = null
        reading = null
        dial = null
        super.onDestroy()
    }
}
