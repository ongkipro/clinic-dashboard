// KlinikMu's own icons (DESIGN.md Icons): the 19 menu areas and one empty state. One 1.75 line in currentColor plus one
// tone shape ([data-tone]) that may be switched off, and one part that reacts once (data-move, art.css). The props match Lucide's, so an area icon can replace one in place.
// This module reaches the browser through the client shell: keep scenes and portraits out of it.
import { type ArtProps, IconSvg } from "./svg";

/** Speedometer. */
export const DashboardIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M5.5 19.5a9.5 9.5 0 1 1 13 0Z" fill="var(--art-tone)" data-tone />
    <g data-move="pointer">
      <line x1="12" y1="14" x2="15.5" y2="9.5" />
    </g>
  </IconSvg>
);

/** Counter with a desk bell. */
export const FrontOfficeIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M4 13.5h16V21H4Z" fill="var(--art-tone)" data-tone />
    <line x1="2" y1="13.5" x2="22" y2="13.5" />
    <g data-move="bell">
      <path d="M10.5 13.5V12a4 4 0 0 1 8 0v1.5" />
      <line x1="14.5" y1="8" x2="14.5" y2="5" />
      <line x1="13" y1="5" x2="16" y2="5" />
    </g>
  </IconSvg>
);

/** Calendar with one booked slot. */
export const JadwalIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M3 9h18v9.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5Z" stroke="none" fill="var(--art-tone)" data-tone />
    <rect x="3" y="4" width="18" height="17" rx="2.5" />
    <line x1="8" y1="2" x2="8" y2="5.5" />
    <line x1="16" y1="2" x2="16" y2="5.5" />
    <line x1="3" y1="9" x2="21" y2="9" />
    <g data-move="slot">
      <rect x="7" y="13" width="10" height="4" rx="1.5" />
    </g>
  </IconSvg>
);

/** Two people. */
export const PasienIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <circle cx="8.5" cy="7.5" r="3.25" />
    <path d="M2.5 18.5a4.5 4.5 0 0 1 4.5-4.5h3a4.5 4.5 0 0 1 4.5 4.5A1.5 1.5 0 0 1 13 20H4a1.5 1.5 0 0 1-1.5-1.5Z" fill="var(--art-tone)" data-tone />
    <g data-move="rear">
      <circle cx="17.25" cy="8.5" r="2.25" />
      <path d="M17 14a4.5 4.5 0 0 1 4.5 4.5A1.5 1.5 0 0 1 20 20h-1.5" />
    </g>
  </IconSvg>
);

/** Face at rest under a headband. */
export const PerawatanIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M12 3a6.75 7.25 0 0 1 6.75 7.25c0 5.5-3 10.75-6.75 10.75s-6.75-5.25-6.75-10.75A6.75 7.25 0 0 1 12 3Z" fill="var(--art-tone)" data-tone />
    <path d="M5.75 8.25c3.75 1 8.75 1 12.5 0" />
    <path d="M10.25 17c1 .75 2.5.75 3.5 0" />
    <g data-move="eyes">
      <path d="M8.25 12.5c.5.75 1.75.75 2.25 0M13.5 12.5c.5.75 1.75.75 2.25 0" />
    </g>
  </IconSvg>
);

/** Shield with a check. */
export const MutuIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M12 2.5 20 5.5V11c0 5-3.25 8.75-8 10.5C7.25 19.75 4 16 4 11V5.5Z" fill="var(--art-tone)" data-tone />
    <g data-move="check">
      <polyline points="8.5 12 11 14.5 15.5 9.5" />
    </g>
  </IconSvg>
);

/** Magnifier lamp. */
export const PeriksaIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <line x1="4.5" y1="20.5" x2="14.5" y2="20.5" />
    <polyline points="9.5 20.5 3.5 13.5 10.5 8.5" />
    <g data-move="lens">
      <circle cx="15.5" cy="8.5" r="5" fill="var(--art-tone)" data-tone />
      <path d="M15.5 6A2.5 2.5 0 0 1 18 8.5" />
    </g>
  </IconSvg>
);

