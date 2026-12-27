package id.xeltrha.panel

import android.content.Context
import android.os.Build
import android.os.Environment
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader

/**
 * Owns the embedded Alpine Linux rootfs, PRoot invocation arguments, fake /proc fallbacks,
 * panel code deployment, and first-run installation of Node.js + npm + essential CLI tools.
 */
class BootstrapManager(private val context: Context) {

    val filesDir: File get() = context.filesDir
    val rootfsDir: File get() = File(filesDir, "rootfs")
    val dataDir: File get() = File(filesDir, "data")
    val prootTmpDir: File get() = File(filesDir, "proot-tmp")
    val fakeProcDir: File get() = File(filesDir, "fake-proc")
    val panelDir: File get() = File(rootfsDir, "opt/xeltrha/app")
    val panelVersionFile: File get() = File(rootfsDir, "opt/xeltrha/panel.version")
    val logFile: File get() = File(filesDir, "panel.log")

    private val nativeLibDir: File get() = File(context.applicationInfo.nativeLibraryDir)
    private val prootBin: File get() = File(nativeLibDir, "libproot.so")
    private val prootLoader: File get() = File(nativeLibDir, "libproot-loader.so")

    companion object {
        const val PANEL_PORT = 3001
        const val PANEL_URL = "http://127.0.0.1:$PANEL_PORT"
    }

    /** Versi bundle panel mengikuti versionName APK, supaya update APK selalu memasang panel baru. */
    val panelBundleVersion: String by lazy {
        try {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "unknown"
        } catch (_: Throwable) {
            "unknown"
        }
    }

    private fun hasNodeAndNpm(): Boolean {
        val nodeBin = File(rootfsDir, "usr/bin/node")
        val npmCli = File(rootfsDir, "usr/lib/node_modules/npm/bin/npm-cli.js")
        val npmBin = File(rootfsDir, "usr/bin/npm")
        val npmExists = npmCli.exists() || npmBin.exists() || try {
            android.system.Os.lstat(npmBin.absolutePath) != null
        } catch (_: Throwable) {
            false
        }
        return nodeBin.exists() && npmExists
    }

    fun isReady(): Boolean {
        val hasAlpine = File(rootfsDir, "etc/alpine-release").exists()
        val hasPanel = File(panelDir, "dist-server/server/index.js").exists()
        val versionMatch = panelVersionFile.exists() && panelVersionFile.readText().trim() == panelBundleVersion
        return hasAlpine && hasNodeAndNpm() && hasPanel && versionMatch
    }

    fun pickAlpineAsset(): String {
        val abis = Build.SUPPORTED_ABIS.map { it.lowercase() }
        return if (abis.any { it == "arm64-v8a" }) {
            "alpine-aarch64.tgz.bin"
        } else if (abis.any { it == "x86_64" }) {
            "alpine-x86_64.tgz.bin"
        } else {
            throw IllegalStateException("Arsitektur perangkat tidak didukung: ${abis.joinToString()}")
        }
    }

