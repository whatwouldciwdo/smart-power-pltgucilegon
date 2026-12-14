export interface FusionClientOptions {
  baseUrl: string;
  username: string;
  systemCode: string;
  xsrfToken?: string;
  cookieHeader?: string;
}

export interface FusionApiEnvelope<T = unknown> {
  success: boolean;
  failCode?: number;
  message?: string | null;
  data?: T;
  params?: Record<string, unknown>;
}

export interface FusionLoginResult {
  xsrfToken: string;
  cookieHeader: string;
  resolvedBaseUrl: string;
}

export interface FusionStationItem {
  stationCode: string;
  stationName: string;
  stationAddr: string | null;
  capacity: number | null;
  contactPerson: string | null;
  gridConnectionDate: string | null;
  aidType: number | null;
  buildState: string | null;
  raw: Record<string, unknown>;
}

export interface FusionDeviceItem {
  id: string;
  devName: string;
  stationCode: string;
  esnCode: string;
  devTypeId: number;
  invType: string | null;
  softwareVersion: string | null;
  raw: Record<string, unknown>;
}

export interface FusionRealKpiItem {
  stationCode?: string;
  devId?: string | number;
  dataItemMap?: Record<string, unknown>;
}

export interface FusionHistoryKpiItem {
  stationCode?: string;
  collectTime?: number;
  dataItemMap?: Record<string, unknown>;
}

export class FusionApiError extends Error {
  failCode: number;
  constructor(message: string, failCode: number) {
    super(message);
    this.name = 'FusionApiError';
    this.failCode = failCode;
  }
}

function normalizeBaseUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, '');
  if (!u) return 'https://intl.fusionsolar.huawei.com';
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  try {
    return new URL(u).origin;
  } catch {
    return u;
  }
}

