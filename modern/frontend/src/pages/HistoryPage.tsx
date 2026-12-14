import { useEffect, useState } from 'react';
import { apiFetch, fmtNum } from '../api';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { PixelDownloadIcon, PixelSearchIcon } from '../components/PixelIcons';
import { TimeSeriesChart } from '../components/TimeSeriesChart';
import { useLanguage } from '../i18n';
import type { HistoryResponse, MeterCode, MeterWithLive } from '../types';

interface HistoryPageProps {
  meters: MeterWithLive[];
}

export function HistoryPage({ meters }: HistoryPageProps) {
  const { tx } = useLanguage();
  const [meter, setMeter] = useState<MeterCode>(meters[0]?.code ?? 'U1');
  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchHistory = async (targetMeter = meter) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<HistoryResponse>(
        `/api/history?meter=${targetMeter}&start=${startDate}&end=${endDate}&limit=3000`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data histori');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory(meter);
  }, []);

  const stats = data?.stats;
  const deltaEnergy =
    stats?.maxEnergy != null && stats?.minEnergy != null
      ? stats.maxEnergy - stats.minEnergy
      : null;

  return (
    <div className="space-y-6">
      {/* Structured Header + Export CTA */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center rounded-full bg-[var(--sp-core-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--sp-core-soft-text)]">
            {tx('Arsip Telemetri PostgreSQL', 'PostgreSQL Telemetry Archive')}
          </div>
          <h1 className="text-[28px] sm:text-[36px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
            {tx('Analitik & Histori Data', 'Analytics & Historical Data')}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--sp-text-muted)] max-w-2xl">
            {tx(
              'Kueri data historis terindeks untuk 7 meter lokal beserta export Excel (.xlsx) Raw dan Resume.',
              'Query indexed historical telemetry for all 7 local meters with Raw and Resume Excel (.xlsx) export.'
            )}
          </p>
        </div>

        <a
          href={`/api/history/export.xlsx?meter=${meter}&start=${startDate}&end=${endDate}`}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-5 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)] shadow-xs"
        >
          <PixelDownloadIcon className="h-3.5 w-3.5" />
          {tx('Unduh Excel (.xlsx)', 'Download Excel (.xlsx)')}
        </a>
      </div>

      {/* Unified Meter Selector & Date Filter Panel */}
      <div className="sp-liquid-glass rounded-[24px] p-5 space-y-4">
        <div className="flex flex-wrap gap-2 border-b border-[var(--sp-border)] pb-4" role="group" aria-label="Pilih meter">
          {meters.map((m) => {
            const active = meter === m.code;
            const shortName = m.name
              .replace('kWh Meter ', '')
              .replace('Eksisting ', '')
              .replace('PLTS ', '');
            return (
              <button
                key={m.code}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setMeter(m.code);
                  fetchHistory(m.code);
                }}
                className={`min-h-[40px] rounded-full px-3.5 py-1.5 text-xs font-semibold border transition-colors ${
                  active
                    ? 'border-[var(--sp-core)] bg-[var(--sp-core-soft)] text-[var(--sp-core-soft-text)] shadow-xs'
                    : 'border-[var(--sp-border)] bg-[var(--sp-surface)] text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]'
                }`}
              >
                {shortName} ({m.code})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="hist-start" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
              {tx('Tanggal Awal', 'Start Date')}
            </label>
            <input
              id="hist-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
            />
          </div>
          <div>
            <label htmlFor="hist-end" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
              {tx('Tanggal Akhir', 'End Date')}
            </label>
            <input
              id="hist-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
            />
          </div>
          <button
            type="button"
            onClick={() => fetchHistory(meter)}
            disabled={loading}
            className="sp-cobalt-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-6 text-xs font-semibold disabled:opacity-50"
          >
            <PixelSearchIcon className="h-3.5 w-3.5" />
            {loading ? tx('Mencari data...', 'Searching...') : tx('Cari Data', 'Search Data')}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-[var(--sp-err-text)] bg-[var(--sp-err-bg)] px-4 py-2.5 text-xs font-medium text-[var(--sp-err-text)]">
          {error}
        </div>
      )}

      {/* Summary Strip */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          <div className="sp-liquid-glass sp-card-hover rounded-[22px] p-4">
            <div className="text-xs font-medium text-[var(--sp-text-muted)]">
              {tx('Jumlah Rekaman', 'Record Count')}
            </div>
            <div className="mt-1.5 tabular-num text-2xl font-normal text-[var(--sp-text)]">
              <AnimatedNumber value={stats.count} integerLocale />
            </div>
          </div>
          <div className="sp-liquid-glass sp-card-hover rounded-[22px] p-4">
            <div className="text-xs font-medium text-[var(--sp-text-muted)]">
              {tx('Daya Rata-rata', 'Average Power')}
            </div>
            <div className="mt-1.5 tabular-num text-2xl font-normal text-[var(--sp-core)]">
              <AnimatedNumber value={stats.avgPwr} decimals={2} />
            </div>
          </div>
          <div className="sp-liquid-glass sp-card-hover rounded-[22px] p-4">
            <div className="text-xs font-medium text-[var(--sp-text-muted)]">
              {tx('Daya Min / Maks', 'Min / Max Power')}
            </div>
            <div className="mt-1.5 tabular-num text-xl font-normal text-[var(--sp-text)]">
              <AnimatedNumber value={stats.minPwr} decimals={1} /> /{' '}
              <AnimatedNumber value={stats.maxPwr} decimals={1} />
            </div>
          </div>
          <div className="sp-liquid-glass sp-card-hover rounded-[22px] p-4">
            <div className="text-xs font-medium text-[var(--sp-text-muted)]">
              {tx('Delta Energi (kWh)', 'Energy Delta (kWh)')}
            </div>
            <div className="mt-1.5 tabular-num text-2xl font-normal text-[var(--sp-accent)]">
              <AnimatedNumber value={deltaEnergy} decimals={2} />
            </div>
          </div>
          <div className="sp-liquid-glass sp-card-hover rounded-[22px] p-4">
            <div className="text-xs font-medium text-[var(--sp-text-muted)]">
              {tx('Frekuensi Rata-rata (Hz)', 'Avg Frequency (Hz)')}
            </div>
            <div className="mt-1.5 tabular-num text-2xl font-normal text-[var(--sp-text)]">
              <AnimatedNumber value={stats.avgFrq} decimals={2} />
            </div>
          </div>
        </div>
      )}

      {/* Chart */}
      <div className="sp-liquid-glass rounded-[24px] p-5">
        {loading ? (
          <div className="py-12 text-center text-xs text-[var(--sp-text-muted)]">
            Mengambil data histori {meter} dari PostgreSQL...
          </div>
        ) : data && data.rows.length > 0 ? (
          <TimeSeriesChart
            title={`Tren Daya, Tegangan, dan Arus ${meter} (${startDate} s.d. ${endDate})`}
            series={[
              {
                name: 'Daya (PWR)',
                color: '#0F766E',
                data: data.rows.map((r) => [r.recordedAt, r.pwr]),
              },
              {
                name: 'Tegangan Avg (V)',
                color: '#0284C7',
                data: data.rows.map((r) => [r.recordedAt, r.vLavg ?? r.vRn]),
              },
              {
                name: 'Arus R (A)',
                color: '#B45309',
                data: data.rows.map((r) => [r.recordedAt, r.iR]),
              },
            ]}
          />
        ) : (
          <div className="py-12 px-4 text-center text-xs text-[var(--sp-text-muted)]">
            Tidak ada rekaman untuk {meter} pada {startDate} s.d. {endDate}. Ubah rentang tanggal (misalnya 2024-06-18 untuk unit PLTS lama atau hari ini untuk U1/U2).
          </div>
        )}
      </div>

      {/* Data Table */}
      {data && data.rows.length > 0 && (
        <div className="sp-liquid-glass rounded-[24px] overflow-hidden">
          <div className="border-b border-[var(--sp-border)] px-4 py-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[var(--sp-text)]">
              Tabel Data ({Math.min(data.rows.length, 200)} baris terbaru ditampilkan)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--sp-surface-2)] text-[var(--sp-text-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Waktu (WIB)</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Energi (kWh)</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Daya (PWR)</th>
                  <th className="px-4 py-2.5 text-right font-semibold">V Avg / R-N</th>
                  <th className="px-4 py-2.5 text-right font-semibold">I R</th>
                  <th className="px-4 py-2.5 text-right font-semibold">I S</th>
                  <th className="px-4 py-2.5 text-right font-semibold">I T</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Freq (Hz)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sp-border)] tabular-num">
                {[...data.rows]
                  .reverse()
                  .slice(0, 200)
                  .map((r) => (
                    <tr key={r.recordedAt} className="hover:bg-[var(--sp-surface-2)]">
                      <td className="px-4 py-2 text-[var(--sp-text)]">
                        {new Date(r.recordedAt).toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-2 text-right font-semibold text-[var(--sp-core)]">
                        {fmtNum(r.kwh ?? r.eDel, 2)}
                      </td>
                      <td className="px-4 py-2 text-right font-semibold text-[var(--sp-text)]">
                        {fmtNum(r.pwr, 2)}
                      </td>
                      <td className="px-4 py-2 text-right text-[var(--sp-text-muted)]">
                        {fmtNum(r.vLavg ?? r.vRn, 1)}
                      </td>
                      <td className="px-4 py-2 text-right text-[var(--sp-text)]">{fmtNum(r.iR, 2)}</td>
                      <td className="px-4 py-2 text-right text-[var(--sp-text)]">{fmtNum(r.iS, 2)}</td>
                      <td className="px-4 py-2 text-right text-[var(--sp-text)]">{fmtNum(r.iT, 2)}</td>
                      <td className="px-4 py-2 text-right text-[var(--sp-text-muted)]">
                        {fmtNum(r.frq, 2)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
