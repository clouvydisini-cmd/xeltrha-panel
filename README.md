# Xeltrha Panel (Android Standalone)

**Xeltrha Panel** adalah aplikasi Android mandiri (APK) untuk menjalankan server Node.js dan mengimpor **egg Pterodactyl** langsung di HP — **tanpa perlu install Termux, tanpa root, tanpa VPS, dan tanpa Docker**.

Panel ini membawa lingkungan **Alpine Linux** sendiri di dalam APK (dijalankan dengan **PRoot** di ruang pengguna Android), lengkap dengan manajer paket `apk`, **Foreground Service** + `WakeLock` agar server tetap hidup saat layar mati, serta antarmuka langsung **tanpa halaman login** (mode localhost).

## Cara kerja (mandiri seperti Termux)

1. Saat APK pertama kali dibuka, `BootstrapManager` mengekstrak **Alpine Linux minirootfs** (bawaan di dalam APK) ke folder privat aplikasi (`filesDir/rootfs`).
2. `libproot.so` dan `libproot-loader.so` dijalankan langsung dari `nativeLibraryDir` (`useLegacyPackaging = true`), sehingga kompatibel dengan aturan keamanan `W^X` Android 10–16.
3. Pada pembukaan pertama (butuh internet sekali), aplikasi otomatis memasang `nodejs`, `npm`, `ca-certificates`, `bash`, `curl`, `git`, dan `unzip` lewat `apk add`.
4. `XeltrhaService` (Foreground Service + notifikasi + WakeLock) menjalankan backend Node.js Xeltrha Panel di `http://127.0.0.1:3001`.
5. `MainActivity` menampilkan antarmuka panel langsung di dalam WebView (tanpa login, mendukung upload file egg JSON & download backup).
6. Semua file server tersimpan di penyimpanan internal aplikasi (`/data/xeltrha/volumes/<id>/`). Update APK (manual maupun auto-update) **tidak menghapus** data server.

## Fitur utama

- **APK mandiri** — tidak bergantung pada aplikasi Termux.
- **Auto-update saat aplikasi dibuka** — `UpdateManager` mengecek GitHub Release terbaru (`clouvydisini-cmd/xeltrha-panel`). Jika ada versi lebih baru, muncul dialog **Unduh & Pasang**; APK diunduh lewat DownloadManager, diverifikasi ukuran/SHA-256/struktur APK, lalu pemasang Android dibuka. Data server tidak terhapus. Rilis baru dibuat dengan push tag `v*` (mis. `v2.2.3`). Semua rilis APK ditandatangani dengan keystore tetap di `android/keystore/xeltrha-release.p12`, jadi update dari dalam aplikasi tidak perlu uninstall.
- **File manager ala Pterodactyl** — pencarian nama file, unggah, file/folder baru, ganti nama, unduh, ekstrak ZIP, **Hapus Terpilih** (massal), dan **Hapus Semua** isi folder.
- **Editor kode layar penuh** — nomor baris, pewarnaan sintaks (JS/TS, JSON, Python, HTML, CSS, Shell, YAML, Markdown, SQL, dll.), info ukuran & jumlah baris, Tab = 2 spasi, simpan dengan **Ctrl+S**, dan konfirmasi sebelum menutup file yang belum disimpan.
- **Tema dengan variabel warna** — seluruh warna panel memakai variabel CSS di bagian atas `src/web/styles.css` (`--bg`, `--panel`, `--accent`, `--red`, token sintaks `--code-*`, kanal RGB untuk warna transparan). Ubah satu blok itu untuk mengganti tema.
- **Tanpa halaman login** — langsung masuk ke dashboard (mode localhost). Autentikasi tetap bisa diaktifkan secara opsional dengan `XELTRHA_REQUIRE_AUTH=1`.
- **Katalog egg native (Game, Aplikasi, Generic, Pelican)** — layar Android native `EggCatalogActivity` mengambil daftar egg langsung dari GitHub (`pterodactyl/game-eggs`, `pterodactyl/application-eggs`, `pterodactyl/generic-eggs`, `pelican-eggs/eggs`). Egg bawaan sudah dihapus; pilih egg, lihat detail + URL egg + skrip instalasinya, lalu **Pasang Egg** ke panel lokal.
- **Impor egg Pterodactyl (PTDL v1 & v2)** — mendukung `startup`, `variables`, `docker_images`, `config.files`, dan `scripts.installation.script`. Path khas image Docker (`/usr/local/bin/node`, `/usr/local/bin/npm`, `/home/container`, `/mnt/server`) otomatis diarahkan ke lingkungan lokal/Alpine.
  - Baris CRLF (`\r\n`) dan path `/mnt/server` / `/home/container` otomatis diarahkan ke folder absolut server.
  - Perintah `apt-get` / `apt` pada skrip instalasi egg otomatis diterjemahkan ke `apk add` dengan pemetaan nama paket umum (`build-essential` → `build-base`, `python3-pip` → `py3-pip`, `sqlite3` → `sqlite`, dll.).
  - Runtime yang hilang (`python3`, `openjdk21-jdk`, `git`, `curl`, `bash`, `unzip`, `jq`) otomatis dipasang saat instalasi egg.
