import crypto from 'node:crypto';
import mqtt, { type MqttClient } from 'mqtt';
import { pool } from '../db.js';
import { broadcastWsPayload } from '../telemetry.js';
import { INVERTER_POINT_IDS, ISolarClient, PLANT_POINT_IDS } from './client.js';

export interface ISolarConfigRow {
  id: number;
  app_name: string;
  gateway_url: string;
  appkey: string;
  access_key: string;
  cloud_id: string;
  application_id: string;
  redirect_uri: string;
  poll_interval_sec: number;
  mqtt_enabled: boolean;
  is_enabled: boolean;
}

export interface ISolarTokenRow {
  access_token: string;
  refresh_token: string;
  expires_at: string | null;
  refresh_expires_at: string | null;
  auth_ps_list: string[];
  last_refreshed_at: string | null;
  last_error: string | null;
}

let pollTimer: NodeJS.Timeout | null = null;
let mqttClient: MqttClient | null = null;
let lastSyncAt: string | null = null;
let lastSyncError: string | null = null;
let isSyncing = false;

function toNum(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function parseSungrowTimestamp(stamp: unknown): Date {
  const s = String(stamp ?? '').trim();
  if (/^\d{14}$/.test(s)) {
    const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}+07:00`;
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function formatSungrowStamp(d: Date): string {
  // Format in Asia/Jakarta (+07:00) as yyyyMMddHHmmss
  const jakarta = new Date(d.getTime() + 7 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    String(jakarta.getUTCFullYear()) +
    pad(jakarta.getUTCMonth() + 1) +
    pad(jakarta.getUTCDate()) +
    pad(jakarta.getUTCHours()) +
    pad(jakarta.getUTCMinutes()) +
    pad(jakarta.getUTCSeconds())
  );
}

export async function getISolarConfig(): Promise<ISolarConfigRow> {
  const res = await pool.query<ISolarConfigRow>(`SELECT * FROM isolar_config WHERE id = 1`);
  return res.rows[0];
}

export async function getISolarTokens(): Promise<ISolarTokenRow> {
  const res = await pool.query<ISolarTokenRow>(`SELECT * FROM isolar_tokens WHERE id = 1`);
  return res.rows[0];
}

export function getISolarRuntimeState() {
  return {
    isSyncing,
    lastSyncAt,
    lastSyncError,
    mqttConnected: Boolean(mqttClient?.connected),
  };
}

export async function getValidClient(): Promise<ISolarClient> {
  const cfg = await getISolarConfig();
  if (!cfg.appkey || !cfg.access_key) {
    throw new Error('AppKey dan Access Key iSolarCloud belum diisi');
  }
  const tok = await getISolarTokens();
  if (!tok.access_token) {
    throw new Error('Belum ada OAuth access_token — lakukan Otorisasi OAuth2.0 terlebih dahulu');
  }

  const expiresAtMs = tok.expires_at ? new Date(tok.expires_at).getTime() : 0;
  const needsRefresh = expiresAtMs > 0 && expiresAtMs - Date.now() < 15 * 60 * 1000;

  if (needsRefresh && tok.refresh_token) {
    const refreshed = await refreshISolarToken();
    return new ISolarClient({
      gatewayUrl: cfg.gateway_url,
      appkey: cfg.appkey,
      accessKey: cfg.access_key,
      accessToken: refreshed,
    });
  }

  return new ISolarClient({
    gatewayUrl: cfg.gateway_url,
    appkey: cfg.appkey,
    accessKey: cfg.access_key,
    accessToken: tok.access_token,
  });
}

export async function exchangeISolarCode(code: string, redirectUriOverride?: string) {
  const cfg = await getISolarConfig();
  if (!cfg.appkey || !cfg.access_key) {
    throw new Error('Simpan AppKey dan Access Key terlebih dahulu sebelum menukar authorization code');
  }
  const client = new ISolarClient({
    gatewayUrl: cfg.gateway_url,
    appkey: cfg.appkey,
    accessKey: cfg.access_key,
  });
  const redirectUri = redirectUriOverride || cfg.redirect_uri;
  const res = await client.exchangeAuthorizationCode(code, redirectUri);

  const expiresSec = Number(res.expires_in ?? 172799);
  const expiresAt = new Date(Date.now() + expiresSec * 1000);
  const refreshExpiresAt = new Date(Date.now() + 29 * 24 * 3600 * 1000);

  await pool.query(
    `UPDATE isolar_tokens
     SET access_token = $1,
         refresh_token = $2,
         token_type = $3,
         expires_at = $4,
         refresh_expires_at = $5,
         auth_ps_list = $6::jsonb,
         auth_user = $7,
         last_refreshed_at = NOW(),
         last_error = NULL,
         updated_at = NOW()
     WHERE id = 1`,
    [
      res.access_token,
      res.refresh_token,
      res.token_type ?? 'bearer',
      expiresAt,
      refreshExpiresAt,
      JSON.stringify(res.auth_ps_list ?? []),
      res.auth_user ?? null,
    ]
  );

  return { expiresAt, authPsList: res.auth_ps_list ?? [] };
}

export async function refreshISolarToken(): Promise<string> {
  const cfg = await getISolarConfig();
  const tok = await getISolarTokens();
  if (!tok.refresh_token) {
    throw new Error('Refresh token kosong');
  }
  const client = new ISolarClient({
    gatewayUrl: cfg.gateway_url,
    appkey: cfg.appkey,
    accessKey: cfg.access_key,
  });
  try {
    const res = await client.refreshToken(tok.refresh_token);
    const expiresSec = Number(res.expires_in ?? 172799);
    const expiresAt = new Date(Date.now() + expiresSec * 1000);
    await pool.query(
      `UPDATE isolar_tokens
       SET access_token = $1,
           refresh_token = $2,
           expires_at = $3,
           last_refreshed_at = NOW(),
           last_error = NULL,
           updated_at = NOW()
       WHERE id = 1`,
      [res.access_token, res.refresh_token || tok.refresh_token, expiresAt]
    );
    return res.access_token;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await pool.query(
      `UPDATE isolar_tokens SET last_error = $1, updated_at = NOW() WHERE id = 1`,
      [msg]
    );
    throw err;
  }
}

async function upsertPlantReading(
  psId: number,
  recordedAt: Date,
  source: 'poll' | 'backfill',
  pts: Record<string, unknown>
) {
  const powerW = toNum(pts.p83033);
  const pvActivePowerW = toNum(pts.p83067);
  const inverterAcPowerW = toNum(pts.p83002);
  const yieldTodayWh = toNum(pts.p83022);
  const yieldTotalWh = toNum(pts.p83024);
  const eqHours = toNum(pts.p83025);
  const prRatio = toNum(pts.p83023);
  const ambientTempC = toNum(pts.p83016);
  const moduleTempC = toNum(pts.p83017);
  const irradianceWm2 = toNum(pts.p83012);

  await pool.query(
    `INSERT INTO isolar_plant_readings (
      ps_id, recorded_at, source,
      power_w, pv_active_power_w, inverter_ac_power_w,
      yield_today_wh, yield_total_wh, eq_hours, pr_ratio,
      ambient_temp_c, module_temp_c, irradiance_wm2, raw_points
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
    ON CONFLICT (ps_id, recorded_at) DO NOTHING`,
    [
      psId, recordedAt, source,
      powerW, pvActivePowerW, inverterAcPowerW,
      yieldTodayWh, yieldTotalWh, eqHours, prRatio,
      ambientTempC, moduleTempC, irradianceWm2, JSON.stringify(pts),
    ]
  );

  if (source === 'poll') {
    await pool.query(
      `INSERT INTO isolar_latest_plant (
        ps_id, recorded_at, updated_at,
        power_w, pv_active_power_w, inverter_ac_power_w,
        yield_today_wh, yield_total_wh, eq_hours, pr_ratio,
        ambient_temp_c, module_temp_c, irradiance_wm2, raw_points
      ) VALUES ($1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
      ON CONFLICT (ps_id) DO UPDATE SET
        recorded_at = EXCLUDED.recorded_at,
        updated_at = NOW(),
        power_w = COALESCE(EXCLUDED.power_w, isolar_latest_plant.power_w),
        pv_active_power_w = COALESCE(EXCLUDED.pv_active_power_w, isolar_latest_plant.pv_active_power_w),
        inverter_ac_power_w = COALESCE(EXCLUDED.inverter_ac_power_w, isolar_latest_plant.inverter_ac_power_w),
        yield_today_wh = COALESCE(EXCLUDED.yield_today_wh, isolar_latest_plant.yield_today_wh),
        yield_total_wh = COALESCE(EXCLUDED.yield_total_wh, isolar_latest_plant.yield_total_wh),
        eq_hours = COALESCE(EXCLUDED.eq_hours, isolar_latest_plant.eq_hours),
        pr_ratio = COALESCE(EXCLUDED.pr_ratio, isolar_latest_plant.pr_ratio),
        ambient_temp_c = COALESCE(EXCLUDED.ambient_temp_c, isolar_latest_plant.ambient_temp_c),
        module_temp_c = COALESCE(EXCLUDED.module_temp_c, isolar_latest_plant.module_temp_c),
        irradiance_wm2 = COALESCE(EXCLUDED.irradiance_wm2, isolar_latest_plant.irradiance_wm2),
        raw_points = EXCLUDED.raw_points`,
      [
        psId, recordedAt,
        powerW, pvActivePowerW, inverterAcPowerW,
        yieldTodayWh, yieldTotalWh, eqHours, prRatio,
        ambientTempC, moduleTempC, irradianceWm2, JSON.stringify(pts),
      ]
    );
  }
}

async function upsertDeviceReading(
  psKey: string,
  recordedAt: Date,
  source: 'poll' | 'backfill' | 'mqtt',
  pts: Record<string, unknown>,
  devStatus?: string | null,
  devFaultStatus?: number | null
) {
  const activePowerW = toNum(pts.p24 ?? pts.p13011);
  const dcPowerW = toNum(pts.p14 ?? pts.p13003);
  const reactiveVar = toNum(pts.p25 ?? pts.p13012);
  const powerFactor = toNum(pts.p26 ?? pts.p13013);
  const yieldTodayWh = toNum(pts.p1);
  const yieldTotalWh = toNum(pts.p2 ?? pts.p13134);
  const vA = toNum(pts.p18 ?? pts.p13157);
  const vB = toNum(pts.p19);
  const vC = toNum(pts.p20);
  const vAb = toNum(pts.p15);
  const vBc = toNum(pts.p16);
  const vCa = toNum(pts.p17);
  const iA = toNum(pts.p21 ?? pts.p13008);
  const iB = toNum(pts.p22);
  const iC = toNum(pts.p23);
  const freqHz = toNum(pts.p27 ?? pts.p13007);
  const internalTempC = toNum(pts.p4);

  const mpptPoints: Record<string, number | null> = {};
  for (const id of ['5', '6', '7', '8', '9', '10']) {
    if (pts[`p${id}`] !== undefined) mpptPoints[`p${id}`] = toNum(pts[`p${id}`]);
  }

  await pool.query(
    `INSERT INTO isolar_device_readings (
      ps_key, recorded_at, source,
      active_power_w, dc_power_w, reactive_var, power_factor,
      yield_today_wh, yield_total_wh,
      v_a, v_b, v_c, v_ab, v_bc, v_ca,
      i_a, i_b, i_c, freq_hz, internal_temp_c,
      mppt_points, raw_points
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22::jsonb
    )
    ON CONFLICT (ps_key, recorded_at) DO NOTHING`,
    [
      psKey, recordedAt, source,
      activePowerW, dcPowerW, reactiveVar, powerFactor,
      yieldTodayWh, yieldTotalWh,
      vA, vB, vC, vAb, vBc, vCa,
      iA, iB, iC, freqHz, internalTempC,
      JSON.stringify(mpptPoints), JSON.stringify(pts),
    ]
  );

  if (source !== 'backfill') {
    await pool.query(
      `INSERT INTO isolar_latest_device (
        ps_key, recorded_at, updated_at, dev_status, dev_fault_status,
        active_power_w, dc_power_w, reactive_var, power_factor,
        yield_today_wh, yield_total_wh,
        v_a, v_b, v_c, v_ab, v_bc, v_ca,
        i_a, i_b, i_c, freq_hz, internal_temp_c,
        mppt_points, raw_points
      ) VALUES (
        $1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb,$23::jsonb
      )
      ON CONFLICT (ps_key) DO UPDATE SET
        recorded_at = EXCLUDED.recorded_at,
        updated_at = NOW(),
        dev_status = COALESCE(EXCLUDED.dev_status, isolar_latest_device.dev_status),
        dev_fault_status = COALESCE(EXCLUDED.dev_fault_status, isolar_latest_device.dev_fault_status),
        active_power_w = COALESCE(EXCLUDED.active_power_w, isolar_latest_device.active_power_w),
        dc_power_w = COALESCE(EXCLUDED.dc_power_w, isolar_latest_device.dc_power_w),
        reactive_var = COALESCE(EXCLUDED.reactive_var, isolar_latest_device.reactive_var),
        power_factor = COALESCE(EXCLUDED.power_factor, isolar_latest_device.power_factor),
        yield_today_wh = COALESCE(EXCLUDED.yield_today_wh, isolar_latest_device.yield_today_wh),
        yield_total_wh = COALESCE(EXCLUDED.yield_total_wh, isolar_latest_device.yield_total_wh),
        v_a = COALESCE(EXCLUDED.v_a, isolar_latest_device.v_a),
        v_b = COALESCE(EXCLUDED.v_b, isolar_latest_device.v_b),
        v_c = COALESCE(EXCLUDED.v_c, isolar_latest_device.v_c),
        v_ab = COALESCE(EXCLUDED.v_ab, isolar_latest_device.v_ab),
        v_bc = COALESCE(EXCLUDED.v_bc, isolar_latest_device.v_bc),
        v_ca = COALESCE(EXCLUDED.v_ca, isolar_latest_device.v_ca),
        i_a = COALESCE(EXCLUDED.i_a, isolar_latest_device.i_a),
        i_b = COALESCE(EXCLUDED.i_b, isolar_latest_device.i_b),
        i_c = COALESCE(EXCLUDED.i_c, isolar_latest_device.i_c),
        freq_hz = COALESCE(EXCLUDED.freq_hz, isolar_latest_device.freq_hz),
        internal_temp_c = COALESCE(EXCLUDED.internal_temp_c, isolar_latest_device.internal_temp_c),
        mppt_points = isolar_latest_device.mppt_points || EXCLUDED.mppt_points,
        raw_points = isolar_latest_device.raw_points || EXCLUDED.raw_points`,
      [
        psKey, recordedAt, devStatus ?? null, devFaultStatus ?? null,
        activePowerW, dcPowerW, reactiveVar, powerFactor,
        yieldTodayWh, yieldTotalWh,
        vA, vB, vC, vAb, vBc, vCa,
        iA, iB, iC, freqHz, internalTempC,
        JSON.stringify(mpptPoints), JSON.stringify(pts),
      ]
    );
  }
}

export async function syncISolarNow(): Promise<{ plants: number; devices: number }> {
  if (isSyncing) {
    throw new Error('Sinkronisasi iSolarCloud sedang berlangsung');
  }
  isSyncing = true;
  try {
    const client = await getValidClient();

    // 1. Discover Plants
    const plantResp = await client.queryPlantList(1, 100);
    const plants = plantResp.pageList ?? [];
    for (const p of plants) {
      await pool.query(
        `INSERT INTO isolar_plants (
          ps_id, ps_name, ps_type, online_status, valid_flag,
          grid_connection_status, ps_fault_status, connect_type,
          ps_location, latitude, longitude, install_date, ps_current_time_zone,
          raw_meta, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,NOW())
        ON CONFLICT (ps_id) DO UPDATE SET
          ps_name = EXCLUDED.ps_name,
          ps_type = EXCLUDED.ps_type,
          online_status = EXCLUDED.online_status,
          valid_flag = EXCLUDED.valid_flag,
          grid_connection_status = EXCLUDED.grid_connection_status,
          ps_fault_status = EXCLUDED.ps_fault_status,
          connect_type = EXCLUDED.connect_type,
          ps_location = EXCLUDED.ps_location,
          latitude = EXCLUDED.latitude,
          longitude = EXCLUDED.longitude,
          install_date = EXCLUDED.install_date,
          ps_current_time_zone = EXCLUDED.ps_current_time_zone,
          raw_meta = EXCLUDED.raw_meta,
          updated_at = NOW()`,
        [
          p.ps_id, p.ps_name, p.ps_type ?? null, p.online_status ?? null, p.valid_flag ?? null,
          p.grid_connection_status ?? null, p.ps_fault_status ?? null, p.connect_type ?? null,
          p.ps_location ?? null, toNum(p.latitude), toNum(p.longitude),
          p.install_date ?? null, p.ps_current_time_zone ?? null, JSON.stringify(p),
        ]
      );
    }

    // 2. Discover Devices per Plant
    let totalDevices = 0;
    const allInverters: Array<{ ps_key: string; device_type: number }> = [];
    for (const p of plants) {
      const devResp = await client.queryDeviceList(p.ps_id, 1, 100);
      const devs = devResp.pageList ?? [];
      for (const d of devs) {
        totalDevices++;
        await pool.query(
          `INSERT INTO isolar_devices (
            ps_key, ps_id, uuid, device_sn, device_name, device_type,
            type_name, device_model_code, dev_status, dev_fault_status,
            communication_dev_sn, raw_meta, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,NOW())
          ON CONFLICT (ps_key) DO UPDATE SET
            ps_id = EXCLUDED.ps_id,
            uuid = EXCLUDED.uuid,
            device_sn = EXCLUDED.device_sn,
            device_name = EXCLUDED.device_name,
            device_type = EXCLUDED.device_type,
            type_name = EXCLUDED.type_name,
            device_model_code = EXCLUDED.device_model_code,
            dev_status = EXCLUDED.dev_status,
            dev_fault_status = EXCLUDED.dev_fault_status,
            communication_dev_sn = EXCLUDED.communication_dev_sn,
            raw_meta = EXCLUDED.raw_meta,
            updated_at = NOW()`,
          [
            d.ps_key, p.ps_id, d.uuid ?? null, d.device_sn ?? '', d.device_name ?? d.device_sn ?? d.ps_key,
            d.device_type ?? 1, d.type_name ?? null, d.device_model_code ?? null,
            d.dev_status ?? null, d.dev_fault_status ?? null, d.communication_dev_sn ?? null,
            JSON.stringify(d),
          ]
        );
        if (d.device_type === 1 || d.device_type === 14) {
          allInverters.push({ ps_key: d.ps_key, device_type: d.device_type });
        }
      }
    }

    // 3. Query Plant Real-Time Measuring Points
    if (plants.length > 0) {
      const psIds = plants.map((p) => String(p.ps_id));
      const rtPlant = await client.getPlantRealTimeData(psIds, PLANT_POINT_IDS);
      for (const rawItem of rtPlant.device_point_list ?? []) {
        const item = ((rawItem.device_point as Record<string, unknown> | undefined) ?? rawItem);
        const psId = Number(item.ps_id);
        if (!Number.isFinite(psId)) continue;
        const ts = parseSungrowTimestamp(item.device_time);
        await upsertPlantReading(psId, ts, 'poll', item);
      }
    }

    // 4. Query Device Real-Time Measuring Points (grouped by device_type)
    const byType = new Map<number, string[]>();
    for (const inv of allInverters) {
      const list = byType.get(inv.device_type) ?? [];
      list.push(inv.ps_key);
      byType.set(inv.device_type, list);
    }
    for (const [devType, psKeys] of byType.entries()) {
      const rtDev = await client.getDeviceRealTimeData(psKeys, devType, INVERTER_POINT_IDS);
      for (const rawItem of rtDev.device_point_list ?? []) {
        const item = ((rawItem.device_point as Record<string, unknown> | undefined) ?? rawItem);
        const psKey = String(item.ps_key ?? '');
        if (!psKey) continue;
        const ts = parseSungrowTimestamp(item.device_time);
        await upsertDeviceReading(
          psKey,
          ts,
          'poll',
          item,
          item.dev_status != null ? String(item.dev_status) : null,
          item.dev_fault_status != null ? Number(item.dev_fault_status) : null
        );
      }
    }

    lastSyncAt = new Date().toISOString();
    lastSyncError = null;
    broadcastWsPayload({ type: 'isolar_update', ts: lastSyncAt });
    return { plants: plants.length, devices: totalDevices };
  } catch (err) {
    lastSyncError = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    isSyncing = false;
  }
}

export async function backfillISolarHistory(
  startDate: string,
  endDate: string,
  minuteInterval = '5'
): Promise<{ plantRows: number; deviceRows: number }> {
  const client = await getValidClient();

  const plantsRes = await pool.query<{ ps_id: string }>('SELECT ps_id::text FROM isolar_plants ORDER BY ps_id');
  const devicesRes = await pool.query<{ ps_key: string }>(
    'SELECT ps_key FROM isolar_devices WHERE device_type IN (1, 14) ORDER BY ps_key'
  );
  const psIds = plantsRes.rows.map((r) => r.ps_id);
  const psKeys = devicesRes.rows.map((r) => r.ps_key);

  const startMs = new Date(`${startDate}T00:00:00+07:00`).getTime();
  // Sungrow minute endpoints exclude current day; cap end to yesterday 23:59:59 WIB
  const todayMidnightMs = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00+07:00`).getTime();
  const requestedEndMs = new Date(`${endDate}T23:59:59+07:00`).getTime();
  const endMs = Math.min(requestedEndMs, todayMidnightMs - 1000);

  if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs > endMs) {
    return { plantRows: 0, deviceRows: 0 };
  }

  let plantRows = 0;
  let deviceRows = 0;
  const threeHoursMs = 3 * 3600 * 1000;

  for (let cur = startMs; cur <= endMs; cur += threeHoursMs) {
    const winEnd = Math.min(cur + threeHoursMs - 1000, endMs);
    const sStamp = formatSungrowStamp(new Date(cur));
    const eStamp = formatSungrowStamp(new Date(winEnd));

    if (psIds.length > 0) {
      const pData = await client.getPlantMinuteData(psIds, sStamp, eStamp, minuteInterval);
      for (const psIdStr of psIds) {
        for (const pt of pData[psIdStr] ?? []) {
          const ts = parseSungrowTimestamp(pt.time_stamp);
          await upsertPlantReading(Number(psIdStr), ts, 'backfill', pt);
          plantRows++;
        }
      }
    }

    if (psKeys.length > 0) {
      const dData = await client.getDeviceMinuteData(psKeys, sStamp, eStamp, minuteInterval);
      for (const psKey of psKeys) {
        for (const pt of dData[psKey] ?? []) {
          const ts = parseSungrowTimestamp(pt.time_stamp);
          await upsertDeviceReading(psKey, ts, 'backfill', pt);
          deviceRows++;
        }
      }
    }
  }

  return { plantRows, deviceRows };
}

function decryptRsaChunked(base64Payload: string, base64PublicKey: string): string {
  const trimmed = base64Payload.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return trimmed;

  const pem = base64PublicKey.includes('BEGIN PUBLIC KEY')
    ? base64PublicKey
    : `-----BEGIN PUBLIC KEY-----\n${base64PublicKey.match(/.{1,64}/g)?.join('\n') ?? base64PublicKey}\n-----END PUBLIC KEY-----`;

  const buf = Buffer.from(trimmed, 'base64');
  const keyObj = crypto.createPublicKey(pem);
  const keySizeBytes = (keyObj.asymmetricKeyDetails?.modulusLength ?? 1024) / 8;
  const out: Buffer[] = [];
  for (let offset = 0; offset < buf.length; offset += keySizeBytes) {
    const chunk = buf.subarray(offset, offset + keySizeBytes);
    out.push(
      crypto.publicDecrypt(
        { key: pem, padding: crypto.constants.RSA_PKCS1_PADDING },
        chunk
      )
    );
  }
  return Buffer.concat(out).toString('utf8');
}

export async function startISolarMqttIfEnabled(): Promise<void> {
  if (mqttClient) {
    mqttClient.end(true);
    mqttClient = null;
  }
  const cfg = await getISolarConfig();
  if (!cfg.is_enabled || !cfg.mqtt_enabled) return;

  try {
    const client = await getValidClient();
    const mqttCfg = await client.getMqttConfig();
    if (String(mqttCfg.code) !== '1' || !mqttCfg.mqtt_url_list?.length) {
      console.warn('[isolar-mqtt] MQTT unavailable for appkey, code=', mqttCfg.code);
      return;
    }

    const devs = await pool.query<{ device_sn: string; ps_key: string }>(
      `SELECT device_sn, ps_key FROM isolar_devices WHERE device_sn <> '' AND device_type IN (1, 14) LIMIT 10`
    );
    const snList = devs.rows.map((r) => r.device_sn);
    if (snList.length === 0) return;

    const snToPsKey = new Map(devs.rows.map((r) => [r.device_sn, r.ps_key]));
    const subResp = await client.startLiveDataUpload(snList, 60);
    const topics = (subResp.success_list ?? []).map((x) => x.topic).filter(Boolean);
    if (topics.length === 0) return;

    const url = mqttCfg.mqtt_url_list[0];
    mqttClient = mqtt.connect(url, {
      username: mqttCfg.mqtt_username,
      password: mqttCfg.mqtt_password,
      reconnectPeriod: 10000,
    });

    mqttClient.on('connect', () => {
      console.log(`[isolar-mqtt] Connected to ${url}, subscribing ${topics.length} topics`);
      mqttClient?.subscribe(topics);
    });

    mqttClient.on('message', async (_topic, payload) => {
      try {
        const plain = decryptRsaChunked(payload.toString('utf8'), mqttCfg.mqtt_rsa_public_key);
        const parsed = JSON.parse(plain) as Record<string, unknown>;
        const sn = String(parsed.sn ?? parsed.device_sn ?? '');
        const psKey = snToPsKey.get(sn) ?? String(parsed.ps_key ?? '');
        if (!psKey) return;
        const ts = parseSungrowTimestamp(parsed.device_time ?? parsed.time_stamp);
        await upsertDeviceReading(psKey, ts, 'mqtt', parsed);
        broadcastWsPayload({ type: 'isolar_update', ts: new Date().toISOString() });
      } catch (err) {
        console.error('[isolar-mqtt] Message decode error:', err);
      }
    });

    mqttClient.on('error', (err) => {
      console.error('[isolar-mqtt] Connection error:', err.message);
    });
  } catch (err) {
    console.warn('[isolar-mqtt] Startup skipped:', err instanceof Error ? err.message : err);
  }
}

export async function startISolarPoller(): Promise<void> {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  const cfg = await getISolarConfig();
  if (!cfg.is_enabled) return;

  const intervalMs = Math.max(60, cfg.poll_interval_sec) * 1000;
  pollTimer = setInterval(() => {
    syncISolarNow().catch((err) => {
      console.error('[isolar-poller] Sync failed:', err instanceof Error ? err.message : err);
    });
  }, intervalMs);

  // Trigger an initial non-blocking sync if tokens exist
  const tok = await getISolarTokens();
  if (tok.access_token) {
    syncISolarNow().catch((err) => {
      console.warn('[isolar-poller] Initial sync warning:', err instanceof Error ? err.message : err);
    });
    startISolarMqttIfEnabled().catch(() => {});
  }
}

export function stopISolarPoller(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (mqttClient) {
    mqttClient.end(true);
    mqttClient = null;
  }
}
