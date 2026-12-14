# SmartPower v2 - PLTGU Cilegon Solar & Power Monitoring

Modernized full-stack monitoring platform for **PLTGU Cilegon** combining local IoT power meters, **Sungrow iSolarCloud OpenAPI**, and **Huawei FusionSolar Northbound OpenAPI** into one real-time dashboard.

## Stack
- **Backend:** Node.js + TypeScript + Fastify + WebSocket + PostgreSQL (`pg`) + ExcelJS + MQTT
- **Frontend:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + ECharts + Three.js (`2x HRSG` 3D plant model)
- **Database:** PostgreSQL 17/18 (schema in `migration/postgres/init/`)

## Key Modules
- **Dashboard (`/`):** Interactive 3D PLTGU Cilegon hero, Energy Flow Summary, 4 individual Sungrow iSolarCloud inverter cards (`SG20RT|Bdg.AdminNew`, `SG20RT|WKSP`, `SG50CX|H2`, `SG25RT|Outfall`), Huawei FusionSolar (`pltgucilegon` 36.3 kWp), 2 existing grid meters (`U1`, `U2`), and 5 building PLTS meters.
- **Live Monitoring (`/buildings` & `/buildings/:slug`):** Interactive 6-building directory with cross-building comparison charts, 3-phase balance diagnostics, Import/Export & PV string analysis, auto-smart historical trends, and searchable SCADA tags.
- **Sungrow iSolarCloud (`/isolarcloud`):** Isolated OAuth2.0 + MQTT connector, 4-inverter fleet comparison, 3-phase diagnostics, 5-minute history backfill, and Excel export.
- **Huawei FusionSolar (`/fusionsolar`):** Isolated Northbound OpenAPI connector, active PV string diagnostics (`PV1-PV6`), 3-phase AC grid quality, conversion efficiency, environmental impact, and Excel export.
- **Legacy IoT Compatibility:** Built-in `/Dev/Dev*.php` and `/SmartPower/Dev/Dev*.php` ingestion routes so existing field power meters work without firmware changes.

## Local Development

1. Start PostgreSQL and apply schemas in `migration/postgres/init/` (`01_schema.sql` through `04_fusionsolar.sql`):
   ```powershell
   docker compose -f migration\postgres\docker-compose.yml up -d
   ```
2. Copy `modern\backend\.env.example` to `modern\backend\.env` and configure `DATABASE_URL`.
3. Install dependencies and run:
   ```powershell
   cd modern\backend
   npm install
   npm run build
   node dist\server.js
   ```
   ```powershell
   cd modern\frontend
   npm install
   npm run build
   ```

For Windows Server production deployment and packaging (`deploy-smartpower.zip`), see `modern/DEPLOY-WINDOWS-SERVER.md` and `modern/package-prod.ps1`.
