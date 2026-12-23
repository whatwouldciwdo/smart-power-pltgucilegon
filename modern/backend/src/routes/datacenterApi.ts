import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireAdmin } from '../auth.js';
import { config, type MeterCode } from '../config.js';
import { pool } from '../db.js';
import { getAllLiveSnapshots, type MeterSnapshot } from '../telemetry.js';

export type DcUnit = 'kW' | 'MW' | 'kWh' | 'MWh';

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

interface InternalAnalogEntry extends DcAnalogRecord {
  category:
    | 'summary'
    | 'energy_summary'
    | 'plts_lokal'
    | 'grid'
    | 'isolarcloud'
    | 'fusionsolar'
    | 'energy_unit';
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
  { powerId: number; energyId: number; tagBase: string }
> = {
  ADMIN: { powerId: 910001001, energyId: 910011001, tagBase: 'SP_PLTS_ADMIN' },
  DAMKAR: { powerId: 910001002, energyId: 910011002, tagBase: 'SP_PLTS_DAMKAR' },
  ENGINEERING: { powerId: 910001003, energyId: 910011003, tagBase: 'SP_PLTS_ENG' },
  KOMPOS: { powerId: 910001004, energyId: 910011004, tagBase: 'SP_PLTS_KOMPOS' },
  WORKSHOP: { powerId: 910001005, energyId: 910011005, tagBase: 'SP_PLTS_WKSP' },
  U1: { powerId: 910001006, energyId: 910011006, tagBase: 'SP_GRID_U1' },
  U2: { powerId: 910001007, energyId: 910011007, tagBase: 'SP_GRID_U2' },
};

const ISOLAR_META_BY_MATCH: Array<{
  match: string;
  powerId: number;
  energyId: number;
  tagBase: string;
}> = [
  { match: 'admin', powerId: 910002001, energyId: 910012001, tagBase: 'SP_ISOLAR_ADMINNEW' },
  { match: 'wksp', powerId: 910002002, energyId: 910012002, tagBase: 'SP_ISOLAR_WKSP' },
  { match: 'h2', powerId: 910002003, energyId: 910012003, tagBase: 'SP_ISOLAR_H2' },
  { match: 'outfall', powerId: 910002004, energyId: 910012004, tagBase: 'SP_ISOLAR_OUTFALL' },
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

export async function buildDcAnalogRecords(mega = false): Promise<InternalAnalogEntry[]> {
  const pUnit: 'kW' | 'MW' = mega ? 'MW' : 'kW';
  const eUnit: 'kWh' | 'MWh' = mega ? 'MWh' : 'kWh';
  const pSuffix = mega ? 'MW' : 'KW';
  const eSuffix = mega ? 'MWH' : 'KWH';

  const nowTs = formatTimestamps();
  const liveMap = new Map(getAllLiveSnapshots().map((s) => [s.meter_code, s]));

  const [metersRes, isolarPlantRes, isolarDevRes, fusionRes] = await Promise.all([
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
        recorded_at: string | null;
        active_power_w: number | null;
        yield_today_wh: number | null;
        yield_total_wh: number | null;
      }>(
        `SELECT d.ps_key, d.device_name,
                COALESCE(l.dev_status, d.dev_status) AS dev_status,
                l.recorded_at, l.active_power_w, l.yield_today_wh, l.yield_total_wh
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
      }>(
        `SELECT s.station_code, s.station_name, l.recorded_at,
                l.active_power_kw, l.day_power_kwh, l.month_power_kwh, l.total_power_kwh
         FROM fusionsolar_stations s
         LEFT JOIN fusionsolar_latest_station l ON l.station_code = s.station_code
         ORDER BY s.station_name ASC`
      )
      .catch(() => ({ rows: [] })),
  ]);

  const powerUnitEntries: InternalAnalogEntry[] = [];
  const energyUnitEntries: InternalAnalogEntry[] = [];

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

  // 1. Local 7 meters (Power + Cumulative Energy)
  let extraLocalPowerId = 910001050;
  let extraLocalEnergyId = 910011050;
  for (const m of metersRes.rows) {
    const snap = liveMap.get(m.code);
    const kw = getNormalizedLocalPowerKw(m.code, snap);
    const kwh = snap?.kwh ?? snap?.e_del ?? 0;
    const ts = formatTimestamps(snap?.last_payload_at ?? snap?.updated_at ?? null);
    const meta = LOCAL_METER_ANALOG[m.code] ?? {
      powerId: extraLocalPowerId++,
      energyId: extraLocalEnergyId++,
      tagBase: `SP_MTR_${sanitizeTagToken(m.code)}`,
    };
    const labelBase =
      m.meter_type === 'plts'
        ? `${m.building_name} (PLTS ${m.code})`
        : `${m.building_name} (Grid ${m.code})`;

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
      category: m.meter_type === 'plts' ? 'plts_lokal' : 'grid',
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
    });
  }

  // 2. Sungrow iSolarCloud plant & 4 inverters
  for (const p of isolarPlantRes.rows) {
    isolarTotalKwh += (p.yield_total_wh ?? 0) / 1000;
    isolarTodayKwh += (p.yield_today_wh ?? 0) / 1000;
  }

  const sortedISolar = [...isolarDevRes.rows].sort((a, b) => {
    const ia = ISOLAR_META_BY_MATCH.findIndex((m) => a.device_name.toLowerCase().includes(m.match));
    const ib = ISOLAR_META_BY_MATCH.findIndex((m) => b.device_name.toLowerCase().includes(m.match));
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.device_name.localeCompare(b.device_name);
  });

  let extraISolarPowerId = 910002010;
  let extraISolarEnergyId = 910012010;
  for (const inv of sortedISolar) {
    const offline = String(inv.dev_status ?? '') === '0';
    const kw = offline || inv.active_power_w == null ? 0 : inv.active_power_w / 1000;
    const invTotalKwh = (inv.yield_total_wh ?? 0) / 1000;
    isolarKw += kw;
    const ts = formatTimestamps(inv.recorded_at);
    const matched = ISOLAR_META_BY_MATCH.find((m) => inv.device_name.toLowerCase().includes(m.match));
    const powerId = matched ? matched.powerId : extraISolarPowerId++;
    const energyId = matched ? matched.energyId : extraISolarEnergyId++;
    const tagBase = matched ? matched.tagBase : `SP_ISOLAR_${sanitizeTagToken(inv.device_name)}`;

    powerUnitEntries.push({
      analog_id: powerId,
      id_tag: `${tagBase}_${pSuffix}`,
      name: `iSolarCloud - ${inv.device_name}`,
      satuan: pUnit,
      value_type: 1,
      value: scaleValue(kw, mega),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'isolarcloud',
    });

    energyUnitEntries.push({
      analog_id: energyId,
      id_tag: `${tagBase}_ENERGY_${eSuffix}`,
      name: `Energi Kumulatif - iSolarCloud ${inv.device_name}`,
      satuan: eUnit,
      value_type: 1,
      value: scaleValue(invTotalKwh, mega),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'energy_unit',
    });
  }

  // Fallback if plant table didn't have yield_total_wh
  if (isolarTotalKwh === 0 && isolarDevRes.rows.length > 0) {
    isolarTotalKwh = isolarDevRes.rows.reduce((s, d) => s + (d.yield_total_wh ?? 0) / 1000, 0);
  }
  if (isolarTodayKwh === 0 && isolarDevRes.rows.length > 0) {
    isolarTodayKwh = isolarDevRes.rows.reduce((s, d) => s + (d.yield_today_wh ?? 0) / 1000, 0);
  }

  // 3. Huawei FusionSolar stations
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
    });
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
  ];
}

function stripCategory(list: InternalAnalogEntry[]): DcAnalogRecord[] {
  return list.map(({ category: _c, ...rest }) => rest);
}

function applyQueryFilters(
  all: InternalAnalogEntry[],
  query: { only?: string; id_tag?: string; analog_id?: string }
): DcAnalogRecord | DcAnalogRecord[] | null {
  if (query.id_tag) {
    const target = query.id_tag.trim().toUpperCase();
    const found = all.find((r) => r.id_tag.toUpperCase() === target);
    return found ? stripCategory([found])[0] : null;
  }
  if (query.analog_id) {
    const targetId = Number(query.analog_id);
    const found = all.find((r) => r.analog_id === targetId);
    return found ? stripCategory([found])[0] : null;
  }

  const mode = (query.only ?? 'all').toLowerCase();
  const filtered = all.filter((r) => {
    if (mode === 'summary') return r.category === 'summary' || r.category === 'energy_summary';
    if (mode === 'power_summary') return r.category === 'summary';
    if (mode === 'energy') return r.category === 'energy_summary' || r.category === 'energy_unit';
    if (mode === 'energy_summary') return r.category === 'energy_summary';
    if (mode === 'units') return r.category !== 'summary' && r.category !== 'energy_summary';
    if (mode === 'solar' || mode === 'plts') {
      return (
        r.analog_id === 910000001 ||
        r.analog_id === 910000011 ||
        r.analog_id === 910000012 ||
        r.category === 'plts_lokal' ||
        r.category === 'isolarcloud' ||
        r.category === 'fusionsolar'
      );
    }
    if (mode === 'grid') return r.analog_id === 910000005 || r.analog_id === 910000019 || r.category === 'grid';
    if (mode === 'isolar' || mode === 'isolarcloud') {
      return (
        r.analog_id === 910000003 ||
        r.analog_id === 910000014 ||
        r.analog_id === 910000015 ||
        r.category === 'isolarcloud'
      );
    }
    if (mode === 'fusion' || mode === 'fusionsolar') {
      return (
        r.analog_id === 910000004 ||
        r.analog_id === 910000016 ||
        r.analog_id === 910000017 ||
        r.analog_id === 910000018 ||
        r.category === 'fusionsolar'
      );
    }
    return true;
  });

  return stripCategory(filtered);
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
    Querystring: { only?: string; unit?: string; id_tag?: string; analog_id?: string };
  }>('/api/v1/dc/production', async (request, reply) => {
    const ok = await verifyDcApiKey(request, reply);
    if (!ok) return;

    const mega = parseMegaUnit(request.query.unit);
    const all = await buildDcAnalogRecords(mega);
    const result = applyQueryFilters(all, request.query);

    if (result === null) {
      return reply.code(404).send({ error: 'Tag / analog_id tidak ditemukan' });
    }
    return result;
  });

  // Single-record shortcut: Total Realtime Power PLTS Gabungan (910000001)
  app.get<{ Querystring: { unit?: string } }>('/api/v1/dc/summary', async (request, reply) => {
    const ok = await verifyDcApiKey(request, reply);
    if (!ok) return;

    const mega = parseMegaUnit(request.query.unit);
    const all = await buildDcAnalogRecords(mega);
    const hit = all.find((r) => r.analog_id === 910000001) ?? all[0];
    return stripCategory([hit])[0];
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

  app.get<{ Querystring: { only?: string; unit?: string; id_tag?: string } }>(
    '/api/dc-admin/preview',
    async (request, reply) => {
      const admin = await requireAdmin(request, reply);
      if (!admin) return;

      const mega = parseMegaUnit(request.query.unit);
      const all = await buildDcAnalogRecords(mega);
      const result = applyQueryFilters(all, request.query);
      return result ?? [];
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
