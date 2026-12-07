package app.mid.core

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class InstallArgs {
  lateinit var path: String
}

@TauriPlugin
class UpdaterPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun install(invoke: Invoke) {
    val path = invoke.parseArgs(InstallArgs::class.java).path
    if (mayInstall()) {
      commit(invoke, path)
      return
    }
    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
    activity.runOnUiThread { startActivityForResult(invoke, intent, "permissionResult") }
  }

  @ActivityCallback
  private fun permissionResult(invoke: Invoke, result: ActivityResult) {
    if (mayInstall()) {
      commit(invoke, invoke.parseArgs(InstallArgs::class.java).path)
    } else {
      invoke.reject("Installing apps is not allowed", "permission")
    }
  }

  private fun mayInstall() =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity.packageManager.canRequestPackageInstalls()

  private fun commit(invoke: Invoke, path: String) {
    Thread {
      val context = activity.applicationContext
      val installer = context.packageManager.packageInstaller
      val receiver = StatusReceiver(invoke)
      var id = -1
      try {
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(activity.packageName)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        id = installer.createSession(params)
        installer.openSession(id).use { session ->
          val file = File(path)
          file.inputStream().use { input ->
            session.openWrite("base.apk", 0, file.length()).use { output ->
              input.copyTo(output)
              session.fsync(output)
            }
          }
          val action = "${activity.packageName}.UPDATE_STATUS.$id"
          ContextCompat.registerReceiver(
            context,
            receiver,
            IntentFilter(action),
            ContextCompat.RECEIVER_NOT_EXPORTED
          )
          var flags = PendingIntent.FLAG_UPDATE_CURRENT
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags = flags or PendingIntent.FLAG_MUTABLE
          val status = PendingIntent.getBroadcast(context, id, Intent(action).setPackage(context.packageName), flags)
          session.commit(status.intentSender)
        }
      } catch (ex: Exception) {
        runCatching { context.unregisterReceiver(receiver) }
        if (id != -1) runCatching { installer.abandonSession(id) }
        invoke.reject(ex.message ?: "Update failed", "failed")
      }
    }.start()
  }

  private inner class StatusReceiver(private val invoke: Invoke) : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
      if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
        val confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
        if (confirm != null && runCatching { activity.startActivity(confirm) }.isSuccess) return
      }
      context.unregisterReceiver(this)
      when (status) {
        PackageInstaller.STATUS_SUCCESS -> invoke.resolve()
        PackageInstaller.STATUS_FAILURE_ABORTED -> invoke.reject("Update canceled", "aborted")
        else -> invoke.reject(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Update failed", "failed")
      }
    }
  }
}
