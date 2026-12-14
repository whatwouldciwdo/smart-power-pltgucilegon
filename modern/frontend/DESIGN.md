# SmartPower UI Direction (PLTGU Cilegon)

Design Read: Industrial Energy Telemetry and Plant Control-Room application for PLTGU Cilegon operators and engineers, in an Industrial Control Room (Light default with working Dark toggle) style, dial `ENERGY 2 / RHYTHM 2 / MOTION 1`.

## Dials
- **ENERGY 2 (Balanced)**: Clear hierarchy anchored on real-time generation vs installed capacity, crisp structural borders instead of heavy shadows or glowing decorations.
- **RHYTHM 2 (Consistent with intentional breaks)**: Asymmetric operational summary strip at the top, comparative 5-unit PLTS production matrix, and focused 2-column grid instrumentation below, rather than repeating identical bento cards.
- **MOTION 1 (Hover and focus states only)**: Zero endless pulsing dots or continuous loop animations; state changes use subtle transitions that stop under `prefers-reduced-motion: reduce`.

## Palette (R-29 + R-25 WCAG AA Verified)
- **Neutral Base (Light default)**: Canvas `#F4F5F7`, Surface `#FFFFFF`, Subtle Surface `#EBEEF2`, Input Border `#7B8794` (3.66:1), Text `#0F172A` (17.85:1), Muted `#475569` (7.58:1).
- **Neutral Base (Dark toggle)**: Canvas `#0B1117`, Surface `#131B24`, Subtle Surface `#1A2430`, Input Border `#647892` (3.84:1), Text `#F1F5F9` (15.84:1), Muted `#94A3B8` (6.77:1).
- **Core 1 (Steel Slate)**: `#1E293B` for structural headers and navigation framing.
- **Core 2 (Operational Grid Teal)**: `#0F766E` (Light, 5.47:1 with white text) / `#10B981` (Dark) for normal operational telemetry and primary actions.
- **Single Deliberate Accent (Solar Amber)**: `#B45309` (Light, 5.02:1 with white text) / `#FBBF24` (Dark) reserved for solar PV capacity markers, active navigation indicator, and iSolarCloud highlights.

## Decisions & Reasons (R-31)
- **Light default + Dark toggle**: Operators review reports in daylight offices while control-room screens run in dim rooms, so both themes are first-class and verified.
- **Tabular numeric typography (`tabular-nums`)**: Multi-column electrical readings (`V`, `A`, `kW`, `kWh`, `Hz`) align vertically for rapid scanning without using oversized monospace headers.
- **1px crisp borders + zero card shadows**: High-density telemetry stays readable without floating-card visual fatigue.
- **Asymmetric top summary + separated iSolarCloud section**: Keeps the 7 legacy local meters and the Sungrow iSolarCloud OpenAPI plants cleanly separated while answering "how much solar power is running now?" immediately above the fold.
