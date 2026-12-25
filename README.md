# Xeltrha Panel

Panel lokal untuk mengelola server aplikasi **langsung di HP** lewat Termux, atau di komputer. Semua proses berjalan di perangkat Anda dan semua file tersimpan di penyimpanan perangkat. Tidak perlu VPS, laptop, atau Docker.

Tampilan dan alurnya terinspirasi Pterodactyl, tetapi Xeltrha Panel adalah **aplikasi mandiri** dengan mesin proses lokal sendiri (seperti Termux) dan tidak berafiliasi dengan Pterodactyl.

> Catatan jujur: ini **bukan klon 100% Pterodactyl**. Server berjalan sebagai proses biasa di HP, **bukan container**. Artinya tidak ada isolasi keamanan antar-server, dan batas memori/CPU/disk belum dipaksakan. Lihat [Batasan](#batasan).

## Cara kerja

1. Panel adalah aplikasi web yang dilayani Node.js di `http://localhost:3001` (bisa dipasang ke layar utama HP sebagai PWA).
2. Saat server dibuat dari egg, file awal ditulis ke folder server di HP: `data/volumes/<id-server>/`.
3. Skrip instalasi egg dijalankan langsung dengan shell di folder itu (misalnya `npm install` atau `pip install`).
4. Saat Start, perintah startup egg dijalankan sebagai proses di perangkat. Panel menyimpan PID proses, menampilkan log, dan membaca pemakaian CPU/memori dari `/proc`.
5. Console menjalankan perintah shell di folder server. File manager dan backup langsung bekerja di folder tersebut.
6. Jika panel dimulai ulang, proses server yang masih hidup dikenali lagi lewat PID dan log-nya dibaca ulang.

## Pasang di HP dengan Termux

### 1. Siapkan Termux

Pasang **Termux dari F-Droid** (jangan versi lama dari Play Store), lalu buka dan jalankan:

```bash
pkg update -y && pkg upgrade -y
pkg install -y nodejs-lts git python
# Opsional untuk egg Java:
pkg install -y openjdk-21
```

### 2. Ambil proyek dan pasang

Salin folder proyek ke Termux (misalnya lewat `git clone` repo Anda setelah di-push ke GitHub), lalu:

```bash
cd ~/xeltrha-panel
bash termux/setup.sh
```

Skrip itu memasang dependensi dan mem-build panel. Jika ingin manual:

```bash
npm install --no-audit --no-fund
npm run build
```

### 3. Jalankan panel

```bash
bash termux/start.sh
```

Buka browser HP (Chrome) ke `http://localhost:3001`.

Login pertama:

| Username | Password |
| --- | --- |
| `admin` | `xeltrha` |

**Segera ganti kata sandi** di menu **Pengaturan**.

`termux/start.sh` menjalankan `termux-wake-lock` agar proses tidak langsung dimatikan saat layar mati. Panel dapat diubah menjadi mode lokal saja dengan `XELTRHA_HOST=127.0.0.1 bash termux/start.sh`.

### 4. Pasang ke layar utama (opsional)

Buka panel di Chrome, lalu pilih menu **Tambahkan ke layar utama / Install app**. Panel sudah memiliki manifest dan service worker PWA.

### 5. Jalan otomatis saat HP menyala (opsional)

Pasang aplikasi **Termux:Boot** dari F-Droid, buka sekali, lalu buat file `~/.termux/boot/xeltrha.sh`:

```bash
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd ~/xeltrha-panel
bash termux/start.sh
```

Beri izin eksekusi: `chmod +x ~/.termux/boot/xeltrha.sh`.

## Egg bawaan

| Egg | Runtime yang dibutuhkan | Perintah pasang di Termux | Isi |
| --- | --- | --- | --- |
| Node.js | `node`, `npm` | `pkg install nodejs-lts` | Server HTTP contoh, `npm install --omit=dev` bila ada `package.json`. |
| Next.js 15 | `node`, `npm` | `pkg install nodejs-lts` | Aplikasi App Router contoh, `npm install` lalu `next build`, start dengan `next start`. |
| Python 3 | `python3` | `pkg install python` | Server HTTP contoh, `pip install --user -r requirements.txt` bila ada isinya. |
| Java (JDK lokal) | `java`, `javac` | `pkg install openjdk-21` | `Main.java` contoh, dikompilasi saat instalasi. |
| Shell Lokal | shell (`bash`/`sh`) | sudah ada | Shell yang tetap menyala; jalankan perintah lewat Console. |

Jika runtime yang dibutuhkan belum terpasang, panel menolak membuat server dan menampilkan perintah `pkg install ...` yang perlu dijalankan.

Setelah server berjalan, buka `http://localhost:<port-server>` di browser HP. Port dipilih otomatis di rentang `20000-29999`, atau Anda bisa menentukan port sendiri saat membuat server.

## Impor egg Pterodactyl

Di menu **Egg & Runtime**, admin dapat menempel JSON egg atau memilih file JSON. Yang dipetakan:

| Pterodactyl | Xeltrha Panel |
| --- | --- |
| `meta.name`, `meta.author`, `meta.version` | Nama, author, versi egg |
| `docker_images` | Petunjuk runtime (dipakai untuk menentukan runtime lokal) |
| `startup` | Perintah startup (`{{VAR}}` didukung) |
| `variables[]` | Variabel startup |
| `scripts.installation.script` | Skrip instalasi |
| `config.files` | File awal |

Catatan penting untuk egg Pterodactyl:

- Egg dijalankan **langsung di Termux**, bukan di image Docker. Path `/mnt/server` dan `/home/container` di skrip otomatis diarahkan ke folder server.
- Perintah khusus container seperti `apt-get`, `apk add`, atau container installer khusus tidak tersedia di Termux. Sesuaikan skrip egg dengan perintah Termux (`pkg install ...`) bila perlu.
- Runtime lokal disimpulkan dari startup dan petunjuk image: `node`, `python`, `java`, atau `shell`. Anda dapat menuliskannya langsung di field `"runtime"`.

Contoh egg format lokal:

```json
{
  "id": "my-node-app",
  "name": "My Node App",
  "category": "Custom",
  "description": "Contoh egg kustom.",
  "icon": "node",
  "runtime": "node",
  "dockerImages": [{ "label": "Node.js lokal", "image": "node" }],
  "startup": "node {{MAIN_FILE}}",
  "variables": [
    {
      "name": "File Utama",
      "description": "File yang dijalankan.",
      "env_variable": "MAIN_FILE",
      "default_value": "index.js",
      "user_viewable": true,
      "user_editable": true,
      "rules": "required|string"
    }
  ],
  "install": {
    "image": "node",
    "script": "set -e\nif [ -f package.json ]; then npm install --omit=dev --no-audit --no-fund; fi"
  },
  "files": [{ "path": "index.js", "content": "console.log('halo');" }]
}
```

Jika ID egg sudah dipakai, impor akan menambahkan akhiran (`-2`, `-3`, dan seterusnya).

## Penyimpanan data di HP

```text
data/
  xeltrha.json                  Database panel (pengguna, egg, server, backup, aktivitas)
  volumes/<id-server>/          File setiap server (langsung di penyimpanan HP)
  backups/<id-server>/<id>.zip  Arsip backup
  logs/<id-server>.log          Log keluaran proses server
  .cache/                       Cache npm/pip
```

Lokasi default adalah `~/xeltrha-panel/data` di dalam Termux. Ingin menyimpan di penyimpanan bersama HP? Jalankan `termux-setup-storage` sekali, lalu:

```bash
XELTRHA_DATA_DIR=~/storage/shared/xeltrha-data bash termux/start.sh
```

Data panel dan file server juga dapat diakses dari aplikasi File Manager Android bila berada di penyimpanan bersama. Backup terlebih dahulu sebelum mengubah file secara manual.

## Variabel lingkungan

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `XELTRHA_PORT` | `3001` | Port panel. |
| `XELTRHA_HOST` | `0.0.0.0` | Alamat bind. Pakai `127.0.0.1` agar hanya bisa diakses dari HP sendiri. |
| `XELTRHA_DATA_DIR` | `./data` | Lokasi database, file server, backup, dan log. |
| `XELTRHA_ADMIN_PASSWORD` | – | Kata sandi admin saat inisialisasi pertama. |
| `XELTRHA_EGGS_DIR` | folder `eggs` bawaan | Lokasi egg JSON bawaan. |
| `XELTRHA_WEB_DIR` | `dist-web` | Lokasi hasil build antarmuka. |
| `XELTRHA_SHELL` | otomatis (`bash`/`sh`) | Shell yang dipakai untuk instalasi, startup, dan console. |

Variabel `PORT`, `SERVER_PORT`, `SERVER_IP`, `SERVER_MEMORY`, dan `XELTRHA_SERVER_ID` diisi otomatis untuk setiap proses server, bersama variabel startup egg.

## Menjalankan di komputer (opsional)

Cara yang sama juga berjalan di Linux/macOS:

```bash
npm install
npm run build
npm start
```

Buka `http://localhost:3001`. Runtime yang dipakai adalah Node.js, Python, Java, dan shell yang terpasang di komputer tersebut — tetap tanpa Docker. Di Windows, egg bawaan membutuhkan shell ala POSIX (Git Bash atau WSL).

Workflow GitHub Actions (`.github/workflows/build.yml`) menjalankan typecheck + build, lalu membuat paket aplikasi desktop Electron untuk Linux/Windows/macOS. Rilis otomatis dibuat saat tag `v*` di-push. Installer belum ditandatangani, jadi Windows SmartScreen atau macOS Gatekeeper dapat menampilkan peringatan.

## Batasan

- **Tanpa isolasi container.** Semua server berjalan dengan izin pengguna Termux. Kode server dapat membaca file lain yang bisa diakses pengguna tersebut. Jalankan hanya kode yang Anda percaya.
- **Batas memori, CPU, dan kuota disk belum dipaksakan.** Angka tersebut hanya ditampilkan sebagai target dan indikator. Statistik CPU/memori diambil dari `/proc` (Linux/Android); di luar Linux nilainya dapat nol.
- **Trafik jaringan per server tidak dihitung** (selalu 0 B).
- **Android dapat menghentikan proses latar belakang** bila Termux tidak dikecualikan dari optimasi baterai. Gunakan `termux-wake-lock` dan Termux:Boot.
- Belum ada database server, subuser dengan izin granular, jadwal tugas, reverse proxy otomatis, atau TLS.
- Egg Pterodactyl yang bergantung pada apt/apk/container installer khusus perlu disesuaikan.
- Panel tidak boleh diekspos ke internet tanpa reverse proxy TLS dan aturan keamanan tambahan.

## Struktur proyek

```text
.github/workflows/build.yml   Workflow typecheck, build, dan rilis desktop
build/icon.png                Ikon aplikasi
eggs/                         Egg bawaan (JSON)
electron/                     Proses utama dan preload Electron
src/server/                   API Express, runtime lokal, file manager, database JSON
src/web/                      Antarmuka React + Vite (PWA)
src/shared/types.ts           Tipe bersama server dan web
termux/setup.sh               Pemasangan dependensi di Termux
termux/start.sh               Menjalankan panel di Termux
public/                       Ikon PWA, manifest, service worker
```

## Skrip npm

| Perintah | Kegunaan |
| --- | --- |
| `npm run termux:setup` | Pasang paket Termux, dependensi, lalu build. |
| `npm run termux:start` | Jalankan panel di Termux dengan wake lock. |
| `npm run dev` | API + Vite dengan hot reload. |
| `npm run build` | Build antarmuka ke `dist-web` dan server ke `dist-server`. |
| `npm run typecheck` | Typecheck web dan server. |
| `npm start` | Jalankan panel hasil build. |
| `npm run dist:win` / `dist:linux` / `dist:mac` | Paket aplikasi desktop. |
