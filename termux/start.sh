#!/data/data/com.termux/files/usr/bin/bash
# Jalankan panel di Termux: bash termux/start.sh
set -e
cd "$(dirname "$0")/.."

# Cegah HP mematikan proses saat layar mati (butuh aplikasi Termux).
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock || true

export XELTRHA_HOST="${XELTRHA_HOST:-0.0.0.0}"
export XELTRHA_PORT="${XELTRHA_PORT:-3001}"
export XELTRHA_DATA_DIR="${XELTRHA_DATA_DIR:-$(pwd)/data}"

echo "Xeltrha Panel berjalan di http://localhost:${XELTRHA_PORT}"
echo "Data tersimpan di: ${XELTRHA_DATA_DIR}"
exec npm start
