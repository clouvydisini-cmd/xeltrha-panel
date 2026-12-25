package id.xeltrha.panel

import android.system.Os
import java.io.BufferedInputStream
import java.io.EOFException
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.util.zip.GZIPInputStream

/**
 * Minimal, dependency-free POSIX/USTAR/GNU tar.gz extractor that preserves
 * symlinks, hardlinks, and executable mode bits inside app-private storage.
 */
object TarExtractor {
    private const val BLOCK_SIZE = 512

    fun extractTarGz(
        input: InputStream,
        destDir: File,
        onProgress: ((entriesExtracted: Int) -> Unit)? = null,
    ): Int {
        if (!destDir.exists()) destDir.mkdirs()
        val destCanonical = destDir.canonicalPath

        val pendingHardlinks = mutableListOf<Pair<File, String>>()
        var count = 0

        val buffered = BufferedInputStream(input, 64 * 1024)
        buffered.mark(2)
        val b0 = buffered.read()
        val b1 = buffered.read()
        buffered.reset()
        val stream: InputStream = if (b0 == 0x1F && b1 == 0x8B) {
            GZIPInputStream(buffered, 64 * 1024)
        } else {
            buffered
        }

        stream.use { gz ->
            val header = ByteArray(BLOCK_SIZE)
            var longName: String? = null
            var longLink: String? = null

            while (true) {
                val read = readFully(gz, header)
                if (read == 0 || isZeroBlock(header)) break
                if (read < BLOCK_SIZE) throw EOFException("Truncated tar header")

                val typeFlag = header[156].toInt().toChar()
                val size = parseOctal(header, 124, 12)
                val mode = parseOctal(header, 100, 8).toInt()

                if (typeFlag == 'L' || typeFlag == 'K') {
                    val data = readEntryBytes(gz, size)
                    val str = String(data, Charsets.UTF_8).trimEnd('\u0000', '\n')
                    if (typeFlag == 'L') longName = str else longLink = str
                    skipPadding(gz, size)
                    continue
                }

                // Skip GNU/PAX extended metadata blocks safely.
                if (typeFlag == 'x' || typeFlag == 'g') {
                    skipFully(gz, size)
                    skipPadding(gz, size)
                    continue
                }

                val rawName = longName ?: buildName(header)
                val rawLink = longLink ?: parseString(header, 157, 100)
                longName = null
                longLink = null

                val cleanName = rawName
                    .replace('\\', '/')
                    .removePrefix("./")
                    .trimStart('/')
                if (cleanName.isEmpty() || cleanName == ".") {
                    skipFully(gz, size)
                    skipPadding(gz, size)
                    continue
                }

                // Guard against path traversal ("../") inside archives.
                val target = File(destDir, cleanName)
                val targetNorm = normalizePath(destCanonical, cleanName)
                if (targetNorm == null) {
                    skipFully(gz, size)
                    skipPadding(gz, size)
                    continue
                }

                when (typeFlag) {
                    '5' -> {
                        if (!target.exists()) target.mkdirs()
                        if (mode != 0) tryChmod(target, mode or 0b111_000_000)
                    }
                    '2' -> {
                        target.parentFile?.mkdirs()
                        if (target.exists() || isSymlink(target)) target.delete()
                        Os.symlink(rawLink, target.absolutePath)
                    }
                    '1' -> {
                        target.parentFile?.mkdirs()
                        val linkClean = rawLink.removePrefix("./").trimStart('/')
                        pendingHardlinks.add(target to linkClean)
                    }
                    '0', '\u0000' -> {
                        target.parentFile?.mkdirs()
                        if (target.exists() || isSymlink(target)) target.delete()
                        FileOutputStream(target).use { out ->
                            copyLimited(gz, out, size)
                        }
                        if (mode != 0) tryChmod(target, mode)
                    }
                    else -> {
                        // Ignore device nodes/FIFOs which cannot be created without root.
                        skipFully(gz, size)
                    }
                }
                skipPadding(gz, size)
                count += 1
                if (count % 50 == 0) onProgress?.invoke(count)
            }
        }

        for ((target, relSource) in pendingHardlinks) {
            val source = File(destDir, relSource)
            if (!source.exists()) continue
            if (target.exists() || isSymlink(target)) target.delete()
            try {
                Os.link(source.absolutePath, target.absolutePath)
            } catch (_: Throwable) {
                source.copyTo(target, overwrite = true)
                target.setExecutable(source.canExecute(), false)
            }
        }

        onProgress?.invoke(count)
        return count
    }

