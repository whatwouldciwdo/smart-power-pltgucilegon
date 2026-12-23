import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Plus, Power, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import { PixelGearIcon } from '../components/PixelIcons';
import { useLanguage } from '../i18n';

interface ApiKeyItem {
  id: number;
  name: string;
  keyPrefix: string;
  isActive: boolean;
  requestCount: number;
  lastUsedAt: string | null;
  createdBy: string;
  createdAt: string;
}

type OnlyMode = 'all' | 'summary' | 'solar' | 'grid' | 'isolar' | 'fusion';
type UnitMode = 'kW' | 'MW';

export function DataCenterApiPage() {
  const { tx } = useLanguage();
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [envKeysConfigured, setEnvKeysConfigured] = useState(0);
  const [newName, setNewName] = useState('Data Center PLTGU Cilegon');
  const [createdKey, setCreatedKey] = useState<{ name: string; apiKey: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [onlyMode, setOnlyMode] = useState<OnlyMode>('all');
  const [unitMode, setUnitMode] = useState<UnitMode>('kW');
  const [previewJson, setPreviewJson] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://10.8.140.120';

  const loadKeys = async () => {
    const res = await apiFetch<{ envKeysConfigured: number; keys: ApiKeyItem[] }>('/api/dc-admin/keys');
    setEnvKeysConfigured(res.envKeysConfigured);
    setKeys(res.keys);
  };

  const loadPreview = async (o = onlyMode, u = unitMode) => {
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

  useEffect(() => {
    loadKeys().catch((e) => setError(e instanceof Error ? e.message : 'Gagal memuat API Keys'));
    loadPreview();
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
          'API Key baru berhasil dibuat. Salin dan simpan sekarang karena tidak akan ditampilkan ulang.',
          'New API Key generated. Copy and store it now because it will not be shown again.'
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
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors on non-HTTPS LAN hosts
    }
  };

  const queryParams = new URLSearchParams();
  if (onlyMode !== 'all') queryParams.set('only', onlyMode);
  if (unitMode !== 'kW') queryParams.set('unit', unitMode);
  const qs = queryParams.toString();
  const endpointUrl = `${origin}/api/v1/dc/production${qs ? `?${qs}` : ''}`;
  const singleTagUrl = `${origin}/api/v1/dc/summary${unitMode === 'MW' ? '?unit=MW' : ''}`;
  const sampleKey = createdKey?.apiKey ?? '<API_KEY_ANDA>';
  const curlSnippet = `curl -s -H "x-api-key: ${sampleKey}" "${endpointUrl}"`;
  const psSnippet = `Invoke-RestMethod -Uri "${endpointUrl}" -Headers @{ "x-api-key" = "${sampleKey}" }`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="sp-liquid-glass rounded-[24px] p-5 sm:p-6 space-y-2">
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <PixelGearIcon className="h-3.5 w-3.5 text-[var(--sp-core)]" />
            {tx('Integrasi Data Center · Analog Tag Schema', 'Data Center Integration · Analog Tag Schema')}
          </span>
          <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
          <span className="tabular-num">
            {keys.filter((k) => k.isActive).length + envKeysConfigured} {tx('API Key aktif', 'active API keys')}
          </span>
        </div>
        <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
          {tx('API Data Center (Produksi Real-Time)', 'Data Center API (Real-Time Production)')}
        </h1>
        <p className="text-xs sm:text-sm text-[var(--sp-text-muted)] max-w-3xl">
          {tx(
            'Format standar Data Center (analog_id 9-digit, id_tag, name, satuan kW/MW, value_type, value, timestamp UTC, local_time WIB) untuk seluruh 7 meter lokal, 4 inverter iSolarCloud, dan Huawei FusionSolar.',
            'Standard Data Center format (9-digit analog_id, id_tag, name, kW/MW unit, value_type, value, UTC timestamp, WIB local_time) across all 7 local meters, 4 iSolarCloud inverters, and Huawei FusionSolar.'
          )}
        </p>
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
          <p className="text-[11px] text-[var(--sp-text-muted)]">
            {tx(
              'Simpan kunci ini sekarang untuk diberikan ke tim Data Center. Setelah halaman di-refresh, server hanya menyimpan hash SHA-256 demi keamanan.',
              'Save this key now to share with the Data Center team. After refresh, only its SHA-256 hash is kept on the server.'
            )}
          </p>
        </div>
      )}

      {/* 2-Column Workspace: API Key Manager + Live JSON Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Generate & Manage API Keys */}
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
                {keys.map((k) => (
                  <div key={k.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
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
                      <div className="mt-1 font-mono text-[11px] text-[var(--sp-text-muted)]">
                        {k.keyPrefix}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--sp-text-muted)] tabular-num">
                        {k.requestCount.toLocaleString('en-US')} req
                        {k.lastUsedAt
                          ? ` · ${tx('Terakhir:', 'Last:')} ${new Date(k.lastUsedAt).toLocaleString('id-ID')}`
                          : ` · ${tx('Belum dipakai', 'Unused')}`}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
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
                ))}
              </div>
            )}
          </div>

          {/* Ready-to-share Request Examples */}
          <div className="sp-liquid-glass rounded-[24px] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--sp-text)]">
              {tx('2. Contoh Cara Tarik dari Data Center', '2. Data Center Integration Examples')}
            </h2>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
                <span>Endpoint Semua Tag (Array JSON)</span>
                <button
                  type="button"
                  onClick={() => copyText('url', endpointUrl)}
                  className="font-semibold text-[var(--sp-core)] hover:underline"
                >
                  {copiedId === 'url' ? tx('Tersalin', 'Copied') : tx('Salin', 'Copy')}
                </button>
              </div>
              <code className="block overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--sp-text)]">
                {endpointUrl}
              </code>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
                <span>Endpoint 1 Object Total PLTS</span>
                <button
                  type="button"
                  onClick={() => copyText('single', singleTagUrl)}
                  className="font-semibold text-[var(--sp-core)] hover:underline"
                >
                  {copiedId === 'single' ? tx('Tersalin', 'Copied') : tx('Salin', 'Copy')}
                </button>
              </div>
              <code className="block overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--sp-text)]">
                {singleTagUrl}
              </code>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
                <span>cURL (Linux / Cron / Python / Grafana)</span>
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

            <p className="text-[11px] text-[var(--sp-text-muted)]">
              {tx(
                'Bisa juga ambil 1 tag spesifik lewat ?id_tag=SP_PLTS_TOTAL_KW atau ?analog_id=910000001.',
                'You can also fetch a single tag using ?id_tag=SP_PLTS_TOTAL_KW or ?analog_id=910000001.'
              )}
            </p>
          </div>
        </section>

        {/* Right: Live JSON Response Preview */}
        <section className="xl:col-span-7 sp-liquid-glass rounded-[24px] p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                {tx('Preview Respons JSON Real-Time', 'Live JSON Response Preview')}
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                {tx('Format pasti yang diterima Data Center (analog_id 9 digit).', 'Exact payload returned to the Data Center (9-digit analog_id).')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadPreview()}
              disabled={loadingPreview}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3.5 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingPreview ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          </div>

          {/* Filter & Unit Switchers */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-full bg-[var(--sp-surface-2)] p-1">
              {(
                [
                  { id: 'all', label: tx('Semua', 'All') },
                  { id: 'summary', label: tx('Total Saja', 'Totals') },
                  { id: 'solar', label: tx('PLTS Saja', 'Solar') },
                  { id: 'grid', label: 'Grid' },
                  { id: 'isolar', label: 'iSolarCloud' },
                  { id: 'fusion', label: 'FusionSolar' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setOnlyMode(m.id);
                    loadPreview(m.id, unitMode);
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

            <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
              {(['kW', 'MW'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => {
                    setUnitMode(u);
                    loadPreview(onlyMode, u);
                  }}
                  className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold ${
                    unitMode === u
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)]'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          <pre className="flex-1 min-h-[420px] max-h-[620px] overflow-auto rounded-2xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] p-4 font-mono text-[11.5px] leading-relaxed text-[var(--sp-text)]">
            {previewJson || '// Memuat preview...'}
          </pre>
        </section>
      </div>
    </div>
  );
}
