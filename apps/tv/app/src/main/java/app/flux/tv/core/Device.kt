package app.flux.tv.core

import android.app.ActivityManager
import android.content.Context

/**
 * Memory profile for the running TV. Fire TV Stick Lite / budget Android TVs
 * ship with 1-2 GB, so they get smaller image caches, RGB_565 bitmaps, smaller
 * artwork and a tighter playback buffer.
 */
object Device {
    var lowRam = false
        private set

    fun init(context: Context) {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val info = ActivityManager.MemoryInfo().also(am::getMemoryInfo)
        lowRam = am.isLowRamDevice || am.memoryClass <= 192 || info.totalMem < 2_200_000_000L
    }

    /** Width for full-screen backdrops. 1280 px is plenty behind scrims. */
    val backdropWidth get() = if (lowRam) 780 else 1280
}
