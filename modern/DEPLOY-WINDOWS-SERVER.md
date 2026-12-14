# Panduan Deploy SmartPower v2 ke Windows Server (Migrasi dari XAMPP & MariaDB)

Dokumen ini memandu langkah lengkap setelah Anda mengekstrak `deploy-smartpower.zip` di Windows Server (`10.8.140.120`) untuk menggantikan stack lama (**XAMPP / Apache + PHP + MariaDB**) menjadi **SmartPower v2 (Node.js + PostgreSQL `10.8.140.69:5432/smartpower`)**.

---

## Prasyarat di Windows Server

1. **Node.js 20 LTS atau 22 LTS** sudah terpasang. Verifikasi di PowerShell:
   ```powershell
   node -v
   ```
2. **Tidak perlu Docker** dan **tidak perlu PostgreSQL lokal** di Windows Server (database sudah aktif di `10.8.140.69:5432/smartpower`).
3. Uji koneksi jaringan ke server database PostgreSQL:
   ```powershell
   Test-NetConnection -ComputerName 10.8.140.69 -Port 5432
   ```
   Pastikan hasilnya `TcpTestSucceeded : True`.

---

## Langkah 1: Ekstrak ZIP ke `C:\SmartPower`

Ekstrak `deploy-smartpower.zip` ke **`C:\SmartPower`** sehingga struktur foldernya tepat seperti ini:

```text
C:\SmartPower\
├── DEPLOY-WINDOWS-SERVER.md
├── start-smartpower.bat
├── backend\
│   ├── dist\server.js
│   ├── node_modules\
│   ├── uploads\
│   ├── logs\
│   ├── .env
│   └── package.json
└── frontend\
    └── dist\
```

*(Semua `node_modules` produksi sudah ikut di dalam ZIP, jadi di Windows Server tidak perlu menjalankan `npm install` lagi.)*

---

## Langkah 2: Backup & Matikan XAMPP (Apache + MariaDB/MySQL)

Buka **PowerShell (Run as Administrator)** di Windows Server:

1. **Backup terakhir MariaDB** sebelum dimatikan (untuk arsip/rollback):
   ```powershell
   C:\xampp\mysql\bin\mysqldump.exe -u root --all-databases > C:\backup_mariadb_before_cutover.sql
   ```
2. **Matikan XAMPP Control Panel** (klik **Stop** pada `Apache` dan `MySQL`, serta hilangkan centang hijau pada kolom **Svc** jika aktif).
3. **Matikan & disable Windows Service lama** agar tidak menyala otomatis saat reboot server:
   ```powershell
   Get-Service | Where-Object { $_.Name -match 'apache|mysql|maria|redis' } | Format-Table Name,Status,StartType

   foreach ($svc in @('Apache2.4','mysql','MariaDB','Redis')) {
     if (Get-Service -Name $svc -ErrorAction SilentlyContinue) {
       Stop-Service -Name $svc -Force
       Set-Service -Name $svc -StartupType Disabled
     }
   }
   ```
4. **Cek Task Scheduler:** buka `Task Scheduler` Windows, lalu **Disable** task lama yang menjalankan script PHP/Redis (`aaupdt_redis.php`, `updata_redis.php`, atau logger lama).
5. **Pastikan port `80` sudah kosong:**
   ```powershell
   Get-NetTCPConnection -LocalPort 80 -State Listen -ErrorAction SilentlyContinue
   ```
   *(Harus kosong/tidak ada output.)*

---

## Langkah 3: Sesuaikan Konfigurasi `C:\SmartPower\backend\.env`

Buka `C:\SmartPower\backend\.env` dengan Notepad lalu pastikan isinya seperti berikut:

```env
PORT=80
HOST=0.0.0.0
DATABASE_URL=postgresql://postgres:<PASSWORD_POSTGRES>@10.8.140.69:5432/smartpower
SESSION_SECRET=ganti-dengan-teks-acak-minimal-32-karakter-rahasia
LOGGER_INTERVAL_MS=30000
HISTORY_MAX_ROWS=50000
UPLOAD_DIR=./uploads
SERVE_FRONTEND=true
```

> **Catatan Port `80` untuk Perangkat IoT Lapangan:**
> SmartPower v2 sudah menyediakan endpoint kompatibilitas `/Dev/Dev*.php` dan `/SmartPower/Dev/Dev*.php`. Saat dijalankan di **`PORT=80`**, seluruh 7 kWh meter lapangan yang menembak ke `http://10.8.140.120/SmartPower/Dev/Dev*.php` akan langsung diterima oleh Node.js dan tersimpan ke PostgreSQL **tanpa mengubah setting perangkat IoT**.
>
> *(Jika port `80` di server masih dipakai aplikasi web lain di Apache XAMPP, ubah `PORT=3001` di `.env` dan pasang reverse proxy Apache menuju `http://127.0.0.1:3001`.)*

