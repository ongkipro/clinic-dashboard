// The rooms of the clinic drawing: one per area of the product, 320x160, drawn for this site (DESIGN.md Illustration). Decorative and
// server-rendered; the name of the room stands beside it. Colours are the --art-* values of .km-room (site.css).
import type { ReactNode } from "react";

function Room({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 320 160" fill="none" aria-hidden="true" focusable="false">
      <rect width="320" height="160" fill="var(--art-wall)" />
      <rect y="146" width="320" height="14" fill="var(--art-soft)" />
      {children}
    </svg>
  );
}
// A hanging lamp and the light under it.
const Lamp = ({ x, h = 30 }: { x: number; h?: number }) => (
  <>
    <path className="km-light" d={`M${x - 14} ${h + 12}h28l34 ${134 - h}h-96Z`} fill="var(--surface)" />
    <path d={`M${x} 0v${h}`} stroke="var(--art-ink)" strokeWidth="1.5" />
    <path d={`M${x - 16} ${h + 12}a16 16 0 0 1 32 0Z`} fill="var(--art-main)" />
  </>
);
const Plant = ({ x }: { x: number }) => (
  <g>
    <path d={`M${x} 126c-3-22-14-30-18-40 14 5 21 20 18 40Z`} fill="var(--art-mid)" />
    <path d={`M${x} 126c-2-26 4-42 14-52 4 18-2 38-14 52Z`} fill="var(--art-main)" />
    <path d={`M${x} 126c-6-24-6-40-1-58 9 16 9 38 1 58Z`} fill="var(--art-main)" opacity=".7" />
    <path d={`M${x - 14} 122h28l-4 24h-20Z`} fill="var(--art-ink)" opacity=".85" />
  </g>
);

export const MejaDepan = () => (
  <Room>
    <Lamp x={150} h={24} />
    <rect x="26" y="26" width="58" height="60" rx="5" fill="var(--surface)" />
    <path d="M26 31a5 5 0 0 1 5-5h48a5 5 0 0 1 5 5v9H26Z" fill="var(--art-main)" />
    {[0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => (
      <rect key={`${r}${c}`} x={32 + c * 12} y={47 + r * 12} width="8" height="8" rx="2" fill={r === 1 && c === 2 ? "var(--art-main)" : "var(--art-soft)"} />
    )))}
    <rect x="92" y="92" width="136" height="7" rx="3.5" fill="var(--art-main)" />
    <rect x="98" y="99" width="124" height="47" fill="var(--surface)" />
    {[0, 1, 2, 3, 4, 5, 6].map((i) => <rect key={i} x={105 + i * 16} y="105" width="10" height="41" rx="2" fill="var(--art-soft)" />)}
    <rect x="150" y="60" width="46" height="28" rx="4" fill="var(--art-ink)" />
    <rect x="154" y="64" width="38" height="20" rx="2" fill="var(--art-soft)" />
    <path d="M159 70h16M159 76h24" stroke="var(--art-main)" strokeWidth="2.5" strokeLinecap="round" />
    <path d="M170 88h6l2 4h-10Z" fill="var(--art-mid)" />
    <path d="M112 92a9 9 0 0 1 18 0Z" fill="var(--art-mid)" />
    <circle cx="121" cy="81" r="2" fill="var(--art-ink)" />
    <Plant x={272} />
  </Room>
);

export const RuangPeriksa = () => (
  <Room>
    <rect x="28" y="22" width="50" height="62" rx="5" fill="var(--surface)" />
    <path d="M41 46c0-20 24-20 24 0 0 14-6 22-12 22s-12-8-12-22Z" fill="var(--art-soft)" stroke="var(--art-mid)" strokeWidth="2" />
    <circle cx="48" cy="55" r="2.5" fill="var(--art-main)" /><circle cx="58" cy="50" r="2.5" fill="var(--art-main)" />
    <path d="M34 75h38" stroke="var(--art-soft)" strokeWidth="3" strokeLinecap="round" />
    <path className="km-light" d="M196 50h34l22 58h-86Z" fill="var(--surface)" />
    <path d="M274 146V52a22 22 0 0 0-22-22h-26" stroke="var(--art-ink)" strokeWidth="3" strokeLinecap="round" />
    <path d="M258 146h32" stroke="var(--art-ink)" strokeWidth="4" strokeLinecap="round" />
    <circle cx="214" cy="38" r="15" fill="var(--art-main)" /><circle cx="214" cy="38" r="9" fill="var(--surface)" />
    <path d="M112 94l22-14a6 6 0 0 1 7 1l12 15Z" fill="var(--art-mid)" />
    <rect x="104" y="94" width="142" height="16" rx="8" fill="var(--art-main)" />
    <rect x="152" y="86" width="90" height="10" rx="5" fill="var(--surface)" />
    <path d="M128 110v28M222 110v28" stroke="var(--art-mid)" strokeWidth="6" />
    <rect x="112" y="138" width="126" height="8" rx="4" fill="var(--art-mid)" />
    <rect x="36" y="104" width="44" height="5" rx="2.5" fill="var(--art-main)" />
    <path d="M42 109v33M74 109v33M42 127h32" stroke="var(--art-mid)" strokeWidth="3" />
    <rect x="44" y="90" width="9" height="14" rx="2.5" fill="var(--art-mid)" /><rect x="57" y="94" width="14" height="10" rx="2.5" fill="var(--surface)" />
    <circle cx="44" cy="144" r="3" fill="var(--art-ink)" /><circle cx="72" cy="144" r="3" fill="var(--art-ink)" />
  </Room>
);

