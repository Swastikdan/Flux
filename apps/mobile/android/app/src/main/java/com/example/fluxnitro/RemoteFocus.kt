package com.example.fluxnitro

import android.app.Activity
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import com.margelo.nitro.app.fluxstorage.HybridFluxStorage
import java.lang.ref.WeakReference

/**
 * Drives the app from a TV remote. Android already moves focus between NitroUI's pressable views. This draws the
 * focus ring, scrolls the focused control clear of the header, and refocuses when a screen or menu opens or closes.
 */
internal class RemoteFocus(activity: Activity) :
  ViewTreeObserver.OnGlobalFocusChangeListener,
  ViewTreeObserver.OnGlobalLayoutListener,
  ViewTreeObserver.OnPreDrawListener {
  private val root = activity.window.decorView as ViewGroup
  private val density = activity.resources.displayMetrics.density
  private val recent = ArrayDeque<Visit>()
  private val consumed = HashSet<Int>()

  /** A control that had focus. */
  private class Visit(view: View) {
    val view = WeakReference(view)

    /** Where it was last seen. A list can reuse its views for other items while its screen is hidden. */
    val bounds = Rect()

    /** A menu or screen covered it, so it gets focus back once that closes. */
    var covered = false
  }

  /** The app chose the focused control, so content that loads later may still take its place. */
  private var automatic = true
  private var settling = false

  /** A direction key is moving focus. */
  private var moving = false

  private val ring = GradientDrawable().apply {
    setColor(Color.TRANSPARENT)
    setStroke((2.5f * density).toInt(), Color.WHITE)
  }
  private val outline = Outline()
  private val position = IntArray(2)
  private val bounds = Rect()

  init {
    root.overlay.add(ring)
    root.viewTreeObserver.addOnGlobalFocusChangeListener(this)
    root.viewTreeObserver.addOnGlobalLayoutListener(this)
    root.viewTreeObserver.addOnPreDrawListener(this)
  }

  /** Returns true when the app handled the key instead of the focused control. */
  fun onKey(event: KeyEvent): Boolean {
    if (event.action == KeyEvent.ACTION_UP) return consumed.remove(event.keyCode)
    if (event.action != KeyEvent.ACTION_DOWN) return false
    val key = keys[event.keyCode] ?: return false
    automatic = false
    settle()
    if (key in directions) {
      moving = true
      root.post { moving = false }
    }
    // Holding a direction repeats it. Holding any other key must not press it again.
    if (event.repeatCount > 0 && key !in directions) return event.keyCode in consumed
    val handled = HybridFluxStorage.remoteKey(key) || leaveField(key)
    if (handled) consumed.add(event.keyCode)
    return handled
  }

  /** Text fields keep every up and down key on Fire OS, even with a single line, and trap the remote. */
  private fun leaveField(key: String): Boolean {
    val field = root.findFocus() as? EditText ?: return false
    val direction = when (key) {
      "up" -> View.FOCUS_UP
      "down" -> View.FOCUS_DOWN
      else -> return false
    }
    return field.focusSearch(direction)?.requestFocus(direction) == true
  }

  override fun onGlobalFocusChanged(oldFocus: View?, newFocus: View?) {
    if (newFocus == null || newFocus.isScroller()) return
    newFocus.defaultFocusHighlightEnabled = false
    if (!moving && !settling && newFocus !is EditText) {
      // The focused control went away and Android picked another one by itself.
      automatic = true
      root.post { settle() }
      return
    }
    recent.removeAll { it.view.get().let { view -> view == null || view === newFocus } }
    recent.addLast(Visit(newFocus))
    if (recent.size > 32) recent.removeFirst()
    newFocus.post { if (newFocus.isFocused) newFocus.reveal() }
  }

  override fun onGlobalLayout() = settle()

  private fun settle() {
    if (settling) return
    val focused = root.findFocus()
    val usable = focused != null && !focused.isScroller() && focused.accepts()
    for (visit in recent) if (visit.view.get()?.accepts() != true) visit.covered = true
    if (usable && !automatic) return
    settling = true
    val opener = recent.lastOrNull { it.covered && it.view.get()?.accepts() == true }
    val target = opener?.let { at(root, it.bounds) ?: it.view.get() } ?: first(root)
    if (opener != null) for (visit in recent) if (visit.view.get()?.accepts() == true) visit.covered = false
    if (target != null && target !== focused) {
      // The opener of a closed menu or screen was the viewer's own choice, so keep it.
      automatic = opener == null
      target.requestFocus()
    }
    settling = false
  }

  override fun onPreDraw(): Boolean {
    val focused = root.findFocus()
    if (focused == null || focused.isScroller() || !focused.accepts()) {
      bounds.setEmpty()
    } else {
      val gap = (3 * density).toInt()
      focused.place(bounds)
      recent.lastOrNull()?.takeIf { it.view.get() === focused }?.bounds?.set(bounds)
      focused.readOutline()
      val frame = focused.parent as? View
      if (focused is EditText && outline.radius <= 0 && frame != null) {
        // The rounded box belongs to the view around the text.
        frame.readOutline()
        if (outline.radius > 0) frame.place(bounds)
      }
      bounds.inset(-gap, -gap)
      ring.cornerRadius = (if (outline.radius > 0) outline.radius else 10 * density) + gap
    }
    if (ring.bounds != bounds) ring.bounds = bounds
    return true
  }

  private fun View.place(into: Rect) {
    getLocationInWindow(position)
    into.set(position[0], position[1], position[0] + width, position[1] + height)
  }

  private fun View.readOutline() {
    outline.setEmpty()
    background?.getOutline(outline)
  }

  /** Small controls keep the artwork and heading above them in view. Cards keep their row title. */
  private fun View.reveal() {
    val above = (if (height < 80 * density) 260 else 100) * density
    val side = 32 * density
    requestRectangleOnScreen(
      Rect(-side.toInt(), -above.toInt(), width + side.toInt(), height + side.toInt()),
    )
  }

  /** Document order, so the page content comes before the header that is drawn over it. */
  private fun first(view: View): View? {
    if (view.visibility != View.VISIBLE) return null
    if (view is ViewGroup && view.descendantFocusability != ViewGroup.FOCUS_BLOCK_DESCENDANTS) {
      for (index in 0 until view.childCount) first(view.getChildAt(index))?.let { return it }
    }
    return view.takeIf { !it.isScroller() && it.accepts() }
  }

  /** The control now shown in the same place. */
  private fun at(view: View, place: Rect): View? {
    if (view.visibility != View.VISIBLE) return null
    if (view is ViewGroup && view.descendantFocusability != ViewGroup.FOCUS_BLOCK_DESCENDANTS) {
      for (index in 0 until view.childCount) at(view.getChildAt(index), place)?.let { return it }
    }
    view.getLocationInWindow(position)
    val same = position[0] == place.left && position[1] == place.top &&
      view.width == place.width() && view.height == place.height()
    return view.takeIf { same && !it.isScroller() && it.accepts() }
  }

  private fun View.accepts(): Boolean {
    if (!isFocusable || !isEnabled || !isShown || !isAttachedToWindow || width == 0 || height == 0) return false
    var ancestor = parent
    while (ancestor is ViewGroup) {
      if (ancestor.descendantFocusability == ViewGroup.FOCUS_BLOCK_DESCENDANTS) return false
      ancestor = ancestor.parent
    }
    return true
  }

  /** NitroUI's lists are RecyclerViews, which mark themselves as scroll containers. */
  private fun View.isScroller() = this is ScrollView || this is HorizontalScrollView || isScrollContainer

  private companion object {
    val directions = setOf("up", "down", "left", "right", "rewind", "forward")
    val keys = mapOf(
      KeyEvent.KEYCODE_DPAD_UP to "up",
      KeyEvent.KEYCODE_DPAD_DOWN to "down",
      KeyEvent.KEYCODE_DPAD_LEFT to "left",
      KeyEvent.KEYCODE_DPAD_RIGHT to "right",
      KeyEvent.KEYCODE_DPAD_CENTER to "select",
      KeyEvent.KEYCODE_ENTER to "select",
      KeyEvent.KEYCODE_NUMPAD_ENTER to "select",
      KeyEvent.KEYCODE_BUTTON_A to "select",
      KeyEvent.KEYCODE_BACK to "back",
      KeyEvent.KEYCODE_BUTTON_B to "back",
      KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE to "toggle",
      KeyEvent.KEYCODE_MEDIA_PLAY to "play",
      KeyEvent.KEYCODE_MEDIA_PAUSE to "pause",
      KeyEvent.KEYCODE_MEDIA_REWIND to "rewind",
      KeyEvent.KEYCODE_MEDIA_FAST_FORWARD to "forward",
    )
  }
}
