import { memo, useId } from 'react';
import { AnimatedNumber, useMountProgress } from './AnimatedNumber';

interface SolentraRadialGaugeProps {
  value: number | null;
  max: number;
  unit: string;
  decimals?: number;
  sublabel?: string;
  caption?: string;
  muted?: boolean;
  tone?: 'cobalt' | 'emerald' | 'amber' | 'rose';
}

export const SolentraRadialGauge = memo(function SolentraRadialGauge({
  value,
  max,
  unit,
  decimals = 2,
  sublabel,
  caption,
  muted = false,
  tone = 'cobalt',
}: SolentraRadialGaugeProps) {
  const gradId = useId();
  const reveal = useMountProgress(950, 220);

  const safeVal = value !== null && Number.isFinite(value) ? Math.max(0, value) : 0;
  const ratio = max > 0 ? Math.min(1, safeVal / max) : 0;
  const animatedRatio = muted ? 0 : ratio * reveal;

  // 210-degree arc (from 165 deg to 375 deg around center 110, 102, radius 76)
  const cx = 110;
  const cy = 102;
  const r = 76;
  const startAngle = 165;
  const sweepTotal = 210;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const pt = (deg: number) => ({
    x: cx + r * Math.cos(toRad(deg)),
    y: cy + r * Math.sin(toRad(deg)),
  });

  const pStart = pt(startAngle);
  const pEnd = pt(startAngle + sweepTotal);
  const arcPath = `M ${pStart.x.toFixed(2)} ${pStart.y.toFixed(2)} A ${r} ${r} 0 1 1 ${pEnd.x.toFixed(2)} ${pEnd.y.toFixed(2)}`;
  const arcLength = (sweepTotal / 360) * 2 * Math.PI * r;
  const activeLen = arcLength * animatedRatio;

  // Tip dot coordinates
  const tipAngle = startAngle + sweepTotal * animatedRatio;
  const tip = pt(tipAngle);

  const stops =
    tone === 'emerald'
      ? { start: '#10B981', mid: '#34D399', end: '#6EE7B7' }
      : tone === 'amber'
        ? { start: '#D97706', mid: '#F59E0B', end: '#FBBF24' }
        : tone === 'rose'
          ? { start: '#DC2626', mid: '#EF4444', end: '#F87171' }
          : { start: '#2522D9', mid: '#4744F5', end: '#8B89FF' };

  return (
    <div className="relative flex flex-col items-center justify-center select-none">
      <svg
        viewBox="0 0 220 132"
        className="w-full max-w-[216px] h-[126px] overflow-visible"
        role="img"
        aria-label={`${caption ?? 'Gauge'}: ${safeVal.toFixed(decimals)} ${unit}`}
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={stops.start} />
            <stop offset="55%" stopColor={stops.mid} />
            <stop offset="100%" stopColor={stops.end} />
          </linearGradient>
        </defs>

        {/* Subtle inner scale ticks */}
        {Array.from({ length: 11 }).map((_, i) => {
          const deg = startAngle + (sweepTotal / 10) * i;
          const r1 = r - 12;
          const r2 = r - 8;
          const x1 = cx + r1 * Math.cos(toRad(deg));
          const y1 = cy + r1 * Math.sin(toRad(deg));
          const x2 = cx + r2 * Math.cos(toRad(deg));
          const y2 = cy + r2 * Math.sin(toRad(deg));
          return (
            <line
              key={i}
              x1={x1.toFixed(1)}
              y1={y1.toFixed(1)}
              x2={x2.toFixed(1)}
              y2={y2.toFixed(1)}
              stroke="currentColor"
              className="text-[var(--sp-border-strong)] opacity-35"
              strokeWidth={i % 5 === 0 ? '1.8' : '1.1'}
              strokeLinecap="round"
            />
          );
        })}

        {/* Background track */}
        <path
          d={arcPath}
          fill="none"
          stroke="currentColor"
          className="text-[var(--sp-border)] opacity-75"
          strokeWidth="10"
          strokeLinecap="round"
        />

        {/* Active Cobalt gradient arc */}
        {!muted && activeLen > 0.5 && (
          <>
            <path
              d={arcPath}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={`${activeLen.toFixed(2)} ${arcLength.toFixed(2)}`}
            />
            <circle
              cx={tip.x.toFixed(2)}
              cy={tip.y.toFixed(2)}
              r="5.2"
              fill="#FFFFFF"
              stroke={stops.mid}
              strokeWidth="2.6"
            />
          </>
        )}
      </svg>

      {/* Center Readout */}
      <div className="pointer-events-none absolute inset-x-0 top-[54px] flex flex-col items-center text-center">
        <div className="tabular-num text-[26px] font-medium tracking-tight text-[var(--sp-text)] leading-none">
          {muted ? (
            <span className="text-[var(--sp-text-muted)]">--</span>
          ) : (
            <AnimatedNumber value={value} decimals={decimals} />
          )}
          <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">{unit}</span>
        </div>
        {sublabel && (
          <div className="mt-1.5 text-[11px] font-medium text-[var(--sp-text-muted)] tabular-num">
            {sublabel}
          </div>
        )}
      </div>

      {caption && (
        <div className="-mt-1 text-[11px] font-medium text-[var(--sp-text-muted)]">
          {caption}
        </div>
      )}
    </div>
  );
});
