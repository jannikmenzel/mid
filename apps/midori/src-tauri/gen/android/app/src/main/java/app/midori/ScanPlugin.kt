package app.midori

import android.app.Activity
import android.content.Intent
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@TauriPlugin
class ScanPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun scan(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        startActivityForResult(invoke, Intent(activity, ScanActivity::class.java), "scanned")
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.toString())
      }
    }
  }

  @ActivityCallback
  private fun scanned(invoke: Invoke, result: ActivityResult) {
    val error = result.data?.getStringExtra(ScanActivity.ERROR)
    if (error != null) {
      invoke.reject(error, error)
      return
    }
    val code = result.data?.getStringExtra(ScanActivity.CODE)
    invoke.resolve(JSObject().apply { if (code != null) put("code", code) })
  }
}
