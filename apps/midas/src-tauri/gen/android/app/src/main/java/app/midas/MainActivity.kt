package app.midas

import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var webView: WebView? = null
  @Volatile private var insets = "{\"top\":0,\"bottom\":0}"

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    webView.setBackgroundColor(Color.TRANSPARENT)
    webView.addJavascriptInterface(Bridge(webView) { insets }, "MidAndroid")
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, raw ->
      val bars = raw.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val density = view.resources.displayMetrics.density
      val next = "{\"top\":${bars.top / density},\"bottom\":${bars.bottom / density}}"
      if (next != insets) {
        insets = next
        webView.evaluateJavascript("dispatchEvent(new Event('mid-insets'))", null)
      }
      ViewCompat.onApplyWindowInsets(view, raw)
    }
    ViewCompat.requestApplyInsets(window.decorView)
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) webView?.requestFocus()
  }

  private class Bridge(private val webView: WebView, private val currentInsets: () -> String) {
    @JavascriptInterface
    fun insets(): String = currentInsets()

    @JavascriptInterface
    fun showKeyboard() {
      webView.postDelayed({
        webView.requestFocus()
        val imm = webView.context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT)
      }, 150)
    }
  }
}
