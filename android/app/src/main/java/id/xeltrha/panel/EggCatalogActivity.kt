package id.xeltrha.panel

import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.RadioGroup
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject

/**
 * Layar native Android untuk memilih dan memasang egg dari katalog GitHub:
 * Game, Aplikasi, Generic, dan Pelican.
 */
class EggCatalogActivity : AppCompatActivity() {

    private lateinit var catalogScreen: View
    private lateinit var detailScreen: View
    private lateinit var tabGroup: RadioGroup
    private lateinit var searchInput: EditText
    private lateinit var statusText: TextView
    private lateinit var catalogProgress: ProgressBar
    private lateinit var refreshButton: Button
    private lateinit var eggList: ListView

    private lateinit var detailTitle: TextView
    private lateinit var detailMeta: TextView
    private lateinit var detailDescription: TextView
    private lateinit var detailUrl: TextView
    private lateinit var detailStartup: TextView
    private lateinit var detailScriptHead: TextView
    private lateinit var detailScript: TextView
    private lateinit var detailStatus: TextView
    private lateinit var installButton: Button

    private val catalog = HashMap<String, List<EggCatalog.CatalogEgg>>()
    private var eggItems: List<EggCatalog.CatalogEgg> = emptyList()
    private var currentSourceId = "game"
    private var loading = false
    private var loadError = ""
    private var selectedEgg: EggCatalog.CatalogEgg? = null
    private var selectedRaw: JSONObject? = null
    private var installing = false
    private var detailRequest = 0
    private lateinit var adapter: EggAdapter

    private inner class EggAdapter : BaseAdapter() {
        override fun getCount(): Int = eggItems.size

        override fun getItem(position: Int): Any = eggItems[position]

        override fun getItemId(position: Int): Long = position.toLong()

        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            val row = convertView ?: layoutInflater.inflate(R.layout.item_egg, parent, false)
            val egg = eggItems[position]
            row.findViewById<TextView>(R.id.egg_item_name).text = egg.displayName
            val folder = egg.path.substringBeforeLast('/', "")
            val sub = if (folder.isBlank()) egg.source.label else "${egg.source.label} • $folder"
            row.findViewById<TextView>(R.id.egg_item_sub).text = sub
            return row
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_egg_catalog)

        catalogScreen = findViewById(R.id.catalog_screen)
        detailScreen = findViewById(R.id.detail_screen)
        tabGroup = findViewById(R.id.tab_group)
        searchInput = findViewById(R.id.search_input)
        statusText = findViewById(R.id.status_text)
        catalogProgress = findViewById(R.id.catalog_progress)
        refreshButton = findViewById(R.id.refresh_button)
        eggList = findViewById(R.id.egg_list)

        detailTitle = findViewById(R.id.detail_title)
        detailMeta = findViewById(R.id.detail_meta)
        detailDescription = findViewById(R.id.detail_description)
        detailUrl = findViewById(R.id.detail_url)
        detailStartup = findViewById(R.id.detail_startup)
        detailScriptHead = findViewById(R.id.detail_script_head)
        detailScript = findViewById(R.id.detail_script)
        detailStatus = findViewById(R.id.detail_status)
        installButton = findViewById(R.id.install_button)

        adapter = EggAdapter()
        eggList.adapter = adapter
        eggList.setOnItemClickListener { _, _, position, _ ->
            if (position in eggItems.indices) openDetail(eggItems[position])
        }

        findViewById<Button>(R.id.back_button).setOnClickListener { finish() }
        findViewById<Button>(R.id.detail_back).setOnClickListener { showCatalog() }
        refreshButton.setOnClickListener { loadCatalog() }
        installButton.isEnabled = false
        installButton.setOnClickListener { installSelected() }

