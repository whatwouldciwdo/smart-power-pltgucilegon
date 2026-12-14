import crypto from 'node:crypto';

export interface ISolarApiEnvelope<T = unknown> {
  req_serial_num?: string;
  result_code: string | number;
  result_msg: string;
  result_data: T;
}

export interface ISolarCredentials {
  gatewayUrl: string;
  appkey: string;
  accessKey: string;
  accessToken?: string;
}

export interface TokenExchangeResult {
  access_token: string;
  refresh_token: string;
  expires_in: number | string;
  token_type?: string;
  auth_ps_list?: string[];
  auth_user?: number;
  result_code?: string;
}

export interface RefreshTokenResult {
  code?: string;
  access_token: string;
  refresh_token: string;
  expires_in: number | string;
  token_type?: string;
}

export interface ISolarPlantMeta {
  ps_id: number;
  ps_name: string;
  ps_type?: number;
  online_status?: number;
  valid_flag?: number;
  grid_connection_status?: number;
  ps_fault_status?: number;
  connect_type?: number;
  ps_location?: string;
  latitude?: number;
  longitude?: number;
  install_date?: string;
  ps_current_time_zone?: string;
}

export interface ISolarDeviceMeta {
  ps_key: string;
  ps_id: number;
  uuid?: number;
  device_sn?: string;
  device_name?: string;
  device_type: number;
  type_name?: string;
  device_model_code?: string;
  dev_status?: string;
  dev_fault_status?: number;
  communication_dev_sn?: string;
}

export const PLANT_POINT_IDS = [
  '83033', // Plant Power (W)
  '83067', // Total Active Power of PV (W)
  '83002', // Inverter AC Power (W)
  '83022', // Daily Yield of Plant (Wh)
  '83024', // Plant Total Yield (Wh)
  '83025', // Plant Equivalent Hours (h)
  '83023', // Plant PR
  '83016', // Plant Ambient Temp (C)
  '83017', // Plant Module Temp (C)
  '83012', // P-radiation-H (W/m2)
];

export const INVERTER_POINT_IDS = [
  '1',  // Yield Today (Wh)
  '2',  // Total Yield (Wh)
  '24', // Total Active Power (W)
  '14', // Total DC Power (W)
  '25', // Total Reactive Power (var)
  '26', // Total Power Factor
  '27', // Grid Frequency (Hz)
  '29', // Operating status
  '4',  // Internal Air Temperature (C)
  '15', '16', '17', // V_AB, V_BC, V_CA
  '18', '19', '20', // V_A, V_B, V_C
  '21', '22', '23', // I_A, I_B, I_C
  '5', '6', '7', '8', '9', '10', // MPPT1-3 V & I
];

export class ISolarApiError extends Error {
  constructor(
    message: string,
    public readonly resultCode?: string | number,
    public readonly endpoint?: string
  ) {
    super(message);
  }
}

export class ISolarClient {
  private baseUrl: string;
  private appkey: string;
  private accessKey: string;
  private accessToken?: string;

  constructor(creds: ISolarCredentials) {
    this.baseUrl = creds.gatewayUrl.replace(/\/+$/, '');
    this.appkey = creds.appkey;
    this.accessKey = creds.accessKey;
    this.accessToken = creds.accessToken;
  }

  private async post<T>(
    path: string,
    body: Record<string, unknown>,
    withAuth = true
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json;charset=UTF-8',
      'x-access-key': this.accessKey,
    };
    if (withAuth && this.accessToken) {
      headers['Authorization'] = `Bearer ${this.accessToken}`;
    }

