"use client";
// The clinic's own logo and accent colour for the staff app (DEC-413): logo via context so the menu and A4 letterheads draw the same file,
// and --tint on :root disabled on hide/unmount via ref cleanup so Next cacheComponents never leaks a clinic's colour onto /masuk.
import { createContext, useContext, useMemo, useState } from "react";
import { COLORS, readableAccent } from "../styles/tokens";

const HEX = /^#[0-9a-f]{6}$/i;
const Logo = createContext<{ src?: string; icon?: string }>({});

export function ClinicLogoProvider({ src, icon, children }: { src?: string; icon?: string; children?: React.ReactNode }) {
  const value = useMemo(() => ({ src, icon }), [src, icon]);
  return <Logo.Provider value={value}>{children}</Logo.Provider>;
}

// `icon`: the square icon of Halaman Masuk, for the 48 px rail where a wide logo cannot be read.
export function ClinicLogo({ fallback = null, className, icon }: { fallback?: React.ReactNode; className?: string; icon?: boolean }) {
  const files = useContext(Logo);
  const src = icon ? files.icon : files.src;
  const [lost, setLost] = useState<string | null>(null);
  if (!src || lost === src) return fallback;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- 480 px at most, behind the sign-in: the image optimiser cannot fetch it
    <img
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      className={className}
      ref={(el) => {
        if (el && el.complete && el.naturalWidth === 0) setLost(src);
      }}
      onError={() => setLost(src)}
    />
  );
}

export function ClinicAccent({ accent }: { accent?: string }) {
  const clean = accent?.trim();
  if (!clean || !HEX.test(clean)) return null;
  const own = readableAccent(clean).accent;
  if (own.toUpperCase() === COLORS.tint.toUpperCase()) return null;
  return (
    <style
      ref={(el) => {
        if (el) el.media = "";
        return () => {
          if (el) el.media = "not all";
        };
      }}
    >{`:root{--tint:${own}}`}</style>
  );
}
