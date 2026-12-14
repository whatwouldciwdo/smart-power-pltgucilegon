interface PixelIconProps {
  className?: string;
}

export function PixelSunBrandIcon({ className = 'h-7 w-7' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      {/* Rays */}
      <rect x="9" y="1" width="2" height="3" fill="#EAB308" />
      <rect x="9" y="16" width="2" height="3" fill="#EAB308" />
      <rect x="1" y="9" width="3" height="2" fill="#EAB308" />
      <rect x="16" y="9" width="3" height="2" fill="#EAB308" />
      <rect x="3" y="3" width="2" height="2" fill="#FACC15" />
      <rect x="15" y="3" width="2" height="2" fill="#FACC15" />
      <rect x="3" y="15" width="2" height="2" fill="#FACC15" />
      <rect x="15" y="15" width="2" height="2" fill="#FACC15" />
      {/* Sun core */}
      <rect x="7" y="5" width="6" height="10" fill="#FACC15" />
      <rect x="5" y="7" width="10" height="6" fill="#FACC15" />
      <rect x="6" y="6" width="8" height="8" fill="#FDE047" />
      {/* Highlight */}
      <rect x="7" y="7" width="3" height="2" fill="#FEF9C3" />
      <rect x="11" y="11" width="2" height="2" fill="#EAB308" />
    </svg>
  );
}

export function PixelBoltIcon({ className = 'h-4 w-4' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="8" y="1" width="3" height="2" fill="#CA8A04" />
      <rect x="7" y="3" width="3" height="2" fill="#EAB308" />
      <rect x="5" y="5" width="4" height="2" fill="#FACC15" />
      <rect x="3" y="7" width="10" height="2" fill="#EAB308" />
      <rect x="4" y="7" width="6" height="1" fill="#FEF08A" />
      <rect x="7" y="9" width="4" height="2" fill="#CA8A04" />
      <rect x="6" y="11" width="3" height="2" fill="#A16207" />
      <rect x="5" y="13" width="2" height="2" fill="#92400E" />
    </svg>
  );
}

export function PixelSolarPanelIcon({ className = 'h-4 w-4' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      {/* Frame */}
      <rect x="2" y="2" width="12" height="9" fill="#475569" />
      {/* Cells row 1 */}
      <rect x="3" y="3" width="3" height="3" fill="#2563EB" />
      <rect x="7" y="3" width="2" height="3" fill="#1D4ED8" />
      <rect x="10" y="3" width="3" height="3" fill="#3B82F6" />
      {/* Glint */}
      <rect x="3" y="3" width="2" height="1" fill="#93C5FD" />
      <rect x="10" y="3" width="1" height="1" fill="#BFDBFE" />
      {/* Cells row 2 */}
      <rect x="3" y="7" width="3" height="3" fill="#1E40AF" />
      <rect x="7" y="7" width="2" height="3" fill="#2563EB" />
      <rect x="10" y="7" width="3" height="3" fill="#1E40AF" />
      {/* Stand */}
      <rect x="7" y="11" width="2" height="2" fill="#64748B" />
      <rect x="4" y="13" width="8" height="2" fill="#475569" />
    </svg>
  );
}

export function PixelGaugeIcon({ className = 'h-4 w-4' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      {/* Outer ring */}
      <rect x="5" y="2" width="6" height="2" fill="#15803D" />
      <rect x="3" y="4" width="2" height="2" fill="#16A34A" />
      <rect x="11" y="4" width="2" height="2" fill="#EAB308" />
      <rect x="2" y="6" width="2" height="5" fill="#22C55E" />
      <rect x="12" y="6" width="2" height="5" fill="#F97316" />
      <rect x="3" y="11" width="10" height="2" fill="#334155" />
      {/* Center + Needle */}
      <rect x="7" y="9" width="2" height="2" fill="currentColor" />
      <rect x="9" y="7" width="2" height="2" fill="currentColor" />
      <rect x="10" y="6" width="1" height="1" fill="currentColor" />
    </svg>
  );
}

export function PixelAlertIcon({ className = 'h-4 w-4' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="7" y="2" width="2" height="2" fill="#D97706" />
      <rect x="6" y="4" width="4" height="2" fill="#F59E0B" />
      <rect x="5" y="6" width="6" height="2" fill="#F59E0B" />
      <rect x="3" y="8" width="10" height="2" fill="#FBBF24" />
      <rect x="2" y="10" width="12" height="3" fill="#D97706" />
      {/* Exclamation mark */}
      <rect x="7" y="5" width="2" height="4" fill="#451A03" />
      <rect x="7" y="10" width="2" height="2" fill="#451A03" />
    </svg>
  );
}

export function PixelArrowUpRightIcon({ className = 'h-4 w-4' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="6" y="3" width="7" height="2" fill="currentColor" />
      <rect x="11" y="3" width="2" height="7" fill="currentColor" />
      <rect x="9" y="5" width="2" height="2" fill="currentColor" />
      <rect x="7" y="7" width="2" height="2" fill="currentColor" />
      <rect x="5" y="9" width="2" height="2" fill="currentColor" />
      <rect x="3" y="11" width="2" height="2" fill="currentColor" />
    </svg>
  );
}