export const MejaKasir = () => (
  <Room>
    <Lamp x={196} h={22} />
    <rect x="28" y="30" width="96" height="6" rx="3" fill="var(--art-mid)" />
    <rect x="28" y="66" width="96" height="6" rx="3" fill="var(--art-mid)" />
    <rect x="36" y="12" width="14" height="18" rx="3" fill="var(--art-main)" /><rect x="54" y="16" width="20" height="14" rx="3" fill="var(--surface)" /><rect x="80" y="10" width="11" height="20" rx="3" fill="var(--art-soft)" /><rect x="96" y="14" width="18" height="16" rx="3" fill="var(--art-mid)" />
    <rect x="38" y="48" width="24" height="18" rx="3" fill="var(--art-soft)" /><rect x="68" y="44" width="12" height="22" rx="3" fill="var(--art-main)" /><rect x="86" y="50" width="26" height="16" rx="3" fill="var(--surface)" />
    <rect x="84" y="98" width="204" height="8" rx="4" fill="var(--art-main)" />
    <rect x="92" y="106" width="188" height="40" fill="var(--surface)" />
    <rect x="102" y="114" width="78" height="24" rx="4" fill="var(--art-soft)" /><rect x="190" y="114" width="78" height="24" rx="4" fill="var(--art-soft)" />
    <path d="M132 126h18M220 126h18" stroke="var(--art-main)" strokeWidth="3" strokeLinecap="round" />
    <path d="M168 98l8-30h42l8 30Z" fill="var(--art-ink)" />
    <rect x="180" y="73" width="34" height="13" rx="2" fill="var(--art-soft)" />
    <path d="M186 80h14" stroke="var(--art-main)" strokeWidth="2.5" strokeLinecap="round" />
    <path d="M240 98V66l4 3 4-3 4 3 4-3 4 3 4-3v32Z" fill="var(--surface)" stroke="var(--art-mid)" strokeWidth="1.5" />
    <path d="M246 77h12M246 83h12M246 89h7" stroke="var(--art-mid)" strokeWidth="2" strokeLinecap="round" />
    <path d="M112 98v-8h28v8Z" fill="var(--art-mid)" /><path d="M126 90V80" stroke="var(--art-ink)" strokeWidth="1.5" /><circle cx="126" cy="77" r="5" fill="var(--art-main)" />
  </Room>
);

const SHELF: readonly [x: number, w: number, h: number, c: string][] = [
  [0, 14, 24, "main"], [18, 10, 18, "soft"], [32, 22, 16, "surface"], [58, 12, 24, "mid"], [74, 10, 20, "main"], [88, 24, 14, "soft"], [116, 12, 22, "surface"], [132, 16, 18, "main"], [152, 10, 24, "mid"],
];
export const RakApotek = () => (
  <Room>
    <path className="km-light" d="M60 0h200l22 146H38Z" fill="var(--surface)" />
    {[0, 1, 2].map((r) => (
      <g key={r}>
        <rect x="70" y={42 + r * 36} width="180" height="5" rx="2.5" fill="var(--art-mid)" />
        {SHELF.map(([x, w, h, c], i) => {
          const at = r === 1 ? 156 - x - w : x;
          const fill = c === "surface" ? "var(--art-tone)" : `var(--art-${c})`;
          return r === 2 && i > 5 ? null : <rect key={x} x={80 + at} y={42 + r * 36 - h} width={w} height={h} rx="3" fill={fill} />;
        })}
      </g>
    ))}
    <path d="M70 6v140M250 6v140" stroke="var(--art-main)" strokeWidth="5" strokeLinecap="round" />
    <rect x="75" y="122" width="170" height="24" fill="var(--art-soft)" /><path d="M160 122v24" stroke="var(--art-mid)" strokeWidth="2" />
    <circle cx="153" cy="134" r="2.5" fill="var(--art-main)" /><circle cx="167" cy="134" r="2.5" fill="var(--art-main)" />
    <rect x="24" y="112" width="34" height="34" rx="3" fill="var(--art-mid)" /><path d="M41 112v12M24 120h34" stroke="var(--art-main)" strokeWidth="2.5" />
    <rect x="30" y="90" width="24" height="22" rx="3" fill="var(--art-main)" /><path d="M42 95v12M36 101h12" stroke="var(--surface)" strokeWidth="3" strokeLinecap="round" />
    <Plant x={286} />
  </Room>
);

