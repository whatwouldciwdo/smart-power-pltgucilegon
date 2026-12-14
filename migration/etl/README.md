# SmartPower ETL: MariaDB -> PostgreSQL 17

Script [migrate.py](migrate.py) memigrasikan data secara **read-only** dari MariaDB produksi (`smartpower`) atau file export `.sql` phpMyAdmin ke PostgreSQL Docker (`localhost:5432`).

## Opsi A: Dari Export `.sql` phpMyAdmin (Tanpa Buka Akses Port 3306)

1. Buka `http://10.8.140.120/phpmyadmin/` → pilih database `smartpower` → **Export** → **Quick** / **SQL** → simpan sebagai `smartpower.sql` (atau `.sql.gz`).
2. Jalankan:
   ```powershell
   python d:\SmartPower\SmartPower\migration\etl\migrate.py --source sql --file D:\path\to\smartpower.sql
   ```

## Opsi B: Koneksi Langsung Read-Only ke MariaDB

Saat ini `10.8.140.120:3306` hanya mengizinkan koneksi lokal. Jika ingin tarik langsung lewat jaringan, buat user read-only khusus di MariaDB (lewat tab SQL phpMyAdmin):

```sql
CREATE USER 'smartpower_ro'@'%' IDENTIFIED BY 'GantiPasswordKuat';
GRANT SELECT ON smartpower.* TO 'smartpower_ro'@'%';
FLUSH PRIVILEGES;
```

Lalu jalankan:
```powershell
python d:\SmartPower\SmartPower\migration\etl\migrate.py --source mariadb --mysql-host 10.8.140.120 --mysql-user smartpower_ro --mysql-password "GantiPasswordKuat"
```