function extractCookies(headers: Headers): string {
  const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
  const list = typeof anyHeaders.getSetCookie === 'function' ? anyHeaders.getSetCookie() : [];
  if (list.length > 0) {
    return list
      .map((c) => c.split(';')[0].trim())
      .filter(Boolean)
      .join('; ');
  }
  const single = headers.get('set-cookie');
  if (!single) return '';
  return single
    .split(/,(?=[^;]+=[^;]+)/)
    .map((c) => c.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

function describeFailCode(code: number, message?: string | null): string {
  switch (code) {
    case 305:
      return 'Sesi Northbound kedaluwarsa (failCode 305), perlu login ulang';
    case 407:
      return 'Batas frekuensi API Huawei tercapai (failCode 407). Tunggu 1-2 menit sebelum sinkronisasi ulang.';
    case 20001:
    case 20002:
    case 20003:
      return `Kredensial Northbound salah atau akun tidak memiliki izin plant (failCode ${code})`;
    case 20005:
      return 'Akun Northbound terkunci sementara karena terlalu banyak percobaan login (failCode 20005)';
    case 20400:
      return 'Parameter request tidak valid atau tidak ada plant yang terikat ke akun Northbound (failCode 20400)';
    default:
      return `FusionSolar API error [${code}]: ${message || 'Permintaan ditolak oleh server Huawei'}`;
  }
}

export class FusionSolarClient {
  private baseUrl: string;
  private username: string;
  private systemCode: string;
  private xsrfToken: string;
  private cookieHeader: string;

  constructor(opts: FusionClientOptions) {
    this.baseUrl = normalizeBaseUrl(opts.baseUrl);
    this.username = opts.username.trim();
    this.systemCode = opts.systemCode;
    this.xsrfToken = opts.xsrfToken ?? '';
    this.cookieHeader = opts.cookieHeader ?? '';
  }

  getSession() {
    return {
      baseUrl: this.baseUrl,
      xsrfToken: this.xsrfToken,
      cookieHeader: this.cookieHeader,
    };
  }

  async login(): Promise<FusionLoginResult> {
    if (!this.username || !this.systemCode) {
      throw new FusionApiError('Username dan SystemCode (Password) Northbound wajib diisi', 400);
    }

    let targetOrigin = this.baseUrl;
    let res: Response | null = null;

    // Handle up to 2 regional cluster redirects while preserving POST body
    for (let attempt = 0; attempt < 3; attempt++) {
      const url = `${targetOrigin}/thirdData/login`;
      res = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          userName: this.username,
          systemCode: this.systemCode,
        }),
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          try {
            const nextUrl = new URL(loc, targetOrigin);
            targetOrigin = nextUrl.origin;
            continue;
          } catch {
            break;
          }
        }
      }
      break;
    }

    if (!res) {
      throw new FusionApiError('Tidak mendapat respons dari server FusionSolar', 500);
    }

    const rawText = await res.text();
    let body: FusionApiEnvelope<unknown>;
    try {
      body = JSON.parse(rawText) as FusionApiEnvelope<unknown>;
    } catch {
      throw new FusionApiError(
        `Respons login FusionSolar bukan JSON (HTTP ${res.status}). Pastikan Base URL sesuai domain portal (mis. https://sg5.fusionsolar.huawei.com).`,
        res.status
      );
    }

    const failCode = Number(body.failCode ?? 0);
    if (!body.success || failCode !== 0) {
      throw new FusionApiError(describeFailCode(failCode, body.message), failCode || res.status);
    }

    const xsrf =
      res.headers.get('xsrf-token') ||
      res.headers.get('XSRF-TOKEN') ||
      (typeof body.data === 'string' ? body.data : '');

    if (!xsrf) {
      throw new FusionApiError(
        'Login berhasil tetapi header xsrf-token tidak ditemukan. Pastikan Base URL menggunakan subdomain regional yang benar (mis. https://sg5.fusionsolar.huawei.com).',
        500
      );
    }

    const cookieHeader = extractCookies(res.headers);
    this.baseUrl = targetOrigin;
    this.xsrfToken = xsrf;
    this.cookieHeader = cookieHeader;

    return {
      xsrfToken: xsrf,
      cookieHeader,
      resolvedBaseUrl: targetOrigin,
    };
  }

  private async postApi<T>(endpoint: string, payload: Record<string, unknown>): Promise<T> {
    if (!this.xsrfToken) {
      throw new FusionApiError('Belum login ke FusionSolar (xsrf-token kosong)', 305);
    }

    const url = `${this.baseUrl}${endpoint}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'xsrf-token': this.xsrfToken,
    };
    if (this.cookieHeader) {
      headers.Cookie = this.cookieHeader;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    const rawText = await res.text();
    let body: FusionApiEnvelope<T>;
    try {
      body = JSON.parse(rawText) as FusionApiEnvelope<T>;
    } catch {
      throw new FusionApiError(
        `Respons ${endpoint} bukan JSON (HTTP ${res.status})`,
        res.status
      );
    }

    const failCode = Number(body.failCode ?? 0);
    if (!body.success || failCode !== 0) {
      throw new FusionApiError(describeFailCode(failCode, body.message), failCode || res.status);
    }

    return body.data as T;
  }

  async getStations(): Promise<FusionStationItem[]> {
    // Try newer paginated /thirdData/stations first, fallback to legacy /thirdData/getStationList
    try {
      const data = await this.postApi<{ list?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/thirdData/stations',
        { pageNo: 1, pageSize: 100 }
      );
      const list = Array.isArray(data) ? data : data?.list ?? [];
      if (list.length > 0) {
        return list
          .map((item) => this.normalizeStation(item))
          .filter((s): s is FusionStationItem => Boolean(s));
      }
    } catch (err) {
      if (err instanceof FusionApiError && (err.failCode === 305 || err.failCode === 407)) {
        throw err;
      }
      // Fallback to legacy endpoint
    }

    const legacy = await this.postApi<Array<Record<string, unknown>>>(
      '/thirdData/getStationList',
      {}
    );
    const arr = Array.isArray(legacy) ? legacy : [];
    return arr
      .map((item) => this.normalizeStation(item))
      .filter((s): s is FusionStationItem => Boolean(s));
  }

  private normalizeStation(item: Record<string, unknown>): FusionStationItem | null {
    const code = String(item.stationCode ?? item.plantCode ?? '').trim();
    if (!code) return null;
    const name = String(item.stationName ?? item.plantName ?? code).trim();
    const addr = item.stationAddr ?? item.plantAddress ?? null;
    const capRaw = item.capacity ?? item.installedCapacity ?? null;
    const capNum = capRaw !== null && capRaw !== '' ? Number(capRaw) : null;
    const gridDate = item.gridConnectionDate ?? item.gridConnectedTime ?? null;
    const aidRaw = item.aidType ?? null;
    return {
      stationCode: code,
      stationName: name,
      stationAddr: addr != null ? String(addr) : null,
      capacity: capNum !== null && Number.isFinite(capNum) ? capNum : null,
      contactPerson: item.contactPerson != null ? String(item.contactPerson) : null,
      gridConnectionDate: gridDate != null ? String(gridDate) : null,
      aidType: aidRaw !== null && Number.isFinite(Number(aidRaw)) ? Number(aidRaw) : null,
      buildState: item.buildState != null ? String(item.buildState) : null,
      raw: item,
    };
  }

  async getStationRealKpi(stationCodes: string[]): Promise<FusionRealKpiItem[]> {
    if (stationCodes.length === 0) return [];
    const data = await this.postApi<FusionRealKpiItem[]>('/thirdData/getStationRealKpi', {
      stationCodes: stationCodes.join(','),
    });
    return Array.isArray(data) ? data : [];
  }

  async getDevList(stationCodes: string[]): Promise<FusionDeviceItem[]> {
    if (stationCodes.length === 0) return [];
    const data = await this.postApi<Array<Record<string, unknown>>>('/thirdData/getDevList', {
      stationCodes: stationCodes.join(','),
    });
    const arr = Array.isArray(data) ? data : [];
    return arr
      .map((d) => {
        const id = String(d.id ?? d.devId ?? '').trim();
        const stationCode = String(d.stationCode ?? '').trim();
        if (!id || !stationCode) return null;
        return {
          id,
          devName: String(d.devName ?? d.esnCode ?? id),
          stationCode,
          esnCode: String(d.esnCode ?? ''),
          devTypeId: Number(d.devTypeId ?? 1),
          invType: d.invType != null ? String(d.invType) : null,
          softwareVersion: d.softwareVersion != null ? String(d.softwareVersion) : null,
          raw: d,
        };
      })
      .filter((d): d is FusionDeviceItem => Boolean(d));
  }

  async getDevRealKpi(devIds: string[], devTypeId: number): Promise<FusionRealKpiItem[]> {
    if (devIds.length === 0) return [];
    const data = await this.postApi<FusionRealKpiItem[]>('/thirdData/getDevRealKpi', {
      devIds: devIds.join(','),
      devTypeId,
    });
    return Array.isArray(data) ? data : [];
  }

  async getKpiStationHour(
    stationCodes: string[],
    collectTimeMs: number
  ): Promise<FusionHistoryKpiItem[]> {
    if (stationCodes.length === 0) return [];
    const data = await this.postApi<FusionHistoryKpiItem[]>('/thirdData/getKpiStationHour', {
      stationCodes: stationCodes.join(','),
      collectTime: collectTimeMs,
    });
    return Array.isArray(data) ? data : [];
  }

  async getKpiStationDay(
    stationCodes: string[],
    collectTimeMs: number
  ): Promise<FusionHistoryKpiItem[]> {
    if (stationCodes.length === 0) return [];
    const data = await this.postApi<FusionHistoryKpiItem[]>('/thirdData/getKpiStationDay', {
      stationCodes: stationCodes.join(','),
      collectTime: collectTimeMs,
    });
    return Array.isArray(data) ? data : [];
  }
}
