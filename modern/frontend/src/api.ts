import { useEffect, useRef, useState } from 'react';
import type { MeterCode, MeterSnapshot } from './types';

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export function fmtNum(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '--';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function useTelemetrySocket(enabled: boolean) {
  const [liveMeters, setLiveMeters] = useState<Partial<Record<MeterCode, MeterSnapshot>>>({});
  const [lastISolarUpdate, setLastISolarUpdate] = useState<string | null>(null);
  const [lastFusionUpdate, setLastFusionUpdate] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let ws: WebSocket | null = null;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws/telemetry`);

      ws.onopen = () => {
        if (!disposed) setConnected(true);
      };
      ws.onclose = () => {
        if (disposed) return;
        setConnected(false);
        timerRef.current = window.setTimeout(connect, 2500);
      };
      ws.onerror = () => {
        ws?.close();
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as
            | { type: 'snapshot'; meters: Record<MeterCode, MeterSnapshot> }
            | { type: 'meter_update'; meter: MeterSnapshot }
            | { type: 'isolar_update'; ts: string }
            | { type: 'fusionsolar_update'; ts: string };
          if (msg.type === 'snapshot') {
            setLiveMeters(msg.meters);
          } else if (msg.type === 'meter_update') {
            setLiveMeters((prev) => ({
              ...prev,
              [msg.meter.meter_code]: msg.meter,
            }));
          } else if (msg.type === 'isolar_update') {
            setLastISolarUpdate(msg.ts);
          } else if (msg.type === 'fusionsolar_update') {
            setLastFusionUpdate(msg.ts);
          }
        } catch {
          // ignore malformed frames
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      ws?.close();
    };
  }, [enabled]);

  return { liveMeters, lastISolarUpdate, lastFusionUpdate, connected };
}
