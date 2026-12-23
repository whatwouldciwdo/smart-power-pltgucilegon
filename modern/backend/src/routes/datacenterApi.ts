import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireAdmin } from '../auth.js';
import { config, type MeterCode } from '../config.js';
import { pool } from '../db.js';
import { getAllLiveSnapshots, type MeterSnapshot } from '../telemetry.js';

export interface DcAnalogRecord {
  analog_id: number;
  id_tag: string;
  name: string;
  satuan: 'kW' | 'MW';
  value_type: number;
  value: number;
  timestamp: string;
  local_time: string;
}

interface InternalAnalogEntry extends DcAnalogRecord {
  category: 'summary' | 'plts_lokal' | 'grid' | 'isolarcloud' | 'fusionsolar';
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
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

  const timestamp = safe.toISOString(); // e.g. 2026-12-23T03:25:47.808Z

  const wib = new Date(safe.getTime() + 7 * 3600 * 1000);
  const local_time =
    `${wib.getUTCFullYear()}-${pad2(wib.getUTCMonth() + 1)}-${pad2(wib.getUTCDate())} ` +
    `${pad2(wib.getUTCHours())}:${pad2(wib.getUTCMinutes())}:${pad2(wib.getUTCSeconds())}.${pad3(wib.getUTCMilliseconds())}`;

  return { timestamp, local_time };
}