        searchInput.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                applyFilter()
            }
        })

        tabGroup.setOnCheckedChangeListener { _, checkedId ->
            currentSourceId = when (checkedId) {
                R.id.tab_app -> "app"
                R.id.tab_generic -> "generic"
                R.id.tab_pelican -> "pelican"
                else -> "game"
            }
            applyFilter()
        }

        val hasCache = loadCache()
        if (hasCache) {
            applyFilter()
            if (isCacheStale()) loadCatalog()
        } else {
            loadCatalog()
        }
    }

    private fun prefs() = getSharedPreferences("xeltrha_egg_catalog", MODE_PRIVATE)

    private fun saveCache() {
        try {
            val items = JSONArray()
            for ((sourceId, list) in catalog) {
                for (egg in list) {
                    items.put(
                        JSONObject()
                            .put("s", sourceId)
                            .put("p", egg.path)
                            .put("n", egg.displayName),
                    )
                }
            }
            val root = JSONObject()
                .put("savedAt", System.currentTimeMillis())
                .put("items", items)
            prefs().edit().putString("cache_v1", root.toString()).apply()
        } catch (_: Throwable) {
            // Cache bersifat opsional.
        }
    }

    private fun loadCache(): Boolean {
        try {
            val text = prefs().getString("cache_v1", null) ?: return false
            val items = JSONObject(text).optJSONArray("items") ?: return false
            val grouped = HashMap<String, MutableList<EggCatalog.CatalogEgg>>()
            for (i in 0 until items.length()) {
                val obj = items.optJSONObject(i) ?: continue
                val source = EggCatalog.sourceById(obj.optString("s")) ?: continue
                val path = obj.optString("p")
                if (path.isBlank()) continue
                val name = obj.optString("n").ifBlank { EggCatalog.displayName(path) }
                grouped.getOrPut(source.id) { ArrayList() }.add(EggCatalog.CatalogEgg(source, path, name))
            }
            if (grouped.isEmpty()) return false
            for ((key, value) in grouped) catalog[key] = value
            return true
        } catch (_: Throwable) {
            return false
        }
    }

    private fun isCacheStale(): Boolean {
        return try {
            val text = prefs().getString("cache_v1", null) ?: return true
            val savedAt = JSONObject(text).optLong("savedAt", 0L)
            System.currentTimeMillis() - savedAt > 24L * 60L * 60L * 1000L
        } catch (_: Throwable) {
            true
        }
    }

    private fun loadCatalog() {
        if (loading) return
        loading = true
        loadError = ""
        catalogProgress.visibility = View.VISIBLE
        refreshButton.isEnabled = false
        statusText.text = "Memuat katalog egg..."
        Thread {
            val fetched = HashMap<String, List<EggCatalog.CatalogEgg>>()
            val errors = ArrayList<String>()
            for (source in EggCatalog.SOURCES) {
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) statusText.text = "Memuat ${source.label}..."
                }
                try {
                    fetched[source.id] = EggCatalog.fetchSource(source)
                } catch (err: Throwable) {
                    errors.add("${source.label}: ${err.message ?: "gagal"}")
                }
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                for ((key, value) in fetched) catalog[key] = value
                loading = false
                catalogProgress.visibility = View.GONE
                refreshButton.isEnabled = true
                if (fetched.isNotEmpty()) saveCache()
                if (errors.isNotEmpty()) {
                    loadError = if (catalog[currentSourceId].isNullOrEmpty()) {
                        "Gagal memuat: ${errors.joinToString("; ")}"
                    } else {
                        "Sebagian gagal: ${errors.joinToString("; ")}"
                    }
                }
                applyFilter()
            }
        }.start()
    }

    private fun applyFilter() {
        val query = searchInput.text.toString().trim().lowercase()
        val source = catalog[currentSourceId] ?: emptyList()
        eggItems = if (query.isEmpty()) {
            source
        } else {
            source.filter {
                it.displayName.lowercase().contains(query) || it.path.lowercase().contains(query)
            }
        }
        adapter.notifyDataSetChanged()
        statusText.text = when {
            loadError.isNotBlank() && eggItems.isNotEmpty() -> "${eggItems.size} egg • $loadError"
            loadError.isNotBlank() -> loadError
            eggItems.isEmpty() && !loading && source.isEmpty() -> "Belum ada data. Tekan Muat Ulang."
            else -> "${eggItems.size} egg"
        }
    }

    private fun openDetail(egg: EggCatalog.CatalogEgg) {
        selectedEgg = egg
        selectedRaw = null
        installing = false
        detailRequest += 1
        val request = detailRequest

        detailTitle.text = egg.displayName
        detailMeta.text = "${egg.source.label} • memuat data egg..."
        detailDescription.text = ""
        detailUrl.text = EggCatalog.rawUrl(egg)
        detailStartup.text = ""
        detailScriptHead.text = "Skrip instalasi"
        detailScript.text = ""
        detailStatus.text = "Mengambil data egg..."
        installButton.text = "Pasang Egg"
        installButton.isEnabled = false
        catalogScreen.visibility = View.GONE
        detailScreen.visibility = View.VISIBLE

        Thread {
            try {
                val raw = EggCatalog.fetchEgg(egg)
                runOnUiThread {
                    if (isFinishing || isDestroyed || request != detailRequest) return@runOnUiThread
                    selectedRaw = raw
                    renderDetail(egg, raw)
                    detailStatus.text = "Siap dipasang ke panel lokal."
                    installButton.isEnabled = true
                }
            } catch (err: Throwable) {
                runOnUiThread {
                    if (isFinishing || isDestroyed || request != detailRequest) return@runOnUiThread
                    detailMeta.text = egg.source.label
                    detailStatus.text = "Gagal mengambil egg: ${err.message ?: "kesalahan jaringan"}"
                    installButton.isEnabled = false
                }
            }
        }.start()
    }

    private fun renderDetail(egg: EggCatalog.CatalogEgg, raw: JSONObject) {
        val name = raw.optString("name").ifBlank { egg.displayName }
        val author = raw.optString("author").ifBlank { "Tidak diketahui" }
        val version = raw.optJSONObject("meta")?.optString("version").orEmpty().ifBlank { "egg" }
        val variableCount = raw.optJSONArray("variables")?.length() ?: 0

        detailTitle.text = name
        detailMeta.text = "${egg.source.label} • $author • $version • $variableCount variabel"
        detailDescription.text = raw.optString("description").ifBlank { "Tidak ada deskripsi." }

        val startup = raw.optString("startup").ifBlank { "-" }
        detailStartup.text = startup

        val installation = raw.optJSONObject("scripts")?.optJSONObject("installation")
        val container = installation?.optString("container").orEmpty().ifBlank { "default" }
        val script = installation?.optString("script").orEmpty()
        detailScriptHead.text = "Skrip instalasi (container: $container)"
        detailScript.text = when {
            script.isBlank() -> "Tidak ada skrip instalasi."
            script.length > 5000 -> script.take(5000) + "\n\n… (${script.length} karakter, dipotong untuk pratinjau)"
            else -> script
        }
    }

    private fun installSelected() {
        if (installing) return
        val egg = selectedEgg ?: return
        val raw = selectedRaw ?: return
        installing = true
        installButton.isEnabled = false
        installButton.text = "Memasang..."
        detailStatus.text = "Mengirim egg ke panel lokal..."

        Thread {
            try {
                val installedName = EggCatalog.importEgg(raw, egg.source.label)
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    installing = false
                    installButton.text = "Terpasang ✓"
                    installButton.isEnabled = false
                    detailStatus.text = "Egg \"$installedName\" terpasang. Kembali ke panel untuk membuat server."
                    Toast.makeText(this, "Egg \"$installedName\" terpasang.", Toast.LENGTH_LONG).show()
                }
            } catch (err: Throwable) {
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    installing = false
                    installButton.text = "Pasang Egg"
                    installButton.isEnabled = true
                    detailStatus.text = "Gagal memasang: ${err.message ?: "kesalahan tidak diketahui"}"
                }
            }
        }.start()
    }

    private fun showCatalog() {
        detailRequest += 1
        selectedEgg = null
        selectedRaw = null
        installing = false
        detailScreen.visibility = View.GONE
        catalogScreen.visibility = View.VISIBLE
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (detailScreen.visibility == View.VISIBLE) {
            showCatalog()
        } else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }
}
