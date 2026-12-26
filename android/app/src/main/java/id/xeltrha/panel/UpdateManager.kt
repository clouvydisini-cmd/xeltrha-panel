package id.xeltrha.panel

import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale

/**
 * Cek pembaruan APK otomatis saat aplikasi dibuka.
 *
 * Sumber pembaruan: GitHub Release terbaru di repo ini (aset `app-release.apk`, dibuat oleh
 * GitHub Actions ketika tag `v*` di-push). Jika ada versi lebih baru, pengguna ditanya sekali,
 * APK diunduh lewat DownloadManager dengan dialog status (progres, pemeriksaan file), lalu
 * pengguna menekan tombol Pasang untuk membuka pemasang Android. Data server tidak terhapus.
 */
object UpdateManager {
    private const val REPO = "clouvydisini-cmd/xeltrha-panel"
    private const val API_URL = "https://api.github.com/repos/$REPO/releases/latest"
    private const val ASSET_NAME = "app-release.apk"
    private const val PREFS = "xeltrha_update"
    private const val KEY_IGNORED = "ignored_version"
    private const val KEY_PENDING_VERSION = "pending_version"
    private const val KEY_PENDING_ID = "pending_download_id"
    private const val KEY_PENDING_SIZE = "pending_size"
    private const val KEY_PENDING_SHA = "pending_sha256"

    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeDialog: AlertDialog? = null
    private var activeProgress: ProgressBar? = null
    private var activeStatus: TextView? = null
    private var session = 0
    private var postponedVersion: String? = null

    private data class Release(
        val tag: String,
        val version: String,
        val apkUrl: String,
        val size: Long,
        val sha256: String,
    )

    private data class Pending(
        val version: String,
        val downloadId: Long,
        val size: Long,
        val sha256: String,
    )

    private data class DownloadInfo(
        val status: Int,
        val downloaded: Long,
        val total: Long,
    )

