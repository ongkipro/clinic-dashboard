// Small object scenes for quiet moments (DESIGN.md Illustration): at most one per view, never beside clinical, money or
// complaint content. Import one by name from the page; do not build a name-to-scene map, which would ship all of them.
// A scene shows only inside an @container at least 18rem wide (see SceneSvg).
import { type ArtProps, SceneSvg } from "./svg";

/** Sign-in and first use: the clinic door stands open, lamp lit. */
export const MasukScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <rect x="14" y="77" width="30" height="27" fill="var(--art-tone)" />
    <rect x="14" y="74" width="30" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="14" y="103" width="30" height="5" fill="var(--art-mid)" />
    <rect x="108" y="77" width="38" height="27" fill="var(--art-tone)" />
    <rect x="108" y="74" width="38" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="108" y="103" width="38" height="5" fill="var(--art-mid)" />
    <path d="M44 108V28a4 4 0 0 1 4-4h56a4 4 0 0 1 4 4v80Z" fill="var(--art-mid)" />
    <rect x="48" y="28" width="56" height="80" fill="var(--art-tone)" />
    <rect x="48" y="28" width="56" height="80" fill="var(--surface)" opacity="0.5" />
    <line x1="86" y1="28" x2="86" y2="42" stroke="var(--art-ink)" strokeWidth="2" />
    <path d="M75 52a11 11 0 0 1 22 0Z" fill="var(--art-warm)" />
    <rect x="81" y="52" width="10" height="3" rx="1.5" fill="var(--art-mid)" />
    <path d="M74 88h30v20H74Z" fill="var(--art-soft)" />
    <rect x="72" y="84" width="32" height="5" rx="2.5" fill="var(--art-mid)" />
    <g data-move="door">
      <path d="M48 28l22 4v70l-22 6Z" fill="var(--art-soft)" />
      <path d="M52 34l14 2.5v32L52 70Z" fill="var(--art-mid)" />
      <path d="M52 77l14-1.5v20L52 99Z" fill="var(--art-mid)" />
      <rect x="65" y="69" width="3" height="8" rx="1.5" fill="var(--art-ink)" />
    </g>
    <path d="M42 12h68l6 13a2 2 0 0 1-2 3H38a2 2 0 0 1-2-3Z" fill="var(--art-main)" />
    <rect x="46" y="18" width="60" height="3" rx="1.5" fill="var(--art-soft)" />
    <rect x="48" y="104" width="56" height="4" rx="1.5" fill="var(--art-warm)" />
    <path d="M126 86c-7-2-11-7-11-14 7 .5 11.5 6 11 14Z" fill="var(--art-mid)" />
    <path d="M130 86c7-2 11-7 11-14-7 .5-11.5 6-11 14Z" fill="var(--art-mid)" />
    <path d="M128 84c-5-7-5-17 0-24 5 7 5 17 0 24Z" fill="var(--art-main)" />
    <line x1="128" y1="90" x2="128" y2="74" stroke="var(--art-ink)" strokeWidth="2" strokeLinecap="round" />
    <rect x="118" y="88" width="20" height="20" rx="4" fill="var(--art-warm)" />
    <rect x="118" y="95" width="20" height="3.5" fill="var(--art-soft)" />
    <rect x="116" y="86" width="24" height="4" rx="2" fill="var(--art-mid)" />
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** The way in for staff: the reception desk in the morning, door open, lamp lit, today's page on the wall. */
export const ResepsiPagiScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <path d="M8 18A10 10 0 0 1 18 8h124a10 10 0 0 1 10 10v90H8Z" fill="var(--art-soft)" opacity="0.5" />
    <path d="M8 82h144v26H8Z" fill="var(--art-tone)" opacity="0.6" />
    <path d="M18 108V46a17 17 0 0 1 34 0v62Z" fill="var(--art-mid)" />
    <path d="M21 108V46a14 14 0 0 1 28 0v62Z" fill="var(--surface)" />
    <circle cx="38" cy="48" r="6" fill="var(--art-warm)" opacity="0.7" />
    <path d="M21 88c7-6 11-1 15-4s8-4 13-1v25H21Z" fill="var(--art-soft)" />
    <g data-move="door">
      <path d="M21 108V46a14 14 0 0 1 3.5-9.3L34 42v72l-13-6Z" fill="var(--art-main)" />
      <path d="M24 48l7 2.5v22l-7-1.5Z" fill="var(--art-mid)" />
      <rect x="29" y="78" width="2.5" height="8" rx="1.25" fill="var(--surface)" />
    </g>
    <rect x="62" y="26" width="24" height="27" rx="3" fill="var(--surface)" />
    <path d="M62 29a3 3 0 0 1 3-3h18a3 3 0 0 1 3 3v5H62Z" fill="var(--art-main)" />
    <rect x="68" y="23" width="2" height="6" rx="1" fill="var(--art-ink)" />
    <rect x="78" y="23" width="2" height="6" rx="1" fill="var(--art-ink)" />
    <rect x="66" y="38" width="4" height="4" rx="1" fill="var(--art-soft)" />
    <rect x="72" y="38" width="4" height="4" rx="1" fill="var(--art-soft)" />
    <rect x="78" y="38" width="4" height="4" rx="1" fill="var(--art-soft)" />
    <rect x="66" y="45" width="4" height="4" rx="1" fill="var(--art-soft)" />
    <rect x="72" y="45" width="4" height="4" rx="1" fill="var(--art-main)" />
    <rect x="78" y="45" width="4" height="4" rx="1" fill="var(--art-soft)" />
    <path d="M97 45h24l11 26H86Z" fill="var(--surface)" opacity="0.65" />
    <line x1="109" y1="8" x2="109" y2="33" stroke="var(--art-ink)" strokeWidth="1.5" />
    <path d="M97 45a12 12 0 0 1 24 0Z" fill="var(--art-main)" />
    <circle cx="109" cy="45.5" r="3" fill="var(--surface)" />
    <rect x="92" y="55" width="22" height="14" rx="2" fill="var(--art-ink)" />
    <rect x="94" y="57" width="18" height="10" rx="1" fill="var(--art-soft)" />
    <path d="M101 69h4l1 4h-6Z" fill="var(--art-mid)" />
    <path d="M68 73a5 5 0 0 1 10 0Z" fill="var(--art-main)" />
    <rect x="72" y="65.5" width="2" height="3" rx="1" fill="var(--art-ink)" />
    <rect x="60" y="73" width="68" height="5" rx="2.5" fill="var(--art-mid)" />
    <rect x="64" y="78" width="60" height="30" fill="var(--surface)" />
    <rect x="70" y="83" width="14" height="20" rx="2" fill="var(--art-soft)" />
    <rect x="87" y="83" width="14" height="20" rx="2" fill="var(--art-soft)" />
    <rect x="104" y="83" width="14" height="20" rx="2" fill="var(--art-soft)" />
    <path d="M139 92c-1-13-9-17-10-24 8 3 12 10 11 24Z" fill="var(--art-mid)" />
    <path d="M140 92c-1-14 1-22 7-29 2 10-1 20-6 29Z" fill="var(--art-main)" />
    <path d="M139 92c-3-14-5-22-2-34 5 9 6 21 3 34Z" fill="var(--art-main)" />
    <path d="M131 90h17l-2 18h-13Z" fill="var(--art-ink)" opacity="0.8" />
    <line x1="4" y1="108" x2="156" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** The way in for the console: three clinics in a row, a lamp lit in each. */