/** Treatment bed with a towel roll. */
export const RuangIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M4.5 9h15a2.5 2.5 0 0 1 2.5 2.5V12a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 12v-.5A2.5 2.5 0 0 1 4.5 9Z" fill="var(--art-tone)" data-tone />
    <line x1="5" y1="13.5" x2="5" y2="20.5" />
    <line x1="19" y1="13.5" x2="19" y2="20.5" />
    <g data-move="towel">
      <rect x="4.5" y="4" width="7" height="5" rx="2.5" />
    </g>
  </IconSvg>
);

/** Till with display and receipt. */
export const KasirIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M5.5 11.5h13A2.5 2.5 0 0 1 21 14v4a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18v-4a2.5 2.5 0 0 1 2.5-2.5Z" fill="var(--art-tone)" data-tone />
    <line x1="10" y1="16" x2="14" y2="16" />
    <rect x="11.5" y="3" width="9.5" height="5" rx="1.5" />
    <line x1="16.25" y1="8" x2="16.25" y2="11.5" />
    <g data-move="receipt">
      <path d="M5 11.5V5h3.5v6.5" />
    </g>
  </IconSvg>
);

/** Box with a ribbon. */
export const PaketIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M4 10h16v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 18Z" fill="var(--art-tone)" data-tone />
    <line x1="12" y1="10" x2="12" y2="20.5" />
    <g data-move="lid">
      <rect x="3" y="6.5" width="18" height="3.5" rx="1.5" />
      <line x1="12" y1="6.5" x2="12" y2="10" />
      <path d="M9.25 6.5a1.75 1.75 0 0 1 0-3.5C11 3 12 4.5 12 6.5c0-2 1-3.5 2.75-3.5a1.75 1.75 0 0 1 0 3.5" />
    </g>
  </IconSvg>
);

/** Jar with a label. */
export const ApotekIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M7.5 8h9A2.5 2.5 0 0 1 19 10.5V19a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 19v-8.5A2.5 2.5 0 0 1 7.5 8Z" />
    <path d="M5 12h14v5.5H5Z" fill="var(--art-tone)" data-tone />
    <g data-move="cap">
      <rect x="7" y="3" width="10" height="5" rx="1.5" />
    </g>
  </IconSvg>
);

/** Name badge with a clip. */
export const StafIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <g data-move="card">
      <rect x="4.5" y="5" width="15" height="16.5" rx="2.5" fill="var(--art-tone)" data-tone />
      <rect x="9.5" y="2.5" width="5" height="4.5" rx="1.5" fill="var(--surface)" />
      <circle cx="12" cy="12" r="2" />
      <path d="M8.5 18a3.5 2.75 0 0 1 7 0" />
    </g>
  </IconSvg>
);

/** Two speech bubbles. */
export const MarketingIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M4.5 3h9A2.5 2.5 0 0 1 16 5.5v4a2.5 2.5 0 0 1-2.5 2.5h-5L5 15v-3h-.5A2.5 2.5 0 0 1 2 9.5v-4A2.5 2.5 0 0 1 4.5 3Z" fill="var(--art-tone)" data-tone />
    <g data-move="bubble">
      <path d="M12.5 15h7a2.5 2.5 0 0 1 0 5v2l-2.5-2h-4.5a2.5 2.5 0 0 1 0-5Z" />
    </g>
  </IconSvg>
);

/** Ledger page with a coin. */
export const KeuanganIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M9.5 21H6a2.5 2.5 0 0 1-2.5-2.5v-13A2.5 2.5 0 0 1 6 3h9.5A2.5 2.5 0 0 1 18 5.5v3" />
    <line x1="7.5" y1="7.5" x2="13.5" y2="7.5" />
    <line x1="7.5" y1="12" x2="9" y2="12" />
    <g data-move="coin">
      <circle cx="16" cy="16.5" r="5" fill="var(--art-tone)" data-tone />
      <line x1="16" y1="15" x2="16" y2="18" />
    </g>
  </IconSvg>
);