    private fun isSymlink(file: File): Boolean = try {
        val st = Os.lstat(file.absolutePath)
        (st.st_mode and 0xF000) == 0xA000
    } catch (_: Throwable) {
        false
    }

    private fun tryChmod(file: File, mode: Int) {
        try {
            Os.chmod(file.absolutePath, mode and 0xFFF)
        } catch (_: Throwable) {
            // Non-fatal on filesystems ignoring POSIX bits.
        }
    }

    private fun normalizePath(baseCanonical: String, relative: String): String? {
        val candidate = File(baseCanonical, relative).toPath().normalize().toString()
        return if (candidate == baseCanonical || candidate.startsWith("$baseCanonical/")) candidate else null
    }

    private fun buildName(header: ByteArray): String {
        val name = parseString(header, 0, 100)
        val prefix = parseString(header, 345, 155)
        return if (prefix.isNotEmpty()) "$prefix/$name" else name
    }

    private fun parseString(buf: ByteArray, offset: Int, length: Int): String {
        var end = offset
        val limit = offset + length
        while (end < limit && buf[end].toInt() != 0) end += 1
        return String(buf, offset, end - offset, Charsets.UTF_8)
    }

    private fun parseOctal(buf: ByteArray, offset: Int, length: Int): Long {
        // Handle GNU binary base-256 sizes when high bit is set.
        if ((buf[offset].toInt() and 0x80) != 0) {
            var value = 0L
            for (i in 1 until length) {
                value = (value shl 8) or (buf[offset + i].toLong() and 0xFFL)
            }
            return value
        }
        var result = 0L
        val limit = offset + length
        for (i in offset until limit) {
            val b = buf[i].toInt() and 0xFF
            if (b == 0 || b == ' '.code) {
                if (result == 0L) continue else break
            }
            if (b in '0'.code..'7'.code) {
                result = (result shl 3) + (b - '0'.code)
            } else {
                break
            }
        }
        return result
    }

    private fun isZeroBlock(block: ByteArray): Boolean {
        for (b in block) if (b.toInt() != 0) return false
        return true
    }

    private fun readFully(input: InputStream, buf: ByteArray): Int {
        var total = 0
        while (total < buf.size) {
            val n = input.read(buf, total, buf.size - total)
            if (n < 0) return total
            total += n
        }
        return total
    }

    private fun readEntryBytes(input: InputStream, size: Long): ByteArray {
        val out = ByteArray(size.toInt())
        readFully(input, out)
        return out
    }

    private fun copyLimited(input: InputStream, out: FileOutputStream, size: Long) {
        val buf = ByteArray(32 * 1024)
        var remaining = size
        while (remaining > 0) {
            val toRead = minOf(buf.size.toLong(), remaining).toInt()
            val n = input.read(buf, 0, toRead)
            if (n < 0) throw EOFException("Unexpected EOF inside tar entry")
            out.write(buf, 0, n)
            remaining -= n
        }
    }

    private fun skipFully(input: InputStream, size: Long) {
        var remaining = size
        val buf = ByteArray(8192)
        while (remaining > 0) {
            val n = input.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
            if (n < 0) return
            remaining -= n
        }
    }

    private fun skipPadding(input: InputStream, size: Long) {
        val rem = (size % BLOCK_SIZE).toInt()
        if (rem != 0) skipFully(input, (BLOCK_SIZE - rem).toLong())
    }
}