    const payload = {
      appkey: this.appkey,
      lang: '_en_US',
      timestamp: String(Date.now()),
      nonce: crypto.randomBytes(16).toString('hex'),
      ...body,
    };

    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });

    const rawText = await res.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new ISolarApiError(
        `iSolarCloud ${path} returned non-JSON HTTP ${res.status}: ${rawText.slice(0, 200)}`,
        res.status,
        path
      );
    }

    if (!res.ok) {
      throw new ISolarApiError(
        `HTTP ${res.status} on ${path}: ${rawText.slice(0, 300)}`,
        res.status,
        path
      );
    }

    // Some OAuth/gateway responses may return access_token directly without wrapper
    if (parsed.result_code === undefined && parsed.access_token) {
      return parsed as T;
    }

    if (String(parsed.result_code) !== '1') {
      const code = parsed.result_code ?? parsed.code ?? parsed.status ?? parsed.error ?? 'unknown';
      const msg =
        parsed.result_msg ??
        parsed.msg ??
        parsed.message ??
        parsed.error_description ??
        rawText.slice(0, 300);
      throw new ISolarApiError(
        `iSolarCloud ${path} failed [${String(code)}]: ${String(msg)}`,
        String(code),
        path
      );
    }
    return parsed.result_data as T;
  }

  async exchangeAuthorizationCode(code: string, redirectUri: string): Promise<TokenExchangeResult> {
    const data = await this.post<TokenExchangeResult>(
      '/openapi/apiManage/token',
      {
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      },
      false
    );
    if (data.result_code && String(data.result_code) !== '1') {
      throw new ISolarApiError(`Token exchange code=${data.result_code}`, data.result_code, '/openapi/apiManage/token');
    }
    return data;
  }

  async refreshToken(refreshToken: string): Promise<RefreshTokenResult> {
    const data = await this.post<RefreshTokenResult>(
      '/openapi/apiManage/refreshToken',
      { refresh_token: refreshToken },
      false
    );
    if (data.code && String(data.code) !== '1') {
      throw new ISolarApiError(`Refresh token code=${data.code}`, data.code, '/openapi/apiManage/refreshToken');
    }
    return data;
  }

  async queryPlantList(page = 1, size = 100): Promise<{ row_count: number; pageList: ISolarPlantMeta[] }> {
    return this.post('/openapi/platform/queryPowerStationList', {
      page,
      size,
      valid_flag: '1,3',
    });
  }

  async queryDeviceList(
    psId: number | string,
    page = 1,
    size = 100
  ): Promise<{ row_count: number; pageList: ISolarDeviceMeta[] }> {
    return this.post('/openapi/platform/getDeviceListByPsId', {
      ps_id: String(psId),
      page,
      size,
      is_virtual_unit: '0',
    });
  }

  async getPlantRealTimeData(psIdList: string[], pointIdList = PLANT_POINT_IDS) {
    return this.post<{
      device_point_list?: Array<Record<string, unknown>>;
      fail_ps_id_list?: string[];
    }>('/openapi/platform/getPowerStationRealTimeData', {
      ps_id_list: psIdList,
      point_id_list: pointIdList,
      is_get_point_dict: '0',
      is_get_revenue: '0',
    });
  }

  async getDeviceRealTimeData(
    psKeyList: string[],
    deviceType = 1,
    pointIdList = INVERTER_POINT_IDS
  ) {
    return this.post<{
      device_point_list?: Array<Record<string, unknown>>;
      fail_ps_key_list?: string[];
      illegal_ps_key_list?: string[];
    }>('/openapi/platform/getDeviceRealTimeData', {
      ps_key_list: psKeyList,
      device_type: deviceType,
      point_id_list: pointIdList,
      is_get_point_dict: '0',
    });
  }

  async getPlantMinuteData(
    psIdList: string[],
    startStamp: string,
    endStamp: string,
    minuteInterval = '5',
    pointIds = PLANT_POINT_IDS
  ) {
    return this.post<Record<string, Array<Record<string, unknown>>>>(
      '/openapi/platform/getPowerStationPointMinuteDataList',
      {
        ps_id_list: psIdList,
        start_time_stamp: startStamp,
        end_time_stamp: endStamp,
        minute_interval: minuteInterval,
        points: pointIds.map((id) => `p${id}`).join(','),
        is_get_point_dict: '0',
      }
    );
  }

  async getDeviceMinuteData(
    psKeyList: string[],
    startStamp: string,
    endStamp: string,
    minuteInterval = '5',
    pointIds = INVERTER_POINT_IDS
  ) {
    return this.post<Record<string, Array<Record<string, unknown>>>>(
      '/openapi/platform/getDevicePointMinuteDataList',
      {
        ps_key_list: psKeyList,
        start_time_stamp: startStamp,
        end_time_stamp: endStamp,
        minute_interval: minuteInterval,
        points: pointIds.map((id) => `p${id}`).join(','),
        is_get_point_dict: '0',
      }
    );
  }

  async getMqttConfig() {
    return this.post<{
      mqtt_type: string;
      mqtt_url_list: string[];
      mqtt_username: string;
      mqtt_password: string;
      mqtt_rsa_public_key: string;
      code: string;
    }>('/openapi/platform/datasubscribe/getConfig', {});
  }

  async startLiveDataUpload(snList: string[], second = 60) {
    return this.post<{
      success_list?: Array<{ sn: string; topic: string }>;
      fail_list?: Array<{ sn: string; code: number }>;
    }>('/openapi/platform/datasubscribe/start', {
      second: Math.max(60, second),
      sn_list: snList,
      upload_method: 1,
    });
  }
}
