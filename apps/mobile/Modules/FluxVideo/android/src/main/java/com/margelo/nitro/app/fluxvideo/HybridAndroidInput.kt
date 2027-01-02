package com.margelo.nitro.app.fluxvideo

import android.text.InputType
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import com.margelo.nitro.renderer.HybridTextInputSpec
import com.margelo.nitro.renderer.ViewState

class HybridAndroidInput : HybridAndroidInputSpec() {
  companion object : HybridAndroidInputSpec.Companion {
    override fun configure(input: HybridTextInputSpec, kind: String) {
      val editor = ViewState.of(input).view as EditText
      // Use Android's password variations so the editor and IME both know the field is sensitive.
      editor.inputType = when (kind) {
        "password" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        "pin" -> InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        "number" -> InputType.TYPE_CLASS_NUMBER
        "url" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        "username" -> InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        "search" -> InputType.TYPE_CLASS_TEXT
        else -> error("Unknown input kind: $kind")
      }
      if (kind == "search") {
        editor.imeOptions = EditorInfo.IME_ACTION_SEARCH
        // Results update while typing. Search reveals the full result list.
        editor.setOnEditorActionListener { _, action, _ ->
          if (action != EditorInfo.IME_ACTION_SEARCH) return@setOnEditorActionListener false
          input.blur()
          true
        }
      }
    }
  }
}
