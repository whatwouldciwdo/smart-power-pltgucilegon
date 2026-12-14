import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.js';
import { config, METER_CODES, type MeterCode } from '../config.js';
import { pool } from '../db.js';
import { getAllLiveSnapshots, type MeterSnapshot } from '../telemetry.js';

const LEGACY_HISTORI_ALIAS: Record<string, MeterCode> = {
  u: 'U1',
  u2: 'U2',
  s1: 'DAMKAR',
  s2: 'KOMPOS',
  s3: 'WORKSHOP',
  s4: 'ENGINEERING',
  s5: 'ADMIN',
};

function resolveMeterCode(input: string | undefined): MeterCode {
  if (!input) return 'U1';
  const trimmed = input.trim();
  const alias = LEGACY_HISTORI_ALIAS[trimmed.toLowerCase()];
  if (alias) return alias;
  const upper = trimmed.toUpperCase() as MeterCode;
  if (METER_CODES.includes(upper)) return upper;
  return 'U1';
}

function getNormalizedPowerKw(meterCode: MeterCode, snap: MeterSnapshot): number {
  if (meterCode === 'ADMIN') {
    if (snap.pwr !== null) {
      // Legacy ADMIN:PWR is logged in Watt on power_meter.php
      return snap.pwr > 50 ? snap.pwr / 1000 : snap.pwr;
    }
    if (snap.i_r !== null && snap.v_rn !== null) {
      return (snap.i_r * snap.v_rn) / 1000;
    }
    return 0;
  }
  return snap.pwr ?? 0;
}

