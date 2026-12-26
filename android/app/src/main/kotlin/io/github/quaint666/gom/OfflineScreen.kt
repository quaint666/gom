package io.github.quaint666.gom

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.isVisible
import io.github.quaint666.gom.calls.R as CallsR

/**
 * The "can't reach Gom" screen, over the page: the web page's own (`offline.html`) drawn natively, with the same two cases (the phone has
 * no network, or Gom's server does not answer), the same words, a "Try again" button, and the same tries by itself ([RetryCycle]).
 * It colours itself from the resources, so night mode needs nothing here (`values-night`). [tryAgain] loads the page again;
 * [hasNetwork] says whether the phone has a network, for the first case.
 */
class OfflineScreen(private val context: Context, private val tryAgain: () -> Unit, private val hasNetwork: () -> Boolean) {
    private fun dp(value: Int): Int = (value * context.resources.displayMetrics.density + 0.5f).toInt()
    private fun colour(id: Int): Int = context.getColor(id)

    /** The column is no wider than the page's (404 px), as `.page` is, so a tablet or a phone on its side is not one long button. */
    private class Capped(context: Context, private val max: Int) : LinearLayout(context) {
        override fun onMeasure(widthSpec: Int, heightSpec: Int) {
            val size = if (MeasureSpec.getMode(widthSpec) == MeasureSpec.UNSPECIFIED) max else minOf(MeasureSpec.getSize(widthSpec), max)
            super.onMeasure(MeasureSpec.makeMeasureSpec(size, MeasureSpec.EXACTLY), heightSpec)
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private val ticker = object : Ticker {
        private var pending: Runnable? = null
        override fun after(ms: Long, run: () -> Unit) {
            cancel()
            val next = Runnable { pending = null; run() }
            pending = next
            handler.postDelayed(next, ms)
        }
        override fun cancel() {
            pending?.let { handler.removeCallbacks(it) }
            pending = null
        }
    }

    /** Whether the load that ends has failed: the web view says "finished" for a page that failed too, and that must not hide this screen. */
    private val outcome = LoadOutcome()

    private val icon = ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_CENTER }
    private val title = TextView(context).apply {
        textSize = 22f; setTextColor(colour(CallsR.color.call_text)); gravity = Gravity.CENTER
        typeface = Typeface.create(Typeface.DEFAULT, 600, false)
    }
    private val lead = TextView(context).apply { textSize = 15f; setTextColor(colour(CallsR.color.call_muted)); gravity = Gravity.CENTER }
    private val status = TextView(context).apply { textSize = 13f; setTextColor(colour(CallsR.color.call_muted)); gravity = Gravity.CENTER }
    private val retry = Button(context).apply {
        setText(R.string.offline_retry)
        isAllCaps = false
        textSize = 16f
        typeface = Typeface.create(Typeface.DEFAULT, 600, false)
        setTextColor(Color.WHITE)
        stateListAnimator = null
        minHeight = dp(48)
        minimumHeight = dp(48)
        val shape = GradientDrawable().apply { cornerRadius = dp(8).toFloat(); setColor(colour(CallsR.color.gom)) }
        background = RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), shape, null)
        setOnClickListener { cycle.retryNow(reset = true) }
    }

    private val root = FrameLayout(context).apply {
        setBackgroundColor(colour(CallsR.color.page))
        isVisible = false
        isClickable = true   // nothing under it is touched
        val circle = FrameLayout(context).apply {
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(colour(CallsR.color.call_tint)) }
            addView(icon, FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER))
        }
        val column = Capped(context, dp(404)).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(18), dp(24), dp(18), dp(24))
            fun gap() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(14) }
            addView(circle, LinearLayout.LayoutParams(dp(72), dp(72)))
            addView(title, gap())
            addView(lead, gap())
            addView(retry, gap())
            addView(status, gap())
        }
        // Centred when it fits, and scrolls when it does not (a phone on its side).
        val outer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            addView(column, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0f).apply { gravity = Gravity.CENTER_HORIZONTAL })
        }
        addView(ScrollView(context).apply {
            isFillViewport = true
            addView(outer, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private val cycle = RetryCycle(ticker, attempt = { tryAgain() }, say = { s ->
        status.text = when (s) {
            is RetryStatus.Waiting -> context.resources.getQuantityString(R.plurals.offline_retry_in, s.seconds, s.seconds)
            RetryStatus.Trying -> context.getString(R.string.offline_trying)
            RetryStatus.Idle -> ""
        }
    })

    val view: View get() = root
    val visible: Boolean get() = root.isVisible

    private fun show(cause: OfflineRules.Cause) {
        val network = cause == OfflineRules.Cause.NETWORK
        icon.setImageResource(if (network) R.drawable.ic_offline_network else R.drawable.ic_offline_server)
        title.setText(if (network) R.string.offline_network_title else R.string.offline_server_title)
        lead.setText(if (network) R.string.offline_network_text else R.string.offline_server_text)
    }

    /** The page could not be reached (no network, or the server said it is away): this screen shows, and tries again by itself. */
    fun failed() {
        outcome.fail()
        show(OfflineRules.causeOf(hasNetwork()))
        root.isVisible = true
        cycle.failed()
    }

    /** The load ended: a page that did not fail takes this screen away. */
    fun loadFinished() {
        val failed = outcome.end()
        if (failed || !visible) return
        root.isVisible = false
        cycle.stop()
    }

    /** The phone has a network again: a showing screen tries at once. */
    fun networkBack() { if (visible) cycle.retryNow(reset = false) }

    fun resume() = cycle.resume(visible)
    fun pause() = cycle.pause()
}