export function PixelGearIcon({ className = 'h-4.5 w-4.5' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="7" y="1" width="2" height="2" fill="currentColor" />
      <rect x="7" y="13" width="2" height="2" fill="currentColor" />
      <rect x="1" y="7" width="2" height="2" fill="currentColor" />
      <rect x="13" y="7" width="2" height="2" fill="currentColor" />
      <rect x="3" y="3" width="2" height="2" fill="currentColor" />
      <rect x="11" y="3" width="2" height="2" fill="currentColor" />
      <rect x="3" y="11" width="2" height="2" fill="currentColor" />
      <rect x="11" y="11" width="2" height="2" fill="currentColor" />
      <rect x="5" y="3" width="6" height="2" fill="currentColor" />
      <rect x="5" y="11" width="6" height="2" fill="currentColor" />
      <rect x="3" y="5" width="2" height="6" fill="currentColor" />
      <rect x="11" y="5" width="2" height="6" fill="currentColor" />
      <rect x="6" y="6" width="4" height="4" fill="currentColor" opacity="0.28" />
    </svg>
  );
}

export function PixelSearchIcon({ className = 'h-4.5 w-4.5' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="4" y="2" width="5" height="2" fill="currentColor" />
      <rect x="4" y="9" width="5" height="2" fill="currentColor" />
      <rect x="2" y="4" width="2" height="5" fill="currentColor" />
      <rect x="9" y="4" width="2" height="5" fill="currentColor" />
      <rect x="4" y="4" width="5" height="5" fill="currentColor" opacity="0.14" />
      <rect x="10" y="10" width="2" height="2" fill="currentColor" />
      <rect x="12" y="12" width="2" height="2" fill="currentColor" />
    </svg>
  );
}

export function PixelCloudSunIcon({ className = 'h-4 w-4' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      {/* Sun */}
      <rect x="9" y="2" width="4" height="4" fill="#FACC15" />
      <rect x="10" y="1" width="2" height="1" fill="#EAB308" />
      <rect x="14" y="3" width="1" height="2" fill="#EAB308" />
      {/* Cloud */}
      <rect x="4" y="6" width="5" height="2" fill="#CBD5E1" />
      <rect x="2" y="8" width="10" height="4" fill="#94A3B8" />
      <rect x="3" y="8" width="8" height="3" fill="#F8FAFC" />
      <rect x="5" y="7" width="3" height="1" fill="#FFFFFF" />
    </svg>
  );
}

export function PixelBuildingIcon({ className = 'h-4 w-4' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="3" y="2" width="10" height="12" fill="currentColor" opacity="0.22" />
      <rect x="2" y="2" width="1" height="12" fill="currentColor" />
      <rect x="13" y="2" width="1" height="12" fill="currentColor" />
      <rect x="2" y="1" width="12" height="2" fill="currentColor" />
      <rect x="5" y="4" width="2" height="2" fill="#FACC15" />
      <rect x="9" y="4" width="2" height="2" fill="#FACC15" />
      <rect x="5" y="8" width="2" height="2" fill="#84CC16" />
      <rect x="9" y="8" width="2" height="2" fill="#FACC15" />
      <rect x="7" y="11" width="2" height="3" fill="currentColor" />
    </svg>
  );
}

export function PixelSunSmallIcon({ className = 'h-3.5 w-3.5' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="7" y="1" width="2" height="2" fill="currentColor" />
      <rect x="7" y="13" width="2" height="2" fill="currentColor" />
      <rect x="1" y="7" width="2" height="2" fill="currentColor" />
      <rect x="13" y="7" width="2" height="2" fill="currentColor" />
      <rect x="5" y="5" width="6" height="6" fill="currentColor" />
    </svg>
  );
}

export function PixelRotateIcon({ className = 'h-3.5 w-3.5' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="5" y="2" width="6" height="2" fill="currentColor" />
      <rect x="3" y="4" width="2" height="2" fill="currentColor" />
      <rect x="11" y="4" width="2" height="4" fill="currentColor" />
      <rect x="2" y="2" width="2" height="4" fill="currentColor" />
      <rect x="4" y="5" width="2" height="2" fill="currentColor" />
      <rect x="10" y="10" width="2" height="2" fill="currentColor" />
      <rect x="5" y="12" width="5" height="2" fill="currentColor" />
      <rect x="3" y="10" width="2" height="2" fill="currentColor" />
    </svg>
  );
}

export function PixelDownloadIcon({ className = 'h-3.5 w-3.5' }: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect x="7" y="2" width="2" height="7" fill="currentColor" />
      <rect x="4" y="7" width="2" height="2" fill="currentColor" />
      <rect x="10" y="7" width="2" height="2" fill="currentColor" />
      <rect x="6" y="9" width="4" height="2" fill="currentColor" />
      <rect x="2" y="12" width="12" height="2" fill="currentColor" />
    </svg>
  );
}
