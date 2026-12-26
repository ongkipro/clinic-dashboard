export type SceneKind = "resepsi" | "ruang" | "taman";

export type SiteSceneProps = {
  kind: SceneKind;
  className?: string;
};

const T = {
  w: "#FFFFFF",
  p6: "color-mix(in oklab, var(--tint) 6%, white)",
  p12: "color-mix(in oklab, var(--tint) 12%, white)",
  p20: "color-mix(in oklab, var(--tint) 20%, white)",
  p32: "color-mix(in oklab, var(--tint) 32%, white)",
  p48: "color-mix(in oklab, var(--tint) 48%, white)",
  p68: "color-mix(in oklab, var(--tint) 68%, white)",
} as const;

function ResepsiScene() {
  return (
    <>
      <rect width="640" height="480" fill={T.p6} />
      <rect x="0" y="372" width="640" height="108" fill={T.p12} />
      <path d="M210 372V188a110 110 0 0 1 220 0v184Z" fill={T.p20} />
      <path d="M244 372V198a76 76 0 0 1 152 0v174Z" fill={T.w} />
      <rect x="317" y="0" width="6" height="114" fill={T.p48} />
      <path d="M280 144a40 40 0 0 1 80 0Z" fill={T.p32} />
      <rect x="292" y="144" width="56" height="8" rx="4" fill={T.w} />
      <path d="M72 372h96v-64H72Z" fill={T.p20} />
      <path d="M128 308v-90" stroke={T.p48} strokeWidth="6" strokeLinecap="round" />
      <ellipse cx="102" cy="236" rx="22" ry="11" transform="rotate(-32 102 236)" fill={T.p32} />
      <ellipse cx="148" cy="212" rx="24" ry="11" transform="rotate(26 148 212)" fill={T.p48} />
      <ellipse cx="118" cy="186" rx="18" ry="10" transform="rotate(-14 118 186)" fill={T.p32} />
      <path d="M96 308a24 24 0 0 1 48 0v42a24 24 0 0 1-48 0Z" fill={T.w} />
      <rect x="86" y="346" width="68" height="26" rx="10" fill={T.p32} />
      <path d="M180 398a36 36 0 0 1 36-36h272a36 36 0 0 1 36 36v82H180Z" fill={T.p48} />
      <path d="M180 398a36 36 0 0 1 36-36h272a36 36 0 0 1 36 36v26H180Z" fill={T.p68} />
      <rect x="210" y="344" width="284" height="22" rx="11" fill={T.w} />
      <rect x="478" y="294" width="54" height="50" rx="12" fill={T.p12} />
      <rect x="560" y="138" width="80" height="234" fill={T.p12} />
    </>
  );
}

function RuangScene() {
  return (
    <>
      <rect width="640" height="480" fill={T.p6} />
      <rect x="0" y="378" width="640" height="102" fill={T.p12} />
      <path d="M0 0h116v378H0Z" fill={T.p20} />
      <path d="M0 0h66v378H0Z" fill={T.p32} />
      <path d="M116 0h34c-10 92 14 198-14 378h-20Z" fill={T.p12} />
      <circle cx="372" cy="148" r="88" fill={T.p32} />
      <circle cx="372" cy="148" r="74" fill={T.w} />
      <path d="M322 106a64 64 0 0 1 88-10l-74 74a64 64 0 0 1-14-64Z" fill={T.p6} />
      <rect x="176" y="302" width="376" height="44" rx="20" fill={T.w} />
      <rect x="176" y="328" width="376" height="26" rx="12" fill={T.p20} />
      <rect x="206" y="354" width="16" height="72" rx="8" fill={T.p68} />
      <rect x="504" y="354" width="16" height="72" rx="8" fill={T.p68} />
      <rect x="222" y="388" width="282" height="14" rx="7" fill={T.p48} />
      <rect x="192" y="274" width="96" height="34" rx="17" fill={T.p32} />
      <path d="M388 302h112a18 18 0 0 1 18 18v12H370v-12a18 18 0 0 1 18-18Z" fill={T.p48} />
      <rect x="394" y="286" width="98" height="22" rx="11" fill={T.p12} />
      <rect x="134" y="350" width="66" height="18" rx="9" fill={T.p48} />
      <rect x="161" y="368" width="12" height="62" rx="6" fill={T.p68} />
      <rect x="142" y="424" width="50" height="10" rx="5" fill={T.p68} />
    </>
  );
}

function TamanScene() {
  return (
    <>
      <rect width="640" height="480" fill={T.p12} />
      <rect x="0" y="370" width="640" height="110" fill={T.p20} />
      <path d="M126 322V144a146 146 0 0 1 292 0v178Z" fill={T.p32} />
      <path d="M148 322V148a124 124 0 0 1 248 0v174Z" fill={T.w} />
      <circle cx="322" cy="116" r="42" fill={T.p12} />
      <path d="M148 242c44-24 96-18 144 6s100 18 104-6v80H148Z" fill={T.p6} />
      <rect x="268" y="24" width="10" height="298" fill={T.p32} />
      <rect x="146" y="202" width="252" height="10" fill={T.p32} />
      <rect x="462" y="294" width="84" height="76" rx="16" fill={T.p48} />
      <ellipse cx="478" cy="242" rx="24" ry="56" transform="rotate(-24 478 242)" fill={T.p32} />
      <ellipse cx="526" cy="228" rx="24" ry="62" transform="rotate(20 526 228)" fill={T.p68} />
      <ellipse cx="504" cy="204" rx="20" ry="50" fill={T.p48} />
      <rect x="92" y="316" width="368" height="28" rx="14" fill={T.p48} />
      <rect x="118" y="344" width="18" height="76" rx="9" fill={T.p68} />
      <rect x="416" y="344" width="18" height="76" rx="9" fill={T.p68} />
      <rect x="144" y="290" width="96" height="32" rx="14" fill={T.w} />
      <rect x="262" y="296" width="76" height="26" rx="13" fill={T.p20} />
    </>
  );
}

/** Calm geometric interior scene tinted from the clinic accent; no text or people. */
export function SiteScene({ kind, className }: SiteSceneProps) {
  return (
    <svg
      viewBox="0 0 640 480"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {kind === "resepsi" ? <ResepsiScene /> : kind === "ruang" ? <RuangScene /> : <TamanScene />}
    </svg>
  );
}
