// A page that ends the way for a patient (a dead link, a closed clinic), in the look of "Halaman tidak ditemukan" (src/lib/not-found-page.ts) but
// with its own words; they are React text, because a clinic's name may stand in them. No name of ours. `accent` and `logo` are the clinic's own. `action`: one way on, as a button.
import type { CSSProperties } from "react";
import { NOT_FOUND_CSS, NOT_FOUND_SCENE } from "../lib/not-found-page";
import { readableAccent } from "../styles/tokens";

export function EdgePage({ title, accent, logo, action, children, ...rest }: { title: string; accent?: string | null; logo?: string | null; action?: { href: string; label: string }; children: React.ReactNode; "data-booking"?: string }) {
  const own = accent && /^#[0-9A-Fa-f]{6}$/.test(accent) ? ({ "--m": readableAccent(accent).accent, "--a": "color-mix(in srgb, var(--m) 82%, #000)" } as CSSProperties) : undefined;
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
            {action && <a className="nf-link" href={action.href} rel="noreferrer">{action.label}</a>}
          </div>
        </div>
      </main>
    </>
  );
}