    fun ensureEnvironment(
        onStatus: (message: String, percent: Int) -> Unit,
        onLog: (line: String) -> Unit,
    ) {
        dataDir.mkdirs()
        prootTmpDir.mkdirs()
        fakeProcDir.mkdirs()

        if (!prootBin.exists() || !prootLoader.exists()) {
            throw IllegalStateException(
                "Binary PRoot tidak ditemukan di ${nativeLibDir.absolutePath}. Pastikan APK dibangun untuk ${Build.SUPPORTED_ABIS.joinToString()}."
            )
        }

        // 1. Extract embedded Alpine Linux minirootfs
        if (!File(rootfsDir, "etc/alpine-release").exists()) {
            val assetName = pickAlpineAsset()
            onStatus("Mengekstrak lingkungan Linux Alpine...", 15)
            onLog("[bootstrap] Mengekstrak $assetName ke ${rootfsDir.absolutePath}...")
            rootfsDir.deleteRecursively()
            rootfsDir.mkdirs()
            context.assets.open(assetName).use { stream ->
                val total = TarExtractor.extractTarGz(stream, rootfsDir) { count ->
                    onStatus("Mengekstrak Linux Alpine ($count file)...", minOf(38, 15 + count / 25))
                }
                onLog("[bootstrap] Alpine Linux siap ($total entri diekstrak).")
            }
        } else {
            onLog("[bootstrap] Alpine Linux sudah terpasang.")
        }

        // 2. Configure DNS, hosts, passwd, and SELinux-safe fake /proc files
        onStatus("Mengonfigurasi jaringan & sistem...", 42)
        writeSystemConfigs()
        ensureFakeProc()

        // 3. Deploy/update Xeltrha Panel app bundle (never touches dataDir!)
        val versionOk = panelVersionFile.exists() && panelVersionFile.readText().trim() == panelBundleVersion
        if (!versionOk || !File(panelDir, "dist-server/server/index.js").exists()) {
            onStatus("Memasang Xeltrha Panel v$panelBundleVersion...", 50)
            onLog("[bootstrap] Mengekstrak panel.tgz.bin...")
            panelDir.deleteRecursively()
            panelDir.mkdirs()
            context.assets.open("panel.tgz.bin").use { stream ->
                val total = TarExtractor.extractTarGz(stream, panelDir) { count ->
                    onStatus("Memasang file panel ($count file)...", minOf(68, 50 + count / 80))
                }
                onLog("[bootstrap] Xeltrha Panel siap ($total entri).")
            }
            panelVersionFile.parentFile?.mkdirs()
            panelVersionFile.writeText(panelBundleVersion)
        } else {
            onLog("[bootstrap] Xeltrha Panel v$panelBundleVersion sudah terpasang.")
        }

        // 4. Install Node.js, npm, TLS certs, bash, curl, git, unzip inside Alpine if missing
        if (!hasNodeAndNpm()) {
            onStatus("Memasang Node.js, npm & tools dasar (perlu internet sekali ini)...", 72)
            onLog("[bootstrap] Menjalankan apk add nodejs npm ca-certificates bash curl git unzip...")
            val installCmd = "apk update && apk add --no-cache nodejs npm ca-certificates bash curl git unzip && update-ca-certificates 2>/dev/null || true"
            val exitCode = runInProot(listOf("/bin/sh", "-c", installCmd), onLog)
            if (exitCode != 0 || !hasNodeAndNpm()) {
                throw IllegalStateException(
                    "Gagal memasang Node.js dari repositori Alpine (kode keluar $exitCode). Periksa koneksi internet lalu coba lagi."
                )
            }
            onStatus("Memverifikasi runtime Node.js...", 92)
            runInProot(listOf("/bin/sh", "-c", "node -v && npm -v"), onLog)
        } else {
            onLog("[bootstrap] Node.js sudah terpasang.")
        }

        onStatus("Menjalankan server panel lokal...", 96)
    }

    private fun writeSystemConfigs() {
        val etc = File(rootfsDir, "etc").apply { mkdirs() }
        File(etc, "resolv.conf").writeText(
            "nameserver 1.1.1.1\nnameserver 8.8.8.8\nnameserver 9.9.9.9\n"
        )
        File(etc, "hosts").writeText(
            "127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n"
        )
        val rootDir = File(rootfsDir, "root").apply { mkdirs() }
        File(rootDir, ".profile").apply {
            if (!exists()) {
                writeText("export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n")
            }
        }
        File(rootfsDir, "tmp").mkdirs()
        File(rootfsDir, "data/xeltrha").mkdirs()
        File(rootfsDir, "mnt/server").mkdirs()
        File(rootfsDir, "home/container").mkdirs()
        File(rootfsDir, "sdcard").mkdirs()
    }

