package id.xeltrha.panel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Keeps the embedded Alpine PRoot + Node.js Xeltrha Panel process alive in the background
 * using a Foreground Service and partial WakeLock (just like Termux).
 */
class XeltrhaService : Service() {

    companion object {
        const val ACTION_START = "id.xeltrha.panel.START"
        const val ACTION_STOP = "id.xeltrha.panel.STOP"
        private const val CHANNEL_ID = "xeltrha_local_server"
        private const val NOTIFICATION_ID = 1001

        @Volatile
        var isRunning: Boolean = false
            private set

        fun start(context: Context) {
            val intent = Intent(context, XeltrhaService::class.java).apply { action = ACTION_START }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            val intent = Intent(context, XeltrhaService::class.java).apply { action = ACTION_STOP }
            context.startService(intent)
        }

        fun isHealthy(): Boolean {
            return try {
                val conn = (URL("${BootstrapManager.PANEL_URL}/api/health").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 800
                    readTimeout = 800
                    requestMethod = "GET"
                }
                val code = conn.responseCode
                conn.disconnect()
                code in 200..299
            } catch (_: Throwable) {
                false
            }
        }
    }

    private lateinit var bootstrap: BootstrapManager
    private val stopping = AtomicBoolean(false)
    private var wakeLock: PowerManager.WakeLock? = null
    private var nodeProcess: Process? = null
    private var runnerThread: Thread? = null

    override fun onCreate() {
        super.onCreate()
        bootstrap = BootstrapManager(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopping.set(true)
            terminateProcess()
            releaseWakeLock()
            isRunning = false
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        stopping.set(false)
        startForeground(NOTIFICATION_ID, buildNotification("Menjalankan server lokal..."))
        acquireWakeLock()

        if (runnerThread?.isAlive != true) {
            runnerThread = Thread(::superviseLoop, "xeltrha-node-runner").apply { start() }
        }
        return START_STICKY
    }

    private fun superviseLoop() {
        isRunning = true
        var backoffMs = 1500L
        while (!stopping.get()) {
            try {
                updateNotification("Xeltrha Panel aktif di 127.0.0.1:${BootstrapManager.PANEL_PORT}")
                val pb = bootstrap.buildProotProcessBuilder(
                    listOf("/usr/bin/node", "/opt/xeltrha/app/dist-server/server/index.js"),
                    "/opt/xeltrha/app",
                )
                val proc = pb.start()
                nodeProcess = proc
                val startedAt = System.currentTimeMillis()

                FileOutputStream(bootstrap.logFile, true).use { logOut ->
                    logOut.write("\n--- [xeltrha] started at ${System.currentTimeMillis()} ---\n".toByteArray())
                    val buf = ByteArray(4096)
                    while (true) {
                        val n = proc.inputStream.read(buf)
                        if (n < 0) break
                        logOut.write(buf, 0, n)
                        logOut.flush()
                    }
                }
                val code = proc.waitFor()
                nodeProcess = null
                if (stopping.get()) break

                val ranMs = System.currentTimeMillis() - startedAt
                backoffMs = if (ranMs > 20_000L) 1500L else minOf(15_000L, backoffMs * 2)
                updateNotification("Server berhenti (kode $code). Memulai ulang...")
                Thread.sleep(backoffMs)
            } catch (_: InterruptedException) {
                break
            } catch (err: Throwable) {
                try {
                    FileOutputStream(bootstrap.logFile, true).use {
                        it.write("\n[xeltrha] runner error: ${err.message}\n".toByteArray())
                    }
                } catch (_: Throwable) {
                    // ignore
                }
                if (stopping.get()) break
                try {
                    Thread.sleep(backoffMs)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }
        isRunning = false
    }

    private fun terminateProcess() {
        try {
            nodeProcess?.destroy()
            Thread.sleep(300)
            nodeProcess?.destroyForcibly()
        } catch (_: Throwable) {
            // ignore
        } finally {
            nodeProcess = null
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "XeltrhaPanel::ServerWakeLock").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Throwable) {
            // ignore
        } finally {
            wakeLock = null
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notif_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = getString(R.string.notif_channel_desc)
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(channel)
        }
    }

    private fun updateNotification(text: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun buildNotification(contentText: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, XeltrhaService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Xeltrha Panel")
            .setContentText(contentText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .addAction(0, "Buka", openIntent)
            .addAction(0, "Matikan", stopIntent)
            .build()
    }

    override fun onDestroy() {
        stopping.set(true)
        terminateProcess()
        releaseWakeLock()
        isRunning = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
