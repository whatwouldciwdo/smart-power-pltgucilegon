# SmartPower v2 — Modern Stack (Fastify + React + PostgreSQL 17)

Pengganti stack legacy PHP/Redis/MariaDB dengan mempertahankan kompatibilitas penuh endpoint IoT `/Dev/Dev*.php`.

## Struktur

- `backend/` — Node.js + TypeScript + Fastify + WebSocket + Built-in Historical Daemon + ExcelJS
- `frontend/` — React + TypeScript + Vite + Tailwind CSS + Apache ECharts (100% offline, tanpa CDN)
- `../migration/postgres/` — Docker Compose PostgreSQL 17.6 + skema & seed master
- `../migration/etl/` — Script migrasi data dari MariaDB / dump `.sql` phpMyAdmin ke PostgreSQL

## Cara Menjalankan (Lokal / Produksi)

1. Pastikan PostgreSQL Docker berjalan:
   ```powershell
   cd d:\SmartPower\SmartPower\migration\postgres
   docker compose up -d --wait
   ```
2. Build frontend & backend (jika ada perubahan kode):
   ```powershell
   cd d:\SmartPower\SmartPower\modern\frontend
   cmd /c "npm run build"

   cd d:\SmartPower\SmartPower\modern\backend
   cmd /c "npm run build"
   ```
3. Jalankan server terpadu (API + WebSocket + Daemon + UI statis di port `3001`):
   ```powershell
   cd d:\SmartPower\SmartPower\modern\backend
   node dist/server.js
   ```
   Buka `http://localhost:3001`.

## Migrasi Data Lama (`10.8.140.120`)

Lihat [migration/etl/README.md](../migration/etl/README.md) untuk menarik data `user` + 52 tabel `eMMYYYY`/`fMMYYYY` ke PostgreSQL menggunakan file export `.sql` phpMyAdmin atau user MariaDB *read-only*.
