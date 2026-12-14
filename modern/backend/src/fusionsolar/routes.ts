import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { requireAdmin, requireAuth } from '../auth.js';
import { pool } from '../db.js';
import {
  backfillFusionSolarHistory,
  getFusionConfig,
  getFusionRuntimeState,
  getFusionSession,
  loginFusionSolar,
  startFusionSolarPoller,
  stopFusionSolarPoller,
  syncFusionSolarNow,
} from './service.js';

export async function fusionsolarRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/fusionsolar/status', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const [cfg, sess, counts] = await Promise.all([
      getFusionConfig(),
      getFusionSession(),
      pool.query<{ stations: string; devices: string }>(
        `SELECT
          (SELECT COUNT(*)::text FROM fusionsolar_stations) AS stations,
          (SELECT COUNT(*)::text FROM fusionsolar_devices) AS devices`
      ),
    ]);

    return {
      config: {
        appName: cfg.app_name,
        baseUrl: cfg.base_url,
        username: cfg.username,
        hasSystemCode: Boolean(cfg.system_code),
        pollIntervalSec: cfg.poll_interval_sec,
        isEnabled: cfg.is_enabled,
      },
      session: {
        hasToken: Boolean(sess.xsrf_token),
        resolvedBaseUrl: sess.resolved_base_url || cfg.base_url,
        expiresAt: sess.expires_at,
        lastLoginAt: sess.last_login_at,
        lastError: sess.last_error,
      },
      counts: {
        stations: Number(counts.rows[0]?.stations ?? 0),
        devices: Number(counts.rows[0]?.devices ?? 0),
      },
      runtime: getFusionRuntimeState(),
    };
  });

  app.put<{
    Body: {
      appName?: string;
      baseUrl?: string;
      username?: string;
      systemCode?: string;
      pollIntervalSec?: number;
      isEnabled?: boolean;
    };
  }>('/api/fusionsolar/config', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const current = await getFusionConfig();
    const b = request.body ?? {};
    const appName = (b.appName ?? current.app_name).trim();
    const baseUrl = (b.baseUrl ?? current.base_url).trim().replace(/\/+$/, '');
    const username = (b.username ?? current.username).trim();
    const systemCode =
      b.systemCode !== undefined && b.systemCode.trim() !== ''
        ? b.systemCode.trim()
        : current.system_code;
    const pollIntervalSec = Math.max(120, Number(b.pollIntervalSec ?? current.poll_interval_sec));
    const isEnabled = b.isEnabled ?? current.is_enabled;

    await pool.query(
      `UPDATE fusionsolar_config
       SET app_name = $1,
           base_url = $2,
           username = $3,
           system_code = $4,
           poll_interval_sec = $5,
           is_enabled = $6,
           updated_at = NOW()
       WHERE id = 1`,
      [appName, baseUrl, username, systemCode, pollIntervalSec, isEnabled]
    );

    // Clear stale session if host or credentials changed
    if (baseUrl !== current.base_url || username !== current.username || (b.systemCode && b.systemCode.trim() !== '')) {
      await pool.query(
        `UPDATE fusionsolar_sessions
         SET xsrf_token = '', cookie_header = '', resolved_base_url = '', expires_at = NULL, updated_at = NOW()
         WHERE id = 1`
      );
    }

    stopFusionSolarPoller();
    if (isEnabled) {
      await startFusionSolarPoller();
    }

    return { ok: true };
  });

  app.post('/api/fusionsolar/test-login', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    try {
      const client = await loginFusionSolar();
      const sess = client.getSession();
      return { ok: true, resolvedBaseUrl: sess.baseUrl };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Login Northbound FusionSolar gagal',
      });
    }
  });

  app.post('/api/fusionsolar/sync', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    try {
      const summary = await syncFusionSolarNow();
      return { ok: true, ...summary };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Sinkronisasi FusionSolar gagal',
      });
    }
  });

  app.post<{ Body: { date?: string } }>('/api/fusionsolar/backfill', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const today = new Date().toISOString().slice(0, 10);
    const date = request.body?.date || today;
    try {
      const result = await backfillFusionSolarHistory(date);
      return { ok: true, date, ...result };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Backfill histori FusionSolar gagal',
      });
    }
  });

  app.get('/api/fusionsolar/overview', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const [stationsRes, devicesRes] = await Promise.all([
      pool.query(
        `SELECT s.station_code AS "stationCode",
                s.station_name AS "stationName",
                s.station_addr AS "stationAddr",
                s.capacity_kwp AS "capacityKwp",
                s.contact_person AS "contactPerson",
                s.grid_connection_date AS "gridConnectionDate",
                l.recorded_at AS "recordedAt",
                l.active_power_kw AS "activePowerKw",
                l.day_power_kwh AS "dayPowerKwh",
                l.month_power_kwh AS "monthPowerKwh",
                l.total_power_kwh AS "totalPowerKwh",
                l.day_income AS "dayIncome",
                l.total_income AS "totalIncome",
                l.real_health_state AS "realHealthState",
                l.reduction_total_co2 AS "reductionTotalCo2",
                l.reduction_total_coal AS "reductionTotalCoal",
                l.reduction_total_tree AS "reductionTotalTree"
         FROM fusionsolar_stations s
         LEFT JOIN fusionsolar_latest_station l ON l.station_code = s.station_code
         ORDER BY s.station_name ASC`
      ),
      pool.query(
        `SELECT d.dev_id AS "devId",
                d.station_code AS "stationCode",
                d.dev_name AS "devName",
                d.dev_type_id AS "devTypeId",
                d.esn_code AS "esnCode",
                d.inv_type AS "invType",
                d.software_version AS "softwareVersion",
                l.recorded_at AS "recordedAt",
                l.inverter_state AS "inverterState",
                l.active_power_kw AS "activePowerKw",
                l.mppt_power_kw AS "mpptPowerKw",
                l.reactive_power_kvar AS "reactivePowerKvar",
                l.power_factor AS "powerFactor",
                l.efficiency_pct AS "efficiencyPct",
                l.day_cap_kwh AS "dayCapKwh",
                l.total_cap_kwh AS "totalCapKwh",
                l.v_a AS "vA", l.v_b AS "vB", l.v_c AS "vC",
                l.v_ab AS "vAb", l.v_bc AS "vBc", l.v_ca AS "vCa",
                l.i_a AS "iA", l.i_b AS "iB", l.i_c AS "iC",
                l.freq_hz AS "freqHz",
                l.temperature_c AS "temperatureC",
                l.pv_strings AS "pvStrings"
         FROM fusionsolar_devices d
         LEFT JOIN fusionsolar_latest_device l ON l.dev_id = d.dev_id
         ORDER BY d.station_code ASC, d.dev_type_id ASC, d.dev_name ASC`
      ),
    ]);

    return {
      stations: stationsRes.rows,
      devices: devicesRes.rows,
    };
  });

  app.get<{
    Querystring: { kind?: 'station' | 'device'; target?: string; start?: string; end?: string };
  }>('/api/fusionsolar/history', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const kind = request.query.kind === 'device' ? 'device' : 'station';
    const target = (request.query.target ?? '').trim();
    if (!target) {
      return { kind, target, rows: [] };
    }

    const today = new Date().toISOString().slice(0, 10);
    const start = `${request.query.start || today}T00:00:00+07:00`;
    const end = `${request.query.end || today}T23:59:59+07:00`;

    if (kind === 'station') {
      const res = await pool.query(
        `SELECT recorded_at AS "recordedAt", source,
                active_power_kw AS "activePowerKw",
                day_power_kwh AS "dayPowerKwh",
                month_power_kwh AS "monthPowerKwh",
                total_power_kwh AS "totalPowerKwh",
                real_health_state AS "realHealthState"
         FROM fusionsolar_station_readings
         WHERE station_code = $1
           AND recorded_at >= $2::timestamptz
           AND recorded_at <= $3::timestamptz
         ORDER BY recorded_at ASC
         LIMIT 5000`,
        [target, start, end]
      );
      return { kind, target, rows: res.rows };
    }

    const res = await pool.query(
      `SELECT recorded_at AS "recordedAt", source,
              active_power_kw AS "activePowerKw",
              mppt_power_kw AS "mpptPowerKw",
              day_cap_kwh AS "dayCapKwh",
              total_cap_kwh AS "totalCapKwh",
              v_a AS "vA", v_b AS "vB", v_c AS "vC",
              i_a AS "iA", i_b AS "iB", i_c AS "iC",
              freq_hz AS "freqHz", temperature_c AS "temperatureC",
              efficiency_pct AS "efficiencyPct"
       FROM fusionsolar_device_readings
       WHERE dev_id = $1
         AND recorded_at >= $2::timestamptz
         AND recorded_at <= $3::timestamptz
       ORDER BY recorded_at ASC
       LIMIT 5000`,
      [target, start, end]
    );
    return { kind, target, rows: res.rows };
  });

  app.get<{
    Querystring: { kind?: 'station' | 'device'; target?: string; start?: string; end?: string };
  }>('/api/fusionsolar/export.xlsx', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const kind = request.query.kind === 'device' ? 'device' : 'station';
    const target = (request.query.target ?? '').trim();
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.start || today;
    const endDate = request.query.end || today;
    const start = `${startDate}T00:00:00+07:00`;
    const end = `${endDate}T23:59:59+07:00`;

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SmartPower Huawei FusionSolar Connector';

    if (kind === 'station') {
      const res = await pool.query(
        `SELECT to_char(recorded_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS timestamp,
                source, active_power_kw, day_power_kwh, month_power_kwh, total_power_kwh,
                reduction_total_co2, reduction_total_coal, reduction_total_tree
         FROM fusionsolar_station_readings
         WHERE station_code = $1 AND recorded_at >= $2::timestamptz AND recorded_at <= $3::timestamptz
         ORDER BY recorded_at ASC`,
        [target, start, end]
      );
      const ws = wb.addWorksheet('FusionSolar Plant');
      ws.columns = [
        { header: 'Waktu (WIB)', key: 'timestamp', width: 22 },
        { header: 'Sumber', key: 'source', width: 10 },
        { header: 'Active Power (kW)', key: 'active_power_kw', width: 18 },
        { header: 'Yield Today (kWh)', key: 'day_power_kwh', width: 18 },
        { header: 'Yield Month (kWh)', key: 'month_power_kwh', width: 18 },
        { header: 'Total Yield (kWh)', key: 'total_power_kwh', width: 18 },
        { header: 'CO2 Avoided (t)', key: 'reduction_total_co2', width: 16 },
        { header: 'Coal Saved (t)', key: 'reduction_total_coal', width: 16 },
        { header: 'Trees Eq.', key: 'reduction_total_tree', width: 14 },
      ];
      ws.getRow(1).font = { bold: true };
      ws.addRows(res.rows);
    } else {
      const res = await pool.query(
        `SELECT to_char(recorded_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS timestamp,
                source, active_power_kw, mppt_power_kw, day_cap_kwh, total_cap_kwh,
                v_a, v_b, v_c, i_a, i_b, i_c, freq_hz, temperature_c, efficiency_pct
         FROM fusionsolar_device_readings
         WHERE dev_id = $1 AND recorded_at >= $2::timestamptz AND recorded_at <= $3::timestamptz
         ORDER BY recorded_at ASC`,
        [target, start, end]
      );
      const ws = wb.addWorksheet('FusionSolar Device');
      ws.columns = [
        { header: 'Waktu (WIB)', key: 'timestamp', width: 22 },
        { header: 'Sumber', key: 'source', width: 10 },
        { header: 'Active Power (kW)', key: 'active_power_kw', width: 18 },
        { header: 'MPPT DC Power (kW)', key: 'mppt_power_kw', width: 18 },
        { header: 'Day Yield (kWh)', key: 'day_cap_kwh', width: 16 },
        { header: 'Total Yield (kWh)', key: 'total_cap_kwh', width: 18 },
        { header: 'V_A (V)', key: 'v_a', width: 12 },
        { header: 'V_B (V)', key: 'v_b', width: 12 },
        { header: 'V_C (V)', key: 'v_c', width: 12 },
        { header: 'I_A (A)', key: 'i_a', width: 12 },
        { header: 'I_B (A)', key: 'i_b', width: 12 },
        { header: 'I_C (A)', key: 'i_c', width: 12 },
        { header: 'Freq (Hz)', key: 'freq_hz', width: 12 },
        { header: 'Temp (C)', key: 'temperature_c', width: 12 },
        { header: 'Efficiency (%)', key: 'efficiency_pct', width: 15 },
      ];
      ws.getRow(1).font = { bold: true };
      ws.addRows(res.rows);
    }

    const buffer = await wb.xlsx.writeBuffer();
    reply
      .header(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )
      .header(
        'Content-Disposition',
        `attachment; filename="FusionSolar_${kind}_${target}_${startDate}_to_${endDate}.xlsx"`
      )
      .send(Buffer.from(buffer));
  });
}