/** Page with three bars. */
export const LaporanIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <rect x="3" y="3" width="18" height="18" rx="2.5" />
    <g data-move="bars">
      <line x1="7.5" y1="14" x2="7.5" y2="17" />
      <line x1="11.5" y1="11" x2="11.5" y2="17" />
      <rect x="14.5" y="7" width="3" height="10" rx=".5" fill="var(--art-tone)" data-tone />
    </g>
  </IconSvg>
);

/** Hand stamp. */
export const PersetujuanIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <line x1="4" y1="20.5" x2="20" y2="20.5" />
    <g data-move="stamp">
      <path d="M7.5 12h9a2.5 2.5 0 0 1 2.5 2.5v1a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 15.5v-1A2.5 2.5 0 0 1 7.5 12Z" fill="var(--art-tone)" data-tone />
      <path d="m9.8 12 .7-3.5a3 3 0 1 1 3 0l.7 3.5" />
    </g>
  </IconSvg>
);

/** Two matching pieces. */
export const IntegrasiIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <g data-move="piece">
      <path d="M4.5 5H9v4.75a2.25 2.25 0 0 1 0 4.5V19H4.5A2.5 2.5 0 0 1 2 16.5v-9A2.5 2.5 0 0 1 4.5 5Z" fill="var(--art-tone)" data-tone />
    </g>
    <path d="M13 5h6.5A2.5 2.5 0 0 1 22 7.5v9a2.5 2.5 0 0 1-2.5 2.5H13v-4.75a2.25 2.25 0 0 0 0-4.5Z" />
  </IconSvg>
);

/** Two sliders. */
export const PengaturanIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <line x1="3" y1="7.5" x2="21" y2="7.5" />
    <line x1="3" y1="16.5" x2="21" y2="16.5" />
    <g data-move="knob">
      <circle cx="8.5" cy="7.5" r="2.75" fill="var(--surface)" />
      <circle cx="8.5" cy="7.5" r="1.9" stroke="none" fill="var(--art-tone)" data-tone />
    </g>
    <circle cx="15.5" cy="16.5" r="2.75" fill="var(--surface)" />
    <circle cx="15.5" cy="16.5" r="1.9" stroke="none" fill="var(--art-tone)" data-tone />
  </IconSvg>
);

/** One person in a circle. */
export const SayaIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M6 20a6 5 0 0 1 12 0A10 10 0 0 1 6 20Z" stroke="none" fill="var(--art-tone)" data-tone />
    <circle cx="12" cy="12" r="10" />
    <path d="M6 20a6 5 0 0 1 12 0" />
    <g data-move="person">
      <circle cx="12" cy="9" r="3" />
    </g>
  </IconSvg>
);

/** Low open tray with one leaf; not on a control, so it has no moving part. */
export const KosongIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M2 14h6.5a3.5 2.5 0 0 0 7 0H22v3.5a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 17.5Z" fill="var(--art-tone)" data-tone />
    <path d="m2 14 2.5-3.5h15L22 14" />
    <path d="M9 7.5c0-3.5 3.2-5.5 7.5-5 0 3.5-3.2 5.5-7.5 5l-2 1" />
  </IconSvg>
);

/** Keys are the group ids of the menu (src/components/shell/nav.ts), the areas of single pages (AREA there) and "saya". */
export const AREA_ICON = {
  dashboard: DashboardIcon,
  "front-office": FrontOfficeIcon,
  jadwal: JadwalIcon,
  pasien: PasienIcon,
  klinis: PerawatanIcon,
  periksa: PeriksaIcon,
  mutu: MutuIcon,
  ruang: RuangIcon,
  kasir: KasirIcon,
  paket: PaketIcon,
  apotek: ApotekIcon,
  staf: StafIcon,
  marketing: MarketingIcon,
  keuangan: KeuanganIcon,
  laporan: LaporanIcon,
  persetujuan: PersetujuanIcon,
  integrasi: IntegrasiIcon,
  pengaturan: PengaturanIcon,
  saya: SayaIcon,
} as const;
