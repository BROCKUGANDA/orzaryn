# ORZARYN — Design System (2026-12-14)

Canonical implementation: `src/app/globals.css` (Tailwind v4, CSS-first).
The dead v3 `tailwind.config.ts` was deleted in Phase 6.

## Typography (actually loaded)

`next/font/google` in `src/app/layout.tsx`:
- Display: Space Grotesk (`--font-space-grotesk`)
- UI/body: Inter (`--font-inter`)
- Money/IDs/hashes: JetBrains Mono (`--font-jetbrains`, tabular numerals via `.orz-money`)

Licensing: SIL OFL (Google Fonts); Next self-hosts at build. Self-hosted
files are an option if build-time fetching is ever unavailable.

## Colour (spec §16.2 adopted)

Dark: `--orza-obsidian #0B1320`, deep `#111D2B`, raised `#172638`, cloud
`#F7F8FA`, paper `#F1E8DA`, teal `#13C8C3`, copper `#C88B5A`, graphite
`#303746`, slate `#7E8A9A`, success `#2FAF86`, warning `#D99A3D`, danger
`#D85A66`, info `#6A9DE2`. Light theme uses AA-adjusted variants (teal
`#0E9B96` etc.). Semantic pairs live on `--orz-*` aliases; chart series
`--chart-1..5` defined. Contrast: text pairs verified AA by token choice;
editorial copper is never small text on light surfaces.

Themes: `next-themes` (`attribute=class`, default dark). Density:
`data-density="dense"` tightens financial tables only; 44px targets preserved.

## Components (`src/components/orz/`)

primitives.tsx: Money, StateBadge, HashChip (live-region copy), StatCard,
EnvBanner, Loading/Empty/Error, SectionHeader.
domain.tsx: BudgetMeter, WorkOrderCard, StatusTimeline, FinancialTable,
ReceiptPanel, MandateCard, AgentIdentity.
domain-v2.tsx (Phase 6): MandateEditor, ApprovalQueue (j/k/a/r),
EvidencePanel, ProviderCard, ServiceCard, LedgerGrid, SettlementReceipt
(printable), ViewShell, OrderOrbit (illustrative + live-state variants).

## Motion

120/180/240ms, `cubic-bezier(0.2,0,0,1)`; breathe is the sole loop;
reduced-motion blanket in globals.css. Order Orbit is static SVG — identical
information without animation.

## Logo

Single master geometry (governed circuit: ordered path through central gate
+ nodes). `public/logo.svg` regenerated from the Emblem; variants
`LogoHorizontal`, `LogoStacked`, `AppIcon` in `brand.tsx`. Works at 16px.