function convertPowerValue(kwValue: number | null | undefined, unit: 'kW' | 'MW'): number {
  const safe = kwValue !== null && kwValue !== undefined && Number.isFinite(kwValue) ? kwValue : 0;
  const scaled = unit === 'MW' ? safe / 1000 : safe;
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

export async function ensureDcApiKeysTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS dc_api_keys (
      id              SERIAL PRIMARY KEY,
      name            VARCHAR(120) NOT NULL,
      key_prefix      VARCHAR(24)  NOT NULL,
      key_hash        VARCHAR(64)  NOT NULL UNIQUE,
      is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
      request_count   BIGINT       NOT NULL DEFAULT 0,
      last_used_at    TIMESTAMPTZ,
      created_by      VARCHAR(64)  NOT NULL DEFAULT 'admin',
      created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
  `);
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

// Deterministic long numeric analog_id mapping (9 digits, safe 32-bit int, zero collision with legacy PI IDs)
const LOCAL_METER_ANALOG: Record<MeterCode, { analogId: number; tagBase: string }> = {
  ADMIN: { analogId: 910001001, tagBase: 'SP_PLTS_ADMIN' },
  DAMKAR: { analogId: 910001002, tagBase: 'SP_PLTS_DAMKAR' },
  ENGINEERING: { analogId: 910001003, tagBase: 'SP_PLTS_ENG' },
  KOMPOS: { analogId: 910001004, tagBase: 'SP_PLTS_KOMPOS' },
  WORKSHOP: { analogId: 910001005, tagBase: 'SP_PLTS_WKSP' },
  U1: { analogId: 910001006, tagBase: 'SP_GRID_U1' },
  U2: { analogId: 910001007, tagBase: 'SP_GRID_U2' },
};

const ISOLAR_META_BY_MATCH: Array<{ match: string; analogId: number; tagBase: string }> = [
  { match: 'admin', analogId: 910002001, tagBase: 'SP_ISOLAR_ADMINNEW' },
  { match: 'wksp', analogId: 910002002, tagBase: 'SP_ISOLAR_WKSP' },
  { match: 'h2', analogId: 910002003, tagBase: 'SP_ISOLAR_H2' },
  { match: 'outfall', analogId: 910002004, tagBase: 'SP_ISOLAR_OUTFALL' },
];

function sanitizeTagToken(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 18);
}

export async function buildDcAnalogRecords(unit: 'kW' | 'MW' = 'kW'): Promise<InternalAnalogEntry[]> {
  const unitSuffix = unit === 'MW' ? 'MW' : 'KW';
  const nowTs = formatTimestamps();
  const liveMap = new Map(getAllLiveSnapshots().map((s) => [s.meter_code, s]));

  const [metersRes, isolarRes, fusionRes] = await Promise.all([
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
        ps_key: string;
        device_name: string;
        dev_status: string | null;
        recorded_at: string | null;
        active_power_w: number | null;
      }>(
        `SELECT d.ps_key, d.device_name,
                COALESCE(l.dev_status, d.dev_status) AS dev_status,
                l.recorded_at, l.active_power_w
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
      }>(
        `SELECT s.station_code, s.station_name, l.recorded_at, l.active_power_kw
         FROM fusionsolar_stations s
         LEFT JOIN fusionsolar_latest_station l ON l.station_code = s.station_code
         ORDER BY s.station_name ASC`
      )
      .catch(() => ({ rows: [] })),
  ]);

  const unitEntries: InternalAnalogEntry[] = [];
  let pltsLokalKw = 0;
  let gridKw = 0;
  let isolarKw = 0;
  let fusionKw = 0;

  // 1. Local 7 meters
  let extraLocalId = 910001050;
  for (const m of metersRes.rows) {
    const snap = liveMap.get(m.code);
    const kw = getNormalizedLocalPowerKw(m.code, snap);
    const ts = formatTimestamps(snap?.last_payload_at ?? snap?.updated_at ?? null);
    const meta = LOCAL_METER_ANALOG[m.code] ?? {
      analogId: extraLocalId++,
      tagBase: `SP_MTR_${sanitizeTagToken(m.code)}`,
    };

    if (m.meter_type === 'plts') {
      pltsLokalKw += kw;
    } else {
      gridKw += kw;
    }

    unitEntries.push({
      analog_id: meta.analogId,
      id_tag: `${meta.tagBase}_${unitSuffix}`,
      name:
        m.meter_type === 'plts'
          ? `${m.building_name} (PLTS ${m.code})`
          : `${m.building_name} (Grid ${m.code})`,
      satuan: unit,
      value_type: 1,
      value: convertPowerValue(kw, unit),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: m.meter_type === 'plts' ? 'plts_lokal' : 'grid',
    });
  }

  // 2. Sungrow iSolarCloud 4 inverters
  const sortedISolar = [...isolarRes.rows].sort((a, b) => {
    const ia = ISOLAR_META_BY_MATCH.findIndex((m) => a.device_name.toLowerCase().includes(m.match));
    const ib = ISOLAR_META_BY_MATCH.findIndex((m) => b.device_name.toLowerCase().includes(m.match));
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.device_name.localeCompare(b.device_name);
  });

  let extraISolarId = 910002010;
  for (const inv of sortedISolar) {
    const offline = String(inv.dev_status ?? '') === '0';
    const kw = offline || inv.active_power_w == null ? 0 : inv.active_power_w / 1000;
    isolarKw += kw;
    const ts = formatTimestamps(inv.recorded_at);
    const matched = ISOLAR_META_BY_MATCH.find((m) => inv.device_name.toLowerCase().includes(m.match));
    const analogId = matched ? matched.analogId : extraISolarId++;
    const tagBase = matched ? matched.tagBase : `SP_ISOLAR_${sanitizeTagToken(inv.device_name)}`;

    unitEntries.push({
      analog_id: analogId,
      id_tag: `${tagBase}_${unitSuffix}`,
      name: `iSolarCloud - ${inv.device_name}`,
      satuan: unit,
      value_type: 1,
      value: convertPowerValue(kw, unit),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'isolarcloud',
    });
  }

  // 3. Huawei FusionSolar stations
  let fusionId = 910003001;
  for (const st of fusionRes.rows) {
    const kw = st.active_power_kw ?? 0;
    fusionKw += kw;
    const ts = formatTimestamps(st.recorded_at);
    const tagToken = sanitizeTagToken(st.station_name || st.station_code || 'PLANT');

    unitEntries.push({
      analog_id: fusionId++,
      id_tag: `SP_FUSION_${tagToken}_${unitSuffix}`,
      name: `FusionSolar - ${st.station_name}`,
      satuan: unit,
      value_type: 1,
      value: convertPowerValue(kw, unit),
      timestamp: ts.timestamp,
      local_time: ts.local_time,
      category: 'fusionsolar',
    });
  }

  // 4. Aggregated Realtime Total Records
  const totalSolarKw = pltsLokalKw + isolarKw + fusionKw;
  const summaryEntries: InternalAnalogEntry[] = [
    {
      analog_id: 910000001,
      id_tag: `SP_PLTS_TOTAL_${unitSuffix}`,
      name: 'Total Produksi PLTS Gabungan',
      satuan: unit,
      value_type: 1,
      value: convertPowerValue(totalSolarKw, unit),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
    {
      analog_id: 910000002,
      id_tag: `SP_PLTS_LOKAL_TOTAL_${unitSuffix}`,
      name: 'Total Produksi PLTS Lokal (5 Gedung)',
      satuan: unit,
      value_type: 1,
      value: convertPowerValue(pltsLokalKw, unit),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
    {
      analog_id: 910000003,
      id_tag: `SP_ISOLAR_TOTAL_${unitSuffix}`,
      name: 'Total Produksi Sungrow iSolarCloud',
      satuan: unit,
      value_type: 1,
      value: convertPowerValue(isolarKw, unit),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
    {
      analog_id: 910000004,
      id_tag: `SP_FUSION_TOTAL_${unitSuffix}`,
      name: 'Total Produksi Huawei FusionSolar',
      satuan: unit,
      value_type: 1,
      value: convertPowerValue(fusionKw, unit),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
    {
      analog_id: 910000005,
      id_tag: `SP_GRID_TOTAL_${unitSuffix}`,
      name: 'Total Beban Grid Eksisting (U1 + U2)',
      satuan: unit,
      value_type: 1,
      value: convertPowerValue(gridKw, unit),
      timestamp: nowTs.timestamp,
      local_time: nowTs.local_time,
      category: 'summary',
    },
  ];

  return [...summaryEntries, ...unitEntries];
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
    if (mode === 'summary') return r.category === 'summary';
    if (mode === 'units') return r.category !== 'summary';
    if (mode === 'solar' || mode === 'plts') {
      return (
        r.analog_id === 910000001 ||
        r.category === 'plts_lokal' ||
        r.category === 'isolarcloud' ||
        r.category === 'fusionsolar'
      );
    }
    if (mode === 'grid') return r.analog_id === 910000005 || r.category === 'grid';
    if (mode === 'isolar' || mode === 'isolarcloud') {
      return r.analog_id === 910000003 || r.category === 'isolarcloud';
    }
    if (mode === 'fusion' || mode === 'fusionsolar') {
      return r.analog_id === 910000004 || r.category === 'fusionsolar';
    }
    return true;
  });

  return stripCategory(filtered);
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

    const unit: 'kW' | 'MW' =
      (request.query.unit ?? 'kW').trim().toUpperCase() === 'MW' ? 'MW' : 'kW';
    const all = await buildDcAnalogRecords(unit);
    const result = applyQueryFilters(all, request.query);

    if (result === null) {
      return reply.code(404).send({ error: 'Tag / analog_id tidak ditemukan' });
    }
    return result;
  });

  // Single-record shortcut for Total PLTS Gabungan (exact single object format)
  app.get<{ Querystring: { unit?: string } }>('/api/v1/dc/summary', async (request, reply) => {
    const ok = await verifyDcApiKey(request, reply);
    if (!ok) return;

    const unit: 'kW' | 'MW' =
      (request.query.unit ?? 'kW').trim().toUpperCase() === 'MW' ? 'MW' : 'kW';
    const all = await buildDcAnalogRecords(unit);
    return stripCategory([all[0]])[0];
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
      is_active: boolean;
      request_count: string;
      last_used_at: string | null;
      created_by: string;
      created_at: string;
    }>(
      `SELECT id, name, key_prefix, is_active, request_count::text, last_used_at, created_by, created_at
       FROM dc_api_keys
       ORDER BY created_at DESC`
    );

    return {
      envKeysConfigured: config.dcApiKeys.length,
      keys: res.rows.map((r) => ({
        id: r.id,
        name: r.name,
        keyPrefix: r.key_prefix,
        isActive: r.is_active,
        requestCount: Number(r.request_count),
        lastUsedAt: r.last_used_at,
        createdBy: r.created_by,
        createdAt: r.created_at,
      })),
    };
  });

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

    const res = await pool.query<{ id: number; created_at: string }>(
      `INSERT INTO dc_api_keys (name, key_prefix, key_hash, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, created_at`,
      [name, keyPrefix, keyHash, admin.username]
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

      const unit: 'kW' | 'MW' =
        (request.query.unit ?? 'kW').trim().toUpperCase() === 'MW' ? 'MW' : 'kW';
      const all = await buildDcAnalogRecords(unit);
      const result = applyQueryFilters(all, request.query);
      return result ?? [];
    }
  );
}