---

## Langkah 4: Buka Firewall Port `80` & Uji Jalankan Manual

Jalankan di **PowerShell (Run as Administrator)**:

```powershell
# Izinkan akses HTTP port 80 dari jaringan kantor
New-NetFirewallRule -DisplayName "SmartPower v2 HTTP" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow -ErrorAction SilentlyContinue

# Tes jalankan sebentar untuk memastikan tidak ada error
cd C:\SmartPower\backend
node dist\server.js
```

Tunggu beberapa detik sampai muncul log:
```text
SmartPower v2 server listening on http://0.0.0.0:80
[isolar-mqtt] Connected to tcp://api.isolarcloud.com.hk:18889, subscribing 3 topics
```

Uji dari browser:
- `http://10.8.140.120/api/health` -> harus tampil `{"ok":true,...}`
- `http://10.8.140.120/` -> login dan pastikan dashboard 2x HRSG, 7 meter, dan iSolarCloud tampil normal.

Jika tes manual berhasil, tekan **`Ctrl+C`** untuk menghentikannya, lalu lanjutkan ke **Langkah 5** agar berjalan permanen di background.

---

## Langkah 5: Daftarkan sebagai Windows Service Permanen (Auto-Start saat Reboot)

### Opsi 1: Menggunakan NSSM (Direkomendasikan, paling stabil & 100% offline)

1. Taruh `nssm.exe` (64-bit) di `C:\SmartPower\` atau `C:\Windows\System32\`.
2. Jalankan di **PowerShell (Run as Administrator)**:
   ```powershell
   nssm install SmartPowerV2 "C:\Program Files\nodejs\node.exe" "dist\server.js"
   nssm set SmartPowerV2 AppDirectory "C:\SmartPower\backend"
   nssm set SmartPowerV2 DisplayName "SmartPower v2 Monitoring"
   nssm set SmartPowerV2 Description "SmartPower v2 Node.js Backend & PLTS Monitoring"
   nssm set SmartPowerV2 Start SERVICE_AUTO_START
   nssm set SmartPowerV2 AppStdout "C:\SmartPower\backend\logs\stdout.log"
   nssm set SmartPowerV2 AppStderr "C:\SmartPower\backend\logs\stderr.log"
   nssm set SmartPowerV2 AppRotateFiles 1
   nssm set SmartPowerV2 AppRotateBytes 10485760

   Start-Service SmartPowerV2
   Get-Service SmartPowerV2
   ```

Perintah harian NSSM:
```powershell
Restart-Service SmartPowerV2
Stop-Service SmartPowerV2
Get-Content C:\SmartPower\backend\logs\stdout.log -Tail 50
```

### Opsi 2: Menggunakan PM2 (jika server terhubung internet untuk instalasi PM2)

```powershell
npm install -g pm2 pm2-windows-startup
cd C:\SmartPower\backend
pm2 start dist\server.js --name smartpower-v2
pm2 save
pm2-startup install
```

---

## Langkah 6: Verifikasi Pasca-Deploy

1. **Kesehatan API:** buka `http://10.8.140.120/api/health` -> status `200 OK`.
2. **Data IoT Masuk Real-Time:** tunggu 1 sampai 2 menit, lalu buka `http://10.8.140.120/` dan cek waktu update terakhir pada halaman **Pemantauan Langsung** (`Gedung Engineering` / `Gedung Gasena`).
3. **iSolarCloud OAuth Redirect URI:** jika suatu saat perlu otorisasi ulang OAuth2.0 langsung dari server live, buka tab **iSolarCloud -> Konfigurasi & OAuth2.0** dan ubah `Redirect URI` menjadi:
   ```text
   http://10.8.140.120/api/isolar/oauth/callback
   ```
   *(Daftarkan juga URI yang sama pada portal Sungrow Developer. Untuk operasi harian saat ini, token OAuth sudah tersimpan di PostgreSQL `10.8.140.69` dan otomatis berjalan.)*
4. **Tabel Huawei FusionSolar (saat pertama kali update ke server kantor):** jalankan 1 kali file migrasi `migration\postgres\init\04_fusionsolar.sql` ke PostgreSQL `10.8.140.69:5432/smartpower` sebelum menyalakan service, lalu masukkan kredensial Northbound (`smartpower_pltgucilegon`) di menu **FusionSolar -> Konfigurasi Northbound**.

---

## Cara Rollback Darurat (jika diperlukan)

Jika sewaktu-waktu ingin kembali ke sistem XAMPP lama sementara:
```powershell
Stop-Service SmartPowerV2
Set-Service Apache2.4 -StartupType Automatic
Set-Service mysql -StartupType Automatic
Start-Service mysql
Start-Service Apache2.4
```
