import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireAdmin } from '../auth.js';
import { config, type MeterCode } from '../config.js';
import { pool } from '../db.js';
import { getAllLiveSnapshots, type MeterSnapshot } from '../telemetry.js';

export type DcUnit =
  | 'kW'
  | 'MW'
  | 'kWh'
  | 'MWh'
  | 'kVAr'
  | 'V'
  | 'A'
  | 'Hz'
  | '°C'
  | '%'
  | 'PF'
  | 'ton'
  | 'trees'
  | 'status';

export interface DcAnalogRecord {
  analog_id: number;
  id_tag: string;
  name: string;
  satuan: DcUnit;
  value_type: number;
  value: number;
  timestamp: string;
  local_time: string;
}

export interface DcKeyedTagValue {
  analog_id: number;
  id_tag: string;
  name: string;
  satuan: DcUnit;
  value_type: number;
  value: number;
}

export type DcSummaryObjectResponse = {
  timestamp: string;
  local_time: string;
  [idTag: string]: string | DcKeyedTagValue;
};

interface InternalAnalogEntry extends DcAnalogRecord {
  category:
    | 'summary'
    | 'energy_summary'
    | 'plts_lokal'
    | 'grid'
    | 'isolarcloud'
    | 'fusionsolar'
    | 'energy_unit';
  isExtended?: boolean;
  isInverter?: boolean;
  isEnergy?: boolean;
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function getEncryptionKey(): Buffer {
  return crypto.createHash('sha256').update(`dc_key_enc:${config.sessionSecret}`, 'utf8').digest();
}

function encryptApiKey(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

function decryptApiKey(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const parts = stored.split('.');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const data = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function timingSafeEqualsStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Formats UTC ISO-8601 with trailing Z and WIB local_time "YYYY-MM-DD HH:mm:ss.SSS" */
function formatTimestamps(input?: string | Date | null): { timestamp: string; local_time: string } {
  const d = input ? new Date(input) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');

  const timestamp = safe.toISOString();

  const wib = new Date(safe.getTime() + 7 * 3600 * 1000);
  const local_time =
    `${wib.getUTCFullYear()}-${pad2(wib.getUTCMonth() + 1)}-${pad2(wib.getUTCDate())} ` +
    `${pad2(wib.getUTCHours())}:${pad2(wib.getUTCMinutes())}:${pad2(wib.getUTCSeconds())}.${pad3(wib.getUTCMilliseconds())}`;

  return { timestamp, local_time };
}

function roundVal(val: number | null | undefined, decimals = 6): number {
  const safe = val !== null && val !== undefined && Number.isFinite(val) ? val : 0;
  return Number(safe.toFixed(decimals));
}

function scaleValue(baseVal: number | null | undefined, mega: boolean): number {
  const safe = baseVal !== null && baseVal !== undefined && Number.isFinite(baseVal) ? baseVal : 0;
  const scaled = mega ? safe / 1000 : safe;
  return Number(scaled.toFixed(6));
}

function getNormalizedLocalPowerKw(meterCode: MeterCode, snap: MeterSnapshot | undefined): number {
  if (!snap) return 0;
  if (meterCode === 'ADMIN') {
    if (snap.pwr !== null) {
      return snap.pwr > 50 ? snap.pwr / 1000 : snap.pwr;
    }
    if (snap.i_r !== null && snap.v_rn !== null) {
      return (snap.i_r * snap.v_rn) / 1000;
    }
    return 0;
  }
  return snap.pwr ?? 0;
}

let cachedRequireApiKey = false;

export async function ensureDcApiKeysTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS dc_api_keys (
      id              SERIAL PRIMARY KEY,
      name            VARCHAR(120) NOT NULL,
      key_prefix      VARCHAR(24)  NOT NULL,
      key_hash        VARCHAR(64)  NOT NULL UNIQUE,
      key_encrypted   TEXT,
      is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
      request_count   BIGINT       NOT NULL DEFAULT 0,
      last_used_at    TIMESTAMPTZ,
      created_by      VARCHAR(64)  NOT NULL DEFAULT 'admin',
      created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    ALTER TABLE dc_api_keys ADD COLUMN IF NOT EXISTS key_encrypted TEXT;

    CREATE TABLE IF NOT EXISTS dc_api_settings (
      id              SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      require_api_key BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO dc_api_settings (id, require_api_key) VALUES (1, FALSE) ON CONFLICT (id) DO NOTHING;
  `);

  const settingRes = await pool.query<{ require_api_key: boolean }>(
    `SELECT require_api_key FROM dc_api_settings WHERE id = 1`
  );
  cachedRequireApiKey = Boolean(settingRes.rows[0]?.require_api_key ?? false);
}

function extractApiKey(request: FastifyRequest): string {
  const headerKey = request.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const auth = request.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

async function verifyDcApiKey(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<boolean> {
  const provided = extractApiKey(request);

  // If API Key enforcement is switched OFF, allow open LAN access (still log key usage if one was sent)
  if (!cachedRequireApiKey) {
    if (provided) {
      const hash = sha256Hex(provided);
      pool
        .query(
          `UPDATE dc_api_keys SET last_used_at = NOW(), request_count = request_count + 1 WHERE key_hash = $1 AND is_active = TRUE`,
          [hash]
        )
        .catch(() => {});
    }
    return true;
  }

  if (!provided) {
    reply.code(401).send({
      error: 'Unauthorized',
      message: 'API Key wajib dikirim pada header x-api-key atau Authorization: Bearer <API_KEY>',
    });
    return false;
  }

  for (const envKey of config.dcApiKeys) {
    if (timingSafeEqualsStr(provided, envKey)) {
      return true;
    }
  }

  const hash = sha256Hex(provided);
  const res = await pool.query<{ id: number }>(
    `UPDATE dc_api_keys
     SET last_used_at = NOW(), request_count = request_count + 1
     WHERE key_hash = $1 AND is_active = TRUE
     RETURNING id`,
    [hash]
  );

  if (res.rowCount && res.rowCount > 0) {
    return true;
  }

  reply.code(403).send({
    error: 'Forbidden',
    message: 'API Key tidak valid atau sudah dinonaktifkan',
  });
  return false;
}

// Deterministic long numeric analog_id mapping (9 digits, safe 32-bit int)
const LOCAL_METER_ANALOG: Record<
  MeterCode,
  { idx: number; powerId: number; energyId: number; tagBase: string }
> = {
  ADMIN: { idx: 1, powerId: 910001001, energyId: 910011001, tagBase: 'SP_PLTS_ADMIN' },
  DAMKAR: { idx: 2, powerId: 910001002, energyId: 910011002, tagBase: 'SP_PLTS_DAMKAR' },
  ENGINEERING: { idx: 3, powerId: 910001003, energyId: 910011003, tagBase: 'SP_PLTS_ENG' },
  KOMPOS: { idx: 4, powerId: 910001004, energyId: 910011004, tagBase: 'SP_PLTS_KOMPOS' },
  WORKSHOP: { idx: 5, powerId: 910001005, energyId: 910011005, tagBase: 'SP_PLTS_WKSP' },
  U1: { idx: 6, powerId: 910001006, energyId: 910011006, tagBase: 'SP_GRID_U1' },
  U2: { idx: 7, powerId: 910001007, energyId: 910011007, tagBase: 'SP_GRID_U2' },
};

const ISOLAR_META_BY_MATCH: Array<{
  idx: number;
  match: string;
  powerId: number;
  energyId: number;
  tagBase: string;
}> = [
  { idx: 1, match: 'admin', powerId: 910002001, energyId: 910012001, tagBase: 'SP_ISOLAR_ADMINNEW' },
  { idx: 2, match: 'wksp', powerId: 910002002, energyId: 910012002, tagBase: 'SP_ISOLAR_WKSP' },
  { idx: 3, match: 'h2', powerId: 910002003, energyId: 910012003, tagBase: 'SP_ISOLAR_H2' },
  { idx: 4, match: 'outfall', powerId: 910002004, energyId: 910012004, tagBase: 'SP_ISOLAR_OUTFALL' },
];

function sanitizeTagToken(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 18);
}

function parseMegaUnit(unitParam: string | undefined): boolean {
  const u = (unitParam ?? 'kW').trim().toUpperCase();
  return u === 'MW' || u === 'MWH';
}

export async function buildDcAnalogRecords(
  mega = false,
  includeExtended = true
): Promise<InternalAnalogEntry[]> {
  const pUnit: 'kW' | 'MW' = mega ? 'MW' : 'kW';
  const eUnit: 'kWh' | 'MWh' = mega ? 'MWh' : 'kWh';
  const pSuffix = mega ? 'MW' : 'KW';
  const eSuffix = mega ? 'MWH' : 'KWH';

  const nowTs = formatTimestamps();
  const liveMap = new Map(getAllLiveSnapshots().map((s) => [s.meter_code, s]));

  const [metersRes, isolarPlantRes, isolarDevRes, fusionRes, fusionDevRes] = await Promise.all([
    pool.query<{
      code: MeterCode;
      name: string;
      meter_type: 'existing' | 'plts';
      building_name: string;
    }>(
      `SELECT m.code, m.name, m.meter_type, b.name AS building_name
       FROM meters m
       JOIN buildings b ON b.id = m.building_id
       WHERE m.is_active = TRUE
       ORDER BY m.meter_type DESC, b.display_order ASC, m.code ASC`
    ),
    pool
      .query<{
        ps_id: number;
        ps_name: string;
        recorded_at: string | null;
        power_w: number | null;
        yield_today_wh: number | null;
        yield_total_wh: number | null;
      }>(
        `SELECT p.ps_id, p.ps_name, l.recorded_at, l.power_w, l.yield_today_wh, l.yield_total_wh
         FROM isolar_plants p
         LEFT JOIN isolar_latest_plant l ON l.ps_id = p.ps_id
         ORDER BY p.ps_id ASC`
      )
      .catch(() => ({ rows: [] })),
    pool
      .query<{
        ps_key: string;
        device_name: string;
        dev_status: string | null;
        dev_fault_status: number | null;
        recorded_at: string | null;
        active_power_w: number | null;
        dc_power_w: number | null;
        reactive_var: number | null;
        power_factor: number | null;
        yield_today_wh: number | null;
        yield_total_wh: number | null;
        v_a: number | null;
        v_b: number | null;
        v_c: number | null;
        v_ab: number | null;
        v_bc: number | null;
        v_ca: number | null;
        i_a: number | null;
        i_b: number | null;
        i_c: number | null;
        freq_hz: number | null;
        internal_temp_c: number | null;
        mppt_points: Record<string, number | null> | null;
      }>(
        `SELECT d.ps_key, d.device_name,
                COALESCE(l.dev_status, d.dev_status) AS dev_status,
                COALESCE(l.dev_fault_status, d.dev_fault_status) AS dev_fault_status,
                l.recorded_at, l.active_power_w, l.dc_power_w, l.reactive_var, l.power_factor,
                l.yield_today_wh, l.yield_total_wh,
                l.v_a, l.v_b, l.v_c, l.v_ab, l.v_bc, l.v_ca,
                l.i_a, l.i_b, l.i_c, l.freq_hz, l.internal_temp_c, l.mppt_points
         FROM isolar_devices d
         LEFT JOIN isolar_latest_device l ON l.ps_key = d.ps_key
         WHERE d.device_type = 1
         ORDER BY d.device_name ASC`
      )
      .catch(() => ({ rows: [] })),
    pool
      .query<{
        station_code: string;
        station_name: string;
        recorded_at: string | null;
        active_power_kw: number | null;
        day_power_kwh: number | null;
        month_power_kwh: number | null;
        total_power_kwh: number | null;
        reduction_total_co2: number | null;
        reduction_total_coal: number | null;
        reduction_total_tree: number | null;
      }>(
        `SELECT s.station_code, s.station_name, l.recorded_at,
                l.active_power_kw, l.day_power_kwh, l.month_power_kwh, l.total_power_kwh,
                l.reduction_total_co2, l.reduction_total_coal, l.reduction_total_tree
         FROM fusionsolar_stations s
         LEFT JOIN fusionsolar_latest_station l ON l.station_code = s.station_code
         ORDER BY s.station_name ASC`
      )
      .catch(() => ({ rows: [] })),
    pool
      .query<{
        dev_id: string;
        station_code: string;
        dev_name: string;
        dev_type_id: number;
        esn_code: string | null;
        recorded_at: string | null;
        inverter_state: number | null;
        active_power_kw: number | null;
        mppt_power_kw: number | null;
        reactive_power_kvar: number | null;
        power_factor: number | null;
        efficiency_pct: number | null;
        day_cap_kwh: number | null;
        total_cap_kwh: number | null;
        v_a: number | null;
        v_b: number | null;
        v_c: number | null;
        v_ab: number | null;
        v_bc: number | null;
        v_ca: number | null;
        i_a: number | null;
        i_b: number | null;
        i_c: number | null;
        freq_hz: number | null;
        temperature_c: number | null;
        pv_strings: Record<string, number | null> | null;
      }>(
        `SELECT d.dev_id, d.station_code, d.dev_name, d.dev_type_id, d.esn_code,
                l.recorded_at, l.inverter_state, l.active_power_kw, l.mppt_power_kw,
                l.reactive_power_kvar, l.power_factor, l.efficiency_pct,
                l.day_cap_kwh, l.total_cap_kwh,
                l.v_a, l.v_b, l.v_c, l.v_ab, l.v_bc, l.v_ca,
                l.i_a, l.i_b, l.i_c, l.freq_hz, l.temperature_c, l.pv_strings
         FROM fusionsolar_devices d
         LEFT JOIN fusionsolar_latest_device l ON l.dev_id = d.dev_id
         WHERE d.dev_type_id IN (1, 38)
         ORDER BY d.dev_name ASC`
      )
      .catch(() => ({ rows: [] })),
  ]);

  const powerUnitEntries: InternalAnalogEntry[] = [];
  const energyUnitEntries: InternalAnalogEntry[] = [];
  const extendedEntries: InternalAnalogEntry[] = [];

  let pltsLokalKw = 0;
  let pltsLokalKwh = 0;
  let gridKw = 0;
  let gridKwh = 0;
  let isolarKw = 0;
  let isolarTotalKwh = 0;
  let isolarTodayKwh = 0;
  let fusionKw = 0;
  let fusionTotalKwh = 0;
  let fusionTodayKwh = 0;
  let fusionMonthKwh = 0;

  // 1. Local 7 meters (Power + Cumulative Energy + Extended Electrical Parameters)
  let extraLocalIdx = 8;
  let extraLocalPowerId = 910001050;
  let extraLocalEnergyId = 910011050;
  for (const m of metersRes.rows) {
    const snap = liveMap.get(m.code);
    const kw = getNormalizedLocalPowerKw(m.code, snap);
    const kwh = snap?.kwh ?? snap?.e_del ?? 0;
    const ts = formatTimestamps(snap?.last_payload_at ?? snap?.updated_at ?? null);
    const meta = LOCAL_METER_ANALOG[m.code] ?? {
      idx: extraLocalIdx++,
      powerId: extraLocalPowerId++,
      energyId: extraLocalEnergyId++,
      tagBase: `SP_MTR_${sanitizeTagToken(m.code)}`,
    };
    const labelBase =
      m.meter_type === 'plts'
        ? `${m.building_name} (PLTS ${m.code})`
        : `${m.building_name} (Grid ${m.code})`;
    const cat: 'plts_lokal' | 'grid' = m.meter_type === 'plts' ? 'plts_lokal' : 'grid';

    if (m.meter_type === 'plts') {
      pltsLokalKw += kw;
      pltsLokalKwh += kwh;
    } else {
      gridKw += kw;
      gridKwh += kwh;
    }

    powerUnitEntries.push({
      analog_id: meta.powerId,
      id_tag: `${meta.tagBase}_${pSuffix}`,
      name: labelBase,
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(kw, mega),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: cat,
    });

    energyUnitEntries.push({
      analog_id: meta.energyId,
      id_tag: `${meta.tagBase}_ENERGY_${eSuffix}`,
      name: `Energi Kumulatif - ${labelBase}`,
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(kwh, mega),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'energy_unit',
      isEnergy: true,
    });

    if (includeExtended && snap) {
      const baseExt = 910040000 + meta.idx * 100;
      const reactiveKvar =
        snap.kvar !== null
          ? snap.kvar
          : snap.reactive_var !== null
            ? snap.reactive_var / 1000
            : null;
      const meterParams: Array<{
        off: number;
        sfx: string;
        label: string;
        unit: DcUnit;
        val: number | null;
        onlyIfPresent?: boolean;
      }> = [
        { off: 1, sfx: 'V_RS', label: 'Tegangan Line RS', unit: 'V', val: snap.v_rs, onlyIfPresent: true },
        { off: 2, sfx: 'V_ST', label: 'Tegangan Line ST', unit: 'V', val: snap.v_st, onlyIfPresent: true },
        { off: 3, sfx: 'V_TR', label: 'Tegangan Line TR', unit: 'V', val: snap.v_tr, onlyIfPresent: true },
        { off: 4, sfx: 'V_RN', label: 'Tegangan Fasa RN', unit: 'V', val: snap.v_rn, onlyIfPresent: true },
        { off: 5, sfx: 'V_SN', label: 'Tegangan Fasa SN', unit: 'V', val: snap.v_sn, onlyIfPresent: true },
        { off: 6, sfx: 'V_TN', label: 'Tegangan Fasa TN', unit: 'V', val: snap.v_tn, onlyIfPresent: true },
        { off: 7, sfx: 'V_LAVG', label: 'Tegangan Rata-Rata', unit: 'V', val: snap.v_lavg, onlyIfPresent: true },
        { off: 8, sfx: 'I_R', label: 'Arus Fasa R', unit: 'A', val: snap.i_r, onlyIfPresent: true },
        { off: 9, sfx: 'I_S', label: 'Arus Fasa S', unit: 'A', val: snap.i_s, onlyIfPresent: true },
        { off: 10, sfx: 'I_T', label: 'Arus Fasa T', unit: 'A', val: snap.i_t, onlyIfPresent: true },
        { off: 11, sfx: 'I_AVG', label: 'Arus Rata-Rata', unit: 'A', val: snap.i_avg, onlyIfPresent: true },
        { off: 12, sfx: 'I_CAP', label: 'Kapasitas Arus Terpakai', unit: '%', val: snap.i_cap, onlyIfPresent: true },
        { off: 13, sfx: 'FREQ_HZ', label: 'Frekuensi', unit: 'Hz', val: snap.frq, onlyIfPresent: true },
        { off: 14, sfx: 'PF', label: 'Power Factor', unit: 'PF', val: snap.pf, onlyIfPresent: true },
        { off: 15, sfx: 'REACTIVE_KVAR', label: 'Daya Reaktif', unit: 'kVAr', val: reactiveKvar, onlyIfPresent: true },
        { off: 16, sfx: 'TEMP_C', label: 'Suhu Panel / Ambient', unit: '°C', val: snap.tamb1, onlyIfPresent: true },
        { off: 17, sfx: 'I_UB', label: 'Ketidakseimbangan Arus', unit: '%', val: snap.i_ub, onlyIfPresent: true },
        { off: 18, sfx: 'V_UBLL', label: 'Ketidakseimbangan Tegangan LL', unit: '%', val: snap.v_ubll, onlyIfPresent: true },
        { off: 19, sfx: 'V_UBLN', label: 'Ketidakseimbangan Tegangan LN', unit: '%', val: snap.v_ubln, onlyIfPresent: true },
        { off: 20, sfx: 'IPV1', label: 'Arus String PV 1', unit: 'A', val: snap.ipv1, onlyIfPresent: true },
        { off: 21, sfx: 'IPV2', label: 'Arus String PV 2', unit: 'A', val: snap.ipv2, onlyIfPresent: true },
        { off: 22, sfx: 'IPV3', label: 'Arus String PV 3', unit: 'A', val: snap.ipv3, onlyIfPresent: true },
      ];

      for (const mp of meterParams) {
        if (mp.onlyIfPresent && mp.val === null) continue;
        extendedEntries.push({
          analog_id: baseExt + mp.off,
          id_tag: `${meta.tagBase}_${mp.sfx}`,
          name: `${labelBase} - ${mp.label}`,
          satuan: mp.unit,
          value_type: 1,
          value: roundVal(mp.val, 4),
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: cat,
          isExtended: true,
        });
      }
    }
  }

  // 2. Sungrow iSolarCloud plant & 4 inverters (Power + Energy + ALL Inverter Parameters)
  for (const p of isolarPlantRes.rows) {
    isolarTotalKwh += (p.yield_total_wh ?? 0) / 1000;
    isolarTodayKwh += (p.yield_today_wh ?? 0) / 1000;
  }

  const sortedISolar = [...isolarDevRes.rows].sort((a, b) => {
    const ia = ISOLAR_META_BY_MATCH.findIndex((m) => a.device_name.toLowerCase().includes(m.match));
    const ib = ISOLAR_META_BY_MATCH.findIndex((m) => b.device_name.toLowerCase().includes(m.match));
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.device_name.localeCompare(b.device_name);
  });

  let extraISolarIdx = 5;
  let extraISolarPowerId = 910002010;
  let extraISolarEnergyId = 910012010;
  for (const inv of sortedISolar) {
    const offline = String(inv.dev_status ?? '') === '0';
    const kw = offline || inv.active_power_w == null ? 0 : inv.active_power_w / 1000;
    const invTotalKwh = (inv.yield_total_wh ?? 0) / 1000;
    const invTodayKwh = (inv.yield_today_wh ?? 0) / 1000;
    isolarKw += kw;
    const ts = formatTimestamps(inv.recorded_at);
    const matched = ISOLAR_META_BY_MATCH.find((m) => inv.device_name.toLowerCase().includes(m.match));
    const invIdx = matched ? matched.idx : extraISolarIdx++;
    const powerId = matched ? matched.powerId : extraISolarPowerId++;
    const energyId = matched ? matched.energyId : extraISolarEnergyId++;
    const tagBase = matched ? matched.tagBase : `SP_ISOLAR_${sanitizeTagToken(inv.device_name)}`;

    powerUnitEntries.push({
      analog_id: powerId,
      id_tag: `${tagBase}_${pSuffix}`,
      name: `iSolarCloud - ${inv.device_name} (Daya Aktif AC)`,
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(kw, mega),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'isolarcloud',
      isInverter: true,
    });

    energyUnitEntries.push({
      analog_id: energyId,
      id_tag: `${tagBase}_ENERGY_${eSuffix}`,
      name: `iSolarCloud - ${inv.device_name} (Energi Kumulatif)`,
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(invTotalKwh, mega),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'energy_unit',
      isInverter: true,
      isEnergy: true,
    });

    if (includeExtended) {
      const baseExt = 910020000 + invIdx * 100;
      const dcKw = offline || inv.dc_power_w == null ? 0 : inv.dc_power_w / 1000;
      const reactiveKvar = offline || inv.reactive_var == null ? 0 : inv.reactive_var / 1000;

      const invExtParams: Array<{
        off: number;
        sfx: string;
        label: string;
        unit: DcUnit;
        val: number;
        isEnergy?: boolean;
      }> = [
        { off: 1, sfx: `DC_${pSuffix}`, label: 'Daya DC', unit: pUnit, val: scaleValue(dcKw, mega) },
        { off: 2, sfx: 'REACTIVE_KVAR', label: 'Daya Reaktif', unit: 'kVAr', val: roundVal(reactiveKvar, 4) },
        { off: 3, sfx: 'PF', label: 'Power Factor', unit: 'PF', val: roundVal(offline ? 0 : inv.power_factor, 4) },
        {
          off: 4,
          sfx: `ENERGY_TODAY_${eSuffix}`,
          label: 'Energi Hari Ini',
          unit: eUnit,
          val: scaleValue(invTodayKwh, mega),
          isEnergy: true,
        },
        { off: 5, sfx: 'V_A', label: 'Tegangan Fasa A', unit: 'V', val: roundVal(offline ? 0 : inv.v_a, 2) },
        { off: 6, sfx: 'V_B', label: 'Tegangan Fasa B', unit: 'V', val: roundVal(offline ? 0 : inv.v_b, 2) },
        { off: 7, sfx: 'V_C', label: 'Tegangan Fasa C', unit: 'V', val: roundVal(offline ? 0 : inv.v_c, 2) },
        { off: 8, sfx: 'V_AB', label: 'Tegangan Line AB', unit: 'V', val: roundVal(offline ? 0 : inv.v_ab, 2) },
        { off: 9, sfx: 'V_BC', label: 'Tegangan Line BC', unit: 'V', val: roundVal(offline ? 0 : inv.v_bc, 2) },
        { off: 10, sfx: 'V_CA', label: 'Tegangan Line CA', unit: 'V', val: roundVal(offline ? 0 : inv.v_ca, 2) },
        { off: 11, sfx: 'I_A', label: 'Arus Fasa A', unit: 'A', val: roundVal(offline ? 0 : inv.i_a, 3) },
        { off: 12, sfx: 'I_B', label: 'Arus Fasa B', unit: 'A', val: roundVal(offline ? 0 : inv.i_b, 3) },
        { off: 13, sfx: 'I_C', label: 'Arus Fasa C', unit: 'A', val: roundVal(offline ? 0 : inv.i_c, 3) },
        { off: 14, sfx: 'FREQ_HZ', label: 'Frekuensi Grid', unit: 'Hz', val: roundVal(offline ? 0 : inv.freq_hz, 3) },
        { off: 15, sfx: 'TEMP_C', label: 'Suhu Internal', unit: '°C', val: roundVal(offline ? 0 : inv.internal_temp_c, 2) },
        { off: 16, sfx: 'STATUS', label: 'Status Online (1=Online, 0=Offline)', unit: 'status', val: offline ? 0 : 1 },
        {
          off: 17,
          sfx: 'FAULT_STATUS',
          label: 'Status Gangguan',
          unit: 'status',
          val: roundVal(inv.dev_fault_status, 0),
        },
      ];

      for (const p of invExtParams) {
        extendedEntries.push({
          analog_id: baseExt + p.off,
          id_tag: `${tagBase}_${p.sfx}`,
          name: `iSolarCloud - ${inv.device_name} (${p.label})`,
          satuan: p.unit,
          value_type: 1,
          value: p.val,
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: 'isolarcloud',
          isExtended: true,
          isInverter: true,
          isEnergy: p.isEnergy,
        });
      }

      // MPPT Voltage & Current points (p5..p10) when available
      const mppt = inv.mppt_points ?? {};
      const mpptMap: Array<{ off: number; key: string; sfx: string; label: string; unit: DcUnit }> = [
        { off: 21, key: 'p5', sfx: 'MPPT1_V', label: 'Tegangan MPPT 1', unit: 'V' },
        { off: 22, key: 'p6', sfx: 'MPPT1_A', label: 'Arus MPPT 1', unit: 'A' },
        { off: 23, key: 'p7', sfx: 'MPPT2_V', label: 'Tegangan MPPT 2', unit: 'V' },
        { off: 24, key: 'p8', sfx: 'MPPT2_A', label: 'Arus MPPT 2', unit: 'A' },
        { off: 25, key: 'p9', sfx: 'MPPT3_V', label: 'Tegangan MPPT 3', unit: 'V' },
        { off: 26, key: 'p10', sfx: 'MPPT3_A', label: 'Arus MPPT 3', unit: 'A' },
      ];
      for (const mItem of mpptMap) {
        const raw = mppt[mItem.key];
        if (raw === undefined || raw === null) continue;
        extendedEntries.push({
          analog_id: baseExt + mItem.off,
          id_tag: `${tagBase}_${mItem.sfx}`,
          name: `iSolarCloud - ${inv.device_name} (${mItem.label})`,
          satuan: mItem.unit,
          value_type: 1,
          value: roundVal(offline ? 0 : raw, 3),
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: 'isolarcloud',
          isExtended: true,
          isInverter: true,
        });
      }
    }
  }

  // Fallback if plant table didn't have yield_total_wh
  if (isolarTotalKwh === 0 && isolarDevRes.rows.length > 0) {
    isolarTotalKwh = isolarDevRes.rows.reduce((s, d) => s + (d.yield_total_wh ?? 0) / 1000, 0);
  }
  if (isolarTodayKwh === 0 && isolarDevRes.rows.length > 0) {
    isolarTodayKwh = isolarDevRes.rows.reduce((s, d) => s + (d.yield_today_wh ?? 0) / 1000, 0);
  }

  // 3. Huawei FusionSolar stations & inverters
  let fusionStationIdx = 1;
  let fusionPowerId = 910003001;
  let fusionEnergyId = 910013001;
  for (const st of fusionRes.rows) {
    const kw = st.active_power_kw ?? 0;
    const totKwh = st.total_power_kwh ?? 0;
    const dayKwh = st.day_power_kwh ?? 0;
    const monKwh = st.month_power_kwh ?? 0;
    fusionKw += kw;
    fusionTotalKwh += totKwh;
    fusionTodayKwh += dayKwh;
    fusionMonthKwh += monKwh;
    const ts = formatTimestamps(st.recorded_at);
    const tagToken = sanitizeTagToken(st.station_name || st.station_code || 'PLANT');

    powerUnitEntries.push({
      analog_id: fusionPowerId++,
      id_tag: `SP_FUSION_${tagToken}_${pSuffix}`,
      name: `FusionSolar - ${st.station_name}`,
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(kw, mega),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'fusionsolar',
    });

    energyUnitEntries.push({
      analog_id: fusionEnergyId++,
      id_tag: `SP_FUSION_${tagToken}_ENERGY_${eSuffix}`,
      name: `Energi Kumulatif - FusionSolar ${st.station_name}`,
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(totKwh, mega),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'energy_unit',
      isEnergy: true,
    });

    if (includeExtended) {
      const envBase = 910030000 + fusionStationIdx * 10;
      if (st.reduction_total_co2 !== null) {
        extendedEntries.push({
          analog_id: envBase + 1,
          id_tag: `SP_FUSION_${tagToken}_CO2_TON`,
          name: `FusionSolar - ${st.station_name} (CO2 Terhindarkan)`,
          satuan: 'ton',
          value_type: 1,
          value: roundVal(st.reduction_total_co2, 2),
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: 'fusionsolar',
          isExtended: true,
        });
      }
      if (st.reduction_total_coal !== null) {
        extendedEntries.push({
          analog_id: envBase + 2,
          id_tag: `SP_FUSION_${tagToken}_COAL_TON`,
          name: `FusionSolar - ${st.station_name} (Penghematan Batubara)`,
          satuan: 'ton',
          value_type: 1,
          value: roundVal(st.reduction_total_coal, 2),
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: 'fusionsolar',
          isExtended: true,
        });
      }
      if (st.reduction_total_tree !== null) {
        extendedEntries.push({
          analog_id: envBase + 3,
          id_tag: `SP_FUSION_${tagToken}_TREES`,
          name: `FusionSolar - ${st.station_name} (Setara Pohon Tertanam)`,
          satuan: 'trees',
          value_type: 1,
          value: roundVal(st.reduction_total_tree, 0),
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: 'fusionsolar',
          isExtended: true,
        });
      }
    }
    fusionStationIdx++;
  }

  // 3b. Huawei FusionSolar Inverter Devices (ALL electrical & PV string parameters)
  if (includeExtended) {
    let fInvIdx = 1;
    for (const dev of fusionDevRes.rows) {
      const ts = formatTimestamps(dev.recorded_at);
      const token = sanitizeTagToken(dev.dev_name || dev.esn_code || `INV${fInvIdx}`);
      const tagBase = `SP_FUSION_${token}`;
      const baseExt = 910030000 + fInvIdx * 100;

      const fParams: Array<{
        off: number;
        sfx: string;
        label: string;
        unit: DcUnit;
        val: number;
        isEnergy?: boolean;
      }> = [
        { off: 1, sfx: pSuffix, label: 'Daya Aktif AC', unit: pUnit, val: scaleValue(dev.active_power_kw, mega) },
        { off: 2, sfx: `DC_${pSuffix}`, label: 'Daya DC MPPT', unit: pUnit, val: scaleValue(dev.mppt_power_kw, mega) },
        { off: 3, sfx: 'REACTIVE_KVAR', label: 'Daya Reaktif', unit: 'kVAr', val: roundVal(dev.reactive_power_kvar, 4) },
        { off: 4, sfx: 'PF', label: 'Power Factor', unit: 'PF', val: roundVal(dev.power_factor, 4) },
        { off: 5, sfx: 'EFFICIENCY_PCT', label: 'Efisiensi', unit: '%', val: roundVal(dev.efficiency_pct, 2) },
        {
          off: 6,
          sfx: `ENERGY_TODAY_${eSuffix}`,
          label: 'Energi Hari Ini',
          unit: eUnit,
          val: scaleValue(dev.day_cap_kwh, mega),
          isEnergy: true,
        },
        {
          off: 7,
          sfx: `ENERGY_TOTAL_${eSuffix}`,
          label: 'Energi Kumulatif',
          unit: eUnit,
          val: scaleValue(dev.total_cap_kwh, mega),
          isEnergy: true,
        },
        { off: 8, sfx: 'V_A', label: 'Tegangan Fasa A', unit: 'V', val: roundVal(dev.v_a, 2) },
        { off: 9, sfx: 'V_B', label: 'Tegangan Fasa B', unit: 'V', val: roundVal(dev.v_b, 2) },
        { off: 10, sfx: 'V_C', label: 'Tegangan Fasa C', unit: 'V', val: roundVal(dev.v_c, 2) },
        { off: 11, sfx: 'V_AB', label: 'Tegangan Line AB', unit: 'V', val: roundVal(dev.v_ab, 2) },
        { off: 12, sfx: 'V_BC', label: 'Tegangan Line BC', unit: 'V', val: roundVal(dev.v_bc, 2) },
        { off: 13, sfx: 'V_CA', label: 'Tegangan Line CA', unit: 'V', val: roundVal(dev.v_ca, 2) },
        { off: 14, sfx: 'I_A', label: 'Arus Fasa A', unit: 'A', val: roundVal(dev.i_a, 3) },
        { off: 15, sfx: 'I_B', label: 'Arus Fasa B', unit: 'A', val: roundVal(dev.i_b, 3) },
        { off: 16, sfx: 'I_C', label: 'Arus Fasa C', unit: 'A', val: roundVal(dev.i_c, 3) },
        { off: 17, sfx: 'FREQ_HZ', label: 'Frekuensi Grid', unit: 'Hz', val: roundVal(dev.freq_hz, 3) },
        { off: 18, sfx: 'TEMP_C', label: 'Suhu Internal', unit: '°C', val: roundVal(dev.temperature_c, 2) },
        { off: 19, sfx: 'STATUS', label: 'Status Inverter Huawei', unit: 'status', val: roundVal(dev.inverter_state, 0) },
      ];

      for (const fp of fParams) {
        extendedEntries.push({
          analog_id: baseExt + fp.off,
          id_tag: `${tagBase}_${fp.sfx}`,
          name: `FusionSolar - ${dev.dev_name} (${fp.label})`,
          satuan: fp.unit,
          value_type: 1,
          value: fp.val,
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: 'fusionsolar',
          isExtended: true,
          isInverter: true,
          isEnergy: fp.isEnergy,
        });
      }

      // Active Huawei PV strings (PV1..PV12) that carry non-zero voltage/current
      const pvMap = dev.pv_strings ?? {};
      for (let i = 1; i <= 12; i++) {
        const uVal = pvMap[`pv${i}_u`];
        const iVal = pvMap[`pv${i}_i`];
        const hasSignal =
          (uVal !== undefined && uVal !== null && uVal > 0) ||
          (iVal !== undefined && iVal !== null && iVal > 0);
        if (!hasSignal) continue;
        extendedEntries.push({
          analog_id: baseExt + 20 + (i - 1) * 2 + 1,
          id_tag: `${tagBase}_PV${i}_V`,
          name: `FusionSolar - ${dev.dev_name} (Tegangan String PV${i})`,
          satuan: 'V',
          value_type: 1,
          value: roundVal(uVal, 2),
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: 'fusionsolar',
          isExtended: true,
          isInverter: true,
        });
        extendedEntries.push({
          analog_id: baseExt + 20 + (i - 1) * 2 + 2,
          id_tag: `${tagBase}_PV${i}_A`,
          name: `FusionSolar - ${dev.dev_name} (Arus String PV${i})`,
          satuan: 'A',
          value_type: 1,
          value: roundVal(iVal, 3),
          timestamp: ts.timestamp,
          local_time: ts.local_time,
          category: 'fusionsolar',
          isExtended: true,
          isInverter: true,
        });
      }
      fInvIdx++;
    }
  }

  // 4. Aggregated Realtime Power Summaries (910000001..910000005)
  const totalSolarKw = pltsLokalKw + isolarKw + fusionKw;
  const powerSummaryEntries: InternalAnalogEntry[] = [
    {
      analog_id: 910000001,
      id_tag: `SP_PLTS_TOTAL_${pSuffix}`,
      name: 'Total Produksi PLTS Gabungan (Real-Time)',
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(totalSolarKw, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
    {
      analog_id: 910000002,
      id_tag: `SP_PLTS_LOKAL_TOTAL_${pSuffix}`,
      name: 'Total Produksi PLTS Lokal 5 Gedung (Real-Time)',
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(pltsLokalKw, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
    {
      analog_id: 910000003,
      id_tag: `SP_ISOLAR_TOTAL_${pSuffix}`,
      name: 'Total Produksi Sungrow iSolarCloud (Real-Time)',
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(isolarKw, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
    {
      analog_id: 910000004,
      id_tag: `SP_FUSION_TOTAL_${pSuffix}`,
      name: 'Total Produksi Huawei FusionSolar (Real-Time)',
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(fusionKw, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
    {
      analog_id: 910000005,
      id_tag: `SP_GRID_TOTAL_${pSuffix}`,
      name: 'Total Beban Grid Eksisting U1 + U2 (Real-Time)',
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(gridKw, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
  ];

  // 5. Aggregated Cumulative & Daily Energy Summaries (910000011..910000019)
  const totalSolarEnergyKwh = pltsLokalKwh + isolarTotalKwh + fusionTotalKwh;
  const totalCloudTodayKwh = isolarTodayKwh + fusionTodayKwh;

  const energySummaryEntries: InternalAnalogEntry[] = [
    {
      analog_id: 910000011,
      id_tag: `SP_PLTS_ENERGY_TOTAL_${eSuffix}`,
      name: 'Total Energi Kumulatif PLTS Gabungan (Historis)',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(totalSolarEnergyKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
    {
      analog_id: 910000012,
      id_tag: `SP_PLTS_ENERGY_TODAY_${eSuffix}`,
      name: 'Total Energi PLTS Hari Ini (iSolarCloud + FusionSolar)',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(totalCloudTodayKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
    {
      analog_id: 910000013,
      id_tag: `SP_PLTS_LOKAL_ENERGY_${eSuffix}`,
      name: 'Total Energi Kumulatif PLTS Lokal (5 Gedung)',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(pltsLokalKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
    {
      analog_id: 910000014,
      id_tag: `SP_ISOLAR_ENERGY_TOTAL_${eSuffix}`,
      name: 'Total Energi Kumulatif Sungrow iSolarCloud',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(isolarTotalKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
    {
      analog_id: 910000015,
      id_tag: `SP_ISOLAR_ENERGY_TODAY_${eSuffix}`,
      name: 'Energi Hari Ini Sungrow iSolarCloud',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(isolarTodayKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
    {
      analog_id: 910000016,
      id_tag: `SP_FUSION_ENERGY_TOTAL_${eSuffix}`,
      name: 'Total Energi Kumulatif Huawei FusionSolar',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(fusionTotalKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
    {
      analog_id: 910000017,
      id_tag: `SP_FUSION_ENERGY_TODAY_${eSuffix}`,
      name: 'Energi Hari Ini Huawei FusionSolar',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(fusionTodayKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
    {
      analog_id: 910000018,
      id_tag: `SP_FUSION_ENERGY_MONTH_${eSuffix}`,
      name: 'Energi Bulan Ini Huawei FusionSolar',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(fusionMonthKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
    {
      analog_id: 910000019,
      id_tag: `SP_GRID_ENERGY_TOTAL_${eSuffix}`,
      name: 'Total Energi Kumulatif Grid Eksisting (U1 + U2)',
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(gridKwh, mega),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'energy_summary',
    },
  ];

  return [
    ...powerSummaryEntries,
    ...energySummaryEntries,
    ...powerUnitEntries,
    ...energyUnitEntries,
    ...extendedEntries,
  ];
}

function stripCategory(list: InternalAnalogEntry[]): DcAnalogRecord[] {
  return list.map(({ category: _c, isExtended: _e, isInverter: _i, isEnergy: _en, ...rest }) => rest);
}

function toSummaryWithBreakdown(
  all: InternalAnalogEntry[],
  children: InternalAnalogEntry[]
): Record<string, string | number | DcKeyedTagValue> {
  const total = all.find((r) => r.analog_id === 910000001) ?? all[0];
  const nowTs = formatTimestamps();
  const out: Record<string, string | number | DcKeyedTagValue> = {
    analog_id: total.analog_id,
    id_tag: total.id_tag,
    name: total.name,
    satuan: total.satuan,
    value_type: total.value_type,
    value: total.value,
    timestamp: nowTs.timestamp,
    local_time: nowTs.local_time,
  };
  for (const item of children) {
    if (item.analog_id === total.analog_id) continue;
    out[item.id_tag] = {
      analog_id: item.analog_id,
      id_tag: item.id_tag,
      name: item.name,
      satuan: item.satuan,
      value_type: item.value_type,
      value: item.value,
    };
  }
  return out;
}

function getCoreSummaryUnits(all: InternalAnalogEntry[]): InternalAnalogEntry[] {
  // Exact 7 local meters (PLTS 5 gedung + Grid U1/U2) + 4 Sungrow iSolarCloud inverters (power only)
  return all.filter(
    (r) =>
      !r.isExtended &&
      !r.isEnergy &&
      (r.category === 'plts_lokal' || r.category === 'grid' || r.category === 'isolarcloud')
  );
}

function toKeyedObjectResponse(entries: InternalAnalogEntry[]): DcSummaryObjectResponse {
  const nowTs = formatTimestamps();
  const out: DcSummaryObjectResponse = {
    timestamp: nowTs.timestamp,
    local_time: nowTs.local_time,
  };
  for (const item of entries) {
    out[item.id_tag] = {
      analog_id: item.analog_id,
      id_tag: item.id_tag,
      name: item.name,
      satuan: item.satuan,
      value_type: item.value_type,
      value: item.value,
    };
  }
  return out;
}

function filterInternalEntries(
  all: InternalAnalogEntry[],
  query: { only?: string; id_tag?: string; analog_id?: string }
): { single: InternalAnalogEntry | null; list: InternalAnalogEntry[] } {
  if (query.id_tag) {
    const target = query.id_tag.trim().toUpperCase();
    const found = all.find((r) => r.id_tag.toUpperCase() === target) ?? null;
    return { single: found, list: found ? [found] : [] };
  }
  if (query.analog_id) {
    const targetId = Number(query.analog_id);
    const found = all.find((r) => r.analog_id === targetId) ?? null;
    return { single: found, list: found ? [found] : [] };
  }

  const mode = (query.only ?? 'all').toLowerCase();
  const filtered = all.filter((r) => {
    if (mode === 'summary' || mode === 'totals') {
      return r.category === 'summary' || r.category === 'energy_summary';
    }
    if (mode === 'power_summary') return r.category === 'summary';
    if (mode === 'energy') {
      return r.category === 'energy_summary' || r.category === 'energy_unit' || Boolean(r.isEnergy);
    }
    if (mode === 'energy_summary') return r.category === 'energy_summary';
    if (mode === 'inverters' || mode === 'inverter') return Boolean(r.isInverter);
    if (mode === 'meters' || mode === 'local') {
      return r.category === 'plts_lokal' || r.category === 'grid';
    }
    if (mode === 'units') return r.category !== 'summary' && r.category !== 'energy_summary';
    if (mode === 'solar' || mode === 'plts') {
      return (
        r.analog_id === 910000001 ||
        r.analog_id === 910000011 ||
        r.analog_id === 910000012 ||
        r.category === 'plts_lokal' ||
        r.category === 'isolarcloud' ||
        r.category === 'fusionsolar' ||
        Boolean(r.isInverter)
      );
    }
    if (mode === 'grid') {
      return r.analog_id === 910000005 || r.analog_id === 910000019 || r.category === 'grid';
    }
    if (mode === 'isolar' || mode === 'isolarcloud') {
      return (
        r.analog_id === 910000003 ||
        r.analog_id === 910000014 ||
        r.analog_id === 910000015 ||
        r.category === 'isolarcloud' ||
        (r.category === 'energy_unit' && r.id_tag.startsWith('SP_ISOLAR_'))
      );
    }
    if (mode === 'fusion' || mode === 'fusionsolar') {
      return (
        r.analog_id === 910000004 ||
        r.analog_id === 910000016 ||
        r.analog_id === 910000017 ||
        r.analog_id === 910000018 ||
        r.category === 'fusionsolar' ||
        (r.category === 'energy_unit' && r.id_tag.startsWith('SP_FUSION_'))
      );
    }
    return true;
  });

  return { single: null, list: filtered };
}

function applyQueryFilters(
  all: InternalAnalogEntry[],
  query: { only?: string; id_tag?: string; analog_id?: string }
): DcAnalogRecord | DcAnalogRecord[] | null {
  const { single, list } = filterInternalEntries(all, query);
  if (query.id_tag || query.analog_id) {
    return single ? stripCategory([single])[0] : null;
  }
  return stripCategory(list);
}

// -----------------------------------------------------------------------------
// HISTORICAL TIME-SERIES QUERY BUILDER (Exact 8-field analog_id format)
// -----------------------------------------------------------------------------

async function buildDcHistoryRecords(params: {
  analogId?: number;
  idTag?: string;
  startDate: string;
  endDate: string;
  mega: boolean;
  interval: 'raw' | 'hour';
  limit: number;
}): Promise<DcAnalogRecord[]> {
  const { startDate, endDate, mega, interval, limit } = params;
  const pUnit: 'kW' | 'MW' = mega ? 'MW' : 'kW';
  const eUnit: 'kWh' | 'MWh' = mega ? 'MWh' : 'kWh';
  const pSuffix = mega ? 'MW' : 'KW';
  const eSuffix = mega ? 'MWH' : 'KWH';

  const startTs = `${startDate}T00:00:00+07:00`;
  const endTs = `${endDate}T23:59:59+07:00`;

  // Resolve target analog_id from either analog_id or id_tag
  let resolvedId = params.analogId;
  if (!resolvedId && params.idTag) {
    const all = await buildDcAnalogRecords(mega);
    const hit = all.find((r) => r.id_tag.toUpperCase() === params.idTag!.trim().toUpperCase());
    if (hit) resolvedId = hit.analog_id;
  }
  if (!resolvedId) {
    resolvedId = 910000001; // default Total PLTS Gabungan
  }

  // Case A: Local 7 meters (Power 910001001..910001007 or Energy 910011001..910011007)
  const localMatch = (Object.entries(LOCAL_METER_ANALOG) as Array<
    [MeterCode, { powerId: number; energyId: number; tagBase: string }]
  >).find(([, v]) => v.powerId === resolvedId || v.energyId === resolvedId);

  if (localMatch) {
    const [meterCode, meta] = localMatch;
    const isEnergy = resolvedId === meta.energyId;
    const isAdmin = meterCode === 'ADMIN';
    const expr = isEnergy
      ? 'COALESCE(kwh, e_del)'
      : isAdmin
        ? 'CASE WHEN pwr > 50 THEN pwr / 1000.0 ELSE pwr END'
        : 'pwr';

    const sql =
      interval === 'hour'
        ? `SELECT date_trunc('hour', recorded_at) AS ts,
                  ${isEnergy ? `MAX(${expr})` : `AVG(${expr})`} AS val
           FROM meter_readings
           WHERE meter_code = $1 AND recorded_at >= $2::timestamptz AND recorded_at <= $3::timestamptz
             AND ${expr} IS NOT NULL
           GROUP BY 1
           ORDER BY 1 ASC
           LIMIT $4`
        : `SELECT recorded_at AS ts, ${expr} AS val
           FROM meter_readings
           WHERE meter_code = $1 AND recorded_at >= $2::timestamptz AND recorded_at <= $3::timestamptz
             AND ${expr} IS NOT NULL
           ORDER BY recorded_at ASC
           LIMIT $4`;

    const res = await pool.query<{ ts: string; val: number }>(sql, [meterCode, startTs, endTs, limit]);
    const idTag = isEnergy ? `${meta.tagBase}_ENERGY_${eSuffix}` : `${meta.tagBase}_${pSuffix}`;
    const name = isEnergy
      ? `Energi Kumulatif - Meter ${meterCode}`
      : `Daya Aktif - Meter ${meterCode}`;

    return res.rows.map((r) => {
      const t = formatTimestamps(r.ts);
      return {
        analog_id: resolvedId!,
        id_tag: idTag,
        name,
        satuan: isEnergy ? eUnit : pUnit,
        value_type: 1,
        value: scaleValue(Number(r.val), mega),
        timestamp: t.timestamp,
        local_time: t.local_time,
      };
    });
  }

  // Case B: Sungrow iSolarCloud plant totals (910000003 power, 910000014 total energy, 910000015 today energy)
  if (resolvedId === 910000003 || resolvedId === 910000014 || resolvedId === 910000015) {
    const isTotalE = resolvedId === 910000014;
    const isTodayE = resolvedId === 910000015;
    const isEnergy = isTotalE || isTodayE;
    const col = isTotalE ? 'yield_total_wh / 1000.0' : isTodayE ? 'yield_today_wh / 1000.0' : 'power_w / 1000.0';

    const sql =
      interval === 'hour'
        ? `SELECT date_trunc('hour', recorded_at) AS ts,
                  ${isEnergy ? `MAX(${col})` : `AVG(${col})`} AS val
           FROM isolar_plant_readings
           WHERE recorded_at >= $1::timestamptz AND recorded_at <= $2::timestamptz
             AND ${col} IS NOT NULL
           GROUP BY 1
           ORDER BY 1 ASC
           LIMIT $3`
        : `SELECT recorded_at AS ts, ${col} AS val
           FROM isolar_plant_readings
           WHERE recorded_at >= $1::timestamptz AND recorded_at <= $2::timestamptz
             AND ${col} IS NOT NULL
           ORDER BY recorded_at ASC
           LIMIT $3`;

    const res = await pool
      .query<{ ts: string; val: number }>(sql, [startTs, endTs, limit])
      .catch(() => ({ rows: [] }));

    const tagMap: Record<number, { tag: string; name: string }> = {
      910000003: { tag: `SP_ISOLAR_TOTAL_${pSuffix}`, name: 'Total Produksi Sungrow iSolarCloud' },
      910000014: { tag: `SP_ISOLAR_ENERGY_TOTAL_${eSuffix}`, name: 'Total Energi Kumulatif Sungrow iSolarCloud' },
      910000015: { tag: `SP_ISOLAR_ENERGY_TODAY_${eSuffix}`, name: 'Energi Hari Ini Sungrow iSolarCloud' },
    };
    const meta = tagMap[resolvedId];
    return res.rows.map((r) => {
      const t = formatTimestamps(r.ts);
      return {
        analog_id: resolvedId!,
        id_tag: meta.tag,
        name: meta.name,
        satuan: isEnergy ? eUnit : pUnit,
        value_type: 1,
        value: scaleValue(Number(r.val), mega),
        timestamp: t.timestamp,
        local_time: t.local_time,
      };
    });
  }

  // Case C: Sungrow iSolarCloud individual inverters (910002001..910002004 power, 910012001..910012004 energy)
  const isolarInvMeta = ISOLAR_META_BY_MATCH.find(
    (m) => m.powerId === resolvedId || m.energyId === resolvedId
  );
  if (isolarInvMeta) {
    const isEnergy = resolvedId === isolarInvMeta.energyId;
    const col = isEnergy ? 'r.yield_total_wh / 1000.0' : 'r.active_power_w / 1000.0';
    const sql =
      interval === 'hour'
        ? `SELECT date_trunc('hour', r.recorded_at) AS ts,
                  ${isEnergy ? `MAX(${col})` : `AVG(${col})`} AS val,
                  MAX(d.device_name) AS dev_name
           FROM isolar_device_readings r
           JOIN isolar_devices d ON d.ps_key = r.ps_key
           WHERE LOWER(d.device_name) LIKE $1
             AND r.recorded_at >= $2::timestamptz AND r.recorded_at <= $3::timestamptz
             AND ${col} IS NOT NULL
           GROUP BY 1
           ORDER BY 1 ASC
           LIMIT $4`
        : `SELECT r.recorded_at AS ts, ${col} AS val, d.device_name AS dev_name
           FROM isolar_device_readings r
           JOIN isolar_devices d ON d.ps_key = r.ps_key
           WHERE LOWER(d.device_name) LIKE $1
             AND r.recorded_at >= $2::timestamptz AND r.recorded_at <= $3::timestamptz
             AND ${col} IS NOT NULL
           ORDER BY r.recorded_at ASC
           LIMIT $4`;

    const res = await pool
      .query<{ ts: string; val: number; dev_name: string }>(sql, [
        `%${isolarInvMeta.match}%`,
        startTs,
        endTs,
        limit,
      ])
      .catch(() => ({ rows: [] }));

    const idTag = isEnergy
      ? `${isolarInvMeta.tagBase}_ENERGY_${eSuffix}`
      : `${isolarInvMeta.tagBase}_${pSuffix}`;

    return res.rows.map((r) => {
      const t = formatTimestamps(r.ts);
      return {
        analog_id: resolvedId!,
        id_tag: idTag,
        name: isEnergy ? `Energi Kumulatif - iSolarCloud ${r.dev_name}` : `iSolarCloud - ${r.dev_name}`,
        satuan: isEnergy ? eUnit : pUnit,
        value_type: 1,
        value: scaleValue(Number(r.val), mega),
        timestamp: t.timestamp,
        local_time: t.local_time,
      };
    });
  }

  // Case D: Huawei FusionSolar (910000004 / 910003001 power, 910000016 / 910013001 total, 910000017 today, 910000018 month)
  if (
    resolvedId === 910000004 ||
    resolvedId === 910003001 ||
    resolvedId === 910000016 ||
    resolvedId === 910013001 ||
    resolvedId === 910000017 ||
    resolvedId === 910000018
  ) {
    const isTotalE = resolvedId === 910000016 || resolvedId === 910013001;
    const isTodayE = resolvedId === 910000017;
    const isMonthE = resolvedId === 910000018;
    const isEnergy = isTotalE || isTodayE || isMonthE;
    const col = isTotalE
      ? 'total_power_kwh'
      : isTodayE
        ? 'day_power_kwh'
        : isMonthE
          ? 'month_power_kwh'
          : 'active_power_kw';

    const sql =
      interval === 'hour'
        ? `SELECT date_trunc('hour', recorded_at) AS ts,
                  ${isEnergy ? `MAX(${col})` : `AVG(${col})`} AS val
           FROM fusionsolar_station_readings
           WHERE recorded_at >= $1::timestamptz AND recorded_at <= $2::timestamptz
             AND ${col} IS NOT NULL
           GROUP BY 1
           ORDER BY 1 ASC
           LIMIT $3`
        : `SELECT recorded_at AS ts, ${col} AS val
           FROM fusionsolar_station_readings
           WHERE recorded_at >= $1::timestamptz AND recorded_at <= $2::timestamptz
             AND ${col} IS NOT NULL
           ORDER BY recorded_at ASC
           LIMIT $3`;

    const res = await pool
      .query<{ ts: string; val: number }>(sql, [startTs, endTs, limit])
      .catch(() => ({ rows: [] }));

    const idTag = isTotalE
      ? `SP_FUSION_ENERGY_TOTAL_${eSuffix}`
      : isTodayE
        ? `SP_FUSION_ENERGY_TODAY_${eSuffix}`
        : isMonthE
          ? `SP_FUSION_ENERGY_MONTH_${eSuffix}`
          : `SP_FUSION_TOTAL_${pSuffix}`;

    return res.rows.map((r) => {
      const t = formatTimestamps(r.ts);
      return {
        analog_id: resolvedId!,
        id_tag: idTag,
        name: 'Huawei FusionSolar - pltgucilegon',
        satuan: isEnergy ? eUnit : pUnit,
        value_type: 1,
        value: scaleValue(Number(r.val), mega),
        timestamp: t.timestamp,
        local_time: t.local_time,
      };
    });
  }

  // Case E: Aggregated Combined PLTS Total (910000001 power or 910000011 cumulative energy) or PLTS Lokal Total (910000002 / 910000013) or Grid Total (910000005 / 910000019)
  const isCombinedEnergy = resolvedId === 910000011 || resolvedId === 910000013 || resolvedId === 910000019;
  const isGridOnly = resolvedId === 910000005 || resolvedId === 910000019;
  const isLocalOnly = resolvedId === 910000002 || resolvedId === 910000013;

  const meterFilter = isGridOnly
    ? `meter_code IN ('U1', 'U2')`
    : `meter_code IN ('ADMIN', 'DAMKAR', 'ENGINEERING', 'KOMPOS', 'WORKSHOP')`;

  const valExpr = isCombinedEnergy
    ? `MAX(COALESCE(kwh, e_del))`
    : `AVG(CASE WHEN meter_code = 'ADMIN' AND pwr > 50 THEN pwr / 1000.0 ELSE pwr END)`;

  const localHourly = await pool.query<{ ts: string; val: number }>(
    `SELECT ts, SUM(m_val) AS val
     FROM (
       SELECT date_trunc('hour', recorded_at) AS ts, meter_code, ${valExpr} AS m_val
       FROM meter_readings
       WHERE ${meterFilter}
         AND recorded_at >= $1::timestamptz AND recorded_at <= $2::timestamptz
       GROUP BY 1, 2
     ) sub
     GROUP BY ts
     ORDER BY ts ASC
     LIMIT $3`,
    [startTs, endTs, limit]
  );

  const merged = new Map<string, number>();
  for (const r of localHourly.rows) {
    const key = new Date(r.ts).toISOString();
    merged.set(key, (merged.get(key) ?? 0) + Number(r.val ?? 0));
  }

  if (!isGridOnly && !isLocalOnly) {
    const [isolarHourly, fusionHourly] = await Promise.all([
      pool
        .query<{ ts: string; val: number }>(
          `SELECT date_trunc('hour', recorded_at) AS ts,
                  ${isCombinedEnergy ? 'MAX(yield_total_wh / 1000.0)' : 'AVG(power_w / 1000.0)'} AS val
           FROM isolar_plant_readings
           WHERE recorded_at >= $1::timestamptz AND recorded_at <= $2::timestamptz
           GROUP BY 1
           ORDER BY 1 ASC
           LIMIT $3`,
          [startTs, endTs, limit]
        )
        .catch(() => ({ rows: [] })),
      pool
        .query<{ ts: string; val: number }>(
          `SELECT date_trunc('hour', recorded_at) AS ts,
                  ${isCombinedEnergy ? 'MAX(total_power_kwh)' : 'AVG(active_power_kw)'} AS val
           FROM fusionsolar_station_readings
           WHERE recorded_at >= $1::timestamptz AND recorded_at <= $2::timestamptz
           GROUP BY 1
           ORDER BY 1 ASC
           LIMIT $3`,
          [startTs, endTs, limit]
        )
        .catch(() => ({ rows: [] })),
    ]);

    for (const r of [...isolarHourly.rows, ...fusionHourly.rows]) {
      const key = new Date(r.ts).toISOString();
      merged.set(key, (merged.get(key) ?? 0) + Number(r.val ?? 0));
    }
  }

  const labelMap: Record<number, { tag: string; name: string }> = {
    910000001: { tag: `SP_PLTS_TOTAL_${pSuffix}`, name: 'Total Produksi PLTS Gabungan' },
    910000002: { tag: `SP_PLTS_LOKAL_TOTAL_${pSuffix}`, name: 'Total Produksi PLTS Lokal (5 Gedung)' },
    910000005: { tag: `SP_GRID_TOTAL_${pSuffix}`, name: 'Total Beban Grid Eksisting (U1 + U2)' },
    910000011: { tag: `SP_PLTS_ENERGY_TOTAL_${eSuffix}`, name: 'Total Energi Kumulatif PLTS Gabungan' },
    910000013: { tag: `SP_PLTS_LOKAL_ENERGY_${eSuffix}`, name: 'Total Energi Kumulatif PLTS Lokal (5 Gedung)' },
    910000019: { tag: `SP_GRID_ENERGY_TOTAL_${eSuffix}`, name: 'Total Energi Kumulatif Grid Eksisting (U1 + U2)' },
  };
  const info = labelMap[resolvedId] ?? {
    tag: `SP_PLTS_TOTAL_${pSuffix}`,
    name: 'Total Produksi PLTS Gabungan',
  };

  return [...merged.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, limit)
    .map(([iso, val]) => {
      const t = formatTimestamps(iso);
      return {
        analog_id: resolvedId!,
        id_tag: info.tag,
        name: info.name,
        satuan: isCombinedEnergy ? eUnit : pUnit,
        value_type: 1,
        value: scaleValue(val, mega),
        timestamp: t.timestamp,
        local_time: t.local_time,
      };
    });
}

export async function datacenterApiRoutes(app: FastifyInstance): Promise<void> {
  // ---------------------------------------------------------------------------
  // EXTERNAL DATA CENTER READ-ONLY API (Protected by API Key)
  // Exact 8-field Data Center schema:
  // { analog_id, id_tag, name, satuan, value_type, value, timestamp, local_time }
  // ---------------------------------------------------------------------------

  app.get<{
    Querystring: {
      only?: string;
      unit?: string;
      id_tag?: string;
      analog_id?: string;
      format?: string;
    };
  }>('/api/v1/dc/production', async (request, reply) => {
    const ok = await verifyDcApiKey(request, reply);
    if (!ok) return;

    const mega = parseMegaUnit(request.query.unit);
    const wantObject = (request.query.format ?? '').toLowerCase() === 'object';
    const all = await buildDcAnalogRecords(mega, true);

    if (wantObject) {
      const { list } = filterInternalEntries(all, request.query);
      if ((request.query.id_tag || request.query.analog_id) && list.length === 0) {
        return reply.code(404).send({ error: 'Tag / analog_id tidak ditemukan' });
      }
      return toKeyedObjectResponse(list);
    }

    const result = applyQueryFilters(all, request.query);
    if (result === null) {
      return reply.code(404).send({ error: 'Tag / analog_id tidak ditemukan' });
    }
    return result;
  });

  // Primary Data Center Feed:
  // Root object has exact 8 fields of the Total (analog_id, id_tag, name, satuan, value_type, value, timestamp, local_time)
  // followed by keyed objects for the 7 local meters + 4 Sungrow iSolarCloud inverters.
  // Supports ?only=core(default)|all|inverters|totals|isolar|fusion|meters|solar|grid|energy & ?unit=kW|MW
  app.get<{
    Querystring: {
      only?: string;
      unit?: string;
      id_tag?: string;
      analog_id?: string;
    };
  }>('/api/v1/dc/summary', async (request, reply) => {
    const ok = await verifyDcApiKey(request, reply);
    if (!ok) return;

    const mega = parseMegaUnit(request.query.unit);
    const all = await buildDcAnalogRecords(mega, true);
    const mode = (request.query.only ?? '').trim().toLowerCase();

    if (!request.query.id_tag && !request.query.analog_id && (!mode || mode === 'core' || mode === 'default')) {
      return toSummaryWithBreakdown(all, getCoreSummaryUnits(all));
    }

    const { list } = filterInternalEntries(all, request.query);
    if ((request.query.id_tag || request.query.analog_id) && list.length === 0) {
      return reply.code(404).send({ error: 'Tag / analog_id tidak ditemukan' });
    }
    return toSummaryWithBreakdown(all, list);
  });

  // Single-record shortcut: Total Cumulative Historical Energy PLTS Gabungan (910000011)
  app.get<{ Querystring: { unit?: string } }>('/api/v1/dc/energy-summary', async (request, reply) => {
    const ok = await verifyDcApiKey(request, reply);
    if (!ok) return;

    const mega = parseMegaUnit(request.query.unit);
    const all = await buildDcAnalogRecords(mega);
    const hit = all.find((r) => r.analog_id === 910000011) ?? all[0];
    return stripCategory([hit])[0];
  });

  // Historical Time-Series Endpoint by analog_id / id_tag & date range
  app.get<{
    Querystring: {
      analog_id?: string;
      id_tag?: string;
      start?: string;
      end?: string;
      unit?: string;
      interval?: string;
      limit?: string;
    };
  }>('/api/v1/dc/history', async (request, reply) => {
    const ok = await verifyDcApiKey(request, reply);
    if (!ok) return;

    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.start || today;
    const endDate = request.query.end || today;
    const mega = parseMegaUnit(request.query.unit);
    const interval = (request.query.interval ?? 'raw').toLowerCase() === 'hour' ? 'hour' : 'raw';
    const limit = Math.min(Math.max(Number(request.query.limit ?? 5000), 1), config.historyMaxRows);
    const analogId = request.query.analog_id ? Number(request.query.analog_id) : undefined;

    return buildDcHistoryRecords({
      analogId: analogId && Number.isFinite(analogId) ? analogId : undefined,
      idTag: request.query.id_tag,
      startDate,
      endDate,
      mega,
      interval,
      limit,
    });
  });

  // ---------------------------------------------------------------------------
  // ADMIN API KEY MANAGEMENT & PREVIEW (Protected by Admin Login Session)
  // ---------------------------------------------------------------------------

  app.get('/api/dc-admin/keys', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const res = await pool.query<{
      id: number;
      name: string;
      key_prefix: string;
      key_encrypted: string | null;
      is_active: boolean;
      request_count: string;
      last_used_at: string | null;
      created_by: string;
      created_at: string;
    }>(
      `SELECT id, name, key_prefix, key_encrypted, is_active, request_count::text, last_used_at, created_by, created_at
       FROM dc_api_keys
       ORDER BY created_at DESC`
    );

    return {
      requireApiKey: cachedRequireApiKey,
      envKeysConfigured: config.dcApiKeys.length,
      keys: res.rows.map((r) => ({
        id: r.id,
        name: r.name,
        keyPrefix: r.key_prefix,
        apiKey: decryptApiKey(r.key_encrypted),
        isActive: r.is_active,
        requestCount: Number(r.request_count),
        lastUsedAt: r.last_used_at,
        createdBy: r.created_by,
        createdAt: r.created_at,
      })),
    };
  });

  app.put<{ Body: { requireApiKey?: boolean } }>(
    '/api/dc-admin/settings',
    async (request, reply) => {
      const admin = await requireAdmin(request, reply);
      if (!admin) return;

      const nextVal = Boolean(request.body?.requireApiKey);
      await pool.query(
        `UPDATE dc_api_settings SET require_api_key = $1, updated_at = NOW() WHERE id = 1`,
        [nextVal]
      );
      cachedRequireApiKey = nextVal;
      return { ok: true, requireApiKey: cachedRequireApiKey };
    }
  );

  app.post<{ Body: { name?: string } }>('/api/dc-admin/keys', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const name = (request.body?.name ?? '').trim();
    if (!name) {
      return reply.code(400).send({ error: 'Nama API Key wajib diisi (contoh: Data Center PLTGU)' });
    }

    const rawKey = `sp_dc_${crypto.randomBytes(24).toString('hex')}`;
    const keyPrefix = `${rawKey.slice(0, 12)}...${rawKey.slice(-4)}`;
    const keyHash = sha256Hex(rawKey);
    const keyEncrypted = encryptApiKey(rawKey);

    const res = await pool.query<{ id: number; created_at: string }>(
      `INSERT INTO dc_api_keys (name, key_prefix, key_hash, key_encrypted, created_by)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, created_at`,
      [name, keyPrefix, keyHash, keyEncrypted, admin.username]
    );

    return {
      ok: true,
      id: res.rows[0].id,
      name,
      keyPrefix,
      apiKey: rawKey,
      createdAt: res.rows[0].created_at,
    };
  });

  app.patch<{ Params: { id: string } }>(
    '/api/dc-admin/keys/:id/toggle',
    async (request, reply) => {
      const admin = await requireAdmin(request, reply);
      if (!admin) return;

      const id = Number(request.params.id);
      if (!Number.isInteger(id)) {
        return reply.code(400).send({ error: 'ID tidak valid' });
      }

      const res = await pool.query<{ is_active: boolean }>(
        `UPDATE dc_api_keys SET is_active = NOT is_active WHERE id = $1 RETURNING is_active`,
        [id]
      );
      if (res.rowCount === 0) {
        return reply.code(404).send({ error: 'API Key tidak ditemukan' });
      }
      return { ok: true, isActive: res.rows[0].is_active };
    }
  );

  app.delete<{ Params: { id: string } }>('/api/dc-admin/keys/:id', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const id = Number(request.params.id);
    if (!Number.isInteger(id)) {
      return reply.code(400).send({ error: 'ID tidak valid' });
    }

    await pool.query(`DELETE FROM dc_api_keys WHERE id = $1`, [id]);
    return { ok: true };
  });

  app.get<{ Querystring: { only?: string; unit?: string; id_tag?: string; format?: string } }>(
    '/api/dc-admin/preview',
    async (request, reply) => {
      const admin = await requireAdmin(request, reply);
      if (!admin) return;

      const mega = parseMegaUnit(request.query.unit);
      const all = await buildDcAnalogRecords(mega, true);
      if ((request.query.format ?? 'object').toLowerCase() === 'array') {
        const result = applyQueryFilters(all, request.query);
        return result ?? [];
      }
      const mode = (request.query.only ?? '').trim().toLowerCase();
      if (!request.query.id_tag && (!mode || mode === 'core' || mode === 'default')) {
        return toSummaryWithBreakdown(all, getCoreSummaryUnits(all));
      }
      const { list } = filterInternalEntries(all, request.query);
      return toSummaryWithBreakdown(all, list);
    }
  );

  app.get<{
    Querystring: {
      analog_id?: string;
      start?: string;
      end?: string;
      unit?: string;
      interval?: string;
    };
  }>('/api/dc-admin/history-preview', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.start || today;
    const endDate = request.query.end || today;
    const mega = parseMegaUnit(request.query.unit);
    const interval = (request.query.interval ?? 'hour').toLowerCase() === 'raw' ? 'raw' : 'hour';
    const analogId = request.query.analog_id ? Number(request.query.analog_id) : 910000001;

    return buildDcHistoryRecords({
      analogId,
      startDate,
      endDate,
      mega,
      interval,
      limit: 100,
    });
  });
}
