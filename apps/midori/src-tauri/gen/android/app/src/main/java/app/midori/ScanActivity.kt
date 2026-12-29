package app.midori

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.Size
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.TextView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.util.concurrent.Executors
import zxingcpp.BarcodeReader

class ScanActivity : AppCompatActivity() {
  private val worker = Executors.newSingleThreadExecutor()
  private lateinit var preview: PreviewView
  private var last: String? = null
  private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    if (granted) start() else fail("permission")
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    preview = PreviewView(this)
    setContentView(layout())
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
      start()
    } else if (savedInstanceState == null) {
      permission.launch(Manifest.permission.CAMERA)
    }
  }

  override fun onDestroy() {
    super.onDestroy()
    worker.shutdown()
  }

  private fun layout(): FrameLayout {
    val unit = resources.displayMetrics.density
    val space = (16 * unit).toInt()
    val size = (48 * unit).toInt()
    val hint = TextView(this).apply {
      setText(R.string.scan_hint)
      setTextColor(Color.WHITE)
      setBackgroundColor(0x99000000.toInt())
      gravity = Gravity.CENTER
      textSize = 16f
      setPadding(space, space, space, space)
    }
    val frame = View(this).apply {
      background = GradientDrawable().apply {
        cornerRadius = 16 * unit
        setStroke((3 * unit).toInt(), Color.WHITE)
      }
    }
    val frameWidth = minOf((320 * unit).toInt(), resources.displayMetrics.widthPixels * 4 / 5)
    val close = ImageButton(this).apply {
      setImageResource(androidx.appcompat.R.drawable.abc_ic_clear_material)
      setColorFilter(Color.WHITE)
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(0x99000000.toInt())
      }
      contentDescription = getString(R.string.scan_close)
      setOnClickListener { finish() }
    }
    return FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
      addView(preview, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
      addView(frame, FrameLayout.LayoutParams(frameWidth, frameWidth * 9 / 16, Gravity.CENTER))
      addView(hint, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM))
      addView(close, FrameLayout.LayoutParams(size, size, Gravity.TOP or Gravity.END))
      ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        hint.setPadding(space + bars.left, space, space + bars.right, space + bars.bottom)
        (close.layoutParams as FrameLayout.LayoutParams).setMargins(0, bars.top + space, bars.right + space, 0)
        close.requestLayout()
        insets
      }
    }
  }

  private fun start() {
    val pending = ProcessCameraProvider.getInstance(this)
    pending.addListener({
      try {
        if (!isDestroyed) bind(pending.get())
      } catch (e: Exception) {
        fail("camera")
      }
    }, ContextCompat.getMainExecutor(this))
  }

  private fun bind(cameras: ProcessCameraProvider) {
    val formats = setOf(BarcodeReader.Format.EAN_13, BarcodeReader.Format.EAN_8, BarcodeReader.Format.UPC_A)
    val reader = BarcodeReader(BarcodeReader.Options(formats = formats, tryHarder = true, tryRotate = true, maxNumberOfSymbols = 1))
    val resolution = ResolutionStrategy(Size(1280, 960), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)
    val analysis = ImageAnalysis.Builder()
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(resolution).build())
      .build()
    analysis.setAnalyzer(worker) { image -> read(reader, image) }
    val picture = Preview.Builder().build().apply { surfaceProvider = preview.surfaceProvider }
    cameras.unbindAll()
    cameras.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, picture, analysis)
  }

  private fun read(reader: BarcodeReader, image: ImageProxy) {
    val code = image.use { reader.read(it) }.firstOrNull()?.text?.filter(Char::isDigit) ?: return
    if (code != last) {
      last = code
      return
    }
    runOnUiThread { finishWith(CODE, code) }
  }

  private fun fail(reason: String) = finishWith(ERROR, reason)

  private fun finishWith(key: String, value: String) {
    if (isFinishing) return
    setResult(RESULT_OK, Intent().putExtra(key, value))
    finish()
  }

  companion object {
    const val CODE = "code"
    const val ERROR = "error"
  }
}
