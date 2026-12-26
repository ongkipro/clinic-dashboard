// The fixed group of colleagues for the greeting on role home pages (DESIGN.md Illustration). A portrait is decoration:
// never the user's avatar and never a real person. Shown only inside an @container at least 30rem wide (see PortraitSvg).
import { type ArtProps, PortraitSvg } from "./svg";

/** Front desk and cashier. */
export const FrontDeskPortrait = (p: ArtProps) => (
  <PortraitSvg {...p}>
    <path d="M8 64V54c0-5.5 5-9 12-9h24c7 0 12 3.5 12 9v10Z" fill="var(--art-main)" />
    <path d="M21 45.5 27.5 64h9l6.5-18.5Z" fill="var(--art-mid)" />
    <path d="M18 24c-1.8 8-3.4 14.8-4.2 19.8-.5 3.2 1.2 6.2 4.4 7.8 3.8 1.9 8.5 2.9 13.8 2.9s10-1 13.8-2.9c3.2-1.6 4.9-4.6 4.4-7.8-.8-5-2.4-11.8-4.2-19.8Z" fill="var(--art-warm)" />
    <rect x="42" y="56.5" width="8.5" height="3.5" rx="1.5" fill="var(--surface)" />
    <g data-move="head">
      <path d="M32 8c-8.5 0-14 5.5-14 15v9c0 7.5 5.5 13 14 13s14-5.5 14-13v-9c0-9.5-5.5-15-14-15Z" fill="var(--art-warm)" />
      <ellipse cx="32" cy="29.8" rx="9.8" ry="10.8" fill="var(--art-skin-2)" />
      <path d="M22.8 24.2c1.8-3.8 5.2-5.7 9.2-5.7s7.4 1.9 9.2 5.7c-2.8-1.5-6-2.2-9.2-2.2s-6.4.7-9.2 2.2Z" fill="var(--art-soft)" />
      <path d="M21.8 23c2-4.4 5.7-6.5 10.2-6.5s8.2 2.1 10.2 6.5c-3.1-2.2-6.6-3.2-10.2-3.2s-7.1 1-10.2 3.2Z" fill="var(--art-warm)" />
      <path d="M25.8 25.8q1.7-.9 3.4 0M34.8 25.8q1.7-.9 3.4 0" stroke="var(--art-ink)" strokeWidth="1.4" strokeLinecap="round" />
      <g data-move="eyes">
        <circle cx="27.5" cy="29.5" r="1.35" fill="var(--art-ink)" />
        <circle cx="36.5" cy="29.5" r="1.35" fill="var(--art-ink)" />
      </g>
      <path d="M29.25 35.2q2.75 2.5 5.5 0" stroke="var(--art-ink)" strokeWidth="1.5" strokeLinecap="round" />
    </g>
  </PortraitSvg>
);

/** Doctor. */
export const DoctorPortrait = (p: ArtProps) => (
  <PortraitSvg {...p}>
    <path d="M8 64v-8.5c0-5 3.5-7.5 9-8.5l10-2h10l10 2c5.5 1 9 3.5 9 8.5V64Z" fill="var(--art-soft)" />
    <path d="M26.2 48h11.6L35.5 64h-7Z" fill="var(--art-main)" />
    <path d="M26.5 44h11l1 4L32 52.5 25.5 48Z" fill="var(--surface)" />
    <path d="M28 37h8v8.5l-4 3.5-4-3.5Z" fill="var(--art-skin-3)" />
    <path d="M25.5 45 21 47.5l1 7 2.5.5-1.5 2L27 64h3Z" fill="var(--art-mid)" />
    <path d="M38.5 45l4.5 2.5-1 7-2.5.5 1.5 2L37 64h-3Z" fill="var(--art-mid)" />
    <g data-move="head">
      <circle cx="22" cy="29.5" r="2.25" fill="var(--art-skin-3)" />
      <circle cx="42" cy="29.5" r="2.25" fill="var(--art-skin-3)" />
      <path d="M22.25 23c1-4.5 4.5-6.5 9.75-6.5s8.75 2 9.75 6.5v7.5c0 6.5-4 10.5-9.75 10.5s-9.75-4-9.75-10.5Z" fill="var(--art-skin-3)" />
      <path d="M22 27.5c-1.8-9 2-15 10-15s11.8 6 10 15c-.5-3-1.3-5-2.7-6.5-4.8 1-9.8 1-14.6 0-1.4 1.5-2.2 3.5-2.7 6.5Z" fill="var(--art-ink)" />
      <path d="M26 23.9q1.7-.8 3.4 0M34.6 23.9q1.7-.8 3.4 0" stroke="var(--art-ink)" strokeWidth="1.3" strokeLinecap="round" />
      <g data-move="eyes">
        <circle cx="27.75" cy="29.5" r="1.35" fill="var(--art-ink)" />
        <circle cx="36.25" cy="29.5" r="1.35" fill="var(--art-ink)" />
      </g>
      <path d="M24.25 29.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0ZM32.75 29.5a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0ZM31.25 29.2q.75-.5 1.5 0" stroke="var(--art-ink)" strokeWidth="1.2" />
      <path d="M29.25 35.4q2.75 2.4 5.5 0" stroke="var(--art-ink)" strokeWidth="1.5" strokeLinecap="round" />
    </g>
  </PortraitSvg>
);