    /** Dipanggil dari MainActivity setelah panel siap, atau kapan pun aplikasi dibuka. */
    @JvmStatic
    fun checkAndPrompt(activity: Activity) {
        if (activity.isFinishing || activity.isDestroyed) return
        dismissDialog()
        val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        // Pembaruan yang sudah diunduh tetapi belum selesai dipasang.
        val pending = readPending(prefs)
        if (pending != null) {
            val current = currentVersionName(activity)
            if (!isNewer(pending.version, current)) {
                // Versi ini sudah terpasang; bersihkan sisa file unduhan.
                clearPending(activity, pending.version)
            } else {
                when (downloadInfo(activity, pending.downloadId).status) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        val file = downloadedApk(activity, pending.version)
                        val appContext = activity.applicationContext
                        Thread({
                            val ok = isValidApk(appContext, file, pending.version, pending.size, pending.sha256)
                            mainHandler.post {
                                if (activity.isFinishing || activity.isDestroyed) return@post
                                if (ok) {
                                    showReadyDialog(activity, pending.version, file)
                                } else {
                                    // File rusak/terpotong: hapus lalu tawarkan unduhan baru.
                                    clearPending(appContext, pending.version)
                                    fetchAndOffer(activity, prefs)
                                }
                            }
                        }, "xeltrha-update-check").start()
                        return
                    }
                    DownloadManager.STATUS_RUNNING, DownloadManager.STATUS_PENDING, DownloadManager.STATUS_PAUSED -> {
                        // Unduhan masih berjalan: tampilkan progresnya.
                        showProgressDialog(activity, pending)
                        return
                    }
                    else -> {
                        // Gagal atau tidak ditemukan: bersihkan sisa unduhan.
                        clearPending(activity, pending.version)
                    }
                }
            }
        }

        fetchAndOffer(activity, prefs)
    }

    /** Dipanggil dari MainActivity.onResume: tampilkan lagi status pembaruan bila perlu. */
    @JvmStatic
    fun onResume(activity: Activity) {
        if (activity.isFinishing || activity.isDestroyed) return
        if (activeDialog != null) return
        val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val pending = readPending(prefs) ?: return
        if (postponedVersion == pending.version) return
        val current = currentVersionName(activity)
        if (!isNewer(pending.version, current)) {
            clearPending(activity, pending.version)
            postponedVersion = null
            return
        }
        when (downloadInfo(activity, pending.downloadId).status) {
            DownloadManager.STATUS_SUCCESSFUL -> {
                val file = downloadedApk(activity, pending.version)
                if (isValidApk(activity.applicationContext, file, pending.version, pending.size, pending.sha256)) {
                    showReadyDialog(activity, pending.version, file)
                }
            }
            DownloadManager.STATUS_RUNNING, DownloadManager.STATUS_PENDING, DownloadManager.STATUS_PAUSED -> {
                showProgressDialog(activity, pending)
            }
            else -> {
                // Abaikan; checkAndPrompt atau aksi pengguna akan menanganinya.
            }
        }
    }

    /** Tutup dialog yang sedang tampil (dipanggil saat activity dihancurkan). */
    @JvmStatic
    fun dismissDialog() {
        session++
        mainHandler.removeCallbacksAndMessages(null)
        val dialog = activeDialog
        activeDialog = null
        activeProgress = null
        activeStatus = null
        try {
            if (dialog != null && dialog.isShowing) dialog.dismiss()
        } catch (_: Throwable) {
            // ignore
        }
    }

    private fun fetchAndOffer(activity: Activity, prefs: android.content.SharedPreferences) {
        Thread({
            val release = fetchLatestRelease() ?: return@Thread
            val current = currentVersionName(activity)
            if (!isNewer(release.version, current)) return@Thread
            if (prefs.getString(KEY_IGNORED, "") == release.version) return@Thread

            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                dismissDialog()
                val dialog = AlertDialog.Builder(activity)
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
                    .create()
                track(dialog)
                dialog.show()
            }
        }, "xeltrha-update").start()
    }

    private fun track(dialog: AlertDialog) {
        activeDialog = dialog
        dialog.setOnDismissListener {
            if (activeDialog === dialog) {
                activeDialog = null
                activeProgress = null
                activeStatus = null
            }
        }
    }

    private fun buildProgressDialog(
        activity: Activity,
        title: String,
        text: String,
    ): AlertDialog {
        val density = activity.resources.displayMetrics.density
        val pad = (20 * density).toInt()
        val container = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
        }
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            isIndeterminate = true
        }
        val status = TextView(activity).apply {
            this.text = text
            setPadding(0, pad / 2, 0, 0)
        }
        container.addView(
            bar,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        container.addView(
            status,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        activeProgress = bar
        activeStatus = status
        return AlertDialog.Builder(activity)
            .setTitle(title)
            .setView(container)
            .setCancelable(false)
            .create()
    }

    /** Dialog status unduhan: progres, pemeriksaan file, lalu lanjut ke dialog siap pasang. */
    private fun showProgressDialog(activity: Activity, pending: Pending) {
        dismissDialog()
        val token = ++session
        val dialog = buildProgressDialog(
            activity,
            "Mengunduh pembaruan",
            "Menyiapkan unduhan Xeltrha Panel v${pending.version}...",
        )
        dialog.setButton(AlertDialog.BUTTON_NEGATIVE, "Batal") { _, _ ->
            cancelDownload(activity, pending)
            dismissDialog()
        }
        track(dialog)
        dialog.show()

        val appContext = activity.applicationContext
        val tick = object : Runnable {
            override fun run() {
                if (token != session) return
                if (activity.isFinishing || activity.isDestroyed) {
                    dismissDialog()
                    return
                }
                val info = downloadInfo(appContext, pending.downloadId)
                when (info.status) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        activeProgress?.isIndeterminate = true
                        activeStatus?.text = "Memeriksa file pembaruan..."
                        try {
                            dialog.getButton(AlertDialog.BUTTON_NEGATIVE)?.isEnabled = false
                        } catch (_: Throwable) {
                            // ignore
                        }
                        val file = downloadedApk(appContext, pending.version)
                        Thread({
                            val ok = isValidApk(appContext, file, pending.version, pending.size, pending.sha256)
                            mainHandler.post {
                                if (token != session) return@post
                                if (activity.isFinishing || activity.isDestroyed) {
                                    dismissDialog()
                                    return@post
                                }
                                if (!ok) {
                                    clearPending(appContext, pending.version)
                                    dismissDialog()
                                    showErrorDialog(
                                        activity,
                                        "File pembaruan tidak valid atau rusak. Silakan coba unduh lagi.",
                                    )
                                    return@post
                                }
                                dismissDialog()
                                showReadyDialog(activity, pending.version, file)
                            }
                        }, "xeltrha-update-verify").start()
                    }
                    DownloadManager.STATUS_FAILED -> {
                        clearPending(appContext, pending.version)
                        dismissDialog()
                        showErrorDialog(
                            activity,
                            "Unduhan pembaruan gagal. Periksa koneksi internet lalu coba lagi.",
                        )
                    }
                    else -> {
                        val downloaded = info.downloaded.coerceAtLeast(0L)
                        val total = when {
                            info.total > 0L -> info.total
                            pending.size > 0L -> pending.size
                            else -> 0L
                        }
                        val bar = activeProgress
                        if (total > 0L) {
                            val percent = ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                            bar?.isIndeterminate = false
                            bar?.progress = percent
                            activeStatus?.text =
                                "Mengunduh Xeltrha Panel v${pending.version}... $percent%\n" +
                                "${formatBytes(downloaded)} dari ${formatBytes(total)}"
                        } else {
                            bar?.isIndeterminate = true
                            activeStatus?.text = "Mengunduh Xeltrha Panel v${pending.version}..."
                        }
                        mainHandler.postDelayed(this, 400L)
                    }
                }
            }
        }
        mainHandler.postDelayed(tick, 400L)
    }

    /** Dialog ketika APK sudah lolos pemeriksaan dan siap dipasang. */
    private fun showReadyDialog(activity: Activity, version: String, file: File) {
        dismissDialog()
        val dialog = AlertDialog.Builder(activity)
            .setTitle("Pembaruan siap dipasang")
            .setMessage(
                "Xeltrha Panel v$version sudah diunduh dan lolos pemeriksaan.\n\n" +
                    "Tekan Pasang untuk membuka pemasang Android. Server dan data tidak akan terhapus.",
            )
            .setPositiveButton("Pasang") { _, _ ->
                postponedVersion = version
                installApk(activity, file)
            }
            .setNegativeButton("Nanti") { _, _ -> postponedVersion = version }
            .create()
        track(dialog)
        dialog.show()
    }

    private fun showErrorDialog(activity: Activity, message: String) {
        dismissDialog()
        val dialog = AlertDialog.Builder(activity)
            .setTitle("Pembaruan gagal")
            .setMessage(message)
            .setPositiveButton("Coba Lagi") { _, _ -> checkAndPrompt(activity) }
            .setNegativeButton("Tutup", null)
            .create()
        track(dialog)
        dialog.show()
    }

    private fun showPermissionDialog(activity: Activity) {
        dismissDialog()
        val dialog = AlertDialog.Builder(activity)
            .setTitle("Izin diperlukan")
            .setMessage(
                "Aktifkan \"Izinkan dari sumber ini\" untuk Xeltrha Panel, lalu kembali ke aplikasi dan tekan Pasang.",
            )
            .setPositiveButton("Buka Pengaturan") { _, _ ->
                try {
                    val intent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}"),
                    ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                    activity.startActivity(intent)
                } catch (_: Throwable) {
                    // ignore
                }
            }
            .setNegativeButton("Tutup", null)
            .create()
        track(dialog)
        dialog.show()
    }

    private fun readPending(prefs: android.content.SharedPreferences): Pending? {
        val version = prefs.getString(KEY_PENDING_VERSION, null) ?: return null
        val id = prefs.getLong(KEY_PENDING_ID, -1L)
        return Pending(
            version = version,
            downloadId = id,
            size = prefs.getLong(KEY_PENDING_SIZE, 0L),
            sha256 = prefs.getString(KEY_PENDING_SHA, "") ?: "",
        )
    }

    private fun writePending(context: Context, pending: Pending) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_PENDING_VERSION, pending.version)
            .putLong(KEY_PENDING_ID, pending.downloadId)
            .putLong(KEY_PENDING_SIZE, pending.size)
            .putString(KEY_PENDING_SHA, pending.sha256)
            .apply()
    }

    private fun clearPending(context: Context, version: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .remove(KEY_PENDING_VERSION)
            .remove(KEY_PENDING_ID)
            .remove(KEY_PENDING_SIZE)
            .remove(KEY_PENDING_SHA)
            .apply()
        try {
            downloadedApk(context, version).delete()
        } catch (_: Throwable) {
            // ignore
        }
    }

    private fun cancelDownload(context: Context, pending: Pending) {
        try {
            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.remove(pending.downloadId)
        } catch (_: Throwable) {
            // ignore
        }
        clearPending(context, pending.version)
    }

    private fun downloadInfo(context: Context, downloadId: Long): DownloadInfo {
        if (downloadId == -1L) return DownloadInfo(DownloadManager.STATUS_FAILED, 0L, 0L)
        return try {
            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val cursor = dm.query(DownloadManager.Query().setFilterById(downloadId))
            try {
                if (!cursor.moveToFirst()) {
                    DownloadInfo(DownloadManager.STATUS_FAILED, 0L, 0L)
                } else {
                    val status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                    val downloaded = cursor.getLong(
                        cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR),
                    )
                    val total = cursor.getLong(
                        cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES),
                    )
                    DownloadInfo(status, downloaded, total)
                }
            } finally {
                cursor.close()
            }
        } catch (_: Throwable) {
            DownloadInfo(DownloadManager.STATUS_FAILED, 0L, 0L)
        }
    }

    private fun formatBytes(bytes: Long): String {
        if (bytes < 1024L) return "$bytes B"
        val kb = bytes / 1024.0
        if (kb < 1024.0) return String.format(Locale.US, "%.1f KB", kb)
        return String.format(Locale.US, "%.1f MB", kb / 1024.0)
    }

    /**
     * File unduhan harus lengkap, cocok dengan ukuran/SHA-256 aset rilis (bila tersedia),
     * dan bisa dibaca sebagai APK versi yang dimaksud.
     */
    private fun isValidApk(context: Context, file: File, version: String, expectedSize: Long, expectedSha: String): Boolean {
        return try {
            if (!file.exists() || !file.isFile || file.length() <= 0L) return false
            if (expectedSize > 0L && file.length() != expectedSize) return false
            if (expectedSha.isNotEmpty() && !expectedSha.equals(sha256Of(file), ignoreCase = true)) return false

            val archive = context.packageManager.getPackageArchiveInfo(file.absolutePath, 0) ?: return false
            if (archive.packageName != context.packageName) return false
            val archiveVersion = archive.versionName ?: return false
            archiveVersion == version
        } catch (_: Throwable) {
            false
        }
    }

    private fun sha256Of(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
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

    private fun stripShaPrefix(digest: String): String {
        val value = digest.trim()
        return if (value.startsWith("sha256:", ignoreCase = true)) value.substring(7) else value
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
                    var apkSize = 0L
                    var apkSha = ""
                    val assets = json.optJSONArray("assets")
                    if (assets != null) {
                        for (i in 0 until assets.length()) {
                            val asset = assets.getJSONObject(i)
                            if (asset.optString("name") == ASSET_NAME) {
                                apkUrl = asset.optString("browser_download_url")
                                apkSize = asset.optLong("size", 0L)
                                apkSha = stripShaPrefix(asset.optString("digest", ""))
                                break
                            }
                        }
                    }
                    val version = versionFromTag(tag)
                    if (version.isNotEmpty() && apkUrl.isNotEmpty()) {
                        return Release(tag, version, apkUrl, apkSize, apkSha)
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
                return Release(tag, version, "https://github.com/$REPO/releases/download/$tag/$ASSET_NAME", 0L, "")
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
        val fileName = "xeltrha-panel-${release.version}.apk"
        try {
            val target = downloadedApk(appContext, release.version)
            if (target.exists()) target.delete()

            val dm = appContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val request = DownloadManager.Request(Uri.parse(release.apkUrl)).apply {
                setTitle("Xeltrha Panel v${release.version}")
                setDescription("Mengunduh pembaruan aplikasi")
                setMimeType("application/vnd.android.package-archive")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalFilesDir(appContext, Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            val downloadId = dm.enqueue(request)
            if (downloadId == -1L) {
                throw IllegalStateException("DownloadManager menolak permintaan unduhan")
            }
            val pending = Pending(
                version = release.version,
                downloadId = downloadId,
                size = release.size,
                sha256 = release.sha256,
            )
            writePending(appContext, pending)
            postponedVersion = null
            showProgressDialog(activity, pending)
        } catch (t: Throwable) {
            clearPending(appContext, release.version)
            showErrorDialog(activity, "Gagal memulai unduhan: ${t.message ?: t.javaClass.simpleName}")
        }
    }

    private fun installApk(activity: Activity, file: File) {
        val appContext = activity.applicationContext
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !appContext.packageManager.canRequestPackageInstalls()) {
            showPermissionDialog(activity)
            return
        }
        try {
            val uri = FileProvider.getUriForFile(appContext, "${appContext.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                // clipData membantu sebagian pemasang Android membaca izin baca URI.
                clipData = ClipData.newRawUri("APK", uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
        } catch (t: Throwable) {
            showErrorDialog(activity, "Gagal membuka pemasang APK: ${t.message ?: t.javaClass.simpleName}")
        }
    }
}
