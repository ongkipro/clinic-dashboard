# Extracted Specification Contracts (Test Fixtures)

This directory contains minimal, machine-readable table excerpts extracted from the private companion specification repository ([`ongkipro/clinic-dashboard-docs`](https://github.com/ongkipro/clinic-dashboard-docs)) so that the application's automated test suite remains 100% self-contained in public CI without requiring access to the private documentation repository.

| File | Source in `clinic-dashboard-docs` | Consumed by |
|---|---|---|
| `02-prd-contracts.md` | `spec/02-PRD.md` (`PR-87` vendor tree scenario + Appendix A `K1–K27`) | `tests/vendor/tree.spec.ts`, `tests/reporting/reports.test.ts` |
| `07-role-matrix.md` | `spec/07-IAM-RBAC-ABAC.md` (§Role Matrix table) | `tests/org/access.test.ts`, `tests/rls/readers.test.ts`, `tests/ui/nav-sweep.spec.ts` |
| `19-navigation-catalogue.md` | `spec/19-NAVIGATION-PAGE-CATALOGUE.md` (§2–§5 page & `SET-1`–`SET-49` tables) | `tests/ui/nav-sweep.spec.ts`, `tests/public/tree.spec.ts`, `tests/vendor/tree.spec.ts`, `tests/settings/settings.test.ts` |

## Re-syncing after a specification change

When `../clinic-dashboard-docs/spec/` is updated locally, regenerate these excerpts deterministically:

```bash
node scripts/sync-contracts.mjs
```

`pnpm docs:check` automatically verifies zero drift whenever the sibling `../clinic-dashboard-docs` repository is present on disk.