export const KantorOwner = () => (
  <Room>
    <Lamp x={164} h={20} />
    <rect x="26" y="20" width="66" height="62" rx="5" fill="var(--surface)" />
    <path d="M59 20v62M26 51h66" stroke="var(--art-mid)" strokeWidth="3" />
    <rect x="236" y="38" width="62" height="5" rx="2.5" fill="var(--art-mid)" /><rect x="236" y="74" width="62" height="5" rx="2.5" fill="var(--art-mid)" />
    {[0, 1, 2, 3].map((i) => <rect key={i} x={242 + i * 12} y="14" width="9" height="24" rx="2" fill={i % 2 ? "var(--art-soft)" : "var(--art-main)"} />)}
    <rect x="242" y="56" width="30" height="18" rx="3" fill="var(--art-mid)" /><circle cx="286" cy="66" r="8" fill="var(--art-soft)" />
    <rect x="78" y="104" width="172" height="7" rx="3.5" fill="var(--art-main)" />
    <path d="M92 111v35M236 111v35" stroke="var(--art-main)" strokeWidth="5" />
    <rect x="186" y="111" width="46" height="28" rx="3" fill="var(--art-soft)" /><path d="M202 125h14" stroke="var(--art-main)" strokeWidth="3" strokeLinecap="round" />
    <rect x="130" y="62" width="68" height="40" rx="4" fill="var(--art-ink)" /><rect x="134" y="66" width="60" height="32" rx="2" fill="var(--surface)" />
    <rect x="142" y="84" width="7" height="10" rx="1.5" fill="var(--art-mid)" /><rect x="153" y="78" width="7" height="16" rx="1.5" fill="var(--art-mid)" /><rect x="164" y="81" width="7" height="13" rx="1.5" fill="var(--art-mid)" /><rect x="175" y="72" width="7" height="22" rx="1.5" fill="var(--art-main)" />
    <rect x="122" y="101" width="84" height="4" rx="2" fill="var(--art-mid)" />
    <path d="M98 92h16v8a4 4 0 0 1-4 4h-8a4 4 0 0 1-4-4Z" fill="var(--art-mid)" />
    <path d="M36 146v-34a10 10 0 0 1 10-10h6a10 10 0 0 1 10 10v34Z" fill="var(--art-mid)" /><rect x="34" y="122" width="38" height="9" rx="4.5" fill="var(--art-main)" />
  </Room>
);

export const RuangTunggu = () => (
  <Room>
    <Lamp x={118} h={26} />
    <path d="M196 22h70a10 10 0 0 1 10 10v20a10 10 0 0 1-10 10h-50l-14 12V62h-6a10 10 0 0 1-10-10V32a10 10 0 0 1 10-10Z" fill="var(--surface)" />
    <path d="M202 36h54M202 47h34" stroke="var(--art-mid)" strokeWidth="4" strokeLinecap="round" />
    <path d="M288 78h-40a8 8 0 0 0-8 8v12a8 8 0 0 0 8 8h30l10 8v-8a8 8 0 0 0 8-8V86a8 8 0 0 0-8-8Z" fill="var(--art-main)" />
    <path d="M252 92l6 6 12-12" stroke="var(--surface)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="58" y="78" width="130" height="44" rx="12" fill="var(--art-mid)" />
    <rect x="70" y="102" width="52" height="20" rx="6" fill="var(--art-soft)" /><rect x="124" y="102" width="52" height="20" rx="6" fill="var(--art-soft)" />
    <rect x="46" y="96" width="24" height="42" rx="9" fill="var(--art-main)" /><rect x="176" y="96" width="24" height="42" rx="9" fill="var(--art-main)" />
    <rect x="58" y="120" width="130" height="18" rx="5" fill="var(--art-main)" />
    <path d="M60 138v8M186 138v8" stroke="var(--art-ink)" strokeWidth="5" strokeLinecap="round" />
    <Plant x={24} />
  </Room>
);