- **Manajer paket di dalam aplikasi** — menu **Pengaturan > Runtime & Paket** menyediakan tombol **Pasang** satu klik untuk Python 3, Java (OpenJDK 21), Git, cURL, Build Tools (`gcc`/`make`), maupun paket `apk add` kustom.

## Build APK sendiri

Prasyarat: Node.js 22+, Java 17+, Gradle 8.8+, Android SDK (`platforms;android-34`, `build-tools;34.0.0`).

```bash
npm ci
npm run typecheck
npm run build
bash scripts/prepare-android-assets.sh
gradle -p android assembleRelease
```

File APK hasil build berada di:
`android/app/build/outputs/apk/release/app-release.apk`

Build otomatis juga tersedia di GitHub Actions (`.github/workflows/build.yml`). Push ke `main` mengunggah artifact `xeltrha-panel-apk`, dan tag `v*` otomatis membuat GitHub Release berisi APK.

## Pengembangan di komputer (opsional)

```bash
npm install
npm run dev
```

Atau jalankan hasil build:

```bash
npm run build
npm start
```

Buka `http://localhost:3001` (langsung terbuka tanpa login).

## Struktur proyek

```text
android/                          Proyek Android (Kotlin + Gradle, id.xeltrha.panel)
  app/src/main/java/id/xeltrha/panel/
    MainActivity.kt               Splash setup + WebView (upload/download) + jembatan katalog egg + cek update
    EggCatalog.kt                 Ambil daftar/data egg dari GitHub & kirim ke panel lokal
    EggCatalogActivity.kt         Layar native katalog egg (Game, Aplikasi, Generic, Pelican)
    UpdateManager.kt              Auto-update APK dari GitHub Release terbaru
    XeltrhaService.kt             Foreground Service + WakeLock + supervisor Node.js
    BootstrapManager.kt           Ekstraksi Alpine, konfigurasi PRoot, apk bootstrap
    TarExtractor.kt               Ekstraktor POSIX tar.gz murni Kotlin
scripts/prepare-android-assets.sh Unduh binary PRoot + Alpine (verifikasi SHA-256) & kemas panel.tgz.bin
src/server/                       API Express, runtime Alpine/lokal, importer egg Pterodactyl
src/web/                          Antarmuka React + Vite (tanpa login di mode localhost)
src/shared/types.ts               Tipe bersama server & web
.github/workflows/build.yml       CI build & rilis APK Android
```

## Lisensi & atribusi

- Kode Xeltrha Panel: MIT.
- Binary Android `libproot.so` dan `libproot-loader.so` berasal dari rilis [`sorsama/dsh-mobile-runtime`](https://github.com/sorsama/dsh-mobile-runtime) (dibangun dari [`termux/proot`](https://github.com/termux/proot) GPL-2.0-or-later dan `talloc` LGPL-3.0-or-later).
- Base rootfs: Alpine Linux minirootfs (`alpinelinux.org`).
