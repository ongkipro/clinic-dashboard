# UI brief — Clinic Dashboard

<!-- dotuiux brief. Lands at design/brief.md on promotion. Direction: Hybrid shadcn/ui Admin, light only (owner pick 2026-11-28, DEC-136; D-15). Until 2026-11-28 the direction was "full Apple style" (D-14, superseded for type scale and control sizes by DEC-136). The live values are in DESIGN.md. -->

## Niche
Multi-tenant SaaS for Indonesian beauty and aesthetic clinics with 1–5 branches: staff operations, clinical record, cashier, stock, commission, WhatsApp CRM, books.

## Audience
Clinic staff on phones, clinic-room iPads and desktops (front office, BC, doctor, nurse, therapist, pharmacist, cashier, manager, owner, finance, CS): desktop precision for the back-office and table-heavy work, touch ergonomics on phones and in Ruang Tindakan (DEC-136; until 2026-11-28: "phones and iPads first, desktop second"). They must trust that numbers (money, doses, stock, sessions) are exact and that clinical data is private. Patients see the tenant's public site (generated pages) and booking. Our vendor team uses a desktop vendor console. Domain is a beauty/aesthetic clinic, not an online shop: no cart or checkout.

## Primary job
Move each patient visit from arrival to closure without retyping, with money, stock and commission derived from what actually happened.

## Primary action
Per role: Check-in (FO), Kirim ke Dokter (BC), Tanda Tangani (doctor), Selesai Tindakan (room), Serahkan (pharmacy), Terima Pembayaran (cashier), Lihat yang perlu ditangani (owner). Public site: Buat Janji. Public booking: Konfirmasi Jadwal. Vendor console: Tandai Siap Live.

## References wanted
`shadcn/ui` admin dashboard patterns (sidebar, bordered cards, data tables, command palette, charts) at the `DESIGN.md` scale for desktop and tablet; on phones, the Apple Human Interface Guidelines patterns `DESIGN.md` keeps (bottom tab bar, sheets with grabber, safe areas): Health (summary and records), Messages (inbox), Reminders (lists and swipe actions), Calendar (schedule), Wallet (amounts). `UX-CONCEPT-APPLE-STYLE.md` is the 2026-11-02 concept; where it differs, `DESIGN.md` wins. Vendor admin patterns observed in research (Assist/Aesta, ClinicHub) are not copied.

## Non-goals
No dark mode in Release 1; no glass or blur on content; no desktop table layout squeezed onto a phone (compact width keeps tab bar, lists and sheets); no KPI tiles without decisions; no colour-only status; no AI skin scores; no session replay or ad pixels on health pages; no Apple fonts, SF Symbols or Apple trademarks bundled.