export const DeretKlinikScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <path d="M8 18A10 10 0 0 1 18 8h124a10 10 0 0 1 10 10v90H8Z" fill="var(--art-soft)" opacity="0.5" />
    <path d="M22 26a5 5 0 0 1 9.5-2 4 4 0 0 1 5.5 4H19a3 3 0 0 1 3-2Z" fill="var(--surface)" />
    <path d="M118 22a5 5 0 0 1 9.5-2 4 4 0 0 1 5.5 4h-18a3 3 0 0 1 3-2Z" fill="var(--surface)" />
    <rect x="14" y="54" width="40" height="54" fill="var(--surface)" />
    <path d="M12 50h44l3 10a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2Z" fill="var(--art-mid)" />
    <rect x="19" y="70" width="14" height="18" rx="2" fill="var(--art-soft)" />
    <path d="M22 78a4 4 0 0 1 8 0Z" fill="var(--art-main)" />
    <path d="M38 108V76a5.5 5.5 0 0 1 11 0v32Z" fill="var(--art-mid)" />
    <circle cx="46.5" cy="93" r="1.25" fill="var(--surface)" />
    <rect x="106" y="54" width="40" height="54" fill="var(--surface)" />
    <path d="M104 50h44l3 10a2 2 0 0 1-2 2h-46a2 2 0 0 1-2-2Z" fill="var(--art-mid)" />
    <path d="M111 108V76a5.5 5.5 0 0 1 11 0v32Z" fill="var(--art-mid)" />
    <circle cx="113.5" cy="93" r="1.25" fill="var(--surface)" />
    <rect x="127" y="70" width="14" height="18" rx="2" fill="var(--art-soft)" />
    <path d="M130 78a4 4 0 0 1 8 0Z" fill="var(--art-main)" />
    <rect x="54" y="36" width="52" height="72" fill="var(--surface)" />
    <path d="M52 30h56l4 13a2 2 0 0 1-2 3H50a2 2 0 0 1-2-3Z" fill="var(--art-main)" />
    <rect x="66" y="35" width="28" height="4" rx="2" fill="var(--art-soft)" />
    <rect x="59" y="56" width="16" height="34" rx="2" fill="var(--art-soft)" />
    <rect x="85" y="56" width="16" height="34" rx="2" fill="var(--art-soft)" />
    <line x1="67" y1="56" x2="67" y2="63" stroke="var(--art-ink)" strokeWidth="1.5" />
    <line x1="93" y1="56" x2="93" y2="63" stroke="var(--art-ink)" strokeWidth="1.5" />
    <path d="M61.5 69a5.5 5.5 0 0 1 11 0Z" fill="var(--art-main)" />
    <g data-move="lamp">
      <path d="M87.5 69a5.5 5.5 0 0 1 11 0Z" fill="var(--art-main)" />
      <circle cx="93" cy="69.5" r="1.5" fill="var(--art-warm)" />
    </g>
    <path d="M76 108V74a4 4 0 0 1 8 0v34Z" fill="var(--art-ink)" opacity="0.8" />
    <path d="M57 108v-6a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v6Z" fill="var(--art-mid)" />
    <path d="M85 108v-6a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v6Z" fill="var(--art-mid)" />
    <line x1="4" y1="108" x2="156" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** Setup: a new reception desk, one closed carton, a plant being set down. */
