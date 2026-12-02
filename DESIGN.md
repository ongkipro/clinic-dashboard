# DESIGN.md — Clinic Dashboard

Surface: admin
Picked-by: owner 2026-11-28 (Hybrid shadcn Admin: volum-default desktop precision + touch-friendly mobile/iPad)

<!-- dotuiux format. Contract and rules: 10-DESIGN-SYSTEM-WHITELABEL.md (UI-*), design/admin-contract.json. Screens: 17-UX-FLOWS-SCREEN-CONTRACTS.md (UX-*).
Direction decided 2026-11-02 (DECISION-REGISTER D-14/D-15 light only, D-16 tenant accent) and updated 2026-11-28 to Hybrid shadcn/ui Admin Dashboard (owner pick; recorded as DECISIONS.md DEC-136, which supersedes D-14 and D-18 for type scale and control sizes; "shadcn/ui × Apple System" in DEC-135 names the form-primitive layer of this same direction).
Resolved (audit 2026-12-01 A-07; DEC-138 (9), HYG-AUDIT-16): touch tablets at 820 px get 44 px controls through `pointer: coarse` (see Spacing); a mouse keeps 36 px. -->

<!-- Audit 2026-12-01: two contrast values stated in the table below differ from the computed ratio (`tests/ui/tokens.spec.ts` pins the computed values): label on grouped is 18.82, not 18.9; label-2 on tint-soft is 5.05 (as the tint-soft row says), not 5.18. -->

## Direction

- Feel: **quiet, crisp, operational**. Modern `shadcn/ui` Admin Dashboard precision on desktop (`volum-default`: 14 px body, 24 px page titles, 36 px controls, 1 px bordered cards, collapsible 256 px/48 px icon-rail sidebar, clean data tables, Recharts analytics) paired with touch-friendly mobile/iPad ergonomics (≥ 44 px touch targets, 16 px inputs, bottom tab bar ≤ 5 tabs, sheets for short tasks).
- Built responsive across phones (390 px), clinic-room iPads (820 px), laptops (1366 px), and desktop monitors (1440–1536 px). Layout follows available width and container queries, never device sniffing.
- Signature: **Jalur Kunjungan** — the visit track capsule on every patient screen, segments filling in per independent visit state, with the one blocker written beneath it. Everything else stays quiet.
- Appearance: **light only** in Release 1.
- Photo style: tenant's real clinic photos on the public site and booking only; clinical photos never public without publication consent.
- Public site (UI-16): same tokens and system font; one template per tenant; clinical clarity — real place photos, facts per treatment (who performs it, duration, downtime, price basis), no carousel, no pastel blobs, no model-face hero by default; compact sticky bar "Buat Janji" + "WhatsApp" with text labels.
- Vendor console (UI-17): desktop-first admin console with its own CSS-module shell on the shared tokens (strict CSP: zero inline `style` attributes), sharing `StatusBadge` (with icons), `NativeSelect` and `LinkTabs` with the clinic app; support-session banner in `--warning`: every page of the console shell shows one `.warnNotice` (`role="status"`) per active session the signed-in vendor staff opened ("Sesi dukungan — <klinik> — berakhir <jam>" with Akhiri Sesi), read from `vendor_console_support_list` (HYG-AUDIT-2 G-03, UX-44).
- Motion profile: **subtle** — sheet and navigation transitions only; nothing animates or loops on dashboards.
- Won't do: dark mode (Release 1); glass or blur on content, cards, lists or the visit track; decorative icon tiles, gradients, or heavy card drop shadows; more than one prominent tinted button per view; colour-only status; hidden or disabled tabs; Apple fonts or SF Symbols bundled into the web app; WhatsApp-green floating buttons.

## Tokens

### Colour

Light appearance only. Contrast values are WCAG 2.x, computed from hex.

