# Custom designs of the public clinic site

A clinic can order a design of its own. It is code in this repository, switched on for that clinic by the platform owner. Every other clinic keeps the default. The client's wishes come on [`form-permintaan-desain.md`](form-permintaan-desain.md).

## How a page is drawn

1. The route (`src/app/(public)/[slug]/**`) loads the published copy and builds a page model: plain data, `src/site-designs/_contract.ts`.
2. `renderSitePage(model, choice)` in `src/site-designs/_render.tsx` looks up the design of the clinic in `_registry.ts` and works the page out.
3. If the design throws, returns a promise, was written for another `CONTRACT`, or leaves out something patients must see, the default page is drawn and one line is logged: `site-designs: the default is drawn { design, page, reason }`.

Title, description, canonical address, structured data, robots, measuring consent, security headers, booking, the three policies and the not-found page belong to the route. A design cannot change them.

## Make a design

```text
src/site-designs/<key>/
  index.ts            the entry: key, label, contract, theme, pages
  home.tsx ...        one function per page: (model) => markup
  design.module.css   optional; the class named by `theme` sets --site-* tokens
```

`<key>` matches `[a-z][a-z0-9-]{2,39}` and is never used again for another design. Set `clinic` to the slug of the clinic that ordered it: the console offers the design to no other clinic. Add the entry to `CUSTOM_DESIGNS` in `_registry.ts`. `contoh-studio` is a complete example for a made-up clinic.

| Page (`PageId`) | Address | May a design draw it? |
|---|---|---|
| `home` | `/` | yes |
| `treatments`, `treatment` | `/perawatan`, `/perawatan/{slug}` | yes |
| `doctors`, `doctor` | `/dokter`, `/dokter/{slug}` | yes |
| `branches`, `branch` | `/cabang`, `/cabang/{slug}` | yes |
| booking, policies, not found | | no |

A page that is not in `pages` is the default's page inside the design's `theme`, so its fonts, corners and grounds fit.

### Rules

- A page is a plain, synchronous function of its model. `SiteFrame` is the outermost element: it brings the menu, the footer with the policies and the phone's bar.
- Every address comes from the model. Never write one yourself: the preview and the clinic's own domain use other addresses.
- The main button is `MainWay` of `_parts/actions.tsx`: Buat Janji, or WhatsApp while the clinic cannot take a booking online (`site.book` is null). With neither, no button: `Places` says address and hours.
- Must be shown in full: one `h1`, the clinic's name, the policies, Buat Janji (or WhatsApp in its place), every price or price sentence, `caution`, `result`. The renderer checks this on every request.
- Allowed imports: `react`, `../_contract`, `../_registry` (type), `../_parts/*`, and files of the own folder (`.module.css`, `.svg`, `.webp`, `.jpg`).
- Not allowed: `"use client"`, hooks, `async`, `dangerouslySetInnerHTML`, `<script>`, `<style>`, `<form>`, `<iframe>`, inline `style`, web fonts, `url()`, outside addresses.
- Pictures in the folder need a `LICENCE.md`: source, licence, and the written consent of every person who can be recognised. Never before and after pictures.
- Words: plain Bahasa Indonesia. No testimonial, rating, discount, superlative or promise of a result (PR-65, `src/modules/public-site/rules/rules.ts`).

A wish that needs new data, a new field, a new page or new behaviour is not a design. Make it a feature for every clinic, or refuse it.

### Test

```sh
pnpm vitest run tests/public/site-designs.test.ts
pnpm ui:run tests/ui/situs-desain.spec.ts   # the example in a browser: preview, active, fallback, 390 to 1440, 200 % text
```

It draws every registered design with little and with much data and scans its source for the rules above. A new design needs no test of its own.

By eye, at 390, 820, 1180 and 1440 px and at 200 % text:

- [ ] nothing scrolls sideways; long clinic and treatment names wrap
- [ ] one branch and five; one, two and twelve treatments; no doctor, no picture, no price
- [ ] the clinic's colour in teal, a yellow (it is darkened when served) and near black; text at least 4.5:1
- [ ] keyboard: visible focus, order as read; targets at least 44 px
- [ ] with JavaScript off
- [ ] LCP under 2.5 s on a mid-range phone; pictures below the fold are lazy

## Switch it on

All steps are in the vendor console, by the platform owner, each with a fresh authenticator code. Both activity logs keep them.

1. **Fitur Khusus Klinik**: switch on `Desain situs khusus` for the clinic, with decision number and reason.
2. **Desain Situs Klinik**: choose the design, then `Siapkan Pratinjau`. Patients still see the default.
3. `Buka Pratinjau` opens `/pratinjau/<token>` on the booking host. The link lives 30 minutes, shows published content only and can be sent to the clinic. Opening it draws every page the clinic has; only when none falls back can the design be switched on.
4. `Pakai Desain Ini`, with decision number and reason.

Back to the default at once: `Kembali ke Tampilan Standar` in the console, the same by the Owner of the clinic in Situs > Tampilan, or the flag off. History is kept in `tenant_site_designs`.

## Change the contract

New fields may be added to `_contract.ts` at any time. When a field changes its meaning or goes away, raise `CONTRACT`: every design of the old number falls back to the default until it is adapted and previewed again. The test fails until that is done.

## Remove a design

Take every clinic off it in the console first, then delete the folder and its registry row in one change. A clinic that still names it gets the default.