export async function telemetryRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async () => {
    await pool.query('SELECT 1');
    return { ok: true, ts: new Date().toISOString(), timezone: 'Asia/Jakarta' };
  });

  app.get('/api/dashboard', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const [buildingsRes, metersRes] = await Promise.all([
      pool.query(
        `SELECT id, slug, name, legacy_dir AS "legacyDir", image_path AS "imagePath",
                plts_capacity_kwp AS "pltsCapacityKwp", display_order AS "displayOrder"
         FROM buildings
         ORDER BY display_order ASC`
      ),
      pool.query(
        `SELECT code, building_id AS "buildingId", name, meter_type AS "meterType",
                legacy_series AS "legacySeries", legacy_histori_id AS "legacyHistoriId",
                installed_capacity_kwp AS "installedCapacityKwp", pv_string_count AS "pvStringCount"
         FROM meters
         WHERE is_active = TRUE
         ORDER BY meter_type ASC, code ASC`
      ),
    ]);

    const liveList = getAllLiveSnapshots();
    const liveMap = new Map(liveList.map((s) => [s.meter_code, s]));

    let totalPltsCapacityKwp = 0;
    let totalPltsPowerKw = 0;
    let totalPltsEnergyKwh = 0;

    const metersWithLive = metersRes.rows.map((m) => {
      const code = m.code as MeterCode;
      const snap = liveMap.get(code)!;
      const powerKw = Number(getNormalizedPowerKw(code, snap).toFixed(2));
      const energyKwh = snap.kwh ?? snap.e_del ?? 0;
      const cap = m.installedCapacityKwp ? Number(m.installedCapacityKwp) : null;
      const effectivenessPct =
        m.meterType === 'plts' && cap && cap > 0
          ? Number(((powerKw / cap) * 100).toFixed(2))
          : null;

      if (m.meterType === 'plts') {
        totalPltsCapacityKwp += cap ?? 0;
        totalPltsPowerKw += powerKw;
        totalPltsEnergyKwh += energyKwh;
      }

      return {
        ...m,
        powerKw,
        energyKwh,
        effectivenessPct,
        live: snap,
      };
    });

    const u1 = liveMap.get('U1')!;
    const u2 = liveMap.get('U2')!;

    return {
      ts: new Date().toISOString(),
      summary: {
        totalPltsCapacityKwp: Number(totalPltsCapacityKwp.toFixed(2)),
        totalPltsPowerKw: Number(totalPltsPowerKw.toFixed(2)),
        totalPltsEnergyKwh: Number(totalPltsEnergyKwh.toFixed(2)),
        overallEffectivenessPct:
          totalPltsCapacityKwp > 0
            ? Number(((totalPltsPowerKw / totalPltsCapacityKwp) * 100).toFixed(2))
            : 0,
        systemFrequencyHz: u2.frq ?? u1.frq ?? null,
        u1UsedCapacityPct: u1.i_cap ?? null,
        u2UsedCapacityPct: u2.i_cap ?? null,
      },
      buildings: buildingsRes.rows,
      meters: metersWithLive,
    };
  });

  app.get('/api/buildings', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const res = await pool.query(
      `SELECT b.id, b.slug, b.name, b.legacy_dir AS "legacyDir", b.image_path AS "imagePath",
              b.plts_capacity_kwp AS "pltsCapacityKwp", b.display_order AS "displayOrder",
              COALESCE(
                json_agg(
                  json_build_object(
                    'code', m.code,
                    'name', m.name,
                    'meterType', m.meter_type,
                    'legacySeries', m.legacy_series,
                    'legacyHistoriId', m.legacy_histori_id,
                    'installedCapacityKwp', m.installed_capacity_kwp,
                    'pvStringCount', m.pv_string_count
                  ) ORDER BY m.meter_type, m.code
                ) FILTER (WHERE m.code IS NOT NULL),
                '[]'::json
              ) AS meters
       FROM buildings b
       LEFT JOIN meters m ON m.building_id = b.id AND m.is_active = TRUE
       GROUP BY b.id
       ORDER BY b.display_order ASC`
    );
    return { buildings: res.rows };
  });

  app.get<{ Params: { slug: string } }>('/api/buildings/:slug', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const bRes = await pool.query(
      `SELECT id, slug, name, legacy_dir AS "legacyDir", image_path AS "imagePath",
              plts_capacity_kwp AS "pltsCapacityKwp", display_order AS "displayOrder"
       FROM buildings
       WHERE slug = $1 OR legacy_dir ILIKE $1
       LIMIT 1`,
      [request.params.slug]
    );
    const building = bRes.rows[0];
    if (!building) {
      return reply.code(404).send({ error: 'Building not found' });
    }

    const mRes = await pool.query(
      `SELECT code, name, meter_type AS "meterType", legacy_series AS "legacySeries",
              legacy_histori_id AS "legacyHistoriId", installed_capacity_kwp AS "installedCapacityKwp",
              pv_string_count AS "pvStringCount"
       FROM meters
       WHERE building_id = $1 AND is_active = TRUE
       ORDER BY meter_type ASC, code ASC`,
      [building.id]
    );

    const liveMap = new Map(getAllLiveSnapshots().map((s) => [s.meter_code, s]));
    const meters = mRes.rows.map((m) => ({
      ...m,
      live: liveMap.get(m.code as MeterCode),
    }));

    return { building, meters };
  });

  app.get<{
    Querystring: { meter?: string; id?: string; start?: string; end?: string; limit?: string };
  }>('/api/history', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const meterCode = resolveMeterCode(request.query.meter ?? request.query.id);
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.start || today;
    const endDate = request.query.end || today;
    const limit = Math.min(Math.max(Number(request.query.limit ?? 5000), 1), config.historyMaxRows);

    const startTs = `${startDate}T00:00:00+07:00`;
    const endTs = `${endDate}T23:59:59+07:00`;

    const [rowsRes, statsRes] = await Promise.all([
      pool.query(
        `SELECT
           recorded_at AS "recordedAt",
           source_table AS "sourceTable",
           e_del AS "eDel",
           kwh,
           pwr,
           v_rs AS "vRs", v_st AS "vSt", v_tr AS "vTr",
           v_rn AS "vRn", v_sn AS "vSn", v_tn AS "vTn", v_lavg AS "vLavg",
           i_r AS "iR", i_s AS "iS", i_t AS "iT", i_avg AS "iAvg",
           i_ub AS "iUb", v_ubll AS "vUbll", v_ubln AS "vUbln",
           frq, tamb1,
           reactive_var AS "reactiveVar", pf, imkwh, exkwh, tot_pwr_dmd AS "totPwrDmd",
           kvar, imkvar, exkvar,
           ipv1, ipv2, ipv3, ipv4, ipv5, ipv6
         FROM meter_readings
         WHERE meter_code = $1
           AND recorded_at >= $2::timestamptz
           AND recorded_at <= $3::timestamptz
         ORDER BY recorded_at ASC
         LIMIT $4`,
        [meterCode, startTs, endTs, limit]
      ),
      pool.query(
        `SELECT
           COUNT(*)::int AS count,
           MIN(pwr) AS "minPwr",
           MAX(pwr) AS "maxPwr",
           AVG(pwr) AS "avgPwr",
           MIN(COALESCE(kwh, e_del)) AS "minEnergy",
           MAX(COALESCE(kwh, e_del)) AS "maxEnergy",
           AVG(v_lavg) AS "avgVLavg",
           AVG(frq) AS "avgFrq"
         FROM meter_readings
         WHERE meter_code = $1
           AND recorded_at >= $2::timestamptz
           AND recorded_at <= $3::timestamptz`,
        [meterCode, startTs, endTs]
      ),
    ]);

    return {
      meterCode,
      startDate,
      endDate,
      stats: statsRes.rows[0],
      rows: rowsRes.rows,
    };
  });

  app.get<{
    Querystring: { meter?: string; id?: string; start?: string; end?: string };
  }>('/api/history/export.xlsx', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const meterCode = resolveMeterCode(request.query.meter ?? request.query.id);
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.start || today;
    const endDate = request.query.end || today;

    const startTs = `${startDate}T00:00:00+07:00`;
    const endTs = `${endDate}T23:59:59+07:00`;

    const [meterRes, rowsRes, statsRes] = await Promise.all([
      pool.query(`SELECT name FROM meters WHERE code = $1`, [meterCode]),
      pool.query(
        `SELECT
           to_char(recorded_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS timestamp,
           COALESCE(kwh, e_del) AS energy_kwh,
           pwr, v_lavg, v_rn, v_rs, v_st, v_tr,
           i_r, i_s, i_t, i_avg, frq, tamb1,
           pf, ipv1, ipv2, ipv3
         FROM meter_readings
         WHERE meter_code = $1
           AND recorded_at >= $2::timestamptz
           AND recorded_at <= $3::timestamptz
         ORDER BY recorded_at ASC
         LIMIT $4`,
        [meterCode, startTs, endTs, config.historyMaxRows]
      ),
      pool.query(
        `SELECT
           COUNT(*)::int AS total_rows,
           MIN(pwr) AS min_pwr, MAX(pwr) AS max_pwr, AVG(pwr) AS avg_pwr,
           MIN(COALESCE(kwh, e_del)) AS min_energy, MAX(COALESCE(kwh, e_del)) AS max_energy,
           AVG(v_lavg) AS avg_vlavg, AVG(i_r) AS avg_ir, AVG(i_s) AS avg_is, AVG(i_t) AS avg_it,
           AVG(frq) AS avg_frq
         FROM meter_readings
         WHERE meter_code = $1
           AND recorded_at >= $2::timestamptz
           AND recorded_at <= $3::timestamptz`,
        [meterCode, startTs, endTs]
      ),
    ]);

    const meterName = meterRes.rows[0]?.name ?? meterCode;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SmartPower PLTS Cilegon PGU';
    wb.created = new Date();

    const wsData = wb.addWorksheet('Data Telemetry');
    wsData.columns = [
      { header: 'Timestamp (WIB)', key: 'timestamp', width: 22 },
      { header: 'Energi (kWh)', key: 'energy_kwh', width: 16 },
      { header: 'Daya (PWR)', key: 'pwr', width: 14 },
      { header: 'Tegangan Avg L-L (V)', key: 'v_lavg', width: 20 },
      { header: 'Tegangan R-N (V)', key: 'v_rn', width: 18 },
      { header: 'V R-S (V)', key: 'v_rs', width: 14 },
      { header: 'V S-T (V)', key: 'v_st', width: 14 },
      { header: 'V T-R (V)', key: 'v_tr', width: 14 },
      { header: 'Arus R (A)', key: 'i_r', width: 14 },
      { header: 'Arus S (A)', key: 'i_s', width: 14 },
      { header: 'Arus T (A)', key: 'i_t', width: 14 },
      { header: 'Arus Avg (A)', key: 'i_avg', width: 14 },
      { header: 'Frekuensi (Hz)', key: 'frq', width: 15 },
      { header: 'Suhu Panel (C)', key: 'tamb1', width: 15 },
      { header: 'Power Factor', key: 'pf', width: 14 },
      { header: 'PV String 1 (A)', key: 'ipv1', width: 16 },
      { header: 'PV String 2 (A)', key: 'ipv2', width: 16 },
      { header: 'PV String 3 (A)', key: 'ipv3', width: 16 },
    ];
    wsData.getRow(1).font = { bold: true };
    wsData.addRows(rowsRes.rows);

    const s = statsRes.rows[0] ?? {};
    const wsResume = wb.addWorksheet('Resume Statistik');
    wsResume.columns = [
      { header: 'Parameter', key: 'label', width: 32 },
      { header: 'Nilai', key: 'value', width: 24 },
    ];
    wsResume.getRow(1).font = { bold: true };
    wsResume.addRows([
      { label: 'Meter', value: `${meterCode} — ${meterName}` },
      { label: 'Rentang Tanggal', value: `${startDate} s/d ${endDate}` },
      { label: 'Jumlah Sampel Data', value: s.total_rows ?? 0 },
      { label: 'Daya Minimum', value: s.min_pwr ?? '-' },
      { label: 'Daya Maksimum', value: s.max_pwr ?? '-' },
      { label: 'Daya Rata-rata', value: s.avg_pwr != null ? Number(s.avg_pwr).toFixed(2) : '-' },
      { label: 'Energi Awal (kWh)', value: s.min_energy ?? '-' },
      { label: 'Energi Akhir (kWh)', value: s.max_energy ?? '-' },
      {
        label: 'Delta Energi (kWh)',
        value:
          s.max_energy != null && s.min_energy != null
            ? Number(s.max_energy - s.min_energy).toFixed(2)
            : '-',
      },
      { label: 'Rata-rata Tegangan L-L (V)', value: s.avg_vlavg != null ? Number(s.avg_vlavg).toFixed(2) : '-' },
      { label: 'Rata-rata Arus R (A)', value: s.avg_ir != null ? Number(s.avg_ir).toFixed(2) : '-' },
      { label: 'Rata-rata Arus S (A)', value: s.avg_is != null ? Number(s.avg_is).toFixed(2) : '-' },
      { label: 'Rata-rata Arus T (A)', value: s.avg_it != null ? Number(s.avg_it).toFixed(2) : '-' },
      { label: 'Rata-rata Frekuensi (Hz)', value: s.avg_frq != null ? Number(s.avg_frq).toFixed(2) : '-' },
    ]);

    const buffer = await wb.xlsx.writeBuffer();
    const filename = `SmartPower_${meterCode}_${startDate}_to_${endDate}.xlsx`;
    reply
      .header(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(Buffer.from(buffer));
  });
}
