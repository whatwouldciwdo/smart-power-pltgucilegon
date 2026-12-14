export type MeterCode =
  | 'U1'
  | 'U2'
  | 'DAMKAR'
  | 'KOMPOS'
  | 'WORKSHOP'
  | 'ENGINEERING'
  | 'ADMIN';

export interface User {
  id: number;
  username: string;
  nama: string;
  level: number;
  levelLabel: string;
  foto: string;
  jabatan: string;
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
}

export interface Building {
  id: number;
  slug: string;
  name: string;
  legacyDir: string;
  imagePath: string | null;
  pltsCapacityKwp: number | null;
  displayOrder: number;
}

export interface MeterWithLive {
  code: MeterCode;
  buildingId: number;
  name: string;
  meterType: 'existing' | 'plts';
  legacySeries: 'e' | 'f';
  legacyHistoriId: string | null;
  installedCapacityKwp: number | null;
  pvStringCount: number;
  powerKw: number;
  energyKwh: number;
  effectivenessPct: number | null;
  live: MeterSnapshot;
}

export interface DashboardPayload {
  ts: string;
  summary: {
    totalPltsCapacityKwp: number;
    totalPltsPowerKw: number;
    totalPltsEnergyKwh: number;
    overallEffectivenessPct: number;
    systemFrequencyHz: number | null;
    u1UsedCapacityPct: number | null;
    u2UsedCapacityPct: number | null;
  };
  buildings: Building[];
  meters: MeterWithLive[];
}

export interface HistoryRow {
  recordedAt: string;
  sourceTable: string;
  eDel: number | null;
  kwh: number | null;
  pwr: number | null;
  vRs: number | null;
  vSt: number | null;
  vTr: number | null;
  vRn: number | null;
  vSn: number | null;
  vTn: number | null;
  vLavg: number | null;
  iR: number | null;
  iS: number | null;
  iT: number | null;
  iAvg: number | null;
  frq: number | null;
  tamb1: number | null;
  pf: number | null;
  ipv1: number | null;
  ipv2: number | null;
  ipv3: number | null;
}

export interface HistoryResponse {
  meterCode: MeterCode;
  startDate: string;
  endDate: string;
  stats: {
    count: number;
    minPwr: number | null;
    maxPwr: number | null;
    avgPwr: number | null;
    minEnergy: number | null;
    maxEnergy: number | null;
    avgVLavg: number | null;
    avgFrq: number | null;
  };
  rows: HistoryRow[];
}
