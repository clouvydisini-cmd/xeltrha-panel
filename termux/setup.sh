#!/data/data/com.termux/files/usr/bin/bash
# Jalankan sekali di Termux: bash termux/setup.sh
set -e

echo "== Memperbarui paket Termux =="
pkg update -y
pkg upgrade -y

echo "== Memasang Node.js, Python, dan Git =="
pkg install -y nodejs-lts git python

echo "== Memasang dependensi panel =="
cd "$(dirname "$0")/.."
npm install --no-audit --no-fund

echo "== Build panel =="
npm run build

echo ""
echo "Selesai. Jalankan panel dengan:"
echo "  bash termux/start.sh"
echo "Lalu buka http://localhost:3001 di browser HP."
echo "Java (opsional): pkg install openjdk-21"