| Token | Value | Use | Contrast |
|---|---|---|---|
| `--bg` | `#FFFFFF` | Plain screens | — |
| `--bg-grouped` | `#F2F2F7` | Inset grouped lists, forms, settings | — |
| `--surface` | `#FFFFFF` | Cells, cards, sheets on grouped background | — |
| `--surface-2` | `#E9E9EE` | Segmented control track, nested fills | — |
| `--label` | `#000000` | Primary text | 21.0 white · 18.9 grouped |
| `--label-2` | `#636366` | Secondary text, metadata | 5.99 white · 5.37 grouped · 4.95 surface-2 · 5.18 tint-soft |
| `--label-3` | `#8A8A8E` | Disabled only — never information; placeholders use `--label-2` and never replace a visible label | 3.44 white |
| `--separator` | `#C6C6C8` | Hairlines between cells (decorative) | 1.71 |
| `--control-border` | `#7C7C80` | Text field, checkbox, radio boundary | 4.16 white · 3.73 grouped (≥ 3:1) |
| `--tint` | `#0A6E86` (default; tenant-replaceable) | Selected tab, links, primary button fill, focus ring | 5.85 white · 5.25 grouped · ≥ 4.91 on bar glass over any content (worst case black) |
| `--on-tint` | `#FFFFFF` | Label on tinted button | 5.85 |
| `--tint-soft` | `#E2EEF0` (derived: tint at 12% over white, sRGB blend) | Selected row, chips | tint on soft 4.94 · label-2 on soft 5.05 |
| `--danger` / `--danger-soft` | `#C4281C` / `#FDECEA` | Allergy, blocker, destructive | 5.73 white · 5.13 grouped · 5.01 soft |
| `--warning` / `--warning-soft` | `#A14F00` / `#FFF1DF` | Pending, near expiry, unpaid | 5.78 · 5.18 · 5.20 |
| `--success` / `--success-soft` | `#1E7A34` / `#E7F5EA` | Paid, signed, done | 5.40 · 4.84 · 4.80 |
| `--locked` / `--locked-soft` | `#4B3FB5` / `#EEEBFB` | Signed record, locked period | 6.69 soft |
| `--neutral` / `--neutral-soft` | `#3A3A3C` / `#E9E9EE` | Draft, scheduled | 9.38 |
| `--badge` | `#D70015` with white text | Tab badge counts (critical only) | 5.38 |
| `--chart-1…4` | `#0072B2` `#D55E00` `#009E73` `#B5568C` | Chart series on `--surface` only | 5.19 · 3.87 · 3.42 · 4.49 |
| Face map | complaint `#B04F00` dashed · finding `#0B4A5C` · action = `--tint` numbered | Layers | 5.30 · 9.78 · 5.85 |

Tenant accent (D-16): the tenant enters one hex. The system computes `--tint-soft` (accent at 12% over white) and accepts the accent only if: accent on white ≥ 4.5:1 (equivalently white on accent), accent on `--bg-grouped` ≥ 4.5:1, accent on its soft ≥ 4.5:1, accent on bar glass over black (`#EBEBEB`) ≥ 4.5:1. Otherwise the screen shows the failing ratio and suggests the nearest darker shade.

Increased contrast (`prefers-contrast: more`): `--label-2` → `#3A3A3C`, separators → `--control-border`, bar glass → opaque `--bg`.

### Type

- Family: device system font only — `-apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`. No font files bundled.
- Numbers: `font-variant-numeric: tabular-nums` for money, doses, times, counts.
- Scale: Hybrid `shadcn/ui` Admin (`16 px` browser root, never overriding `html` font-size): `14 px` desktop body/table/form controls, `16 px` mobile inputs (prevents iOS zoom), `24 px` page titles & KPI values, `16 px` card/section titles, `12 px` badges/meta floor (`11 px` reserved strictly for compact bottom tab bar labels).

```css
html { font-size: 100%; } /* 16 px root */
```

- Layouts must survive 200% text without horizontal overflow or clipped controls.
- `<meta name="color-scheme" content="only light">` and `:root { color-scheme: only light; }` stop forced dark mode; manifest `theme_color` and `background_color` = `#FFFFFF`.

| Style | px / leading | Weight | Use |
|---|---|---|---|
| Page Title (H1) | 24 / 32 | 700 | Page titles (`tracking-[-0.02em]`) |
| KPI Value | 24 / 32 | 700 | Hero amounts and primary metrics (`tabular-nums`) |
| Section / Card Title | 16 / 24 | 600 | Section headers and card titles |
| Body / Cell / Control (Desktop) | 14 / 20 | 400 | Default text, table cells, desktop form inputs & buttons |
| Control (Mobile) | 16 / 24 | 400 | Mobile form inputs (`< 768 px`) to prevent auto-zoom |
| Meta / Table Head / Badge | 12 / 16 | 500–600 | Table headers, status badges, timestamps, captions |
| Caption 2 | 11 / 13 | 600 | Compact mobile bottom tab bar labels only |

### Radius

Cards and panels 10 px (`--radius-group`) · sheets 16 px top corners · buttons & inputs 8 px (`--radius-field`) · small badges/avatars/visit-track capsule.

### Spacing

