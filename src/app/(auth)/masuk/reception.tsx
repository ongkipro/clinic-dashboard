// Server-rendered interactive clinic reception illustration for /masuk and /verifikasi.
// Decorative only; all motion is CSS-driven by Stage's data-pose, data-hour and data-play attributes.
import s from "./reception.module.css";

export function Reception() {
  return (
    <svg
      viewBox="0 0 600 560"
      preserveAspectRatio="xMidYMax meet"
      fill="none"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      className={s.svg}
    >
      {/* Wall decorations visible only on tall desktop screens */}
      <g className={s.tall}>
        <circle cx="122" cy="199" r="44" className={s.softShadow} />
        <circle cx="120" cy="196" r="44" fill="var(--art-mid)" />
        <circle cx="120" cy="196" r="40" className={s.mirrorTint} />
        <path d="M97 174l20-16a38 38 0 0 1 11 1l-30 25a38 38 0 0 1-1-10Z" fill="var(--surface)" opacity="0.72" />
        <path d="M94 195l40-33a38 38 0 0 1 6 4l-43 36a38 38 0 0 1-3-7Z" fill="var(--surface)" opacity="0.45" />

        <rect x="250" y="176" width="100" height="6" rx="3" fill="var(--art-mid)" />
        <rect x="254" y="182" width="92" height="3" rx="1.5" className={s.softShadow} />
        <rect x="260" y="153" width="14" height="23" rx="3.5" fill="var(--art-main)" />
        <rect x="262.5" y="160" width="9" height="10" rx="1.5" fill="var(--surface)" opacity="0.85" />
        <rect x="264" y="148" width="6" height="5" rx="1" fill="var(--art-mid)" />
        <path d="M265 148v-3.5a2 2 0 0 1 4 0V148Z" fill="var(--art-ink)" />
        <rect x="280" y="159" width="14" height="17" rx="4" fill="var(--art-soft)" />
        <rect x="282.5" y="164" width="9" height="6" rx="1.5" fill="var(--surface)" />
        <rect x="284" y="154" width="6" height="5" rx="1.5" fill="var(--art-mid)" />
        <line x1="287" y1="154" x2="292" y2="152" stroke="var(--art-ink)" strokeWidth="1.8" />
        <rect x="301" y="165" width="18" height="11" rx="3" fill="var(--surface)" />
        <rect x="300" y="161" width="20" height="4.5" rx="2" fill="var(--art-mid)" />
        <rect x="305" y="169.5" width="10" height="2.5" rx="1.25" fill="var(--art-soft)" />
        <path d="M327 161h16l-2 15h-12Z" fill="var(--art-mid)" />
        <rect x="326" y="159" width="18" height="3.5" rx="1.75" fill="var(--art-soft)" />
        <path d="M335 159c-4-4-8-5-11-3 3 3 7 4 11 3ZM335 159c4-4 8-5 11-3-3 3-7 4-11 3Z" fill="var(--art-main)" />
        <path d="M335 159q-2-14 6-22" stroke="var(--art-main)" strokeWidth="1.8" />
        <g fill="var(--surface)">
          <circle cx="336" cy="144.5" r="4.6" />
          <circle cx="341" cy="137" r="4" />
        </g>
        <path d="M335 144.5h2.4M340 137h2.2" stroke="var(--art-mid)" strokeWidth="2.4" />
      </g>

      {/* Pale architectural arch niche behind the colleague */}
      <path d="M262 398V286a60 60 0 0 1 120 0v112Z" className={s.niche} />
      <path d="M267 398V286a55 55 0 0 1 110 0v112Z" fill="var(--surface)" opacity="0.58" />

      {/* Floor, skirting line, ground shadows and accepted doorway light */}
      <rect x="-2000" y="492" width="4600" height="8" className={s.skirting} />
      <rect x="-2000" y="500" width="4600" height="120" className={s.floor} />
      <line x1="-2000" y1="500" x2="2600" y2="500" stroke="var(--art-mid)" strokeWidth="2" />
      <ellipse cx="56" cy="503" rx="34" ry="5.5" className={s.shadow} />
      <ellipse cx="155" cy="504" rx="56" ry="6.5" className={s.shadow} />
      <ellipse cx="334" cy="505" rx="108" ry="7.5" className={s.shadow} />
      <path d="M452 500h128l-28 96H360Z" fill="var(--surface)" className={s.doorLight} />

      {/* The light of the lamp falls behind the colleague and the door, never over the face */}
      <path d="M386 258h48l24 140h-96Z" fill="var(--art-glow)" className={s.lampCone} />

      {/* Entrance doorway with sky by time of day and sliding glass leaves */}
      <g>
        <path d="M446 500V252a26 26 0 0 1 26-26h88a26 26 0 0 1 26 26v248Z" fill="var(--art-mid)" />
        <path d="M452 500V253a21 21 0 0 1 21-21h86a21 21 0 0 1 21 21v247Z" className={s.sky} />
        <g className={s.skyPagi}>
          <rect x="452" y="368" width="128" height="72" className={s.skyPagiBand} />
          <circle cx="528" cy="414" r="24" fill="var(--art-glow)" />
        </g>
        <g className={s.skySiang}>
          <circle cx="546" cy="276" r="18" fill="var(--art-glow)" />
          <path d="M468 312h44a8 8 0 0 0 1-16 11 11 0 0 0-21-3 9 9 0 0 0-17 4 7.5 7.5 0 0 0-7 15Z" fill="var(--surface)" opacity="0.92" />
        </g>
        <g className={s.skySore}>
          <rect x="452" y="346" width="128" height="94" className={s.skySoreBand} />
          <circle cx="516" cy="400" r="32" fill="var(--art-glow)" />
        </g>
        <g className={s.skyMalam}>
          <g fill="var(--surface)">
            <path d="M549 262a13 13 0 1 0 9 22 10 10 0 1 1-9-22Z" />
            <circle cx="474" cy="264" r="1.8" />
            <circle cx="498" cy="284" r="1.4" />
            <circle cx="507" cy="252" r="1.7" />
            <circle cx="482" cy="316" r="1.3" />
            <circle cx="560" cy="304" r="1.6" />
          </g>
        </g>

        <path d="M452 442l18-16 18 16v58h-36ZM488 430h34v70h-34ZM522 440l20-18 20 18h18v60h-58Z" className={s.roofs} />
        <g className={s.skyMalam}>
          <path d="M496 442h7v10h-7ZM508 442h7v10h-7Z" fill="var(--art-glow)" />
        </g>
        <rect x="452" y="472" width="128" height="28" className={s.walkway} />
        <rect x="471" y="454" width="4" height="22" rx="1.5" fill="var(--art-ink)" opacity="0.65" />
        <circle cx="473" cy="438" r="14" className={s.tree} />
        <circle cx="481" cy="444" r="9" className={s.treeLight} />

        <g className={s.doorL}>
          <path d="M452 500V253a21 21 0 0 1 21-21h43v268Z" className={s.glass} />
          <path d="M458 310l48-56v24l-48 56ZM458 352l48-56v12l-48 56Z" fill="var(--surface)" opacity="0.45" />
          <line x1="515.5" y1="232" x2="515.5" y2="500" stroke="var(--art-mid)" strokeWidth="1.5" />
          <rect x="506" y="358" width="3.5" height="38" rx="1.75" fill="var(--art-main)" className={s.handle} />
        </g>
        <g className={s.doorR}>
          <path d="M516 232h43a21 21 0 0 1 21 21v247h-64Z" className={s.glass} />
          <path d="M522 332l52-60v22l-52 60ZM522 372l52-60v11l-52 60Z" fill="var(--surface)" opacity="0.45" />
          <line x1="516.5" y1="232" x2="516.5" y2="500" stroke="var(--art-mid)" strokeWidth="1.5" />
          <rect x="522.5" y="358" width="3.5" height="38" rx="1.75" fill="var(--art-main)" className={s.handle} />
        </g>
        <path d="M449 500V252a23 23 0 0 1 23-23h88a23 23 0 0 1 23 23v248" stroke="var(--art-mid)" strokeWidth="6" strokeLinecap="butt" />
        <line x1="444" y1="500" x2="588" y2="500" stroke="var(--art-main)" strokeWidth="3" />
      </g>

      {/* Left corner: interactive plant and rounded waiting armchair */}
      <g className={s.waiting}>
        <g className={s.plantDepth}>
          <g data-play="plant" className={s.plant}>
            <path d="M54 442c-16-24-28-46-26-84 18 14 29 44 28 84ZM58 442c15-26 28-48 25-82-18 14-27 42-27 82Z" fill="var(--art-mid)" />
            <path d="M55 442c-6-42-14-76-4-124 14 28 16 74 8 124ZM57 442c4-36 14-72 22-112-16 24-24 66-24 112ZM54 444c-14-14-28-24-30-42 16 4 27 16 32 42Z" fill="var(--art-main)" />
            <path d="M55 436q-4-50-3-98M58 436q6-40 16-86M52 436q-12-26-19-58" stroke="var(--art-soft)" strokeWidth="1.5" />
            <path d="M36 446h40l-5 54H41Z" fill="var(--art-mid)" />
            <path d="M38 464h36l-1 11H39Z" fill="var(--art-soft)" />
            <rect x="33" y="440" width="46" height="8" rx="4" fill="var(--art-main)" />
            <rect x="41" y="496" width="30" height="4" rx="2" fill="var(--art-main)" opacity="0.45" />
          </g>
        </g>

        <g>
          <path d="M122 476h6l-3 24h-5ZM182 476h6l2 24h-5Z" fill="var(--art-ink)" opacity="0.78" />
          <path d="M114 464v-34a26 26 0 0 1 26-26h30a26 26 0 0 1 26 26v34Z" fill="var(--art-soft)" />
          <path d="M122 460v-26a18 18 0 0 1 18-18h30a18 18 0 0 1 18 18v26Z" className={s.chairInner} />
          <path d="M138 429a10 10 0 0 1 11-5l22 4a10 10 0 0 1 8 11l-3 18a10 10 0 0 1-11 8l-22-4a10 10 0 0 1-8-11Z" fill="var(--surface)" />
          <circle cx="157" cy="444" r="2.2" fill="var(--art-mid)" />
          <g fill="var(--art-mid)">
            <rect x="114" y="456" width="82" height="24" rx="11" />
            <rect x="104" y="438" width="18" height="42" rx="9" />
            <rect x="188" y="438" width="18" height="42" rx="9" />
          </g>
          <rect x="122" y="460" width="66" height="8" rx="4" fill="var(--art-soft)" opacity="0.65" />
        </g>
      </g>

      {/* Colleague behind the desk; drawn before the desk so resting arms tuck cleanly behind it */}
      <g className={s.figure}>
        <path d="M266 412v-22c0-24 18-38 42-42h28c24 4 42 18 42 42v22Z" fill="var(--art-main)" />
        <path d="M300 349l22 25 22-25c-8-2-15-3-22-3s-14 1-22 3Z" fill="var(--art-soft)" />
        <path d="M289 332c-4 18-5 28 2 37 8 9 19 13 31 13s23-4 31-13c7-9 6-19 2-37Z" fill="var(--art-mid)" />
        <path d="M294 352c10 10 26 16 46 15-6 9-16 14-29 14-12 0-20-6-23-16 2-5 4-9 6-13Z" className={s.hijabFold} />
        <rect x="344" y="376" width="18" height="7.5" rx="2.5" fill="var(--surface)" />
        <rect x="347" y="378.75" width="10" height="2" rx="1" fill="var(--art-mid)" />

        <g className={s.head} data-part="head">
          <path d="M322 258c-22 0-36 15-36 39v16c0 18 14 33 36 33s36-15 36-33v-16c0-24-14-39-36-39Z" fill="var(--art-mid)" />
          <path d="M348 274c6 7 10 17 10 29v10c0 15-10 28-26 32 10-7 16-18 16-32v-14c0-10-2-18-5-25Z" className={s.hijabFold} />
          <ellipse cx="322" cy="301" rx="23" ry="27" fill="var(--art-skin-2)" />
          <path d="M300 289c4-11 12-16 22-16s18 5 22 16c-6.5-4-14-6-22-6s-15.5 2-22 6Z" fill="var(--art-soft)" />
          <path d="M298 286c4.5-13 13-19 24-19s19.5 6 24 19c-7.5-6-15.5-8.5-24-8.5s-16.5 2.5-24 8.5Z" fill="var(--art-mid)" />
          <ellipse cx="306.5" cy="310.5" rx="4.8" ry="2.8" fill="var(--art-skin-3)" opacity="0.2" />
          <ellipse cx="337.5" cy="310.5" rx="4.8" ry="2.8" fill="var(--art-skin-3)" opacity="0.2" />

          <ellipse cx="311" cy="298" rx="5" ry="4.8" fill="var(--surface)" />
          <ellipse cx="333" cy="298" rx="5" ry="4.8" fill="var(--surface)" />
          <g className={s.eyes} data-part="eyes">
            <circle cx="311" cy="298.5" r="2.9" fill="var(--art-ink)" />
            <circle cx="312.1" cy="297.2" r="1" fill="var(--surface)" />
            <circle cx="333" cy="298.5" r="2.9" fill="var(--art-ink)" />
            <circle cx="334.1" cy="297.2" r="1" fill="var(--surface)" />
          </g>
          <path d="M305.4 296.4q5.6-5.4 11.4-.2M327.2 296.2q5.8-5.2 11.4.2" stroke="var(--art-ink)" strokeWidth="1.7" />
          <g className={s.lids}>
            <path d="M305.5 295.5q5.5-4 11 0v2.5q-5.5-2.5-11 0ZM327.5 295.5q5.5-4 11 0v2.5q-5.5-2.5-11 0Z" fill="var(--art-skin-2)" />
          </g>
          <g className={s.brows} stroke="var(--art-ink)" strokeWidth="2">
            <path className={s.browL} d="M305 289.5q6-2.8 11.5-.5" />
            <path className={s.browR} d="M327.5 289q5.5-2.3 11.5.5" />
          </g>
          <path d="M321 304.5q1 2.2 2 0" stroke="var(--art-skin-3)" strokeWidth="1.4" />

          <path className={s.mouthSmile} d="M315.5 316q6.5 5.2 13 0" stroke="var(--art-ink)" strokeWidth="2.1" />
          <ellipse className={s.mouthOops} cx="322" cy="317" rx="3.4" ry="3.8" stroke="var(--art-ink)" strokeWidth="2" />
          <path className={s.mouthOpen} d="M313.5 313.5q8.5 2.2 17 0a8.5 8.5 0 0 1-17 0Z" fill="var(--surface)" stroke="var(--art-ink)" strokeWidth="1.9" strokeLinejoin="round" />
        </g>

        {/* Arms drawn in covering pose over the eyes; hidden at rest behind the desk */}
        <g className={s.armL} data-part="armL">
          <path d="M262 374c-4-7-2-16 4-23l24-28 14 11-22 32c-5 7-15 14-20 8Z" fill="var(--art-main)" className={s.sleeve} />
          <path d="M289 322l16 12-3 4-16-12Z" fill="var(--art-soft)" />
          <path d="M293 324l8-13 13 6-9 15Z" fill="var(--art-skin-2)" className={s.hand} />
          <g className={s.finger}>
            <rect x="296.6" y="287" width="5.8" height="21" rx="2.9" />
            <rect x="302.6" y="283.5" width="5.8" height="21" rx="2.9" />
            <rect x="308.6" y="283.5" width="5.8" height="21" rx="2.9" />
            <rect x="314.4" y="287" width="5.8" height="21" rx="2.9" />
          </g>
          <rect x="296.5" y="296" width="24" height="19" rx="8" className={s.hand} />
        </g>
        <g className={s.armR} data-part="armR">
          <path d="M382 374c4-7 2-16-4-23l-24-28-14 11 22 32c5 7 15 14 20 8Z" fill="var(--art-main)" className={s.sleeve} />
          <path d="M355 322l-16 12 3 4 16-12Z" fill="var(--art-soft)" />
          <path d="M351 324l-8-13-13 6 9 15Z" className={s.hand} />
          <g className={s.finger}>
            <rect x="341.6" y="287" width="5.8" height="21" rx="2.9" />
            <rect x="335.6" y="283.5" width="5.8" height="21" rx="2.9" />
            <rect x="329.6" y="283.5" width="5.8" height="21" rx="2.9" />
            <rect x="323.8" y="287" width="5.8" height="21" rx="2.9" />
          </g>
          <rect x="323.5" y="296" width="24" height="19" rx="8" className={s.hand} />
        </g>
      </g>

      {/* Reception desk, service bell and tilted front-facing screen */}
      <g>
        <rect x="244" y="412" width="180" height="88" fill="var(--surface)" />
        <rect x="244" y="412" width="180" height="6" className={s.deskUnder} />
        <rect x="244" y="418" width="180" height="75" fill="var(--art-soft)" opacity="0.55" />
        <path d="M253 418v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75m9-75v75" className={s.flute} />
        <rect x="244" y="493" width="180" height="7" fill="var(--art-mid)" />
        <rect x="236" y="398" width="196" height="14" rx="7" fill="var(--art-mid)" />
        <rect x="241" y="399.5" width="186" height="3.5" rx="1.75" fill="var(--art-soft)" />

        <g data-play="bell" className={s.bell}>
          <rect x="246" y="394" width="24" height="4" rx="2" fill="var(--art-ink)" />
          <path d="M249 394a9 9 0 0 1 18 0Z" fill="var(--art-main)" />
          <path d="M252 391a6 6 0 0 1 6-4.5" stroke="var(--surface)" strokeWidth="1.5" />
          <rect x="256.5" y="381.5" width="3" height="4" rx="1.5" fill="var(--art-ink)" />
        </g>

        <rect x="388" y="393" width="28" height="5" rx="2.5" fill="var(--art-mid)" />
        <path d="M398 384h8l2 10h-12Z" fill="var(--art-mid)" />
        <g className={s.screenTilt}>
          <rect x="378" y="350" width="48" height="36" rx="5.5" fill="var(--art-ink)" />
          <rect x="382" y="354" width="40" height="28" rx="3" className={s.screenDim} />
          <g className={s.screenWake}>
            <rect x="382" y="354" width="40" height="28" rx="3" fill="var(--surface)" />
            <g className={s.screenLines}>
              <rect x="386" y="359" width="16" height="3.5" rx="1.75" fill="var(--art-main)" />
              <rect x="386" y="366" width="30" height="4.5" rx="2" fill="var(--art-soft)" />
              <rect x="386" y="373.5" width="24" height="4.5" rx="2" fill="var(--art-mid)" opacity="0.65" />
            </g>
          </g>
          <g className={s.screenWork}>
            <g className="work">
              <circle cx="402" cy="368" r="7" stroke="var(--art-main)" strokeWidth="2.4" />
              <circle cx="402" cy="368" r="7" stroke="var(--art-main)" strokeWidth="2.4" strokeDasharray="14 32" />
            </g>
          </g>
        </g>
      </g>

      {/* Pendant lamp over the desk */}
      <g className={s.lampDepth}>
        <g data-play="lamp" className={s.lamp}>
          <line x1="410" y1="-2000" x2="410" y2="226" stroke="var(--art-ink)" strokeWidth="2.4" />
          <rect x="404" y="222" width="12" height="7" rx="3" fill="var(--art-ink)" />
          <circle cx="410" cy="259" r="5.5" fill="var(--surface)" className={s.lampBulb} />
          <path d="M384 258a26 30 0 0 1 52 0Z" fill="var(--art-main)" />
          <rect x="382" y="255" width="56" height="4" rx="2" fill="var(--art-mid)" />
        </g>
      </g>
    </svg>
  );
}
