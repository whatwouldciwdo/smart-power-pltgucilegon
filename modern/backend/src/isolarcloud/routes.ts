import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { requireAdmin, requireAuth } from '../auth.js';
import { pool } from '../db.js';
import {
  backfillISolarHistory,
  exchangeISolarCode,
  getISolarConfig,
  getISolarRuntimeState,
  getISolarTokens,
  refreshISolarToken,
  startISolarMqttIfEnabled,
  startISolarPoller,
  stopISolarPoller,
  syncISolarNow,
} from './service.js';

export async function isolarRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/isolar/status', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const [cfg, tok, counts] = await Promise.all([
      getISolarConfig(),
      getISolarTokens(),
      pool.query<{ plants: string; devices: string }>(
        `SELECT
          (SELECT COUNT(*)::text FROM isolar_plants) AS plants,
          (SELECT COUNT(*)::text FROM isolar_devices) AS devices`
      ),
    ]);

    // Build Sungrow OAuth2.0 authorization URL when appId is configured
    const portalBase = cfg.gateway_url.includes('.com.hk')
      ? 'https://web3.isolarcloud.com.hk'
      : 'https://web3.isolarcloud.com';
    const oauthAuthorizeUrl = cfg.application_id
      ? `${portalBase}/#/authorized-app?cloudId=${encodeURIComponent(cfg.cloud_id)}&applicationId=${encodeURIComponent(cfg.application_id)}&redirectUrl=${encodeURIComponent(cfg.redirect_uri)}`
      : null;

    return {
      config: {
        appName: cfg.app_name,
        gatewayUrl: cfg.gateway_url,
        hasAppkey: Boolean(cfg.appkey),
        appkeyMasked: cfg.appkey ? `${cfg.appkey.slice(0, 6)}...${cfg.appkey.slice(-4)}` : '',
        hasAccessKey: Boolean(cfg.access_key),
        cloudId: cfg.cloud_id,
        applicationId: cfg.application_id,
        redirectUri: cfg.redirect_uri,
        pollIntervalSec: cfg.poll_interval_sec,
        mqttEnabled: cfg.mqtt_enabled,
        isEnabled: cfg.is_enabled,
        oauthAuthorizeUrl,
      },
      token: {
        hasToken: Boolean(tok.access_token),
        expiresAt: tok.expires_at,
        refreshExpiresAt: tok.refresh_expires_at,
        authPsList: tok.auth_ps_list ?? [],
        lastRefreshedAt: tok.last_refreshed_at,
        lastError: tok.last_error,
      },
      counts: {
        plants: Number(counts.rows[0]?.plants ?? 0),
        devices: Number(counts.rows[0]?.devices ?? 0),
      },
      runtime: getISolarRuntimeState(),
    };
  });

  app.put<{
    Body: {
      appName?: string;
      gatewayUrl?: string;
      appkey?: string;
      accessKey?: string;
      cloudId?: string;
      applicationId?: string;
      redirectUri?: string;
      pollIntervalSec?: number;
      mqttEnabled?: boolean;
      isEnabled?: boolean;
    };
  }>('/api/isolar/config', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const current = await getISolarConfig();
    const b = request.body ?? {};
    const appName = (b.appName ?? current.app_name).trim();
    const gatewayUrl = (b.gatewayUrl ?? current.gateway_url).trim();
    const appkey = b.appkey !== undefined && b.appkey.trim() !== '' ? b.appkey.trim() : current.appkey;
    const accessKey =
      b.accessKey !== undefined && b.accessKey.trim() !== '' ? b.accessKey.trim() : current.access_key;
    const cloudId = (b.cloudId ?? current.cloud_id).trim();
    const applicationId = (b.applicationId ?? current.application_id).trim();
    const redirectUri = (b.redirectUri ?? current.redirect_uri).trim();
    const pollIntervalSec = Math.max(60, Number(b.pollIntervalSec ?? current.poll_interval_sec));
    const mqttEnabled = b.mqttEnabled ?? current.mqtt_enabled;
    const isEnabled = b.isEnabled ?? current.is_enabled;

    await pool.query(
      `UPDATE isolar_config
       SET app_name = $1, gateway_url = $2, appkey = $3, access_key = $4,
           cloud_id = $5, application_id = $6, redirect_uri = $7,
           poll_interval_sec = $8, mqtt_enabled = $9, is_enabled = $10, updated_at = NOW()
       WHERE id = 1`,
      [
        appName, gatewayUrl, appkey, accessKey,
        cloudId, applicationId, redirectUri,
        pollIntervalSec, mqttEnabled, isEnabled,
      ]
    );

    stopISolarPoller();
    if (isEnabled) {
      await startISolarPoller();
    }

    return { ok: true };
  });

  app.post<{ Body: { code?: string; redirectUri?: string } }>(
    '/api/isolar/oauth/exchange',
    async (request, reply) => {
      const admin = await requireAdmin(request, reply);
      if (!admin) return;

      let code = (request.body?.code ?? '').trim();
      if (!code) {
        return reply.code(400).send({ error: 'Authorization code wajib diisi' });
      }
      if (code.includes('/authorized-app')) {
        return reply.code(400).send({
          error:
            'Yang Anda tempel adalah URL Otorisasi, bukan Authorization code. Klik tombol "Otorisasi OAuth2.0 Sungrow" untuk login & menyetujui akses di Sungrow terlebih dahulu.',
        });
      }
      if (code.startsWith('http://') || code.startsWith('https://')) {
        try {
          const parsed = new URL(code);
          const qCode = parsed.searchParams.get('code');
          if (qCode) code = qCode.trim();
        } catch {
          // keep original string
        }
      }
      try {
        const res = await exchangeISolarCode(code, request.body?.redirectUri);
        await startISolarPoller();
        await startISolarMqttIfEnabled();
        return { ok: true, ...res };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menukar authorization code';
        return reply.code(400).send({ error: msg });
      }
    }
  );

  // Direct OAuth redirect callback if user sets redirect_uri = http://localhost:3001/api/isolar/oauth/callback
  app.get<{ Querystring: { code?: string; error?: string } }>(
    '/api/isolar/oauth/callback',
    async (request, reply) => {
      const admin = await requireAdmin(request, reply);
      if (!admin) return;

      if (!request.query.code) {
        return reply.redirect(`/isolarcloud?oauth=error&msg=${encodeURIComponent(request.query.error ?? 'missing_code')}`);
      }
      try {
        await exchangeISolarCode(request.query.code);
        await startISolarPoller();
        await startISolarMqttIfEnabled();
        return reply.redirect('/isolarcloud?oauth=success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'OAuth exchange failed';
        return reply.redirect(`/isolarcloud?oauth=error&msg=${encodeURIComponent(msg)}`);
      }
    }
  );

  app.post('/api/isolar/oauth/refresh', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    try {
      await refreshISolarToken();
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Refresh token gagal',
      });
    }
  });

  app.post('/api/isolar/sync', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    try {
      const summary = await syncISolarNow();
      return { ok: true, ...summary };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Sinkronisasi gagal',
      });
    }
  });

  app.post<{ Body: { startDate?: string; endDate?: string; minuteInterval?: string } }>(
    '/api/isolar/backfill',
    async (request, reply) => {
      const admin = await requireAdmin(request, reply);
      if (!admin) return;

      const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
      const startDate = request.body?.startDate || yesterday;
      const endDate = request.body?.endDate || yesterday;
      const interval = request.body?.minuteInterval || '5';

      try {
        const result = await backfillISolarHistory(startDate, endDate, interval);
        return { ok: true, startDate, endDate, ...result };
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Backfill gagal',
        });
      }
    }
  );

  app.get('/api/isolar/overview', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const [plantsRes, devicesRes] = await Promise.all([
      pool.query(
        `SELECT p.ps_id AS "psId", p.ps_name AS "psName", p.ps_type AS "psType",
                p.online_status AS "onlineStatus", p.ps_fault_status AS "psFaultStatus",
                p.ps_location AS "psLocation", p.install_date AS "installDate",
                l.recorded_at AS "recordedAt", l.power_w AS "powerW",
                l.pv_active_power_w AS "pvActivePowerW", l.inverter_ac_power_w AS "inverterAcPowerW",
                l.yield_today_wh AS "yieldTodayWh", l.yield_total_wh AS "yieldTotalWh",
                l.eq_hours AS "eqHours", l.pr_ratio AS "prRatio",
                l.ambient_temp_c AS "ambientTempC", l.module_temp_c AS "moduleTempC",
                l.irradiance_wm2 AS "irradianceWm2"
         FROM isolar_plants p
         LEFT JOIN isolar_latest_plant l ON l.ps_id = p.ps_id
         ORDER BY p.ps_id ASC`
      ),
      pool.query(
        `SELECT d.ps_key AS "psKey", d.ps_id AS "psId", d.device_sn AS "deviceSn",
                d.device_name AS "deviceName", d.device_type AS "deviceType",
                d.type_name AS "typeName", d.device_model_code AS "deviceModelCode",
                COALESCE(l.dev_status, d.dev_status) AS "devStatus",
                COALESCE(l.dev_fault_status, d.dev_fault_status) AS "devFaultStatus",
                l.recorded_at AS "recordedAt",
                l.active_power_w AS "activePowerW", l.dc_power_w AS "dcPowerW",
                l.reactive_var AS "reactiveVar", l.power_factor AS "powerFactor",
                l.yield_today_wh AS "yieldTodayWh", l.yield_total_wh AS "yieldTotalWh",
                l.v_a AS "vA", l.v_b AS "vB", l.v_c AS "vC",
                l.v_ab AS "vAb", l.v_bc AS "vBc", l.v_ca AS "vCa",
                l.i_a AS "iA", l.i_b AS "iB", l.i_c AS "iC",
                l.freq_hz AS "freqHz", l.internal_temp_c AS "internalTempC",
                l.mppt_points AS "mpptPoints"
         FROM isolar_devices d
         LEFT JOIN isolar_latest_device l ON l.ps_key = d.ps_key
         ORDER BY d.ps_id ASC, d.device_type ASC, d.device_name ASC`
      ),
    ]);

    return {
      plants: plantsRes.rows,
      devices: devicesRes.rows,
    };
  });

  app.get<{
    Querystring: { kind?: 'plant' | 'device'; target?: string; start?: string; end?: string };
  }>('/api/isolar/history', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const kind = request.query.kind === 'device' ? 'device' : 'plant';
    const target = (request.query.target ?? '').trim();
    if (!target) {
      return { kind, target, rows: [] };
    }

    const today = new Date().toISOString().slice(0, 10);
    const start = `${request.query.start || today}T00:00:00+07:00`;
    const end = `${request.query.end || today}T23:59:59+07:00`;

    if (kind === 'plant') {
      const res = await pool.query(
        `SELECT recorded_at AS "recordedAt", source,
                power_w AS "powerW", pv_active_power_w AS "pvActivePowerW",
                inverter_ac_power_w AS "inverterAcPowerW",
                yield_today_wh AS "yieldTodayWh", yield_total_wh AS "yieldTotalWh",
                ambient_temp_c AS "ambientTempC", module_temp_c AS "moduleTempC",
                irradiance_wm2 AS "irradianceWm2"
         FROM isolar_plant_readings
         WHERE ps_id = $1::bigint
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
              active_power_w AS "activePowerW", dc_power_w AS "dcPowerW",
              yield_today_wh AS "yieldTodayWh", yield_total_wh AS "yieldTotalWh",
              v_a AS "vA", v_b AS "vB", v_c AS "vC",
              i_a AS "iA", i_b AS "iB", i_c AS "iC",
              freq_hz AS "freqHz", internal_temp_c AS "internalTempC"
       FROM isolar_device_readings
       WHERE ps_key = $1
         AND recorded_at >= $2::timestamptz
         AND recorded_at <= $3::timestamptz
       ORDER BY recorded_at ASC
       LIMIT 5000`,
      [target, start, end]
    );
    return { kind, target, rows: res.rows };
  });

  app.get<{
    Querystring: { kind?: 'plant' | 'device'; target?: string; start?: string; end?: string };
  }>('/api/isolar/export.xlsx', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const kind = request.query.kind === 'device' ? 'device' : 'plant';
    const target = (request.query.target ?? '').trim();
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.start || today;
    const endDate = request.query.end || today;
    const start = `${startDate}T00:00:00+07:00`;
    const end = `${endDate}T23:59:59+07:00`;

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SmartPower iSolarCloud Connector';

    if (kind === 'plant') {
      const res = await pool.query(
        `SELECT to_char(recorded_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS timestamp,
                source, power_w, pv_active_power_w, inverter_ac_power_w,
                yield_today_wh, yield_total_wh, eq_hours, pr_ratio,
                ambient_temp_c, module_temp_c, irradiance_wm2
         FROM isolar_plant_readings
         WHERE ps_id = $1::bigint AND recorded_at >= $2::timestamptz AND recorded_at <= $3::timestamptz
         ORDER BY recorded_at ASC`,
        [target || '0', start, end]
      );
      const ws = wb.addWorksheet('iSolarCloud Plant');
      ws.columns = [
        { header: 'Waktu (WIB)', key: 'timestamp', width: 22 },
        { header: 'Sumber', key: 'source', width: 10 },
        { header: 'Plant Power (W)', key: 'power_w', width: 16 },
        { header: 'PV Active Power (W)', key: 'pv_active_power_w', width: 20 },
        { header: 'Inverter AC Power (W)', key: 'inverter_ac_power_w', width: 22 },
        { header: 'Yield Today (Wh)', key: 'yield_today_wh', width: 18 },
        { header: 'Total Yield (Wh)', key: 'yield_total_wh', width: 18 },
        { header: 'Eq Hours (h)', key: 'eq_hours', width: 14 },
        { header: 'PR', key: 'pr_ratio', width: 12 },
        { header: 'Suhu Amb (C)', key: 'ambient_temp_c', width: 14 },
        { header: 'Suhu Modul (C)', key: 'module_temp_c', width: 15 },
        { header: 'Radiasi (W/m2)', key: 'irradiance_wm2', width: 15 },
      ];
      ws.getRow(1).font = { bold: true };
      ws.addRows(res.rows);
    } else {
      const res = await pool.query(
        `SELECT to_char(recorded_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS') AS timestamp,
                source, active_power_w, dc_power_w, yield_today_wh, yield_total_wh,
                v_a, v_b, v_c, i_a, i_b, i_c, freq_hz, internal_temp_c
         FROM isolar_device_readings
         WHERE ps_key = $1 AND recorded_at >= $2::timestamptz AND recorded_at <= $3::timestamptz
         ORDER BY recorded_at ASC`,
        [target, start, end]
      );
      const ws = wb.addWorksheet('iSolarCloud Device');
      ws.columns = [
        { header: 'Waktu (WIB)', key: 'timestamp', width: 22 },
        { header: 'Sumber', key: 'source', width: 10 },
        { header: 'Active Power (W)', key: 'active_power_w', width: 18 },
        { header: 'DC Power (W)', key: 'dc_power_w', width: 16 },
        { header: 'Yield Today (Wh)', key: 'yield_today_wh', width: 18 },
        { header: 'Total Yield (Wh)', key: 'yield_total_wh', width: 18 },
        { header: 'V_A (V)', key: 'v_a', width: 12 },
        { header: 'V_B (V)', key: 'v_b', width: 12 },
        { header: 'V_C (V)', key: 'v_c', width: 12 },
        { header: 'I_A (A)', key: 'i_a', width: 12 },
        { header: 'I_B (A)', key: 'i_b', width: 12 },
        { header: 'I_C (A)', key: 'i_c', width: 12 },
        { header: 'Freq (Hz)', key: 'freq_hz', width: 12 },
        { header: 'Suhu Internal (C)', key: 'internal_temp_c', width: 18 },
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
        `attachment; filename="iSolarCloud_${kind}_${target}_${startDate}_to_${endDate}.xlsx"`
      )
      .send(Buffer.from(buffer));
  });
}