Base 4 px. Scale 4, 8, 12, 16, 20, 24, 32, 44. Desktop page padding 16 × 24 px; controls 36 px (`h-9`) form / 32 px (`h-8`) toolbar; sidebar expanded 256 px / collapsed icon rail 48 px; header 64 px; table header 40 px. Touch targets ≥ 44 × 44 px on compact (`< 768 px`) and on every coarse pointer (`@media (pointer: coarse)`, phones and touch tablets at any width; DEC-138 (9), HYG-AUDIT-16); a fine pointer (mouse) keeps the 36/32 px desktop precision; clinical-room cells 52 px. Hit-area rule: a control grows its own box to 44 px (`--target` turns 44 px, a base-layer `min-height`/`min-width` floor in `src/app/globals.css`, `pointer-coarse:` variants on primitives that set a smaller `min-h`, and any `max-md:min-h-[44px]` control also turns 44 px; the shell sidebar/header and popover rows are lifted in the same block), so the visible control and the hit area stay the same; only visually tiny controls (checkbox, switch) keep their glyph size and extend an absolutely positioned `after:` hit area to 44 px. Inline links in running text are exempt (WCAG 2.5.8). Larger sizes (clinical 52 px, primary buttons) are never reduced by the floor.

### Motion

Sheets and push navigation 300 ms `cubic-bezier(0.32, 0.72, 0, 1)`; press feedback 120 ms; cross-fade 200 ms. `prefers-reduced-motion: reduce` → cross-fades only. No looping animation.

### Materials

Glass only on the floating functional layer (tab bar, scrolled top bar, sheet header area, floating action capsule):

```css
.bar-glass { background: rgb(255 255 255 / 0.92); -webkit-backdrop-filter: blur(10px) saturate(1.4); backdrop-filter: blur(10px) saturate(1.4); border-top: 0.5px solid rgb(0 0 0 / 0.12); }
@media (prefers-contrast: more), (prefers-reduced-transparency: reduce) { .bar-glass { background: #FFFFFF; backdrop-filter: none; } }
html.reduce-transparency .bar-glass { background: #FFFFFF; backdrop-filter: none; }
```

Blur is capped at 10 px (house gate `dotuiux` D4: > 10 px fails); the 92% fill keeps tab labels (tint and `--label-2`, 11 px) ≥ 4.5:1 even over black scrolled content (4.91 / 5.02); fill must never drop below 0.885. Unselected tab labels use `--label-2`. `prefers-reduced-transparency` is not supported by Safari, so Saya › Tampilan offers "Kurangi transparansi" (sets `reduce-transparency` on `<html>`).

## Layout

