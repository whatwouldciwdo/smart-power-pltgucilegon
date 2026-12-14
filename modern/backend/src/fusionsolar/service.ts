import { pool } from '../db.js';
import { broadcastWsPayload } from '../telemetry.js';
import { FusionApiError, FusionSolarClient } from './client.js';

export interface FusionConfigRow {
  id: number;
  app_name: string;
  base_url: string;
  username: string;
  system_code: string;
  poll_interval_sec: number;
  is_enabled: boolean;
}

export interface FusionSessionRow {
  xsrf_token: string;
  cookie_header: string;
  resolved_base_url: string;
  expires_at: string | null;
  last_login_at: string | null;
  last_error: string | null;
}

let pollTimer: NodeJS.Timeout | null = null;
let lastSyncAt: string | null = null;
let lastSyncError: string | null = null;
let isSyncing = false;

function toNum(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export async function getFusionConfig(): Promise<FusionConfigRow> {
  const res = await pool.query<FusionConfigRow>(`SELECT * FROM fusionsolar_config WHERE id = 1`);
  return res.rows[0];
}

export async function getFusionSession(): Promise<FusionSessionRow> {
  const res = await pool.query<FusionSessionRow>(`SELECT * FROM fusionsolar_sessions WHERE id = 1`);
  return res.rows[0];
}

export function getFusionRuntimeState() {
  return {
    isSyncing,
    lastSyncAt,
    lastSyncError,
  };
}

export async function loginFusionSolar(): Promise<FusionSolarClient> {
  const cfg = await getFusionConfig();
  if (!cfg.username || !cfg.system_code) {
    throw new Error('Username dan SystemCode (Password) Northbound FusionSolar belum diisi');
  }

  const client = new FusionSolarClient({
    baseUrl: cfg.base_url,
    username: cfg.username,
    systemCode: cfg.system_code,
  });

  try {
    const res = await client.login();
    // Huawei xsrf-token typically lasts ~30 minutes of inactivity
    const expiresAt = new Date(Date.now() + 25 * 60 * 1000);
    await pool.query(
      `UPDATE fusionsolar_sessions
       SET xsrf_token = $1,
           cookie_header = $2,
           resolved_base_url = $3,
           expires_at = $4,
           last_login_at = NOW(),
           last_error = NULL,
           updated_at = NOW()
       WHERE id = 1`,
      [res.xsrfToken, res.cookieHeader, res.resolvedBaseUrl, expiresAt]
    );
    return client;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await pool.query(
      `UPDATE fusionsolar_sessions SET last_error = $1, updated_at = NOW() WHERE id = 1`,
      [msg]
    );
    throw err;
  }
}

async function getAuthenticatedClient(forceRelogin = false): Promise<FusionSolarClient> {
  const cfg = await getFusionConfig();
  const sess = await getFusionSession();

  const expiresMs = sess.expires_at ? new Date(sess.expires_at).getTime() : 0;
  const isExpired = !sess.xsrf_token || (expiresMs > 0 && expiresMs - Date.now() < 60 * 1000);

  if (forceRelogin || isExpired) {
    return loginFusionSolar();
  }

  return new FusionSolarClient({
    baseUrl: sess.resolved_base_url || cfg.base_url,
    username: cfg.username,
    systemCode: cfg.system_code,
    xsrfToken: sess.xsrf_token,
    cookieHeader: sess.cookie_header,
  });
}

async function withAutoRelogin<T>(fn: (client: FusionSolarClient) => Promise<T>): Promise<T> {
  let client = await getAuthenticatedClient(false);
  try {
    return await fn(client);
  } catch (err) {
    if (err instanceof FusionApiError && err.failCode === 305) {
      client = await getAuthenticatedClient(true);
      return await fn(client);
    }
    throw err;
  }
}

async function upsertStationReading(
  stationCode: string,
  recordedAt: Date,
  source: 'poll' | 'backfill',
  pts: Record<string, unknown>,
  activePowerKwOverride: number | null
) {
  const dayPowerKwh = toNum(pts.day_power ?? pts.inverter_power);
  const monthPowerKwh = toNum(pts.month_power);
  const totalPowerKwh = toNum(pts.total_power);
  const dayIncome = toNum(pts.day_income);
  const totalIncome = toNum(pts.total_income);
  const healthRaw = toNum(pts.real_health_state);
  const realHealthState = healthRaw !== null ? Math.round(healthRaw) : null;

  // Use API values if present; otherwise derive standard Huawei equivalents from total_power_kwh
  const redCo2 =
    toNum(pts.reduction_total_co2) ??
    (totalPowerKwh !== null ? Number(((totalPowerKwh * 0.475) / 1000).toFixed(2)) : null);
  const redCoal =
    toNum(pts.reduction_total_coal) ??
    (totalPowerKwh !== null ? Number(((totalPowerKwh * 0.4) / 1000).toFixed(2)) : null);
  const redTree =
    toNum(pts.reduction_total_tree) ??
    (totalPowerKwh !== null ? Math.round(totalPowerKwh / 1535) : null);

  const activePowerKw = activePowerKwOverride ?? toNum(pts.active_power);

  await pool.query(
    `INSERT INTO fusionsolar_station_readings (
      station_code, recorded_at, source,
      active_power_kw, day_power_kwh, month_power_kwh, total_power_kwh,
      day_income, total_income, real_health_state,
      reduction_total_co2, reduction_total_coal, reduction_total_tree, raw_points
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
    ON CONFLICT (station_code, recorded_at) DO UPDATE SET
      active_power_kw = COALESCE(EXCLUDED.active_power_kw, fusionsolar_station_readings.active_power_kw),
      day_power_kwh = COALESCE(EXCLUDED.day_power_kwh, fusionsolar_station_readings.day_power_kwh),
      month_power_kwh = COALESCE(EXCLUDED.month_power_kwh, fusionsolar_station_readings.month_power_kwh),
      total_power_kwh = COALESCE(EXCLUDED.total_power_kwh, fusionsolar_station_readings.total_power_kwh),
      raw_points = fusionsolar_station_readings.raw_points || EXCLUDED.raw_points`,
    [
      stationCode, recordedAt, source,
      activePowerKw, dayPowerKwh, monthPowerKwh, totalPowerKwh,
      dayIncome, totalIncome, realHealthState,
      redCo2, redCoal, redTree, JSON.stringify(pts),
    ]
  );

  if (source === 'poll') {
    await pool.query(
      `INSERT INTO fusionsolar_latest_station (
        station_code, recorded_at, updated_at,
        active_power_kw, day_power_kwh, month_power_kwh, total_power_kwh,
        day_income, total_income, real_health_state,
        reduction_total_co2, reduction_total_coal, reduction_total_tree, raw_points
      ) VALUES ($1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
      ON CONFLICT (station_code) DO UPDATE SET
        recorded_at = EXCLUDED.recorded_at,
        updated_at = NOW(),
        active_power_kw = COALESCE(EXCLUDED.active_power_kw, fusionsolar_latest_station.active_power_kw),
        day_power_kwh = COALESCE(EXCLUDED.day_power_kwh, fusionsolar_latest_station.day_power_kwh),
        month_power_kwh = COALESCE(EXCLUDED.month_power_kwh, fusionsolar_latest_station.month_power_kwh),
        total_power_kwh = COALESCE(EXCLUDED.total_power_kwh, fusionsolar_latest_station.total_power_kwh),
        day_income = COALESCE(EXCLUDED.day_income, fusionsolar_latest_station.day_income),
        total_income = COALESCE(EXCLUDED.total_income, fusionsolar_latest_station.total_income),
        real_health_state = COALESCE(EXCLUDED.real_health_state, fusionsolar_latest_station.real_health_state),
        reduction_total_co2 = COALESCE(EXCLUDED.reduction_total_co2, fusionsolar_latest_station.reduction_total_co2),
        reduction_total_coal = COALESCE(EXCLUDED.reduction_total_coal, fusionsolar_latest_station.reduction_total_coal),
        reduction_total_tree = COALESCE(EXCLUDED.reduction_total_tree, fusionsolar_latest_station.reduction_total_tree),
        raw_points = EXCLUDED.raw_points`,
      [
        stationCode, recordedAt,
        activePowerKw, dayPowerKwh, monthPowerKwh, totalPowerKwh,
        dayIncome, totalIncome, realHealthState,
        redCo2, redCoal, redTree, JSON.stringify(pts),
      ]
    );
  }
}

async function upsertDeviceReading(
  devId: string,
  recordedAt: Date,
  source: 'poll' | 'backfill',
  pts: Record<string, unknown>
) {
  const invStateRaw = toNum(pts.inverter_state ?? pts.run_state);
  const inverterState = invStateRaw !== null ? Math.round(invStateRaw) : null;
  const activePowerKw = toNum(pts.active_power);
  const mpptPowerKw = toNum(pts.mppt_power);
  const reactivePowerKvar = toNum(pts.reactive_power);
  const powerFactor = toNum(pts.power_factor);
  const efficiencyPct = toNum(pts.efficiency);
  const dayCapKwh = toNum(pts.day_cap);
  const totalCapKwh = toNum(pts.total_cap);
  const vA = toNum(pts.a_u);
  const vB = toNum(pts.b_u);
  const vC = toNum(pts.c_u);
  const vAb = toNum(pts.ab_u);
  const vBc = toNum(pts.bc_u);
  const vCa = toNum(pts.ca_u);
  const iA = toNum(pts.a_i);
  const iB = toNum(pts.b_i);
  const iC = toNum(pts.c_i);
  const freqHz = toNum(pts.elec_freq ?? pts.grid_frequency);
  const temperatureC = toNum(pts.temperature);

  const pvStrings: Record<string, number | null> = {};
  for (let i = 1; i <= 24; i++) {
    const uKey = `pv${i}_u`;
    const iKey = `pv${i}_i`;
    if (pts[uKey] !== undefined) pvStrings[uKey] = toNum(pts[uKey]);
    if (pts[iKey] !== undefined) pvStrings[iKey] = toNum(pts[iKey]);
  }

  await pool.query(
    `INSERT INTO fusionsolar_device_readings (
      dev_id, recorded_at, source,
      inverter_state, active_power_kw, mppt_power_kw, reactive_power_kvar,
      power_factor, efficiency_pct, day_cap_kwh, total_cap_kwh,
      v_a, v_b, v_c, v_ab, v_bc, v_ca,
      i_a, i_b, i_c, freq_hz, temperature_c,
      pv_strings, raw_points
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb,$24::jsonb
    )
    ON CONFLICT (dev_id, recorded_at) DO NOTHING`,
    [
      devId, recordedAt, source,
      inverterState, activePowerKw, mpptPowerKw, reactivePowerKvar,
      powerFactor, efficiencyPct, dayCapKwh, totalCapKwh,
      vA, vB, vC, vAb, vBc, vCa,
      iA, iB, iC, freqHz, temperatureC,
      JSON.stringify(pvStrings), JSON.stringify(pts),
    ]
  );

  if (source === 'poll') {
    await pool.query(
      `INSERT INTO fusionsolar_latest_device (
        dev_id, recorded_at, updated_at,
        inverter_state, active_power_kw, mppt_power_kw, reactive_power_kvar,
        power_factor, efficiency_pct, day_cap_kwh, total_cap_kwh,
        v_a, v_b, v_c, v_ab, v_bc, v_ca,
        i_a, i_b, i_c, freq_hz, temperature_c,
        pv_strings, raw_points
      ) VALUES (
        $1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb,$23::jsonb
      )
      ON CONFLICT (dev_id) DO UPDATE SET
        recorded_at = EXCLUDED.recorded_at,
        updated_at = NOW(),
        inverter_state = COALESCE(EXCLUDED.inverter_state, fusionsolar_latest_device.inverter_state),
        active_power_kw = COALESCE(EXCLUDED.active_power_kw, fusionsolar_latest_device.active_power_kw),
        mppt_power_kw = COALESCE(EXCLUDED.mppt_power_kw, fusionsolar_latest_device.mppt_power_kw),
        reactive_power_kvar = COALESCE(EXCLUDED.reactive_power_kvar, fusionsolar_latest_device.reactive_power_kvar),
        power_factor = COALESCE(EXCLUDED.power_factor, fusionsolar_latest_device.power_factor),
        efficiency_pct = COALESCE(EXCLUDED.efficiency_pct, fusionsolar_latest_device.efficiency_pct),
        day_cap_kwh = COALESCE(EXCLUDED.day_cap_kwh, fusionsolar_latest_device.day_cap_kwh),
        total_cap_kwh = COALESCE(EXCLUDED.total_cap_kwh, fusionsolar_latest_device.total_cap_kwh),
        v_a = COALESCE(EXCLUDED.v_a, fusionsolar_latest_device.v_a),
        v_b = COALESCE(EXCLUDED.v_b, fusionsolar_latest_device.v_b),
        v_c = COALESCE(EXCLUDED.v_c, fusionsolar_latest_device.v_c),
        v_ab = COALESCE(EXCLUDED.v_ab, fusionsolar_latest_device.v_ab),
        v_bc = COALESCE(EXCLUDED.v_bc, fusionsolar_latest_device.v_bc),
        v_ca = COALESCE(EXCLUDED.v_ca, fusionsolar_latest_device.v_ca),
        i_a = COALESCE(EXCLUDED.i_a, fusionsolar_latest_device.i_a),
        i_b = COALESCE(EXCLUDED.i_b, fusionsolar_latest_device.i_b),
        i_c = COALESCE(EXCLUDED.i_c, fusionsolar_latest_device.i_c),
        freq_hz = COALESCE(EXCLUDED.freq_hz, fusionsolar_latest_device.freq_hz),
        temperature_c = COALESCE(EXCLUDED.temperature_c, fusionsolar_latest_device.temperature_c),
        pv_strings = fusionsolar_latest_device.pv_strings || EXCLUDED.pv_strings,
        raw_points = EXCLUDED.raw_points`,
      [
        devId, recordedAt,
        inverterState, activePowerKw, mpptPowerKw, reactivePowerKvar,
        powerFactor, efficiencyPct, dayCapKwh, totalCapKwh,
        vA, vB, vC, vAb, vBc, vCa,
        iA, iB, iC, freqHz, temperatureC,
        JSON.stringify(pvStrings), JSON.stringify(pts),
      ]
    );
  }
}

export async function syncFusionSolarNow(): Promise<{ stations: number; devices: number }> {
  if (isSyncing) {
    throw new Error('Sinkronisasi Huawei FusionSolar sedang berlangsung');
  }
  isSyncing = true;
  try {
    const result = await withAutoRelogin(async (client) => {
      const now = new Date();

      // 1. Discover stations
      const stations = await client.getStations();
      for (const s of stations) {
        await pool.query(
          `INSERT INTO fusionsolar_stations (
            station_code, station_name, station_addr, capacity_kwp,
            contact_person, grid_connection_date, aid_type, build_state,
            raw_meta, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,NOW())
          ON CONFLICT (station_code) DO UPDATE SET
            station_name = EXCLUDED.station_name,
            station_addr = EXCLUDED.station_addr,
            capacity_kwp = EXCLUDED.capacity_kwp,
            contact_person = EXCLUDED.contact_person,
            grid_connection_date = EXCLUDED.grid_connection_date,
            aid_type = EXCLUDED.aid_type,
            build_state = EXCLUDED.build_state,
            raw_meta = EXCLUDED.raw_meta,
            updated_at = NOW()`,
          [
            s.stationCode, s.stationName, s.stationAddr, s.capacity,
            s.contactPerson, s.gridConnectionDate, s.aidType, s.buildState,
            JSON.stringify(s.raw),
          ]
        );
      }

      const stationCodes = stations.map((s) => s.stationCode);

      // 2. Discover devices
      const devices = stationCodes.length > 0 ? await client.getDevList(stationCodes) : [];
      const devStationMap = new Map<string, string>();
      const inverterTypes = new Set([1, 38]);
      const queryableTypes = new Set([1, 38, 17, 47, 39]);
      const byType = new Map<number, string[]>();

      for (const d of devices) {
        devStationMap.set(d.id, d.stationCode);
        await pool.query(
          `INSERT INTO fusionsolar_devices (
            dev_id, station_code, dev_name, dev_type_id,
            esn_code, inv_type, software_version, raw_meta, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW())
          ON CONFLICT (dev_id) DO UPDATE SET
            station_code = EXCLUDED.station_code,
            dev_name = EXCLUDED.dev_name,
            dev_type_id = EXCLUDED.dev_type_id,
            esn_code = EXCLUDED.esn_code,
            inv_type = EXCLUDED.inv_type,
            software_version = EXCLUDED.software_version,
            raw_meta = EXCLUDED.raw_meta,
            updated_at = NOW()`,
          [
            d.id, d.stationCode, d.devName, d.devTypeId,
            d.esnCode, d.invType, d.softwareVersion, JSON.stringify(d.raw),
          ]
        );

        if (queryableTypes.has(d.devTypeId)) {
          const list = byType.get(d.devTypeId) ?? [];
          list.push(d.id);
          byType.set(d.devTypeId, list);
        }
      }

      // 3. Query real-time device KPIs first so we can sum live inverter kW per station
      const stationLiveKw = new Map<string, number>();
      for (const [devTypeId, devIds] of byType.entries()) {
        try {
          const kpis = await client.getDevRealKpi(devIds, devTypeId);
          for (const item of kpis) {
            const devId = String(item.devId ?? '').trim();
            const pts = item.dataItemMap ?? {};
            if (!devId) continue;
            await upsertDeviceReading(devId, now, 'poll', pts);

            if (inverterTypes.has(devTypeId)) {
              const pKw = toNum(pts.active_power);
              const sc = devStationMap.get(devId);
              if (sc && pKw !== null) {
                stationLiveKw.set(sc, (stationLiveKw.get(sc) ?? 0) + pKw);
              }
            }
          }
        } catch (err) {
          // If one device type isn't supported or rate-limited, keep syncing others unless session expired
          if (err instanceof FusionApiError && (err.failCode === 305 || err.failCode === 407)) {
            throw err;
          }
          console.warn(`[fusionsolar] getDevRealKpi devTypeId=${devTypeId} warning:`, err);
        }
      }

      // 4. Query real-time station KPIs
      if (stationCodes.length > 0) {
        const stationKpis = await client.getStationRealKpi(stationCodes);
        for (const item of stationKpis) {
          const sc = String(item.stationCode ?? '').trim();
          if (!sc) continue;
          const pts = item.dataItemMap ?? {};
          const computedKw = stationLiveKw.has(sc) ? Number((stationLiveKw.get(sc) ?? 0).toFixed(3)) : null;
          await upsertStationReading(sc, now, 'poll', pts, computedKw);
        }
      }

      return { stations: stations.length, devices: devices.length };
    });

    lastSyncAt = new Date().toISOString();
    lastSyncError = null;
    broadcastWsPayload({ type: 'fusionsolar_update', ts: lastSyncAt });
    return result;
  } catch (err) {
    lastSyncError = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    isSyncing = false;
  }
}

export async function backfillFusionSolarHistory(
  dateStr: string
): Promise<{ rows: number }> {
  const stationsRes = await pool.query<{ station_code: string }>(
    `SELECT station_code FROM fusionsolar_stations ORDER BY station_code`
  );
  const stationCodes = stationsRes.rows.map((r) => r.station_code);
  if (stationCodes.length === 0) {
    throw new Error('Belum ada plant FusionSolar. Lakukan Sinkronisasi terlebih dahulu.');
  }

  const collectTimeMs = new Date(`${dateStr}T00:00:00+07:00`).getTime();
  if (Number.isNaN(collectTimeMs)) {
    throw new Error('Format tanggal tidak valid (YYYY-MM-DD)');
  }

  let rows = 0;
  await withAutoRelogin(async (client) => {
    const hourly = await client.getKpiStationHour(stationCodes, collectTimeMs);
    for (const item of hourly) {
      const sc = String(item.stationCode ?? '').trim();
      const tsMs = Number(item.collectTime ?? 0);
      if (!sc || !tsMs) continue;
      const pts = item.dataItemMap ?? {};
      const invPowerKwh = toNum(pts.inverter_power);
      await upsertStationReading(sc, new Date(tsMs), 'backfill', pts, invPowerKwh);
      rows++;
    }
  });

  return { rows };
}

export async function startFusionSolarPoller(): Promise<void> {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  const cfg = await getFusionConfig();
  if (!cfg.is_enabled || !cfg.username || !cfg.system_code) return;

  const intervalMs = Math.max(120, cfg.poll_interval_sec) * 1000;
  pollTimer = setInterval(() => {
    syncFusionSolarNow().catch((err) => {
      console.error('[fusionsolar-poller] Sync failed:', err instanceof Error ? err.message : err);
    });
  }, intervalMs);

  // Non-blocking initial sync on startup
  syncFusionSolarNow().catch((err) => {
    console.warn('[fusionsolar-poller] Initial sync warning:', err instanceof Error ? err.message : err);
  });
}

export function stopFusionSolarPoller(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
