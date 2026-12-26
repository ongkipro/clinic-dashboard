// KlinikMu's own icons of the four figures that have a subject (DESIGN.md Subjects): the same frame, tone and one moving part as the menu
// icons, apart from them because those reach the browser on every page. The other figures keep a Lucide icon (dashboard/kpi-icons.ts).
import { type ArtProps, IconSvg } from "./svg";

/** Tray with a coin that drops in. */
export const UangMasukIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M3.5 14h4l1.3 2.2h6.4l1.3-2.2h4v4.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" fill="var(--art-tone)" data-tone />
    <path d="m3.5 14 1.8-4M20.5 14l-1.8-4" />
    <g data-move="drop">
      <circle cx="12" cy="7.3" r="3.8" />
    </g>
  </IconSvg>
);

/** A drop of serum and a spark. */
export const LayananSelesaiIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M10 5c3.4 4 5.5 6.9 5.5 10a5.5 5.5 0 0 1-11 0C4.5 11.9 6.6 9 10 5Z" fill="var(--art-tone)" data-tone />
    <path d="M7.5 15.2a2.5 2.5 0 0 0 2.5 2.5" />
    <g data-move="spark">
      <path d="m18 3 .95 2.55 2.55.95-2.55.95L18 10l-.95-2.55-2.55-.95 2.55-.95Z" />
    </g>
  </IconSvg>
);

/** A bill and a clock. */
export const PiutangIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <path d="M5 5a1.5 1.5 0 0 1 1.5-1.5H14l4 4V11a6 6 0 0 0-5.7 9.5H6.5A1.5 1.5 0 0 1 5 19Z" stroke="none" fill="var(--art-tone)" data-tone />
    <path d="M18 9V7.5l-4-4H6.5A1.5 1.5 0 0 0 5 5v14a1.5 1.5 0 0 0 1.5 1.5h4M8.5 9h4M8.5 12.5h2.3" />
    <circle cx="16.5" cy="16.5" r="4.5" />
    <g data-move="hand">
      <path d="M16.5 14.3v2.2l1.6 1" />
    </g>
  </IconSvg>
);

/** A voucher with its tear line. */
export const PrabayarIcon = (p: ArtProps) => (
  <IconSvg {...p}>
    <g data-move="voucher">
      <path d="M3.5 8A1.5 1.5 0 0 1 5 6.5h14A1.5 1.5 0 0 1 20.5 8v2a2 2 0 0 0 0 4v2a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 16v-2a2 2 0 0 0 0-4Z" fill="var(--art-tone)" data-tone />
      <path d="M14.5 7v1.5M14.5 11.2v1.6M14.5 15.5V17M7.5 12H11" />
    </g>
  </IconSvg>
);
