import { config, METER_CODES, type MeterCode } from './config.js';
import { pool } from './db.js';

export interface WsClient {
  readyState: number;
  send(data: string): void;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface MeterSnapshot {
  meter_code: MeterCode;
  updated_at: string;
  last_payload_at: string | null;
  e_del: number | null;
  kwh: number | null;
  pwr: number | null;
  e_del_acc: number | null;
  i_cap: number | null;
  v_rs: number | null;
  v_st: number | null;
  v_tr: number | null;
  v_rn: number | null;
  v_sn: number | null;
  v_tn: number | null;
  v_lavg: number | null;
  i_r: number | null;
  i_s: number | null;
  i_t: number | null;
  i_avg: number | null;
  i_ub: number | null;
  v_ubll: number | null;
  v_ubln: number | null;
  frq: number | null;
  tamb1: number | null;
  reactive_var: number | null;
  pf: number | null;
  imkwh: number | null;
  exkwh: number | null;
  tot_pwr_dmd: number | null;
  kvar: number | null;
  imkvar: number | null;
  exkvar: number | null;
  ipv1: number | null;
  ipv2: number | null;
  ipv3: number | null;
  ipv4: number | null;
  ipv5: number | null;
  ipv6: number | null;
  raw_registers: Record<string, number | string | null>;
}

const liveState = new Map<MeterCode, MeterSnapshot>();
const dirtyForHistory = new Set<MeterCode>();
const wsClients = new Set<WsClient>();
let loggerTimer: NodeJS.Timeout | null = null;

function toNum(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim().replace(',', '.');
  if (!s || s.toUpperCase() === 'NAN' || s.toUpperCase() === 'NULL') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Decodes 4x 16-bit Modbus energy registers (E1=MSW .. E4=LSW) into kWh.
 * Falls back cleanly if registers are zero or partial.
 */
function decodeEnergyRegisters(
  e1: number | null,
  e2: number | null,
  e3: number | null,
  e4: number | null
): number | null {
  if (e1 === null && e2 === null && e3 === null && e4 === null) return null;
  const r1 = BigInt(Math.trunc(e1 ?? 0)) & 0xffffn;
  const r2 = BigInt(Math.trunc(e2 ?? 0)) & 0xffffn;
  const r3 = BigInt(Math.trunc(e3 ?? 0)) & 0xffffn;
  const r4 = BigInt(Math.trunc(e4 ?? 0)) & 0xffffn;
  const raw64 = (r1 << 48n) | (r2 << 32n) | (r3 << 16n) | r4;
  return Number(raw64) / 1000;
}

function emptySnapshot(code: MeterCode): MeterSnapshot {
  return {
    meter_code: code,
    updated_at: new Date().toISOString(),
    last_payload_at: null,
    e_del: null,
    kwh: null,
    pwr: null,
    e_del_acc: null,
    i_cap: null,
    v_rs: null,
    v_st: null,
    v_tr: null,
    v_rn: null,
    v_sn: null,
    v_tn: null,
    v_lavg: null,
    i_r: null,
    i_s: null,
    i_t: null,
    i_avg: null,
    i_ub: null,
    v_ubll: null,
    v_ubln: null,
    frq: null,
    tamb1: null,
    reactive_var: null,
    pf: null,
    imkwh: null,
    exkwh: null,
    tot_pwr_dmd: null,
    kvar: null,
    imkvar: null,
    exkvar: null,
    ipv1: null,
    ipv2: null,
    ipv3: null,
    ipv4: null,
    ipv5: null,
    ipv6: null,
    raw_registers: {},
  };
}

export async function initTelemetryCache(): Promise<void> {
  const res = await pool.query<Record<string, unknown>>(`SELECT * FROM meter_latest`);
  for (const code of METER_CODES) {
    liveState.set(code, emptySnapshot(code));
  }
  for (const row of res.rows) {
    const code = String(row.meter_code) as MeterCode;
    if (!METER_CODES.includes(code)) continue;
    liveState.set(code, {
      meter_code: code,
      updated_at: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
      last_payload_at: row.last_payload_at ? new Date(String(row.last_payload_at)).toISOString() : null,
      e_del: row.e_del as number | null,
      kwh: row.kwh as number | null,
      pwr: row.pwr as number | null,
      e_del_acc: row.e_del_acc as number | null,
      i_cap: row.i_cap as number | null,
      v_rs: row.v_rs as number | null,
      v_st: row.v_st as number | null,
      v_tr: row.v_tr as number | null,
      v_rn: row.v_rn as number | null,
      v_sn: row.v_sn as number | null,
      v_tn: row.v_tn as number | null,
      v_lavg: row.v_lavg as number | null,
      i_r: row.i_r as number | null,
      i_s: row.i_s as number | null,
      i_t: row.i_t as number | null,
      i_avg: row.i_avg as number | null,
      i_ub: row.i_ub as number | null,
      v_ubll: row.v_ubll as number | null,
      v_ubln: row.v_ubln as number | null,
      frq: row.frq as number | null,
      tamb1: row.tamb1 as number | null,
      reactive_var: row.reactive_var as number | null,
      pf: row.pf as number | null,
      imkwh: row.imkwh as number | null,
      exkwh: row.exkwh as number | null,
      tot_pwr_dmd: row.tot_pwr_dmd as number | null,
      kvar: row.kvar as number | null,
      imkvar: row.imkvar as number | null,
      exkvar: row.exkvar as number | null,
      ipv1: row.ipv1 as number | null,
      ipv2: row.ipv2 as number | null,
      ipv3: row.ipv3 as number | null,
      ipv4: row.ipv4 as number | null,
      ipv5: row.ipv5 as number | null,
      ipv6: row.ipv6 as number | null,
      raw_registers: (row.raw_registers as Record<string, number | string | null>) ?? {},
    });
  }
}

export function getAllLiveSnapshots(): MeterSnapshot[] {
  return METER_CODES.map((c) => liveState.get(c) ?? emptySnapshot(c));
}

export function getLiveSnapshot(code: MeterCode): MeterSnapshot {
  return liveState.get(code) ?? emptySnapshot(code);
}

export function registerWsClient(ws: WsClient): void {
  wsClients.add(ws);
  ws.on('close', () => wsClients.delete(ws));
  ws.on('error', () => wsClients.delete(ws));
  try {
    ws.send(
      JSON.stringify({
        type: 'snapshot',
        ts: new Date().toISOString(),
        meters: Object.fromEntries(getAllLiveSnapshots().map((m) => [m.meter_code, m])),
      })
    );
  } catch {
    wsClients.delete(ws);
  }
}

export function broadcastWsPayload(payload: unknown): void {
  if (wsClients.size === 0) return;
  const msg = JSON.stringify(payload);
  for (const client of wsClients) {
    if (client.readyState === 1) {
      try {
        client.send(msg);
      } catch {
        wsClients.delete(client);
      }
    }
  }
}

function broadcastMeterUpdate(snap: MeterSnapshot): void {
  broadcastWsPayload({
    type: 'meter_update',
    ts: new Date().toISOString(),
    meter: snap,
  });
}

async function persistMeterLatest(snap: MeterSnapshot): Promise<void> {
  await pool.query(
    `
    INSERT INTO meter_latest (
      meter_code, updated_at, last_payload_at,
      e_del, kwh, pwr, e_del_acc, i_cap,
      v_rs, v_st, v_tr, v_rn, v_sn, v_tn, v_lavg,
      i_r, i_s, i_t, i_avg, i_ub, v_ubll, v_ubln,
      frq, tamb1,
      reactive_var, pf, imkwh, exkwh, tot_pwr_dmd, kvar, imkvar, exkvar,
      ipv1, ipv2, ipv3, ipv4, ipv5, ipv6, raw_registers
    ) VALUES (
      $1, NOW(), $2,
      $3, $4, $5, $6, $7,
      $8, $9, $10, $11, $12, $13, $14,
      $15, $16, $17, $18, $19, $20, $21,
      $22, $23,
      $24, $25, $26, $27, $28, $29, $30, $31,
      $32, $33, $34, $35, $36, $37, $38::jsonb
    )
    ON CONFLICT (meter_code) DO UPDATE SET
      updated_at = NOW(),
      last_payload_at = EXCLUDED.last_payload_at,
      e_del = COALESCE(EXCLUDED.e_del, meter_latest.e_del),
      kwh = COALESCE(EXCLUDED.kwh, meter_latest.kwh),
      pwr = COALESCE(EXCLUDED.pwr, meter_latest.pwr),
      e_del_acc = COALESCE(EXCLUDED.e_del_acc, meter_latest.e_del_acc),
      i_cap = COALESCE(EXCLUDED.i_cap, meter_latest.i_cap),
      v_rs = COALESCE(EXCLUDED.v_rs, meter_latest.v_rs),
      v_st = COALESCE(EXCLUDED.v_st, meter_latest.v_st),
      v_tr = COALESCE(EXCLUDED.v_tr, meter_latest.v_tr),
      v_rn = COALESCE(EXCLUDED.v_rn, meter_latest.v_rn),
      v_sn = COALESCE(EXCLUDED.v_sn, meter_latest.v_sn),
      v_tn = COALESCE(EXCLUDED.v_tn, meter_latest.v_tn),
      v_lavg = COALESCE(EXCLUDED.v_lavg, meter_latest.v_lavg),
      i_r = COALESCE(EXCLUDED.i_r, meter_latest.i_r),
      i_s = COALESCE(EXCLUDED.i_s, meter_latest.i_s),
      i_t = COALESCE(EXCLUDED.i_t, meter_latest.i_t),
      i_avg = COALESCE(EXCLUDED.i_avg, meter_latest.i_avg),
      i_ub = COALESCE(EXCLUDED.i_ub, meter_latest.i_ub),
      v_ubll = COALESCE(EXCLUDED.v_ubll, meter_latest.v_ubll),
      v_ubln = COALESCE(EXCLUDED.v_ubln, meter_latest.v_ubln),
      frq = COALESCE(EXCLUDED.frq, meter_latest.frq),
      tamb1 = COALESCE(EXCLUDED.tamb1, meter_latest.tamb1),
      reactive_var = COALESCE(EXCLUDED.reactive_var, meter_latest.reactive_var),
      pf = COALESCE(EXCLUDED.pf, meter_latest.pf),
      imkwh = COALESCE(EXCLUDED.imkwh, meter_latest.imkwh),
      exkwh = COALESCE(EXCLUDED.exkwh, meter_latest.exkwh),
      tot_pwr_dmd = COALESCE(EXCLUDED.tot_pwr_dmd, meter_latest.tot_pwr_dmd),
      kvar = COALESCE(EXCLUDED.kvar, meter_latest.kvar),
      imkvar = COALESCE(EXCLUDED.imkvar, meter_latest.imkvar),
      exkvar = COALESCE(EXCLUDED.exkvar, meter_latest.exkvar),
      ipv1 = COALESCE(EXCLUDED.ipv1, meter_latest.ipv1),
      ipv2 = COALESCE(EXCLUDED.ipv2, meter_latest.ipv2),
      ipv3 = COALESCE(EXCLUDED.ipv3, meter_latest.ipv3),
      ipv4 = COALESCE(EXCLUDED.ipv4, meter_latest.ipv4),
      ipv5 = COALESCE(EXCLUDED.ipv5, meter_latest.ipv5),
      ipv6 = COALESCE(EXCLUDED.ipv6, meter_latest.ipv6),
      raw_registers = meter_latest.raw_registers || EXCLUDED.raw_registers;
    `,
    [
      snap.meter_code,
      snap.last_payload_at,
      snap.e_del,
      snap.kwh,
      snap.pwr,
      snap.e_del_acc,
      snap.i_cap,
      snap.v_rs,
      snap.v_st,
      snap.v_tr,
      snap.v_rn,
      snap.v_sn,
      snap.v_tn,
      snap.v_lavg,
      snap.i_r,
      snap.i_s,
      snap.i_t,
      snap.i_avg,
      snap.i_ub,
      snap.v_ubll,
      snap.v_ubln,
      snap.frq,
      snap.tamb1,
      snap.reactive_var,
      snap.pf,
      snap.imkwh,
      snap.exkwh,
      snap.tot_pwr_dmd,
      snap.kvar,
      snap.imkvar,
      snap.exkvar,
      snap.ipv1,
      snap.ipv2,
      snap.ipv3,
      snap.ipv4,
      snap.ipv5,
      snap.ipv6,
      JSON.stringify(snap.raw_registers),
    ]
  );
}

/**
 * Handles all legacy /Dev/Dev*.php POST payloads identically to the PHP scripts,
 * plus fixes the daemon calculation gap (i_avg, i_cap, energy register decoding)
 * and broadcasts immediately over WebSocket.
 */
export async function ingestLegacyDevPayload(
  devName: string,
  body: Record<string, unknown>
): Promise<MeterSnapshot> {
  const nowIso = new Date().toISOString();

  if (devName === 'Dev10') {
    const prev = getLiveSnapshot('WORKSHOP');
    const ipv3 = toNum(body.val1);
    const next: MeterSnapshot = {
      ...prev,
      updated_at: nowIso,
      last_payload_at: nowIso,
      ipv3: ipv3 ?? prev.ipv3,
    };
    liveState.set('WORKSHOP', next);
    dirtyForHistory.add('WORKSHOP');
    await persistMeterLatest(next);
    broadcastMeterUpdate(next);
    return next;
  }

  if (devName === 'Dev7111' || devName === 'Dev944') {
    const prev = getLiveSnapshot('ADMIN');
    const kwhVal = toNum(body.val10);
    const next: MeterSnapshot = {
      ...prev,
      updated_at: nowIso,
      last_payload_at: nowIso,
      v_rn: toNum(body.val1) ?? prev.v_rn,
      i_r: toNum(body.val2) ?? prev.i_r,
      pwr: toNum(body.val3) ?? prev.pwr,
      reactive_var: toNum(body.val4) ?? prev.reactive_var,
      imkwh: toNum(body.val5) ?? prev.imkwh,
      pf: toNum(body.val6) ?? prev.pf,
      frq: toNum(body.val7) ?? prev.frq,
      exkwh: toNum(body.val8) ?? prev.exkwh,
      tot_pwr_dmd: toNum(body.val9) ?? prev.tot_pwr_dmd,
      kwh: kwhVal ?? prev.kwh,
      e_del: kwhVal ?? prev.e_del,
      kvar: toNum(body.val11) ?? prev.kvar,
      imkvar: toNum(body.val12) ?? prev.imkvar,
      exkvar: toNum(body.val13) ?? prev.exkvar,
      ipv1: toNum(body.val20) ?? prev.ipv1,
      ipv2: toNum(body.val21) ?? prev.ipv2,
      raw_registers: {
        ...prev.raw_registers,
        A: toNum(body.val14),
        B: toNum(body.val15),
        C: toNum(body.val16),
        D: toNum(body.val17),
        E: toNum(body.val18),
        F: toNum(body.val19),
      },
    };
    liveState.set('ADMIN', next);
    dirtyForHistory.add('ADMIN');
    await persistMeterLatest(next);
    broadcastMeterUpdate(next);
    return next;
  }

  const endpointMap: Record<string, MeterCode> = {
    Dev1: 'U1',
    Dev2: 'U2',
    Dev3: 'DAMKAR',
    Dev4: 'KOMPOS',
    Dev8: 'KOMPOS',
    Dev5: 'WORKSHOP',
    Dev6: 'ENGINEERING',
  };

  const code = endpointMap[devName];
  if (!code) {
    throw new Error(`Unknown Dev endpoint: ${devName}`);
  }

  const prev = getLiveSnapshot(code);
  const e1 = toNum(body.val1);
  const e2 = toNum(body.val2);
  const e3 = toNum(body.val3);
  const e4 = toNum(body.val4);
  const iR = toNum(body.val13) ?? prev.i_r;
  const iS = toNum(body.val14) ?? prev.i_s;
  const iT = toNum(body.val15) ?? prev.i_t;

  const explicitEnergy = toNum(body.e_del) ?? toNum(body.kwh);
  const decodedEnergy = explicitEnergy ?? decodeEnergyRegisters(e1, e2, e3, e4);

  let iAvg = prev.i_avg;
  if (iR !== null && iS !== null && iT !== null) {
    iAvg = Number(((iR + iS + iT) / 3).toFixed(2));
  }

  let iCap = prev.i_cap;
  if ((code === 'U1' || code === 'U2') && iAvg !== null) {
    const rated = code === 'U1' ? config.u1RatedCurrentA : config.u2RatedCurrentA;
    iCap = rated > 0 ? Number(((iAvg / rated) * 100).toFixed(2)) : null;
  }

  const next: MeterSnapshot = {
    ...prev,
    updated_at: nowIso,
    last_payload_at: nowIso,
    e_del: decodedEnergy ?? prev.e_del,
    kwh: code === 'U1' || code === 'U2' ? prev.kwh : (decodedEnergy ?? prev.kwh),
    pwr: toNum(body.val5) ?? prev.pwr,
    v_rs: toNum(body.val6) ?? prev.v_rs,
    v_st: toNum(body.val7) ?? prev.v_st,
    v_tr: toNum(body.val8) ?? prev.v_tr,
    v_rn: toNum(body.val9) ?? prev.v_rn,
    v_sn: toNum(body.val10) ?? prev.v_sn,
    v_tn: toNum(body.val11) ?? prev.v_tn,
    v_lavg: toNum(body.val12) ?? prev.v_lavg,
    i_r: iR,
    i_s: iS,
    i_t: iT,
    i_avg: iAvg,
    i_cap: iCap,
    i_ub: toNum(body.val16) ?? prev.i_ub,
    v_ubll: toNum(body.val17) ?? prev.v_ubll,
    v_ubln: toNum(body.val18) ?? prev.v_ubln,
    frq: toNum(body.val19) ?? prev.frq,
    tamb1: toNum(body.temp1) ?? prev.tamb1,
    ipv1: toNum(body.val20) ?? prev.ipv1,
    ipv2: toNum(body.val21) ?? prev.ipv2,
    raw_registers: {
      ...prev.raw_registers,
      E1: e1,
      E2: e2,
      E3: e3,
      E4: e4,
    },
  };

  liveState.set(code, next);
  dirtyForHistory.add(code);
  await persistMeterLatest(next);
  broadcastMeterUpdate(next);
  return next;
}

/**
 * Built-in Historical Daemon Logger:
 * Periodically flushes meters that received live telemetry into `meter_readings`.
 */
export async function flushDirtyReadingsToHistory(): Promise<number> {
  if (dirtyForHistory.size === 0) return 0;
  const codes = Array.from(dirtyForHistory);
  dirtyForHistory.clear();

  const recordedAt = new Date();
  let inserted = 0;
  for (const code of codes) {
    const snap = liveState.get(code);
    if (!snap) continue;
    await pool.query(
      `
      INSERT INTO meter_readings (
        meter_code, recorded_at, source_table,
        e_del, kwh, pwr, e_del_acc, i_cap,
        v_rs, v_st, v_tr, v_rn, v_sn, v_tn, v_lavg,
        i_r, i_s, i_t, i_avg, i_ub, v_ubll, v_ubln,
        frq, tamb1,
        reactive_var, pf, imkwh, exkwh, tot_pwr_dmd, kvar, imkvar, exkvar,
        ipv1, ipv2, ipv3, ipv4, ipv5, ipv6, raw_extra
      ) VALUES (
        $1, $2, 'live',
        $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13, $14,
        $15, $16, $17, $18, $19, $20, $21,
        $22, $23,
        $24, $25, $26, $27, $28, $29, $30, $31,
        $32, $33, $34, $35, $36, $37, $38::jsonb
      )
      ON CONFLICT (meter_code, recorded_at) DO NOTHING;
      `,
      [
        snap.meter_code,
        recordedAt,
        snap.e_del,
        snap.kwh,
        snap.pwr,
        snap.e_del_acc,
        snap.i_cap,
        snap.v_rs,
        snap.v_st,
        snap.v_tr,
        snap.v_rn,
        snap.v_sn,
        snap.v_tn,
        snap.v_lavg,
        snap.i_r,
        snap.i_s,
        snap.i_t,
        snap.i_avg,
        snap.i_ub,
        snap.v_ubll,
        snap.v_ubln,
        snap.frq,
        snap.tamb1,
        snap.reactive_var,
        snap.pf,
        snap.imkwh,
        snap.exkwh,
        snap.tot_pwr_dmd,
        snap.kvar,
        snap.imkvar,
        snap.exkvar,
        snap.ipv1,
        snap.ipv2,
        snap.ipv3,
        snap.ipv4,
        snap.ipv5,
        snap.ipv6,
        JSON.stringify(snap.raw_registers),
      ]
    );
    inserted++;
  }
  return inserted;
}

export function startHistoricalDaemon(): void {
  if (loggerTimer) return;
  loggerTimer = setInterval(() => {
    flushDirtyReadingsToHistory().catch((err) => {
      console.error('[daemon] Failed to flush historical readings:', err);
    });
  }, config.loggerIntervalMs);
}

export function stopHistoricalDaemon(): void {
  if (loggerTimer) {
    clearInterval(loggerTimer);
    loggerTimer = null;
  }
}