/** Therapist. */
export const TherapistPortrait = (p: ArtProps) => (
  <PortraitSvg {...p}>
    <path d="M5 64V53c0-5 5.5-8 13-8h28c7.5 0 13 3 13 8v11Z" fill="var(--art-main)" />
    <path d="M21.5 38h21v9.5c0 2.2-4.5 3.8-10.5 3.8s-10.5-1.6-10.5-3.8Z" fill="var(--art-mid)" />
    <path d="M44.5 45c-2.2 2.8-6.2 4.8-11.5 5.8l1.2 2.4c5.8-1.2 10.2-3.6 13-8.2Z" fill="var(--art-soft)" />
    <path d="M19.5 45c3.8 3.6 10.5 5.8 19.5 6.8 2.2.2 3.5 1.6 3.5 3.7V64h-3v-8.3c0-.9-.5-1.5-1.5-1.6-9.2-1.1-16.5-3.6-21.2-9.1Z" fill="var(--art-soft)" />
    <rect x="37.5" y="54.8" width="7" height="2.4" rx="1.2" fill="var(--art-mid)" />
    <rect x="37.5" y="59.6" width="7" height="2.4" rx="1.2" fill="var(--art-mid)" />
    <g data-move="head">
      <path d="M32 8.5c-9 0-15 6.8-15 17.5 0 10.5 5.5 18.5 15 18.5s15-8 15-18.5C47 15.3 41 8.5 32 8.5Z" fill="var(--art-mid)" />
      <ellipse cx="32" cy="29.8" rx="9.4" ry="10.8" fill="var(--art-skin-1)" />
      <path d="M23.2 24.2c1.6-3.6 5-5.4 8.8-5.4s7.2 1.8 8.8 5.4c-2.6-1.4-5.7-2.1-8.8-2.1s-6.2.7-8.8 2.1Z" fill="var(--art-soft)" />
      <path d="M22.2 23c1.8-4.2 5.4-6.2 9.8-6.2s8 2 9.8 6.2c-2.8-2.2-6.2-3.2-9.8-3.2s-7 1-9.8 3.2Z" fill="var(--art-mid)" />
      <path d="M25.8 25.8q1.7-.9 3.4 0M34.8 25.8q1.7-.9 3.4 0" stroke="var(--art-ink)" strokeWidth="1.4" strokeLinecap="round" />
      <g data-move="eyes">
        <circle cx="27.5" cy="29.5" r="1.35" fill="var(--art-ink)" />
        <circle cx="36.5" cy="29.5" r="1.35" fill="var(--art-ink)" />
      </g>
      <path d="M29.25 35.2q2.75 2.5 5.5 0" stroke="var(--art-ink)" strokeWidth="1.5" strokeLinecap="round" />
    </g>
  </PortraitSvg>
);

