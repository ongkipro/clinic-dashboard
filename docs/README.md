# Documentation Hub — Clinic Dashboard

Full development documentation, specifications, task plans, milestone evidence reports, and research for **Clinic Dashboard (KlinikMu)** are maintained in the private companion repository:

- **GitHub (Private):** [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs)
- **Local sibling checkout:** `../clinic-dashboard-docs/`

## What lives where (Two-Repository Structure)

| Content | Repository | Path |
|---|---|---|
| **Source code, migrations, deploy & CI** | **This repo (`clinic-dashboard`)** | `src/`, `drizzle/`, `deploy/`, `.github/workflows/ci.yml` |
| **Status, logs, history, architecture & decisions** | **This repo (`clinic-dashboard`)** | [`../STATUS.md`](../STATUS.md), [`../BUILD-LOG.md`](../BUILD-LOG.md), [`../DECISIONS.md`](../DECISIONS.md), [`../ARCHITECTURE.md`](../ARCHITECTURE.md), [`../DESIGN.md`](../DESIGN.md), [`../OBSERVABILITY.md`](../OBSERVABILITY.md), [`../RELEASE.md`](../RELEASE.md), [`../TASKS.md`](../TASKS.md), [`../PLAN.md`](../PLAN.md) |
| **Executable milestone test suites (`m1`–`m9`)** | **This repo (`clinic-dashboard`)** | [`../tests/milestones/`](../tests/milestones/) |
| **Extracted machine-readable test contracts** | **This repo (`clinic-dashboard`)** | [`../tests/contracts/`](../tests/contracts/) (synced via `node scripts/sync-contracts.mjs`) |
| **Canonical Specification Pack (`00`–`19`, Decision Register, Fixtures)** | [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs) | [`spec/`](https://github.com/ongkipro/clinic-dashboard-docs/tree/main/spec) |
| **Detailed Task Plans & Addenda (`T-001`–`T-131`, `HYG-*`)** | [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs) | [`tasks/`](https://github.com/ongkipro/clinic-dashboard-docs/tree/main/tasks) |
| **Milestone Exit Evidence & NFR Reports (`m0`–`m9`)** | [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs) | [`evidence/`](https://github.com/ongkipro/clinic-dashboard-docs/tree/main/evidence) |
| **Market, UX & Review Research (Evidence Only)** | [`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs) | [`research/`](https://github.com/ongkipro/clinic-dashboard-docs/tree/main/research) |

## Local Verification Across Both Repositories

Clone the private docs repository beside this repo (`../clinic-dashboard-docs`) to run full traceability, M9 evidence, and contract drift verification:

```bash
pnpm docs:check
```

When the companion private repository is not checked out (e.g. public CI), `pnpm docs:check` validates this repository's pointer docs and extracted test contracts (`tests/contracts/`); full spec traceability and M9 evidence checks run locally whenever `../clinic-dashboard-docs` is present.
