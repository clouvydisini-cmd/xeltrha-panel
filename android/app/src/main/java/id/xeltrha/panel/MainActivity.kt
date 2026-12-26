package id.xeltrha.panel

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var bootstrap: BootstrapManager
    private lateinit var webView: WebView
    private lateinit var setupOverlay: View
    private lateinit var statusText: TextView
    private lateinit var progressBar: ProgressBar
    private lateinit var logScroll: ScrollView
    private lateinit var logText: TextView
    private lateinit var retryButton: Button

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var webLoaded = false

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val cb = filePathCallback ?: return@registerForActivityResult
            filePathCallback = null
            if (result.resultCode == Activity.RESULT_OK && result.data != null) {
                val clip = result.data?.clipData
                val uri = result.data?.data
                val uris = when {
                    clip != null -> Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                    uri != null -> arrayOf(uri)
                    else -> null
                }
                cb.onReceiveValue(uris)
            } else {
                cb.onReceiveValue(null)
            }
        }

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            // Continue regardless; optional permissions only enhance background notifications/storage.
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        bootstrap = BootstrapManager(this)
        webView = findViewById(R.id.webview)
        setupOverlay = findViewById(R.id.setup_overlay)
        statusText = findViewById(R.id.status_text)
        progressBar = findViewById(R.id.progress_bar)
        logScroll = findViewById(R.id.log_scroll)
        logText = findViewById(R.id.log_text)
        retryButton = findViewById(R.id.retry_button)

        configureWebView()
        requestRuntimePermissions()
        promptBatteryOptimizationOnce()

        retryButton.setOnClickListener { startBootstrapAndPanel() }
        startBootstrapAndPanel()
    }

    private fun requestRuntimePermissions() {
        val perms = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            }
        }
        if (perms.isNotEmpty()) {
            permissionLauncher.launch(perms.toTypedArray())
        }
    }

    @SuppressLint("BatteryLife")
    private fun promptBatteryOptimizationOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        val prefs = getSharedPreferences("xeltrha", Context.MODE_PRIVATE)
        if (prefs.getBoolean("battery_prompted", false)) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!pm.isIgnoringBatteryOptimizations(packageName)) {
            prefs.edit().putBoolean("battery_prompted", true).apply()
            try {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
            } catch (_: Throwable) {
                // Device vendor may not expose this intent.
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            setSupportZoom(false)
            useWideViewPort = true
            loadWithOverviewMode = true
        }
        CookieManager.getInstance().setAcceptCookie(true)
        webView.addJavascriptInterface(NativeBridge(), "XeltrhaNative")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?,
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    val intent = params?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Throwable) {
                    filePathCallback = null
                    false
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url ?: return false
                val host = url.host ?: ""
                if (host == "127.0.0.1" || host == "localhost") return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                } catch (_: Throwable) {
                    // ignore
                }
                return true
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                if (request?.isForMainFrame == true && !webLoaded) {
                    showError("Tidak bisa memuat panel lokal (${error?.description}).")
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            try {
                val req = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimeType)
                    addRequestHeader("User-Agent", userAgent)
                    setDescription("Mengunduh dari Xeltrha Panel")
                    setTitle(URLUtil.guessFileName(url, contentDisposition, mimeType))
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        URLUtil.guessFileName(url, contentDisposition, mimeType),
                    )
                }
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(req)
            } catch (_: Throwable) {
                // fallback silently
            }
        }
    }

    private fun startBootstrapAndPanel() {
        setupOverlay.visibility = View.VISIBLE
        webView.visibility = View.GONE
        retryButton.visibility = View.GONE
        logText.text = ""
        updateStatus("Menyiapkan lingkungan Linux lokal...", 5)

        Thread({
            try {
                if (!bootstrap.isReady()) {
                    bootstrap.ensureEnvironment(
                        onStatus = { msg, pct -> runOnUiThread { updateStatus(msg, pct) } },
                        onLog = { line -> runOnUiThread { appendLog(line) } },
                    )
                } else {
                    runOnUiThread {
                        updateStatus("Menghubungkan ke server lokal...", 80)
                        appendLog("[boot] Runtime Alpine & Xeltrha Panel siap.")
                    }
                }

                XeltrhaService.start(applicationContext)

                val deadline = System.currentTimeMillis() + 35_000L
                var ready = false
                while (System.currentTimeMillis() < deadline) {
                    if (XeltrhaService.isHealthy()) {
                        ready = true
                        break
                    }
                    Thread.sleep(350)
                }

                if (!ready) {
                    val tail = bootstrap.readLogTail(30)
                    runOnUiThread {
                        if (tail.isNotBlank()) appendLog("\n--- panel.log ---\n$tail")
                        showError("Server panel lokal belum merespons. Cek log di bawah lalu tekan Coba Lagi.")
                    }
                    return@Thread
                }

                runOnUiThread {
                    updateStatus("Siap! Membuka dashboard...", 100)
                    webLoaded = true
                    webView.loadUrl(BootstrapManager.PANEL_URL)
                    setupOverlay.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                    // Cek pembaruan APK di GitHub Releases setiap kali aplikasi dibuka.
                    UpdateManager.checkAndPrompt(this@MainActivity)
                }
            } catch (err: Throwable) {
                runOnUiThread {
                    appendLog("ERROR: ${err.message ?: err.javaClass.simpleName}")
                    showError(err.message ?: "Gagal menyiapkan Xeltrha Panel.")
                }
            }
        }, "xeltrha-bootstrap").start()
    }

    private fun updateStatus(message: String, percent: Int) {
        statusText.text = message
        statusText.setTextColor(ContextCompat.getColor(this, R.color.text_muted))
        progressBar.progress = percent.coerceIn(0, 100)
    }

    private fun showError(message: String) {
        statusText.text = message
        statusText.setTextColor(ContextCompat.getColor(this, R.color.danger))
        retryButton.visibility = View.VISIBLE
    }

    private fun appendLog(line: String) {
        val current = logText.text.toString()
        val combined = if (current.isEmpty()) line else "$current\n$line"
        val trimmed = if (combined.length > 12_000) combined.takeLast(12_000) else combined
        logText.text = trimmed
        logScroll.post { logScroll.fullScroll(View.FOCUS_DOWN) }
    }

    override fun onResume() {
        super.onResume()
        if (webLoaded) {
            webView.evaluateJavascript(
                "window.dispatchEvent(new Event('xeltrha:eggs-changed'))",
                null,
            )
            // Tampilkan lagi status pembaruan (mis. setelah kembali dari pengaturan izin).
            UpdateManager.onResume(this)
        }
    }

    /** Jembatan untuk membuka katalog egg native dari halaman panel. */
    private inner class NativeBridge {
        @JavascriptInterface
        fun isAndroidApp(): Boolean = true

        @JavascriptInterface
        fun openEggCatalog() {
            runOnUiThread {
                try {
                    startActivity(Intent(this@MainActivity, EggCatalogActivity::class.java))
                } catch (_: Throwable) {
                    // Abaikan bila layar tidak dapat dibuka.
                }
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.visibility == View.VISIBLE && webView.canGoBack()) {
            webView.goBack()
        } else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        UpdateManager.dismissDialog()
        webView.destroy()
        super.onDestroy()
    }
}