/** Owner and head office. */
export const OwnerPortrait = (p: ArtProps) => (
  <PortraitSvg {...p}>
    <path d="M5 64V53.5C5 48 10.5 45 18 45h28c7.5 0 13 3 13 8.5V64Z" fill="var(--art-mid)" />
    <path d="M23.5 46L32 64l8.5-18Z" fill="var(--art-main)" />
    <path d="M21 45l7.5 19h-3L18.5 45ZM43 45l-7.5 19h3L45.5 45Z" fill="var(--art-soft)" />
    <path d="M28 38h8v8h-8Z" fill="var(--art-skin-1)" />
    <g data-move="head">
      <path d="M32 9c-10 0-16 6.5-16 17 0 6-.8 10.5-1.6 13 1.6 2 5 3 9.1 3h17c4.1 0 7.5-1 9.1-3-.8-2.5-1.6-7-1.6-13 0-10.5-6-17-16-17Z" fill="var(--art-ink)" />
      <path d="M26 15.5c-4 2.5-6.2 7.5-6.5 15.5l-2.8-.4c.4-8.5 3.3-13.8 9.3-15.1Z" fill="var(--art-soft)" />
      <path d="M32 18c-6 0-10.2 4.5-10.2 11.2 0 6.6 4.2 11.6 10.2 11.6s10.2-5 10.2-11.6C42.2 22.5 38 18 32 18Z" fill="var(--art-skin-1)" />
      <path d="M21.5 26.5C22 19 26.5 14 32 14c6 0 10.2 4.5 10.5 12-3-3.5-7.5-5.5-13-5.2-3.2.2-5.8 2.2-8 5.7Z" fill="var(--art-ink)" />
      <path d="M25.8 25.8q1.7-.9 3.4 0M34.8 25.8q1.7-.9 3.4 0" stroke="var(--art-ink)" strokeWidth="1.4" strokeLinecap="round" />
      <g data-move="eyes">
        <circle cx="27.5" cy="29.5" r="1.35" fill="var(--art-ink)" />
        <circle cx="36.5" cy="29.5" r="1.35" fill="var(--art-ink)" />
      </g>
      <path d="M29.25 35.2q2.75 2.5 5.5 0" stroke="var(--art-ink)" strokeWidth="1.5" strokeLinecap="round" />
    </g>
    <rect x="34.5" y="47.5" width="6.5" height="12" rx="3" fill="var(--art-warm)" />
    <path d="M20 45.5c0-1.8 1.5-3 3.5-2.5 5.5 1.3 11.5 1.3 17 0 2-.5 3.5.7 3.5 2.5 0 3.3-5 5.5-12 5.5s-12-2.2-12-5.5Z" fill="var(--art-warm)" />
  </PortraitSvg>
);

/** Pharmacist and stock. */
export const PharmacistPortrait = (p: ArtProps) => (
  <PortraitSvg {...p}>
    <path d="M5 64v-8c0-5.5 4-8 10-9l11-2h12l11 2c6 1 10 3.5 10 9v8Z" fill="var(--art-soft)" />
    <path d="M26 43.5h12l2 4.5-8 5-8-5Z" fill="var(--art-mid)" />
    <path d="M27.5 37h9v8.5L32 49l-4.5-3.5Z" fill="var(--art-skin-2)" />
    <path d="M18.5 46.3l4.5-.8V54h18v-8.5l4.5.8V64h-27Z" fill="var(--art-main)" />
    <rect x="26" y="58" width="12" height="2.5" rx="1.25" fill="var(--art-soft)" />
    <g data-move="head">
      <circle cx="21" cy="29.5" r="2.3" fill="var(--art-skin-2)" />
      <circle cx="43" cy="29.5" r="2.3" fill="var(--art-skin-2)" />
      <path d="M21.25 23c1.2-4.6 5-6.5 10.75-6.5s9.55 1.9 10.75 6.5v8c0 6.3-4.5 10-10.75 10s-10.75-3.7-10.75-10Z" fill="var(--art-skin-2)" />
      <path d="M21 27.5c-2-9 2.5-15 11-15s13 6 11 15c-.4-2.7-1.2-4.7-2.5-6-5.5.5-10.5-.5-14-3-.8 2.5-2.2 4-4 4.8-.8 1.2-1.3 2.5-1.5 4.2Z" fill="var(--art-ink)" />
      <path d="M25.8 25.3q1.7-.9 3.4 0M34.8 25.3q1.7-.9 3.4 0" stroke="var(--art-ink)" strokeWidth="1.4" strokeLinecap="round" />
      <g data-move="eyes">
        <circle cx="27.75" cy="29.5" r="1.35" fill="var(--art-ink)" />
        <circle cx="36.25" cy="29.5" r="1.35" fill="var(--art-ink)" />
      </g>
      <path d="M27.8 34.5c.8-1.5 2.3-2 4.2-1.5 1.900-.5 3.4 0 4.2 1.5-1.3.3-2.7.2-4.2-.3-1.5.5-2.900.6-4.2.3Z" fill="var(--art-ink)" />
      <path d="M29.8 36.5q2.2 1.7 4.4 0" stroke="var(--art-ink)" strokeWidth="1.4" strokeLinecap="round" />
    </g>
  </PortraitSvg>
);
