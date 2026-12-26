package id.xeltrha.panel

import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Cek pembaruan APK otomatis saat aplikasi dibuka.
 *
 * Sumber pembaruan: GitHub Release terbaru di repo ini (aset `app-release.apk`, dibuat oleh
 * GitHub Actions ketika tag `v*` di-push). Jika ada versi lebih baru, pengguna ditanya sekali,
 * APK diunduh lewat DownloadManager, lalu pemasang Android dibuka. Data server tidak terhapus.
 */
object UpdateManager {
    private const val REPO = "clouvydisini-cmd/xeltrha-panel"
    private const val API_URL = "https://api.github.com/repos/$REPO/releases/latest"
    private const val ASSET_NAME = "app-release.apk"
    private const val PREFS = "xeltrha_update"
    private const val KEY_IGNORED = "ignored_version"
    private const val KEY_PENDING_TAG = "pending_tag"

    private data class Release(val tag: String, val version: String, val apkUrl: String)

    /** Dipanggil dari MainActivity setelah panel siap, atau kapan pun aplikasi dibuka. */
    @JvmStatic
    fun checkAndPrompt(activity: Activity) {
        if (activity.isFinishing || activity.isDestroyed) return
        val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        // Pembaruan yang sudah selesai diunduh tetapi belum dipasang (mis. izin belum diberikan).
        val pendingTag = prefs.getString(KEY_PENDING_TAG, null)
        if (pendingTag != null) {
            val pending = downloadedApk(activity, pendingTag)
            if (pending.exists()) {
                installApk(activity, pending)
                return
            }
            prefs.edit().remove(KEY_PENDING_TAG).apply()
        }

        Thread({
            val release = fetchLatestRelease() ?: return@Thread
            val current = currentVersionName(activity)
            if (!isNewer(release.version, current)) return@Thread
            if (prefs.getString(KEY_IGNORED, "") == release.version) return@Thread

            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                AlertDialog.Builder(activity)
                    .setTitle("Pembaruan tersedia")
                    .setMessage(
                        "Versi ${release.version} sudah tersedia (terpasang: v$current).\n\n" +
                            "Unduh dan pasang sekarang? Server dan data tidak akan terhapus.",
                    )
                    .setPositiveButton("Unduh & Pasang") { _, _ -> startDownload(activity, release) }
                    .setNeutralButton("Lewati versi ini") { _, _ ->
                        prefs.edit().putString(KEY_IGNORED, release.version).apply()
                    }
                    .setNegativeButton("Nanti", null)
                    .show()
            }
        }, "xeltrha-update").start()
    }

    private fun currentVersionName(context: Context): String {
        return try {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            info.versionName ?: "0.0.0"
        } catch (_: Throwable) {
            "0.0.0"
        }
    }

    private fun versionFromTag(tag: String): String {
        return tag.trim().removePrefix("v").removePrefix("V").substringBefore("-")
    }

    private fun isNewer(latest: String, current: String): Boolean {
        fun parts(value: String): List<Int> =
            value.split('.').map { segment -> segment.takeWhile { it.isDigit() }.toIntOrNull() ?: 0 }
        val a = parts(latest)
        val b = parts(current)
        val size = maxOf(a.size, b.size)
        for (i in 0 until size) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return false
    }

    private fun fetchLatestRelease(): Release? {
        // 1) GitHub API (paling lengkap).
        try {
            val conn = (URL(API_URL).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("User-Agent", "XeltrhaPanel")
            }
            try {
                if (conn.responseCode in 200..299) {
                    val body = conn.inputStream.bufferedReader().use { it.readText() }
                    val json = JSONObject(body)
                    val tag = json.optString("tag_name", "").trim()
                    var apkUrl = ""
                    val assets = json.optJSONArray("assets")
                    if (assets != null) {
                        for (i in 0 until assets.length()) {
                            val asset = assets.getJSONObject(i)
                            if (asset.optString("name") == ASSET_NAME) {
                                apkUrl = asset.optString("browser_download_url")
                                break
                            }
                        }
                    }
                    val version = versionFromTag(tag)
                    if (version.isNotEmpty() && apkUrl.isNotEmpty()) {
                        return Release(tag, version, apkUrl)
                    }
                }
            } finally {
                conn.disconnect()
            }
        } catch (_: Throwable) {
            // Coba cara cadangan di bawah.
        }

        // 2) Cadangan tanpa API: ikuti redirect halaman rilis terbaru (tidak kena rate limit).
        try {
            val conn = (URL("https://github.com/$REPO/releases/latest").openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("User-Agent", "XeltrhaPanel")
            }
            try {
                val location = conn.getHeaderField("Location") ?: return null
                val tag = location.substringAfterLast("/releases/tag/", "").trim()
                if (tag.isEmpty()) return null
                val version = versionFromTag(tag)
                if (version.isEmpty()) return null
                return Release(tag, version, "https://github.com/$REPO/releases/download/$tag/$ASSET_NAME")
            } finally {
                conn.disconnect()
            }
        } catch (_: Throwable) {
            return null
        }
    }

    private fun downloadedApk(context: Context, version: String): File {
        val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir
        return File(dir, "xeltrha-panel-$version.apk")
    }

    private fun startDownload(activity: Activity, release: Release) {
        val appContext = activity.applicationContext
        val prefs = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val fileName = "xeltrha-panel-${release.version}.apk"
        try {
            val target = downloadedApk(appContext, release.version)
            if (target.exists()) target.delete()

            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
                    if (id == -1L) return
                    val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                    val cursor = dm.query(DownloadManager.Query().setFilterById(id))
                    var success = false
                    try {
                        if (cursor.moveToFirst()) {
                            val status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                            success = status == DownloadManager.STATUS_SUCCESSFUL
                        }
                    } finally {
                        cursor.close()
                    }
                    try {
                        context.applicationContext.unregisterReceiver(this)
                    } catch (_: Throwable) {
                        // ignore
                    }
                    if (success) {
                        prefs.edit().remove(KEY_PENDING_TAG).apply()
                        val file = downloadedApk(context, release.version)
                        if (file.exists()) installApk(context, file)
                    } else {
                        Toast.makeText(context, "Unduhan pembaruan gagal. Coba lagi nanti.", Toast.LENGTH_LONG).show()
                    }
                }
            }
            ContextCompat.registerReceiver(
                appContext,
                receiver,
                IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
                ContextCompat.RECEIVER_EXPORTED,
            )

            val request = DownloadManager.Request(Uri.parse(release.apkUrl)).apply {
                setTitle("Xeltrha Panel v${release.version}")
                setDescription("Mengunduh pembaruan aplikasi")
                setMimeType("application/vnd.android.package-archive")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalFilesDir(appContext, Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            prefs.edit().putString(KEY_PENDING_TAG, release.version).apply()
            val dm = appContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(request)
            Toast.makeText(activity, "Mengunduh Xeltrha Panel v${release.version}...", Toast.LENGTH_SHORT).show()
        } catch (t: Throwable) {
            prefs.edit().remove(KEY_PENDING_TAG).apply()
            Toast.makeText(activity, "Gagal memulai unduhan: ${t.message}", Toast.LENGTH_LONG).show()
        }
    }

    private fun installApk(context: Context, file: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            Toast.makeText(
                context,
                "Izinkan pemasangan aplikasi dari Xeltrha Panel, lalu buka aplikasi lagi.",
                Toast.LENGTH_LONG,
            ).show()
            try {
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}"),
                ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                context.startActivity(intent)
            } catch (_: Throwable) {
                // ignore
            }
            return
        }
        try {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (context !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        } catch (t: Throwable) {
            Toast.makeText(context, "Gagal membuka pemasang APK: ${t.message}", Toast.LENGTH_LONG).show()
        }
    }
}