- Size classes by available width: **compact < 700 px**, **regular ≥ 700 px**, **regular-wide ≥ 1180 px**.
- Canonical 3-tier page container widths: **Narrow form / account (`760 px`)** for single-entity creation & Saya pages, **Standard workspace (`1200 px`)** for operational lists, details, dashboards, reports, and settings, **Wide matrix / 3-pane (`1280 px`)** for multi-column schedules, 3-pane doctor examination, and Vendor Console tables. Standalone inline form cards inside `1200 px` pages stay constrained to an ergonomic `768 px` (`max-w-3xl`) measure so single-column inputs and dropdowns never stretch awkwardly across desktop monitors.
- Form & dropdown precision: Clinic App `(app)` uses a unified **shadcn/ui × Apple System** form primitive layer with zero extra UI npm dependencies:
  - **Selection (`src/components/ui/form-select.tsx`, `form-segmented.tsx`):** `<FormSegmented>` (iOS segmented control via `ToggleGroup`) for 2–3 quick inline choices, `<FormSelect>` (Radix `Select`) for bounded 3–10 option lists, and `<FormCombobox>` (`Popover` + `Command`) for searchable master data & dynamic lists (> 10 options auto-enable search).
  - **Date, Period & Time (`src/components/ui/form-date.tsx`):** Indonesian-formatted `<FormDatePicker>` (`01 Nov 2026`, zero US `mm/dd/yyyy`), `<FormDateRangePicker>` (2-pane Popover with 1-click presets `Hari ini`, `7 hari terakhir`, `30 hari terakhir`, `Bulan ini`, `Bulan lalu`, `Tahun ini` on finance/audit/report toolbars), `<FormMonthPicker>` (`November 2026`), `<FormDateTimePicker>`, and `<FormTimePicker>` (24-hour `00–23` + full minute `00–59` two-column dropdown explicitly labeled **`WIB · GMT+7`**, quick `:00/:15/:30/:45` pills, optional `24:00` midnight end for branch closing & shift end, `"Sekarang"` GMT+7 shortcut, and `compact` sizing for weekly shift grids).
  - **Input Locking (`src/components/ui/form-input.tsx`):** `<FormInput lock="..." />` enforces keystroke + paste sanitization across all `(app)` forms and `(auth)`/`(public)/aftercare` OTP/TOTP controls without browser `<input type="number">` quirks (`e`/`E`/`+`/`-` blocked):
    - **Number Lock:** `digits` (`0–9` only: rupiah, qty, counts, ages, NIK 16-digit, NIB 13-digit, NPWP 16-digit, TOTP/OTP, trace, vitals, sessions, quotas), `signedDigits` (optional leading `-` + `0–9` for PPN correction entries), `rupiah` (`0–9` + `.`), `decimal` (`0–9` + single `.`/`,`), `phone` (optional leading `+`, `0–9`, space, `-`).
    - **Character Lock:** `letters` (Unicode letters + space + Indonesian person-name punctuation `. , ' -`, blocking `0–9` and symbols) strictly on person names (`full_name`, `g_name`, `guardian_name`, `contact_name`, `contact`, `staf.name`, `expert`), `occupation`, and `bank`.
    - **Structured Code Lock:** `uppercaseCode` (`A–Z0–9-_` auto-uppercased: promo/catalog/branch/batch/BPOM/cycle codes), `code` (`A–Za–z0–9-_/.`: IHS, SATUSEHAT ID, campaign/fasyankes codes, non-NIK Passport/KITAS dynamically switched from `digits` when `identity_type !== 'nik'`), `slug` (`a–z0–9-`), `hex` (`#0–9a–fA–F`, max 7), `sha256` (`0–9a–fA–F`, max 64).
    - **Number + Character Unrestricted:** search (`q`/`cari`), addresses, product/service/room/device/branch/company/campaign/template names, emails, passwords, URLs, invoice/STR/license/reference numbers, UUIDs, and clinical notes/reasons.
  - **Responsive Adaptation & Strict Boundaries:** On compact viewports (`< 768 px`), selects, comboboxes, date/range/month, datetime, and time dropdowns adapt into an Apple iOS bottom sheet (grabber pill, sticky rounded search field or preset chips, 44 px+ grouped touch targets, safe-area inset bottom padding). Vendor Console (`/vendor`) retains `<NativeSelect>` and native date/month inputs (zero `data:` URI, zero inline `style` attributes) to satisfy strict `style-src 'self' 'nonce-...'` CSP; public patient booking (`/[slug]/booking`) stays zero-JS server-rendered HTML-first; the one exception is step 3, which needs JavaScript only for the Cloudflare Turnstile widget when `TURNSTILE_SITE_KEY` is set (DEC-138 (5), SEC-18). All inputs/selects/textareas share `var(--target)` (36 px desktop / 44 px mobile) and `var(--control-text)` (14 px desktop / 16 px mobile), while clinical-room controls in Ruang Tindakan retain `52 px` (`--target-clinical`) for gloved hands.
- Compact: bottom tab bar (≤ 5 tabs, glass, labels ≤ 2 words and ≤ 13 characters, filled icon when selected, safe-area padding), push navigation, sheets with grabber and medium/large detents.
- Regular: same tabs as a leading sidebar (max two levels) + content; list/detail split view.
- Regular-wide: optional third pane (history, inspector) that collapses into a sheet below 1180 px without losing edits.
- Safe areas: `env(safe-area-inset-*)` on bars and sheets; sticky action bars stay above the on-screen keyboard (`visualViewport`).
- One prominent (tinted) action per view, placed bottom-centre in compact, top-trailing toolbar in regular. Lists of approvals or tasks use plain buttons or swipe actions per row; the prominent button appears only in the detail.
- Clinical-room screens (Ruang Tindakan): grouped cells get a 1 px `--separator` outline in addition to the background step, because white on `#F2F2F7` (1.12:1) disappears under glare.

## Icons

Lucide (via shadcn), 1.75 px stroke beside body text (14 px from 768 px, DEC-136; this line said 17 px until 2026-12-01), filled-style variant for the selected tab; every icon-only control has an accessible name.

## Allow

allow: sidebar-group — regular-width sidebar mirrors the role's tabs plus Saya sub-sections; more than one group is intended.
allow: blur — the 10 px backdrop blur is limited to the tab bar and scrolled top bar (Apple bar material), never on content.
