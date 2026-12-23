import { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Plus, Power, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import { PixelGearIcon } from '../components/PixelIcons';
import { useLanguage } from '../i18n';

interface ApiKeyItem {
  id: number;
  name: string;
  keyPrefix: string;
  apiKey: string | null;
  isActive: boolean;
  requestCount: number;
  lastUsedAt: string | null;
  createdBy: string;
  createdAt: string;
}

type OnlyMode = 'core' | 'all' | 'inverters' | 'summary' | 'isolar' | 'fusion' | 'meters' | 'energy';
type UnitMode = 'kW' | 'MW';
type PreviewTab = 'live' | 'history';

const HISTORY_TAG_OPTIONS = [
  { id: '910000001', label: '910000001 · Total PLTS Gabungan (Daya)' },
  { id: '910000011', label: '910000011 · Total Energi Kumulatif PLTS' },
  { id: '910000003', label: '910000003 · Total iSolarCloud (Daya)' },
  { id: '910000014', label: '910000014 · Total Energi Kumulatif iSolarCloud' },
  { id: '910000004', label: '910000004 · Total Huawei FusionSolar (Daya)' },
  { id: '910000016', label: '910000016 · Total Energi Kumulatif FusionSolar' },
  { id: '910001006', label: '910001006 · Meter Grid U1 (Daya)' },
  { id: '910001007', label: '910001007 · Meter Grid U2 (Daya)' },
  { id: '910001001', label: '910001001 · Meter PLTS ADMIN (Daya)' },
  { id: '910002003', label: '910002003 · iSolarCloud SG50CX|H2 (Daya)' },
];

export function DataCenterApiPage() {
  const { tx } = useLanguage();
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [requireApiKey, setRequireApiKey] = useState(false);
  const [envKeysConfigured, setEnvKeysConfigured] = useState(0);
  const [newName, setNewName] = useState('Data Center PLTGU Cilegon');
  const [createdKey, setCreatedKey] = useState<{ name: string; apiKey: string } | null>(null);
  const [revealedIds, setRevealedIds] = useState<Record<number, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [previewTab, setPreviewTab] = useState<PreviewTab>('live');
  const [onlyMode, setOnlyMode] = useState<OnlyMode>('core');
  const [unitMode, setUnitMode] = useState<UnitMode>('kW');

  const today = new Date().toISOString().slice(0, 10);
  const [histAnalogId, setHistAnalogId] = useState('910000001');
  const [histStart, setHistStart] = useState(today);
  const [histEnd, setHistEnd] = useState(today);
  const [histInterval, setHistInterval] = useState<'hour' | 'raw'>('hour');

  const [previewJson, setPreviewJson] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://10.8.140.120';

  const loadKeys = async () => {
    const res = await apiFetch<{
      requireApiKey: boolean;
      envKeysConfigured: number;
      keys: ApiKeyItem[];
    }>('/api/dc-admin/keys');
    setRequireApiKey(Boolean(res.requireApiKey));
    setEnvKeysConfigured(res.envKeysConfigured);
    setKeys(res.keys);
  };

  const handleToggleRequireKey = async () => {
    const next = !requireApiKey;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ requireApiKey: boolean }>('/api/dc-admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ requireApiKey: next }),
      });
      setRequireApiKey(res.requireApiKey);
      setNotice(
        res.requireApiKey
          ? tx(
              'Autentikasi API Key diaktifkan. Request tanpa header x-api-key akan ditolak (401).',
              'API Key authentication enabled. Requests without x-api-key will be rejected (401).'
            )
          : tx(
              'Autentikasi API Key dimatikan. Endpoint /api/v1/dc/* dapat langsung diakses dari LAN tanpa x-api-key.',
              'API Key authentication disabled. /api/v1/dc/* endpoints can be accessed directly on the LAN without x-api-key.'
            )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah pengaturan API Key');
    } finally {
      setBusy(false);
    }
  };

  const loadLivePreview = async (o = onlyMode, u = unitMode) => {
    setLoadingPreview(true);
    try {
      const data = await apiFetch<unknown>(
        `/api/dc-admin/preview?only=${encodeURIComponent(o)}&unit=${encodeURIComponent(u)}`
      );
      setPreviewJson(JSON.stringify(data, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat preview JSON');
    } finally {
      setLoadingPreview(false);
    }
  };

  const loadHistoryPreview = async (
    aid = histAnalogId,
    s = histStart,
    e = histEnd,
    u = unitMode,
    iv = histInterval
  ) => {
    setLoadingPreview(true);
    try {
      const data = await apiFetch<unknown>(
        `/api/dc-admin/history-preview?analog_id=${encodeURIComponent(aid)}&start=${s}&end=${e}&unit=${u}&interval=${iv}`
      );
      setPreviewJson(JSON.stringify(data, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat preview histori');
    } finally {
      setLoadingPreview(false);
    }
  };

  useEffect(() => {
    loadKeys().catch((e) => setError(e instanceof Error ? e.message : 'Gagal memuat API Keys'));
    loadLivePreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ name: string; apiKey: string }>('/api/dc-admin/keys', {
        method: 'POST',
        body: JSON.stringify({ name: newName.trim() }),
      });
      setCreatedKey({ name: res.name, apiKey: res.apiKey });
      setNotice(
        tx(
          'API Key baru berhasil dibuat dan tersimpan terenkripsi. Anda dapat melihat atau menyalinnya kapan saja dari daftar di bawah.',
          'New API Key generated and securely encrypted. You can reveal or copy it anytime from the issued list below.'
        )
      );
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat API Key');
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (id: number) => {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/dc-admin/keys/${id}/toggle`, { method: 'PATCH', body: JSON.stringify({}) });
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah status API Key');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: number, name: string) => {
    if (!window.confirm(tx(`Hapus permanen API Key "${name}"?`, `Permanently delete API Key "${name}"?`))) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/dc-admin/keys/${id}`, { method: 'DELETE' });
      setNotice(tx(`API Key "${name}" telah dihapus.`, `API Key "${name}" deleted.`));
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus API Key');
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const queryParams = new URLSearchParams();
  if (onlyMode !== 'core') queryParams.set('only', onlyMode);
  if (unitMode !== 'kW') queryParams.set('unit', unitMode);
  const qs = queryParams.toString();

  const liveEndpointUrl = `${origin}/api/v1/dc/summary${qs ? `?${qs}` : ''}`;
  const historyEndpointUrl = `${origin}/api/v1/dc/history?analog_id=${histAnalogId}&start=${histStart}&end=${histEnd}&interval=${histInterval}${unitMode === 'MW' ? '&unit=MW' : ''}`;
  const activeEndpointUrl = previewTab === 'live' ? liveEndpointUrl : historyEndpointUrl;

  const invertersOnlyUrl = `${origin}/api/v1/dc/summary?only=inverters${unitMode === 'MW' ? '&unit=MW' : ''}`;
  const arrayEndpointUrl = `${origin}/api/v1/dc/production${qs ? `?${qs}` : ''}`;
  const firstVisibleActiveKey = keys.find((k) => k.isActive && k.apiKey)?.apiKey ?? null;
  const sampleKey = createdKey?.apiKey ?? firstVisibleActiveKey ?? '<API_KEY_ANDA>';
  const curlSnippet = requireApiKey
    ? `curl -s -H "x-api-key: ${sampleKey}" "${activeEndpointUrl}"`
    : `curl -s "${activeEndpointUrl}"`;
  const psSnippet = requireApiKey
    ? `Invoke-RestMethod -Uri "${activeEndpointUrl}" -Headers @{ "x-api-key" = "${sampleKey}" }`
    : `Invoke-RestMethod -Uri "${activeEndpointUrl}"`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="sp-liquid-glass rounded-[24px] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <PixelGearIcon className="h-3.5 w-3.5 text-[var(--sp-core)]" />
              {tx('Gateway Telemetri · REST API v1', 'Telemetry Gateway · REST API v1')}
            </span>
            <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 normal-case tracking-normal font-medium">
              <span
                className={`h-[6px] w-[6px] rounded-[1px] ${
                  requireApiKey ? 'bg-[#3B38F2]' : 'bg-emerald-500'
                }`}
                aria-hidden="true"
              />
              {requireApiKey
                ? tx('Mode: Wajib API Key', 'Mode: API Key Required')
                : tx('Mode: Akses Terbuka LAN (Tanpa API Key)', 'Mode: Open LAN Access (No API Key)')}
            </span>
          </div>
          <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
            {tx('API Data Center', 'Data Center API')}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--sp-text-muted)] max-w-2xl">
            {tx(
              'Akses baca untuk sinkronisasi telemetri pembangkitan dan arsip historis ke Data Center PLTGU Cilegon.',
              'Read-only feed for synchronizing generation telemetry and historical archives with the PLTGU Cilegon Data Center.'
            )}
          </p>
        </div>

        {/* Wajib API Key ON/OFF Switch */}
        <div className="sp-liquid-glass-subtle rounded-2xl px-4 py-3 flex items-center justify-between gap-4 shrink-0 self-start lg:self-center">
          <div>
            <div className="text-xs font-semibold text-[var(--sp-text)]">
              {tx('Wajib API Key', 'Require API Key')}
            </div>
            <div className="text-[11px] text-[var(--sp-text-muted)]">
              {requireApiKey
                ? tx('Aktif (header x-api-key wajib)', 'On (x-api-key header required)')
                : tx('Nonaktif (akses langsung tanpa key)', 'Off (direct access without key)')}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={requireApiKey}
            disabled={busy}
            onClick={handleToggleRequireKey}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
              requireApiKey ? 'bg-[var(--sp-core)]' : 'bg-[var(--sp-border-strong)]/60'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                requireApiKey ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      {notice && (
        <div role="status" className="rounded-xl border border-[var(--sp-ok-text)]/40 bg-[var(--sp-ok-bg)] px-4 py-2.5 text-xs font-medium text-[var(--sp-ok-text)]">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-[var(--sp-err-text)]/40 bg-[var(--sp-err-bg)] px-4 py-2.5 text-xs font-medium text-[var(--sp-err-text)]">
          {error}
        </div>
      )}

      {/* Newly Created Key Banner (Shown Once) */}
      {createdKey && (
        <div className="sp-liquid-glass rounded-[24px] border border-[var(--sp-core)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--sp-text)]">
              <KeyRound className="h-4 w-4 text-[var(--sp-core)]" aria-hidden="true" />
              <span>
                {tx(`API Key Baru: ${createdKey.name}`, `New API Key: ${createdKey.name}`)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => copyText('new-key', createdKey.apiKey)}
              className="sp-cobalt-btn inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold"
            >
              {copiedId === 'new-key' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedId === 'new-key' ? tx('Tersalin', 'Copied') : tx('Salin API Key', 'Copy API Key')}
            </button>
          </div>
          <code className="block w-full overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-4 py-3 font-mono text-xs text-[var(--sp-core)] select-all">
            {createdKey.apiKey}
          </code>
        </div>
      )}

      {/* 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: API Key Manager + Integration Snippets */}
        <section className="xl:col-span-5 space-y-5">
          <form onSubmit={handleCreateKey} className="sp-liquid-glass rounded-[24px] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--sp-text)]">
              {tx('1. Buat API Key Baru', '1. Generate New API Key')}
            </h2>
            <div className="space-y-1.5">
              <label htmlFor="dc-key-name" className="block text-xs font-semibold text-[var(--sp-text)]">
                {tx('Nama Klien / Server', 'Client / Server Label')}
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="dc-key-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Data Center PLTGU Cilegon"
                  className="flex-1 min-w-[180px] min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
                <button
                  type="submit"
                  disabled={busy || !newName.trim()}
                  className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {tx('Buat Key', 'Generate')}
                </button>
              </div>
            </div>
            {envKeysConfigured > 0 && (
              <p className="text-[11px] text-[var(--sp-text-muted)]">
                {tx(
                  `Terdapat juga ${envKeysConfigured} API Key statis aktif dari variabel .env (DC_API_KEY).`,
                  `${envKeysConfigured} static API key(s) from .env (DC_API_KEY) are also active.`
                )}
              </p>
            )}
          </form>

          <div className="sp-liquid-glass rounded-[24px] overflow-hidden">
            <div className="border-b border-[var(--sp-border)] px-5 py-3.5 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                {tx('Daftar API Key', 'Issued API Keys')} ({keys.length})
              </h2>
            </div>
            {keys.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--sp-text-muted)]">
                {tx('Belum ada API Key yang dibuat. Klik "Buat Key" di atas.', 'No API keys generated yet. Click "Generate" above.')}
              </div>
            ) : (
              <div className="divide-y divide-[var(--sp-border)]">
                {keys.map((k) => {
                  const isRevealed = Boolean(revealedIds[k.id]);
                  const canReveal = Boolean(k.apiKey);
                  return (
                    <div key={k.id} className="px-5 py-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-[6px] w-[6px] rounded-[1px] shrink-0 ${
                                k.isActive ? 'bg-emerald-500' : 'border border-[var(--sp-border-strong)]'
                              }`}
                              aria-hidden="true"
                            />
                            <span className="text-xs font-semibold text-[var(--sp-text)] truncate">
                              {k.name}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--sp-text-muted)] tabular-num">
                            {k.requestCount.toLocaleString('en-US')} req
                            {k.lastUsedAt
                              ? ` · ${tx('Terakhir:', 'Last:')} ${new Date(k.lastUsedAt).toLocaleString('id-ID')}`
                              : ` · ${tx('Belum dipakai', 'Unused')}`}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {canReveal && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedIds((prev) => ({ ...prev, [k.id]: !prev[k.id] }))
                                }
                                title={isRevealed ? tx('Sembunyikan Key', 'Hide Key') : tx('Lihat Full Key', 'Reveal Full Key')}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => k.apiKey && copyText(`key-${k.id}`, k.apiKey)}
                                title={tx('Salin API Key', 'Copy API Key')}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] text-[var(--sp-text-muted)] hover:text-[var(--sp-core)]"
                              >
                                {copiedId === `key-${k.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => handleToggle(k.id)}
                            disabled={busy}
                            title={k.isActive ? tx('Nonaktifkan', 'Disable') : tx('Aktifkan', 'Enable')}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
                          >
                            <Power className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(k.id, k.name)}
                            disabled={busy}
                            title={tx('Hapus permanen', 'Delete permanently')}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] text-[var(--sp-err-text)] hover:bg-[var(--sp-err-bg)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--sp-text)] overflow-x-auto select-all">
                        {isRevealed && k.apiKey ? k.apiKey : k.keyPrefix}
                      </div>
                      {!canReveal && (
                        <div className="text-[10px] text-[var(--sp-text-muted)]">
                          {tx(
                            'Key lama (hanya tersimpan hash). Buat key baru jika ingin bisa dilihat ulang.',
                            'Legacy key (hash only). Generate a new key to enable reveal.'
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Request Snippets */}
          <div className="sp-liquid-glass rounded-[24px] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--sp-text)]">
              {tx('2. Endpoint Siap Pakai untuk Data Center', '2. Ready-to-Use Data Center Endpoints')}
            </h2>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
                <span>1 Timestamp · Object Key per Tag (Semua Parameter)</span>
                <button
                  type="button"
                  onClick={() => copyText('pwr-sum', liveEndpointUrl)}
                  className="font-semibold text-[var(--sp-core)] hover:underline"
                >
                  {copiedId === 'pwr-sum' ? tx('Tersalin', 'Copied') : tx('Salin', 'Copy')}
                </button>
              </div>
              <code className="block overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--sp-text)]">
                {liveEndpointUrl}
              </code>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
                <span>Khusus Semua Parameter Inverter (Sungrow + Huawei)</span>
                <button
                  type="button"
                  onClick={() => copyText('inv-sum', invertersOnlyUrl)}
                  className="font-semibold text-[var(--sp-core)] hover:underline"
                >
                  {copiedId === 'inv-sum' ? tx('Tersalin', 'Copied') : tx('Salin', 'Copy')}
                </button>
              </div>
              <code className="block overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--sp-text)]">
                {invertersOnlyUrl}
              </code>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
                <span>Format Array Alternatif (Legacy / Production)</span>
                <button
                  type="button"
                  onClick={() => copyText('arr-sum', arrayEndpointUrl)}
                  className="font-semibold text-[var(--sp-core)] hover:underline"
                >
                  {copiedId === 'arr-sum' ? tx('Tersalin', 'Copied') : tx('Salin', 'Copy')}
                </button>
              </div>
              <code className="block overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--sp-text)]">
                {arrayEndpointUrl}
              </code>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
                <span>cURL ({previewTab === 'live' ? 'Live / Kumulatif' : 'Histori Tanggal'})</span>
                <button
                  type="button"
                  onClick={() => copyText('curl', curlSnippet)}
                  className="font-semibold text-[var(--sp-core)] hover:underline"
                >
                  {copiedId === 'curl' ? tx('Tersalin', 'Copied') : tx('Salin', 'Copy')}
                </button>
              </div>
              <code className="block overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--sp-text)]">
                {curlSnippet}
              </code>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
                <span>PowerShell (Windows Server)</span>
                <button
                  type="button"
                  onClick={() => copyText('ps', psSnippet)}
                  className="font-semibold text-[var(--sp-core)] hover:underline"
                >
                  {copiedId === 'ps' ? tx('Tersalin', 'Copied') : tx('Salin', 'Copy')}
                </button>
              </div>
              <code className="block overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--sp-text)]">
                {psSnippet}
              </code>
            </div>
          </div>
        </section>

        {/* Right: Live & Historical JSON Preview */}
        <section className="xl:col-span-7 sp-liquid-glass rounded-[24px] p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
              <button
                type="button"
                onClick={() => {
                  setPreviewTab('live');
                  loadLivePreview(onlyMode, unitMode);
                }}
                className={`min-h-[34px] rounded-full px-4 text-xs font-semibold ${
                  previewTab === 'live'
                    ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                    : 'text-[var(--sp-text-muted)]'
                }`}
              >
                {tx('Live & Energi Kumulatif', 'Live & Cumulative Energy')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewTab('history');
                  loadHistoryPreview(histAnalogId, histStart, histEnd, unitMode, histInterval);
                }}
                className={`min-h-[34px] rounded-full px-4 text-xs font-semibold ${
                  previewTab === 'history'
                    ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                    : 'text-[var(--sp-text-muted)]'
                }`}
              >
                {tx('Histori Rentang Tanggal', 'Date-Range History')}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
                {(['kW', 'MW'] as const).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => {
                      setUnitMode(u);
                      if (previewTab === 'live') loadLivePreview(onlyMode, u);
                      else loadHistoryPreview(histAnalogId, histStart, histEnd, u, histInterval);
                    }}
                    className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold ${
                      unitMode === u
                        ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                        : 'text-[var(--sp-text-muted)]'
                    }`}
                  >
                    {u === 'kW' ? 'kW / kWh' : 'MW / MWh'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  previewTab === 'live'
                    ? loadLivePreview()
                    : loadHistoryPreview()
                }
                disabled={loadingPreview}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3.5 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingPreview ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh
              </button>
            </div>
          </div>

          {previewTab === 'live' ? (
            <div className="inline-flex flex-wrap rounded-full bg-[var(--sp-surface-2)] p-1 self-start">
              {(
                [
                  { id: 'core', label: tx('Total + 7 Meter + 4 Inverter', 'Total + 7 Meters + 4 Inverters') },
                  { id: 'all', label: tx('Semua Parameter', 'All Params') },
                  { id: 'inverters', label: tx('Semua Inverter', 'All Inverters') },
                  { id: 'summary', label: tx('Total Saja', 'Totals') },
                  { id: 'isolar', label: 'iSolarCloud' },
                  { id: 'fusion', label: 'FusionSolar' },
                  { id: 'meters', label: tx('7 Meter Lokal', '7 Local Meters') },
                  { id: 'energy', label: tx('Energi', 'Energy') },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setOnlyMode(m.id);
                    loadLivePreview(m.id, unitMode);
                  }}
                  className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold ${
                    onlyMode === m.id
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-2.5">
              <div className="flex-1 min-w-[220px]">
                <label htmlFor="dc-hist-tag" className="mb-1 block text-[11px] font-semibold text-[var(--sp-text-muted)]">
                  analog_id / Tag
                </label>
                <select
                  id="dc-hist-tag"
                  value={histAnalogId}
                  onChange={(e) => {
                    setHistAnalogId(e.target.value);
                    loadHistoryPreview(e.target.value, histStart, histEnd, unitMode, histInterval);
                  }}
                  className="w-full min-h-[38px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                >
                  {HISTORY_TAG_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="dc-hist-start" className="mb-1 block text-[11px] font-semibold text-[var(--sp-text-muted)]">
                  {tx('Dari', 'From')}
                </label>
                <input
                  id="dc-hist-start"
                  type="date"
                  value={histStart}
                  onChange={(e) => setHistStart(e.target.value)}
                  className="min-h-[38px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-2.5 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div>
                <label htmlFor="dc-hist-end" className="mb-1 block text-[11px] font-semibold text-[var(--sp-text-muted)]">
                  {tx('Sampai', 'To')}
                </label>
                <input
                  id="dc-hist-end"
                  type="date"
                  value={histEnd}
                  onChange={(e) => setHistEnd(e.target.value)}
                  className="min-h-[38px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-2.5 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div>
                <label htmlFor="dc-hist-iv" className="mb-1 block text-[11px] font-semibold text-[var(--sp-text-muted)]">
                  Interval
                </label>
                <select
                  id="dc-hist-iv"
                  value={histInterval}
                  onChange={(e) => {
                    const iv = e.target.value as 'hour' | 'raw';
                    setHistInterval(iv);
                    loadHistoryPreview(histAnalogId, histStart, histEnd, unitMode, iv);
                  }}
                  className="min-h-[38px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-2.5 text-xs text-[var(--sp-text)]"
                >
                  <option value="hour">{tx('Per-Jam (Ringkas)', 'Hourly')}</option>
                  <option value="raw">Raw (Detik/Menit)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => loadHistoryPreview()}
                className="sp-cobalt-btn min-h-[38px] rounded-full px-4 text-xs font-semibold"
              >
                {tx('Tampilkan', 'Load')}
              </button>
            </div>
          )}

          <pre className="flex-1 min-h-[420px] max-h-[620px] overflow-auto rounded-2xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] p-4 font-mono text-[11.5px] leading-relaxed text-[var(--sp-text)]">
            {previewJson || '// Memuat preview...'}
          </pre>
        </section>
      </div>
    </div>
  );
}
