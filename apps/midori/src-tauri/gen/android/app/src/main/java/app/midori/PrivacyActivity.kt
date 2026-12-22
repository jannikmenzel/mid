package app.midori

import android.app.Activity
import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView

class PrivacyActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val padding = (24 * resources.displayMetrics.density).toInt()
    val text = TextView(this).apply {
      setText(R.string.health_privacy)
      textSize = 16f
      setPadding(padding, padding, padding, padding)
    }
    setContentView(ScrollView(this).apply {
      fitsSystemWindows = true
      addView(text)
    })
  }
}
