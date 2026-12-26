// A page that ends the way for a patient (a dead link, a closed clinic), in the look of "Halaman tidak ditemukan" (src/lib/not-found-page.ts) but
// with its own words; they are React text, because a clinic's name may stand in them. No name of ours. `accent` and `logo` are the clinic's own.
import type { CSSProperties } from "react";
import { NOT_FOUND_CSS, NOT_FOUND_SCENE } from "../lib/not-found-page";
import { readableAccent } from "../styles/tokens";

export function EdgePage({ title, accent, logo, children, ...rest }: { title: string; accent?: string | null; logo?: string | null; children: React.ReactNode; "data-booking"?: string }) {
  const own = accent && /^#[0-9A-Fa-f]{6}$/.test(accent) ? ({ "--m": readableAccent(accent).accent } as CSSProperties) : undefined;
  return (
    <>
      <style>{NOT_FOUND_CSS}</style>
      <main className="nf nf-calm" style={own} {...rest}>
        <div className="nf-side" dangerouslySetInnerHTML={{ __html: NOT_FOUND_SCENE }} />
        <div className="nf-panel">
          <div className="nf-body">
            {logo && <img src={logo} alt="" className="mb-3 inline-block h-12 w-auto max-w-full object-contain" />}
            <h1>{title}</h1>
            <p className="nf-text" role="status">{children}</p>
          </div>
        </div>
      </main>
    </>
  );
}