export const PersiapanScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <path d="M24 60h66a6 6 0 0 1 6 6v42H18V66a6 6 0 0 1 6-6Z" fill="var(--art-soft)" />
    <rect x="24" y="68" width="66" height="29" rx="3" fill="var(--art-tone)" />
    <rect x="43" y="79" width="28" height="7" rx="2" fill="var(--art-main)" />
    <rect x="46" y="81" width="22" height="3" rx="1.5" fill="var(--surface)" />
    <rect x="18" y="62" width="78" height="2" fill="var(--art-mid)" />
    <rect x="16" y="57" width="82" height="5" rx="2.5" fill="var(--art-mid)" />
    <rect x="18" y="103" width="78" height="5" fill="var(--art-mid)" />
    <rect x="26" y="35" width="36" height="22" rx="3" fill="var(--art-warm)" />
    <rect x="26" y="53" width="36" height="4" rx="1.5" fill="var(--art-ink)" opacity="0.14" />
    <line x1="28" y1="41" x2="60" y2="41" stroke="var(--art-ink)" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="41" y="35" width="6" height="9" rx="1.5" fill="var(--art-main)" />
    <rect x="49" y="45" width="9" height="6" rx="1.5" fill="var(--surface)" />
    <rect x="69" y="51" width="20" height="6" rx="2" fill="var(--art-main)" />
    <rect x="71" y="52.5" width="16" height="3" rx="1" fill="var(--surface)" />
    <g data-move="plant">
      <path d="M121 86c-9-2-16-9-16-18 9 .5 15.5 7.5 16 18Z" fill="var(--art-mid)" />
      <path d="M125 87c9-2 16-8.5 16-17.5-9 .5-15.5 7-16 17.5Z" fill="var(--art-mid)" />
      <path d="M122 76c-7-5-11-14-9-23 7.5 4 11 13 9 23Z" fill="var(--art-main)" />
      <path d="M124 75c-2-9 2-19 9-25 2.5 9-.5 19-9 25Z" fill="var(--art-main)" />
      <line x1="118" y1="69" x2="115" y2="59" stroke="var(--art-soft)" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="127" y1="68" x2="130" y2="57" stroke="var(--art-soft)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M121 90Q118 82 114 75" stroke="var(--art-ink)" strokeWidth="2" strokeLinecap="round" />
      <path d="M125 90Q128 83 132 76" stroke="var(--art-ink)" strokeWidth="2" strokeLinecap="round" />
      <line x1="123" y1="90" x2="123" y2="72" stroke="var(--art-ink)" strokeWidth="2" strokeLinecap="round" />
      <rect x="112" y="85" width="22" height="20" rx="4" fill="var(--art-main)" />
      <rect x="112" y="92" width="22" height="3.5" fill="var(--art-soft)" />
      <rect x="110" y="84" width="26" height="4" rx="2" fill="var(--art-mid)" />
      <rect x="111" y="104" width="24" height="4" rx="1.5" fill="var(--art-mid)" />
    </g>
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** Nothing left to do: an empty tray and a warm cup. */
export const BeresScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <rect x="29" y="73" width="4" height="35" fill="var(--art-soft)" />
    <rect x="127" y="73" width="4" height="35" fill="var(--art-soft)" />
    <rect x="22" y="73" width="6" height="35" fill="var(--art-mid)" />
    <rect x="132" y="73" width="6" height="35" fill="var(--art-mid)" />
    <rect x="21" y="104" width="8" height="4" rx="1.5" fill="var(--art-ink)" />
    <rect x="131" y="104" width="8" height="4" rx="1.5" fill="var(--art-ink)" />
    <rect x="28" y="73" width="104" height="27" fill="var(--art-soft)" />
    <rect x="78.5" y="75" width="3" height="22" fill="var(--art-mid)" />
    <rect x="28" y="97" width="104" height="4" fill="var(--art-mid)" />
    <rect x="34" y="77" width="41" height="16" rx="3" fill="var(--art-tone)" />
    <rect x="85" y="77" width="41" height="16" rx="3" fill="var(--art-tone)" />
    <rect x="48" y="83.5" width="13" height="3" rx="1.5" fill="var(--art-warm)" />
    <rect x="99" y="83.5" width="13" height="3" rx="1.5" fill="var(--art-warm)" />
    <rect x="16" y="68" width="128" height="5" rx="2.5" fill="var(--art-mid)" />
    <rect x="30" y="53" width="54" height="15" rx="3" fill="var(--art-soft)" />
    <rect x="30" y="53" width="54" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="34" y="56" width="46" height="8" rx="2" fill="var(--art-tone)" />
    <path d="M28 58a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.5a3 3 0 0 0 3 3h20a3 3 0 0 0 3-3V58a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H30a2 2 0 0 1-2-2Z" fill="var(--art-main)" />
    <rect x="96" y="65" width="32" height="3" rx="1.5" fill="var(--art-mid)" />
    <g data-move="cup">
      <path d="M120 49h5.5a4.5 4.5 0 0 1 0 9H120v-3h5.5a1.5 1.5 0 0 0 0-3H120Z" fill="var(--art-warm)" />
      <path d="M100 46h22v13a6 6 0 0 1-6 6h-10a6 6 0 0 1-6-6Z" fill="var(--art-warm)" />
      <rect x="102.5" y="48.5" width="17" height="3" rx="1.5" fill="var(--surface)" />
      <rect x="105" y="62" width="12" height="3" rx="1.5" fill="var(--art-mid)" />
      <path d="M108 42c-1.5-2.5 1.5-4.5 0-7" stroke="var(--art-warm)" strokeWidth="2" strokeLinecap="round" />
      <path d="M114 41c-1.5-2.5 1.5-4.5 0-7" stroke="var(--art-warm)" strokeWidth="2" strokeLinecap="round" />
    </g>
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** No visits yet: a quiet reception with flowers. */
export const HariTenangScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <path d="M24 60h66a6 6 0 0 1 6 6v42H18V66a6 6 0 0 1 6-6Z" fill="var(--art-soft)" />
    <rect x="24" y="68" width="30" height="29" rx="3" fill="var(--art-tone)" />
    <rect x="60" y="68" width="30" height="29" rx="3" fill="var(--art-tone)" />
    <rect x="28" y="73" width="22" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="64" y="73" width="22" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="18" y="62" width="78" height="2" fill="var(--art-mid)" />
    <rect x="16" y="57" width="82" height="5" rx="2.5" fill="var(--art-mid)" />
    <rect x="18" y="103" width="78" height="5" fill="var(--art-mid)" />
    <rect x="33.5" y="46" width="3" height="3" rx="1.5" fill="var(--art-ink)" />
    <path d="M29 54a6 6 0 0 1 12 0Z" fill="var(--art-warm)" />
    <rect x="27" y="54" width="16" height="3" rx="1.5" fill="var(--art-ink)" />
    <rect x="47" y="45" width="14" height="10" rx="2" fill="var(--art-mid)" />
    <rect x="49" y="47" width="10" height="6" rx="1" fill="var(--surface)" />
    <rect x="45" y="54" width="18" height="3" rx="1.5" fill="var(--art-main)" />
    <path d="M74 47c-6-1-10-5-10-10 6 0 10 4 10 10Z" fill="var(--art-mid)" />
    <path d="M74 51Q70 40 66 30" stroke="var(--art-ink)" strokeWidth="2" strokeLinecap="round" />
    <path d="M62 29c0 3 1.8 4.5 4 4.5s4-1.5 4-4.5v-4l-2.2 1.8-1.8-2.3-1.8 2.3L62 25Z" fill="var(--art-warm)" />
    <path d="M77 45c5-2 9-6 9-11-5 .5-9 4.5-9 11Z" fill="var(--art-main)" />
    <line x1="77" y1="51" x2="76" y2="22" stroke="var(--art-ink)" strokeWidth="2" strokeLinecap="round" />
    <path d="M72 21c0 3 1.8 4.5 4 4.5s4-1.5 4-4.5v-4l-2.2 1.8-1.8-2.3-1.8 2.3L72 17Z" fill="var(--art-warm)" />
    <g data-move="flower">
      <path d="M80 51Q84 41 88 31" stroke="var(--art-ink)" strokeWidth="2" strokeLinecap="round" />
      <path d="M83 45c4.5-.5 8-3.5 8.5-7.5-4.5 0-8 3-8.5 7.5Z" fill="var(--art-mid)" />
      <path d="M84 30c0 3 1.8 4.5 4 4.5s4-1.5 4-4.5v-4l-2.2 1.8-1.8-2.3-1.8 2.3L84 26Z" fill="var(--art-warm)" />
    </g>
    <rect x="69" y="42" width="16" height="15" rx="3" fill="var(--art-main)" />
    <rect x="69" y="48" width="16" height="3" fill="var(--art-soft)" />
    <rect x="68" y="41" width="18" height="3.5" rx="1.75" fill="var(--art-mid)" />
    <rect x="68" y="54" width="18" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="118" y="91" width="3.5" height="17" fill="var(--art-mid)" />
    <rect x="132.5" y="91" width="3.5" height="17" fill="var(--art-mid)" />
    <path d="M114 91h4l-2.5 17H112Z" fill="var(--art-ink)" />
    <path d="M136 91h4l2.5 17H139Z" fill="var(--art-ink)" />
    <rect x="114" y="95" width="26" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="111" y="56" width="32" height="28" rx="6" fill="var(--art-mid)" />
    <rect x="113.5" y="58.5" width="27" height="23" rx="4" fill="var(--art-soft)" />
    <rect x="116" y="69" width="22" height="11" rx="4" fill="var(--art-warm)" />
    <rect x="108" y="79" width="38" height="12" rx="6" fill="var(--art-mid)" />
    <rect x="107" y="73" width="6" height="15" rx="3" fill="var(--art-mid)" />
    <rect x="141" y="73" width="6" height="15" rx="3" fill="var(--art-mid)" />
    <rect x="113" y="81.5" width="28" height="6" rx="3" fill="var(--art-soft)" />
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** No bookings: a blank wall calendar. */
export const JadwalKosongScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <rect x="22" y="18" width="72" height="66" rx="6" fill="var(--art-mid)" />
    <path d="M28 18h60a6 6 0 0 1 6 6v12H22V24a6 6 0 0 1 6-6Z" fill="var(--art-main)" />
    <rect x="49" y="25" width="18" height="3" rx="1.5" fill="var(--art-soft)" />
    <rect x="26" y="39" width="64" height="41" rx="3" fill="var(--art-soft)" />
    <g data-move="page">
      <rect x="26" y="37" width="64" height="41" rx="3" fill="var(--surface)" />
      <rect x="30" y="41" width="56" height="5" rx="1.5" fill="var(--art-tone)" />
      <rect x="30" y="49" width="5" height="24" rx="1.5" fill="var(--art-tone)" />
      <path d="M82 78h5a3 3 0 0 0 3-3v-5Z" fill="var(--art-soft)" />
      <path d="M82 78v-5a3 3 0 0 1 3-3h5Z" fill="var(--art-mid)" />
    </g>
    <circle cx="40" cy="26" r="3.5" fill="var(--surface)" />
    <circle cx="76" cy="26" r="3.5" fill="var(--surface)" />
    <rect x="38" y="12" width="4" height="15" rx="2" fill="var(--art-ink)" />
    <rect x="74" y="12" width="4" height="15" rx="2" fill="var(--art-ink)" />
    <rect x="115" y="83" width="3.5" height="25" fill="var(--art-mid)" />
    <rect x="127.5" y="83" width="3.5" height="25" fill="var(--art-mid)" />
    <path d="M111 83h4l-3 25h-4Z" fill="var(--art-ink)" />
    <path d="M131 83h4l3 25h-4Z" fill="var(--art-ink)" />
    <rect x="111" y="96" width="24" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="108" y="80" width="30" height="4" rx="2" fill="var(--art-mid)" />
    <rect x="105" y="75" width="36" height="6" rx="3" fill="var(--art-warm)" />
    <path d="M121 63c-7-2-12-8-11-15 7 .5 12 6.5 11 15Z" fill="var(--art-mid)" />
    <path d="M125 64c7-2 12-7 12-14-7 0-12 5.5-12 14Z" fill="var(--art-main)" />
    <path d="M123 60c-3.5-6-3.5-14 0-20 3.5 6 3.5 14 0 20Z" fill="var(--art-main)" />
    <line x1="123" y1="57" x2="123" y2="46" stroke="var(--art-soft)" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M121 66Q118 59 115 54" stroke="var(--art-ink)" strokeWidth="1.75" strokeLinecap="round" />
    <path d="M125 66Q128 60 131 55" stroke="var(--art-ink)" strokeWidth="1.75" strokeLinecap="round" />
    <line x1="123" y1="66" x2="123" y2="57" stroke="var(--art-ink)" strokeWidth="1.75" strokeLinecap="round" />
    <rect x="114" y="59" width="18" height="16" rx="3" fill="var(--art-warm)" />
    <rect x="114" y="65" width="18" height="3" fill="var(--art-soft)" />
    <rect x="113" y="58" width="20" height="3.5" rx="1.75" fill="var(--art-mid)" />
    <rect x="113" y="72" width="20" height="3" rx="1.5" fill="var(--art-mid)" />
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** First stock or catalogue entry: one carton on an open shelf. */
export const RakKosongScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <rect x="36" y="43" width="88" height="20" rx="3" fill="var(--art-tone)" />
    <rect x="36" y="75" width="88" height="18" rx="3" fill="var(--art-tone)" />
    <rect x="33" y="20" width="3" height="86" fill="var(--art-soft)" />
    <rect x="124" y="20" width="3" height="86" fill="var(--art-soft)" />
    <rect x="28" y="16" width="5" height="92" rx="2.5" fill="var(--art-mid)" />
    <rect x="127" y="16" width="5" height="92" rx="2.5" fill="var(--art-mid)" />
    <rect x="27" y="104" width="7" height="4" rx="1.5" fill="var(--art-ink)" />
    <rect x="126" y="104" width="7" height="4" rx="1.5" fill="var(--art-ink)" />
    <rect x="28" y="18" width="104" height="4" rx="2" fill="var(--art-main)" />
    <rect x="26" y="34" width="108" height="6" rx="2.5" fill="var(--art-soft)" />
    <rect x="26" y="37" width="108" height="3" rx="1.5" fill="var(--art-mid)" />
    <path d="M33 40h5l-5 5Z" fill="var(--art-mid)" />
    <path d="M127 40h-5l5 5Z" fill="var(--art-mid)" />
    <rect x="42" y="36.5" width="12" height="4" rx="1.5" fill="var(--art-main)" />
    <rect x="44" y="37.5" width="8" height="2" rx="1" fill="var(--surface)" />
    <rect x="26" y="66" width="108" height="6" rx="2.5" fill="var(--art-soft)" />
    <rect x="26" y="69" width="108" height="3" rx="1.5" fill="var(--art-mid)" />
    <path d="M33 72h5l-5 5Z" fill="var(--art-mid)" />
    <path d="M127 72h-5l5 5Z" fill="var(--art-mid)" />
    <rect x="42" y="68.5" width="12" height="4" rx="1.5" fill="var(--art-main)" />
    <rect x="44" y="69.5" width="8" height="2" rx="1" fill="var(--surface)" />
    <rect x="26" y="96" width="108" height="6" rx="2.5" fill="var(--art-soft)" />
    <rect x="26" y="99" width="108" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="42" y="98.5" width="12" height="4" rx="1.5" fill="var(--art-main)" />
    <rect x="44" y="99.5" width="8" height="2" rx="1" fill="var(--surface)" />
    <g data-move="carton">
      <rect x="44" y="44" width="36" height="22" rx="3" fill="var(--art-warm)" />
      <rect x="44" y="62" width="36" height="4" rx="1.5" fill="var(--art-ink)" opacity="0.14" />
      <line x1="46" y1="50" x2="78" y2="50" stroke="var(--art-ink)" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="59" y="44" width="6" height="9" rx="1.5" fill="var(--art-main)" />
      <rect x="67" y="54" width="9" height="6" rx="1.5" fill="var(--surface)" />
    </g>
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** No conversation: a screen and two blank bubbles. */
export const PesanSepiScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <rect x="36" y="85" width="4" height="23" fill="var(--art-soft)" />
    <rect x="120" y="85" width="4" height="23" fill="var(--art-soft)" />
    <rect x="30" y="85" width="5" height="23" fill="var(--art-mid)" />
    <rect x="125" y="85" width="5" height="23" fill="var(--art-mid)" />
    <rect x="29" y="104" width="7" height="4" rx="1.5" fill="var(--art-ink)" />
    <rect x="124" y="104" width="7" height="4" rx="1.5" fill="var(--art-ink)" />
    <rect x="35" y="85" width="90" height="9" fill="var(--art-soft)" />
    <rect x="42" y="87" width="76" height="4" rx="2" fill="var(--art-tone)" />
    <rect x="74" y="87.5" width="12" height="3" rx="1.5" fill="var(--art-warm)" />
    <rect x="35" y="92" width="90" height="3" fill="var(--art-mid)" />
    <rect x="22" y="80" width="116" height="5" rx="2.5" fill="var(--art-mid)" />
    <path d="M53 69h10l3 8H50Z" fill="var(--art-mid)" />
    <rect x="45" y="76" width="26" height="4" rx="2" fill="var(--art-main)" />
    <rect x="33" y="40" width="50" height="32" rx="5" fill="var(--art-ink)" />
    <rect x="37" y="44" width="42" height="24" rx="2.5" fill="var(--surface)" />
    <path d="M39.5 44H49v24h-9.5a2.5 2.5 0 0 1-2.5-2.5v-19a2.5 2.5 0 0 1 2.5-2.5Z" fill="var(--art-tone)" />
    <path d="M39.5 44h37a2.5 2.5 0 0 1 2.5 2.5V49H37v-2.5a2.5 2.5 0 0 1 2.5-2.5Z" fill="var(--art-main)" />
    <rect x="52" y="62" width="24" height="3" rx="1.5" fill="var(--art-soft)" />
    <path d="M114 68c-5-1-8-4.5-8-8.5 5 0 8 3.5 8 8.5Z" fill="var(--art-mid)" />
    <path d="M114 68c5-1 8-4.5 8-8.5-5 0-8 3.5-8 8.5Z" fill="var(--art-main)" />
    <path d="M114 67c-2.5-3.5-2.5-7.5 0-11 2.5 3.5 2.5 7.5 0 11Z" fill="var(--art-mid)" />
    <rect x="106" y="66" width="16" height="14" rx="3" fill="var(--art-warm)" />
    <rect x="106" y="71" width="16" height="3" fill="var(--art-soft)" />
    <rect x="105" y="65" width="18" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="105" y="77" width="18" height="3" rx="1.5" fill="var(--art-mid)" />
    <g data-move="bubble-a">
      <path d="M78 12h28a6 6 0 0 1 6 6v9a6 6 0 0 1-6 6H87l-7 5.5 1-5.5h-3a6 6 0 0 1-6-6v-9a6 6 0 0 1 6-6Z" fill="var(--art-main)" />
      <path d="M78.5 14.5h27a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H86l-4 3 .5-3h-4a4 4 0 0 1-4-4v-8a4 4 0 0 1 4-4Z" fill="var(--surface)" />
    </g>
    <g data-move="bubble-b">
      <path d="M108 35h22a6 6 0 0 1 6 6v6a6 6 0 0 1-6 6h-3l.7 3.5-4.7-3.5h-15a6 6 0 0 1-6-6v-6a6 6 0 0 1 6-6Z" fill="var(--art-warm)" />
    </g>
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** Choose a branch: two equal doors and a signpost. */
export const PilihCabangScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <path d="M18 108V36a4 4 0 0 1 4-4h28a4 4 0 0 1 4 4v72Z" fill="var(--art-mid)" />
    <rect x="22" y="36" width="28" height="72" fill="var(--art-soft)" />
    <rect x="26" y="42" width="20" height="28" rx="3" fill="var(--art-tone)" />
    <rect x="26" y="80" width="20" height="18" rx="3" fill="var(--art-tone)" />
    <rect x="40" y="73" width="7" height="3" rx="1.5" fill="var(--art-ink)" />
    <path d="M16 22h40l4 11a2 2 0 0 1-2 3H14a2 2 0 0 1-2-3Z" fill="var(--art-main)" />
    <rect x="20" y="27" width="32" height="3" rx="1.5" fill="var(--art-soft)" />
    <rect x="20" y="104" width="32" height="4" rx="1.5" fill="var(--art-warm)" />
    <path d="M106 108V36a4 4 0 0 1 4-4h28a4 4 0 0 1 4 4v72Z" fill="var(--art-mid)" />
    <rect x="110" y="36" width="28" height="72" fill="var(--art-soft)" />
    <rect x="114" y="42" width="20" height="28" rx="3" fill="var(--art-tone)" />
    <rect x="114" y="80" width="20" height="18" rx="3" fill="var(--art-tone)" />
    <rect x="128" y="73" width="7" height="3" rx="1.5" fill="var(--art-ink)" />
    <path d="M104 22h40l4 11a2 2 0 0 1-2 3H102a2 2 0 0 1-2-3Z" fill="var(--art-main)" />
    <rect x="108" y="27" width="32" height="3" rx="1.5" fill="var(--art-soft)" />
    <rect x="108" y="104" width="32" height="4" rx="1.5" fill="var(--art-warm)" />
    <rect x="78" y="34" width="4" height="74" rx="2" fill="var(--art-ink)" />
    <rect x="71" y="104" width="18" height="4" rx="2" fill="var(--art-mid)" />
    <g data-move="sign">
      <path d="M69 41h20a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H69l-5-4a2 2 0 0 1 0-3Z" fill="var(--art-warm)" />
      <rect x="71" y="45" width="14" height="3" rx="1.5" fill="var(--surface)" />
      <path d="M91 57H71a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h20l5-4a2 2 0 0 0 0-3Z" fill="var(--art-main)" />
      <rect x="75" y="61" width="14" height="3" rx="1.5" fill="var(--surface)" />
    </g>
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** No access: a closed door and a sign along the corridor. */
export const PintuKhususScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <rect x="14" y="77" width="12" height="27" fill="var(--art-tone)" />
    <rect x="14" y="74" width="12" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="14" y="103" width="12" height="5" fill="var(--art-mid)" />
    <rect x="82" y="77" width="64" height="27" fill="var(--art-tone)" />
    <rect x="82" y="74" width="64" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="82" y="103" width="64" height="5" fill="var(--art-mid)" />
    <path d="M26 22a4 4 0 0 1 4-4h48a4 4 0 0 1 4 4v86H26Z" fill="var(--art-mid)" />
    <rect x="30" y="22" width="48" height="86" fill="var(--art-soft)" />
    <rect x="36" y="28" width="36" height="26" rx="3" fill="var(--art-tone)" />
    <rect x="36" y="76" width="36" height="19" rx="3" fill="var(--art-tone)" />
    <rect x="29" y="34" width="3" height="6" rx="1" fill="var(--art-mid)" />
    <rect x="29" y="84" width="3" height="6" rx="1" fill="var(--art-mid)" />
    <rect x="33" y="99" width="42" height="5" rx="1.5" fill="var(--art-warm)" />
    <rect x="30" y="104" width="48" height="4" fill="var(--art-mid)" />
    <circle cx="66" cy="60.5" r="3" fill="var(--art-mid)" />
    <rect x="58" y="59" width="10" height="3" rx="1.5" fill="var(--art-ink)" />
    <circle cx="66" cy="68.5" r="4.5" fill="var(--art-mid)" />
    <circle cx="66" cy="68.5" r="2.75" fill="var(--surface)" />
    <rect x="65.25" y="67" width="1.5" height="3" rx="0.75" fill="var(--art-ink)" />
    <rect x="113" y="20" width="8" height="8" rx="2" fill="var(--art-mid)" />
    <g data-move="lamp">
      <line x1="117" y1="23" x2="117" y2="29" stroke="var(--art-ink)" strokeWidth="2.5" strokeLinecap="round" />
      <rect x="112" y="28" width="10" height="4" rx="2" fill="var(--art-main)" />
      <path d="M109 31h16l5 9.5a3 3 0 0 1-2.6 4.5h-20.8A3 3 0 0 1 104 40.5Z" fill="var(--art-warm)" />
      <rect x="111" y="39.5" width="12" height="3" rx="1.5" fill="var(--surface)" />
    </g>
    <path d="M99 52h31a3 3 0 0 1 2.2 1l6 5a2 2 0 0 1 0 3l-6 5a3 3 0 0 1-2.2 1H99a3 3 0 0 1-3-3V55a3 3 0 0 1 3-3Z" fill="var(--art-mid)" />
    <path d="M99.5 54.5h29.5l5 5-5 5H99.5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z" fill="var(--surface)" />
    <rect x="101" y="56" width="4" height="7" rx="1.5" fill="var(--art-main)" />
    <polyline points="123,56.5 126.5,59.5 123,62.5" stroke="var(--art-main)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);

