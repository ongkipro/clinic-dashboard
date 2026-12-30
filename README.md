# Clinic Dashboard

Multi-tenant SaaS for Indonesian beauty and aesthetic clinics. One platform runs every clinic brand (tenant = brand = one PT, 1–5 branches). It covers staff operations, electronic medical records (RME) with SATUSEHAT, cashier, packages and patient balance, stock and pharmacy, commission, WhatsApp CRM, accounting, a vendor console and a generated patient public site.

- **First client:** Numa Klinik (P-20, P-23).
- **Commercial model:** tenders plus a monthly server fee per clinic from go-live, billed through the vendor's AutoLaris account (P-14).
- **Status:** M0–M9 built (667 migrations, the last one `0668_vendor_home_three_matters.sql`; 187 of them before the work of December 2026; `DEC-117` hardened, Biznet Gio Jakarta synthetic staging live via Coolify v4 + Cloudflare, Hybrid shadcn/ui Admin design `DEC-136` with its form primitives `DEC-135`, in the look of Volum Admin); the M7 exit (T-102 SATUSEHAT sandbox) and the M9 exit stay open — owner walkthroughs J1–J11 and the NFR-1, NFR-2, NFR-4 and NFR-7 probes (`evidence/m9/README.md` in the docs repository). Production release remains gated (`RELEASE.md` `DRAFT`). See `STATUS.md`.
- **Domain:** a beauty clinic, not an online shop. There is no cart, checkout or shipping (P-13).

## Repository map

| Path | Purpose |
|---|---|
| `STATUS.md` | Current state and next action (delivery state machine) |
| `TASKS.md` | Execution queue: 131 tasks T-001–T-131 across M0–M9, one primary requirement each, and the rows `HYG-*` with their own state: repairs, later work, and what waits for the owner |
| `PLAN.md` | Milestones, gates G0–G3, money scenario suite, default policy register |
| `PRD.md` → [`clinic-dashboard-docs/spec/02-PRD.md`](https://github.com/ongkipro/clinic-dashboard-docs/blob/main/spec/02-PRD.md) | Requirements PR-1–PR-98, NFRs, acceptance scenarios (maintained in private docs repo) |
| `docs/README.md` → [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs) | Pointer hub to the private companion repository holding the full specification pack (`spec/`), task plans (`tasks/`), milestone evidence (`evidence/`), and research (`research/`) |
| `tests/milestones/`, `tests/contracts/` | Executable milestone integration suites (`m1`–`m9`) and extracted machine-readable test contracts synced via `scripts/sync-contracts.mjs` |
| `DECISIONS.md` | Decision index plus repository decisions (DEC-*) |
| `DESIGN.md`, `design/brief.md` | Design direction: the look of Volum Admin on the Hybrid shadcn/ui Admin structure (owner 2026-11-28, `DEC-136`): tokens, the form primitives of `DEC-135` (selection, Indonesian date/24h GMT+7 time pickers, input locking), and brief (light only) |
| `AGENTS.md` | Rules for AI coding agents |
| `CODEMAP.md` | Where each feature, route, table and job lives, with the rule that holds there; search it with `codemap --find <words>` |
| `deploy/` | [Staging](deploy/staging/README.md) and [production](deploy/production/README.md) runbooks, [object storage](deploy/object-storage.md), [WhatsApp](deploy/whatsapp.md) |
| `docs/` | Guides kept beside the code: [browser spec runs](docs/ui-runs.md), [custom site designs](docs/site-designs.md) with the [form for the clinic](docs/form-permintaan-desain.md), [guide to the public API](docs/api/panduan.md) |
| `ARCHITECTURE.md` | What the code actually does today (System Map, modules, boundaries, data, ops). Target design is in [`clinic-dashboard-docs/spec/`](https://github.com/ongkipro/clinic-dashboard-docs/tree/main/spec) |
| `scripts/` | `check-docs.mjs` & `check-traceability.py` (docs & contract check), `sync-contracts.mjs` (syncs `tests/contracts/` from sibling docs repo), `demo/` (staging demo seed and reset, `deploy/staging/README.md`) |
| `RELEASE.md`, `OBSERVABILITY.md`, `BUILD-LOG.md`, `.delivery/` | Release boundary, post-deploy probes, durable notes, run ledger |

## Quickstart

Requires Node.js 26.13.0 (pinned in `package.json` `devEngines`; pnpm refuses other versions), pnpm 12.15.0, Python 3 and Docker. Node 26 ships without corepack, so pnpm comes separately: install it with `npm install -g pnpm@12.15.0` under that Node, or with mise run each command as `mise exec node@26.13.0 pnpm@12.15.0 -- <command>` (installs both on first use; `mise prune` may remove them again, and the next `mise exec` reinstalls them). The repository has no `mise.toml` on purpose: a project Node pin takes global npm CLIs installed under another Node off `PATH` inside the repository. `tests/platform/toolchain-pin.test.ts` keeps `package.json`, the `Dockerfile` and the restore drill on the same versions.

```bash
pnpm install --frozen-lockfile
docker compose up -d --wait postgres   # PostgreSQL 16 on 127.0.0.1:5432 (local only)
pnpm dev            # http://localhost:3000
pnpm lint
pnpm typecheck
pnpm build
pnpm docs:check     # specification traceability (scripts/check-traceability.py)
pnpm docs:promotion # every repository document from docs/spec/15 §3 exists and is non-empty
docker build -t clinic-dashboard .     # standalone, non-root image (DEL-4)
```

CI (`.github/workflows/ci.yml`) runs the same commands plus `pnpm audit --prod` on every push to `main` and every pull request.

Database and test commands: `pnpm db:migrate` (T-002), `pnpm test` (needs the local PostgreSQL above) with the focused suites `pnpm test:rls`, `pnpm test:isolation` and the others in `package.json`, `pnpm test:ui` (browser checks, needs a running server and a seed). Staging demo: `pnpm demo:reset` and `pnpm demo:seed` (`deploy/staging/README.md`).

## Rules that never bend

- Every tenant is isolated: RLS is on, the tenant is resolved on the server, and each route, job and export has a negative test.
- Money is integer rupiah. Revenue is recognised only when the treatment is performed. Idempotency keys are required.
- No clinical content goes into logs, events, WhatsApp messages or dashboards.
- No live calls to Meta, SATUSEHAT, AutoLaris or payment gateways from tests. Use mocks and recorded fixtures.
- No real patient data outside production. Production itself is gated by the residency evidence (ARCH-10, H-02d).
- Do not commit, push or deploy without an explicit instruction from the owner.

Full specification pack, task plans, milestone evidence reports, and research: private companion repository [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs) (see [`docs/README.md`](docs/README.md)).