    private fun ensureFakeProc() {
        // On Android 8+, SELinux blocks reading /proc/stat & /proc/uptime from untrusted apps.
        val statFile = File(fakeProcDir, "stat")
        if (!statFile.exists()) {
            val cpus = maxOf(1, Runtime.getRuntime().availableProcessors())
            val sb = StringBuilder()
            sb.append("cpu  1000 0 1000 10000 0 0 0 0 0 0\n")
            for (i in 0 until cpus) {
                sb.append("cpu$i 1000 0 1000 10000 0 0 0 0 0 0\n")
            }
            sb.append("intr 0\nctxt 0\nbtime 1700000000\nprocesses 1\nprocs_running 1\nprocs_blocked 0\n")
            statFile.writeText(sb.toString())
        }
        val versionFile = File(fakeProcDir, "version")
        if (!versionFile.exists()) {
            versionFile.writeText("Linux version 5.15.0-xeltrha-android (${Build.SUPPORTED_ABIS.firstOrNull() ?: "aarch64"})\n")
        }
    }

    private fun canReadFile(path: String): Boolean = try {
        File(path).canRead() && File(path).inputStream().use { it.read() >= 0 }
    } catch (_: Throwable) {
        false
    }

    fun buildProotProcessBuilder(command: List<String>, workDirInsideGuest: String = "/"): ProcessBuilder {
        val args = mutableListOf(
            prootBin.absolutePath,
            "--link2symlink",
            "-0",
            "-r", rootfsDir.absolutePath,
            "-b", "/dev",
            "-b", "/proc",
            "-b", "${dataDir.absolutePath}:/data/xeltrha",
            "-w", workDirInsideGuest,
        )

        if (canReadFile("/sys/devices/system/cpu/online")) {
            args.addAll(listOf("-b", "/sys"))
        }
        if (!canReadFile("/proc/stat")) {
            args.addAll(listOf("-b", "${File(fakeProcDir, "stat").absolutePath}:/proc/stat"))
        }
        if (!canReadFile("/proc/version")) {
            args.addAll(listOf("-b", "${File(fakeProcDir, "version").absolutePath}:/proc/version"))
        }
        // Optional shared Android storage access (same concept as Termux /sdcard).
        val sdcard = Environment.getExternalStorageDirectory()
        if (sdcard != null && sdcard.exists() && sdcard.canRead()) {
            args.addAll(listOf("-b", "${sdcard.absolutePath}:/sdcard"))
        }

        args.addAll(command)

        return ProcessBuilder(args).apply {
            val env = environment()
            env["PROOT_LOADER"] = prootLoader.absolutePath
            env["PROOT_TMP_DIR"] = prootTmpDir.absolutePath
            env["PROOT_NO_SECCOMP"] = "1"
            env["HOME"] = "/root"
            env["USER"] = "root"
            env["TERM"] = "xterm-256color"
            env["LANG"] = "C.UTF-8"
            env["PATH"] = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
            env["SSL_CERT_FILE"] = "/etc/ssl/certs/ca-certificates.crt"
            env["NODE_ENV"] = "production"
            env["XELTRHA_ENV"] = "android-alpine"
            env["XELTRHA_HOST"] = "0.0.0.0"
            env["XELTRHA_PORT"] = PANEL_PORT.toString()
            env["XELTRHA_DATA_DIR"] = "/data/xeltrha"
            env["XELTRHA_EGGS_DIR"] = "/opt/xeltrha/app/eggs"
            env["XELTRHA_WEB_DIR"] = "/opt/xeltrha/app/dist-web"
            env["XELTRHA_SHELL"] = "/bin/sh"
            redirectErrorStream(true)
        }
    }

    private fun runInProot(command: List<String>, onLog: (String) -> Unit): Int {
        val process = buildProotProcessBuilder(command, "/root").start()
        BufferedReader(InputStreamReader(process.inputStream)).use { reader ->
            var line: String?
            while (reader.readLine().also { line = it } != null) {
                onLog(line ?: "")
            }
        }
        return process.waitFor()
    }

    fun readLogTail(maxLines: Int = 40): String {
        return try {
            if (!logFile.exists()) return ""
            logFile.readLines().takeLast(maxLines).joinToString("\n")
        } catch (_: Throwable) {
            ""
        }
    }
}
