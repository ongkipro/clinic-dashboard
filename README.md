# Clinic Dashboard

Multi-tenant SaaS for Indonesian beauty and aesthetic clinics. One platform runs every clinic brand (tenant = brand = one PT, 1–5 branches). It covers staff operations, electronic medical records (RME) with SATUSEHAT, cashier, packages and patient balance, stock and pharmacy, commission, WhatsApp CRM, accounting, a vendor console and a generated patient public site.

- **First client:** Numa Klinik (P-20, P-23).
- **Commercial model:** tenders plus a monthly server fee per clinic from go-live, billed through the vendor's AutoLaris account (P-14).
- **Status:** M0–M9 complete (144 migrations, `DEC-117` hardened, Biznet Gio Jakarta synthetic staging live via Coolify v4 + Cloudflare, **shadcn/ui × Apple System** UI primitives `DEC-135`); production release remains gated (`RELEASE.md` `DRAFT`). See `STATUS.md`.
- **Domain:** a beauty clinic, not an online shop. There is no cart, checkout or shipping (P-13).

## Repository map

| Path | Purpose |
|---|---|
| `STATUS.md` | Current state and next action (delivery state machine) |
| `TASKS.md` | Execution queue: 131 tasks T-001–T-131 across M0–M9, one primary requirement each |
| `PLAN.md` | Milestones, gates G0–G3, money scenario suite, default policy register |
| `PRD.md` → [`clinic-dashboard-docs/spec/02-PRD.md`](https://github.com/ongkipro/clinic-dashboard-docs/blob/main/spec/02-PRD.md) | Requirements PR-1–PR-98, NFRs, acceptance scenarios (maintained in private docs repo) |
| `docs/README.md` → [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs) | Pointer hub to the private companion repository holding the full specification pack (`spec/`), task plans (`tasks/`), milestone evidence (`evidence/`), and research (`research/`) |
| `tests/milestones/`, `tests/contracts/` | Executable milestone integration suites (`m1`–`m9`) and extracted machine-readable test contracts synced via `scripts/sync-contracts.mjs` |
| `DECISIONS.md` | Decision index plus repository decisions (DEC-*) |
| `DESIGN.md`, `design/brief.md` | Design tokens, **shadcn/ui × Apple System** primitives (selection, Indonesian date/24h GMT+7 time pickers, input locking), and brief (light only) |
| `AGENTS.md` | Rules for AI coding agents |
| `ARCHITECTURE.md` | What the code actually does today (System Map, modules, boundaries, data, ops). Target design is in [`clinic-dashboard-docs/spec/`](https://github.com/ongkipro/clinic-dashboard-docs/tree/main/spec) |
| `scripts/` | `check-docs.mjs` & `check-traceability.py` (docs & contract check), `sync-contracts.mjs` (syncs `tests/contracts/` from sibling docs repo), `gen-tasks.py` |
| `RELEASE.md`, `OBSERVABILITY.md`, `BUILD-LOG.md`, `.delivery/` | Release boundary, post-deploy probes, durable notes, run ledger |

## Quickstart

Requires Node.js 26.13.0 (pinned in `package.json` `devEngines`; pnpm refuses other versions), pnpm 12.15.0, Python 3 and Docker. Node 26 ships without corepack: install pnpm with `npm install -g pnpm@12.15.0` under that Node (with mise: `mise exec node@26.13.0 -- <command>`).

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

These are added by their tasks: `pnpm db:migrate` (T-002), `pnpm test` / `pnpm test:rls` / `pnpm test:isolation` (T-003, T-004) and `pnpm test:ui` (T-011).

## Rules that never bend

- Every tenant is isolated: RLS is on, the tenant is resolved on the server, and each route, job and export has a negative test.
- Money is integer rupiah. Revenue is recognised only when the treatment is performed. Idempotency keys are required.
- No clinical content goes into logs, events, WhatsApp messages or dashboards.
- No live calls to Meta, SATUSEHAT, AutoLaris or payment gateways from tests. Use mocks and recorded fixtures.
- No real patient data outside production. Production itself is gated by the residency evidence (ARCH-10, H-02d).
- Do not commit, push or deploy without an explicit instruction from the owner.

Full specification pack, task plans, milestone evidence reports, and research: private companion repository [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs) (see [`docs/README.md`](docs/README.md)).