/** Not found: a door ajar and a blank folded map. */
export const TersesatScene = (p: ArtProps) => (
  <SceneSvg {...p}>
    <rect x="16" y="77" width="10" height="27" fill="var(--art-tone)" />
    <rect x="16" y="74" width="10" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="16" y="103" width="10" height="5" fill="var(--art-mid)" />
    <rect x="78" y="77" width="66" height="27" fill="var(--art-tone)" />
    <rect x="78" y="74" width="66" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="78" y="103" width="66" height="5" fill="var(--art-mid)" />
    <path d="M26 22a4 4 0 0 1 4-4h44a4 4 0 0 1 4 4v86H26Z" fill="var(--art-mid)" />
    <rect x="60" y="22" width="14" height="83" fill="var(--art-warm)" />
    <rect x="60" y="105" width="14" height="3" fill="var(--art-ink)" />
    <path d="M30 22l32 3v77l-32 6Z" fill="var(--art-soft)" />
    <path d="M30 103l32-5v4l-32 6Z" fill="var(--art-mid)" />
    <path d="M35 29l22 2v25l-22 1Z" fill="var(--art-tone)" />
    <path d="M35 69l22-1.5v21L35 92Z" fill="var(--art-tone)" />
    <rect x="29" y="34" width="3" height="6" rx="1" fill="var(--art-mid)" />
    <rect x="29" y="86" width="3" height="6" rx="1" fill="var(--art-mid)" />
    <circle cx="57" cy="61.5" r="3" fill="var(--art-mid)" />
    <rect x="51" y="60" width="8" height="3" rx="1.5" fill="var(--art-ink)" />
    <rect x="106" y="88" width="3" height="20" fill="var(--art-mid)" />
    <rect x="131" y="88" width="3" height="20" fill="var(--art-mid)" />
    <rect x="102" y="88" width="4" height="20" fill="var(--art-mid)" />
    <rect x="134" y="88" width="4" height="20" fill="var(--art-mid)" />
    <rect x="101" y="104" width="6" height="4" rx="1.5" fill="var(--art-ink)" />
    <rect x="133" y="104" width="6" height="4" rx="1.5" fill="var(--art-ink)" />
    <rect x="104" y="97" width="32" height="3" rx="1.5" fill="var(--art-mid)" />
    <rect x="102" y="85" width="36" height="4" fill="var(--art-main)" />
    <rect x="98" y="81" width="44" height="4" rx="2" fill="var(--art-mid)" />
    <g data-move="map">
      <path d="M104 54l11-4 10 4 11-4v27l-11 4-10-4-11 4Z" fill="var(--art-main)" />
      <path d="M106 55.5l9-3.2v22.5l-9 3.2Z" fill="var(--surface)" />
      <path d="M115 52.3l10 4v22.5l-10-4Z" fill="var(--art-soft)" />
      <path d="M125 56.3l9-3.2v22.5l-9 3.2Z" fill="var(--surface)" />
    </g>
    <line x1="12" y1="108" x2="148" y2="108" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
  </SceneSvg>
);
