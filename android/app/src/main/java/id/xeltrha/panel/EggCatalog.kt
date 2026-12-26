package id.xeltrha.panel

import android.net.Uri
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Katalog egg Pterodactyl/Pelican langsung dari GitHub.
 * Sumber: pterodactyl/game-eggs, pterodactyl/application-eggs, pterodactyl/generic-eggs, pelican-eggs/eggs.
 */
object EggCatalog {
    data class Source(
        val id: String,
        val label: String,
        val repo: String,
        val branch: String,
    )

    data class CatalogEgg(
        val source: Source,
        val path: String,
        val displayName: String,
    )

    val SOURCES: List<Source> = listOf(
        Source("game", "Game", "pterodactyl/game-eggs", "main"),
        Source("app", "Aplikasi", "pterodactyl/application-eggs", "main"),
        Source("generic", "Generic", "pterodactyl/generic-eggs", "main"),
        Source("pelican", "Pelican", "pelican-eggs/eggs", "master"),
    )

    private val EGG_PREFIX = Regex("(^|/)(eggs?[-_])", RegexOption.IGNORE_CASE)

    fun sourceById(id: String): Source? = SOURCES.firstOrNull { it.id == id }

    fun isEggPath(path: String): Boolean {
        val lower = path.lowercase()
        if (!lower.endsWith(".json")) return false
        return EGG_PREFIX.containsMatchIn(lower) || lower.endsWith("egg.json")
    }

    fun displayName(path: String): String {
        val fileName = path.substringAfterLast('/')
        val file = if (fileName.length > 5 && fileName.lowercase().endsWith(".json")) {
            fileName.dropLast(5)
        } else {
            fileName
        }
        var base = file.replace(Regex("^eggs?[-_]+", RegexOption.IGNORE_CASE), "")
        if (base.isBlank()) base = path.substringBeforeLast('/', path)
        val words = base.split(Regex("[-_\\s]+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return path
        return words.joinToString(" ") { word ->
            word.replaceFirstChar { ch -> if (ch.isLowerCase()) ch.titlecase() else ch.toString() }
        }
    }

    private fun encodePath(path: String): String =
        path.split("/").joinToString("/") { Uri.encode(it) }

    fun rawUrl(egg: CatalogEgg): String =
        "https://raw.githubusercontent.com/${egg.source.repo}/${egg.source.branch}/${encodePath(egg.path)}"

    fun cdnUrl(egg: CatalogEgg): String =
        "https://cdn.jsdelivr.net/gh/${egg.source.repo}@${egg.source.branch}/${encodePath(egg.path)}"

    private fun httpGet(url: String, timeoutMs: Int): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = timeoutMs
        conn.readTimeout = timeoutMs
        conn.requestMethod = "GET"
        conn.setRequestProperty("User-Agent", "XeltrhaPanel")
        conn.setRequestProperty("Accept", "application/json, */*")
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw IOException("HTTP $code")
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    fun fetchSource(source: Source): List<CatalogEgg> {
        val paths = try {
            fetchPathsJsdelivr(source)
        } catch (_: Throwable) {
            fetchPathsGithub(source)
        }
        return paths
            .distinct()
            .map { CatalogEgg(source, it, displayName(it)) }
            .sortedBy { it.displayName.lowercase() }
    }

    private fun fetchPathsJsdelivr(source: Source): List<String> {
        val body = httpGet(
            "https://data.jsdelivr.com/v1/packages/gh/${source.repo}@${source.branch}?structure=flat",
            20000,
        )
        val files = JSONObject(body).optJSONArray("files") ?: return emptyList()
        val paths = ArrayList<String>(files.length())
        for (i in 0 until files.length()) {
            val obj = files.optJSONObject(i) ?: continue
            val name = obj.optString("name").removePrefix("/")
            if (name.isNotEmpty() && isEggPath(name)) paths.add(name)
        }
        return paths
    }

    private fun fetchPathsGithub(source: Source): List<String> {
        val body = httpGet(
            "https://api.github.com/repos/${source.repo}/git/trees/${source.branch}?recursive=1",
            20000,
        )
        val tree = JSONObject(body).optJSONArray("tree") ?: return emptyList()
        val paths = ArrayList<String>()
        for (i in 0 until tree.length()) {
            val obj = tree.optJSONObject(i) ?: continue
            if (obj.optString("type") != "blob") continue
            val path = obj.optString("path")
            if (path.isNotEmpty() && isEggPath(path)) paths.add(path)
        }
        return paths
    }

    fun fetchEgg(egg: CatalogEgg): JSONObject {
        val body = try {
            httpGet(rawUrl(egg), 20000)
        } catch (_: Throwable) {
            httpGet(cdnUrl(egg), 20000)
        }
        return JSONObject(body)
    }

    /** Kirim egg ke panel lokal (127.0.0.1:3001). Mengembalikan nama egg yang terpasang. */
    fun importEgg(raw: JSONObject, category: String): String {
        val conn = URL("${BootstrapManager.PANEL_URL}/api/eggs/import").openConnection() as HttpURLConnection
        conn.connectTimeout = 15000
        conn.readTimeout = 30000
        conn.requestMethod = "POST"
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        conn.setRequestProperty("Accept", "application/json")
        conn.setRequestProperty("User-Agent", "XeltrhaPanel")
        try {
            val payload = JSONObject()
                .put("egg", raw)
                .put("category", category)
                .toString()
                .toByteArray(Charsets.UTF_8)
            conn.outputStream.use { it.write(payload) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            if (code !in 200..299) {
                val message = try {
                    JSONObject(text).optString("error")
                } catch (_: Throwable) {
                    ""
                }
                throw IOException(message.ifBlank { "Panel menolak egg (HTTP $code)." })
            }
            val obj = JSONObject(text)
            return obj.optString("name").ifBlank { obj.optString("id", "Egg") }
        } finally {
            conn.disconnect()
        }
    }
}
