// `pnpm storage:confirm` (ARCH-10, PR-36, DEC-125): confirms that the running application's
// APP_RELEASE_DIGEST and RESIDENCY_* storage locations match Konsol Pengelola › Profil Perusahaan ›
// Lokasi Data, and records the attestation in residency_attestations (plus one vendor_actions log row)
// so the real-patient gate opens for patient registration, online booking and import.
//
// Run again after every release, after any change to RESIDENCY_* or Lokasi Data, and after a rollback.
// A run that finds missing config, a wrong environment marker or a mismatch rolls back and leaves any
// previous confirmation untouched. Only the database owner (migration) role may execute it.
//
// In the release image (compiled by tsconfig.worker.json to CommonJS):
//   node /app/migrate/worker/db/storage-confirm.js   (DATABASE_URL = owner role + running app's env)
// In a repository checkout:
//   pnpm storage:confirm
import pg from "pg";
import { effectiveResidencyConfig, envKey, type StorageKind } from "../modules/platform/residency/config";
import { attestResidency, blockerText, KIND_LABEL } from "../modules/platform/residency/gate";
import { deployEnv } from "../modules/vendor/profile/profile";
import { STORAGE_KINDS } from "../modules/vendor/schema";

type RawDeclared = { kind?: unknown; provider?: unknown; region?: unknown; country?: unknown };

const labelOf = (kind: StorageKind): string => {
  const label = KIND_LABEL[kind];
  return label[0].toUpperCase() + label.slice(1);
};

const formatDeclared = (d: RawDeclared): string =>
  `${String(d.provider ?? "").trim()}, ${String(d.region ?? "").trim()}, ${String(d.country ?? "").trim()}`;

export async function confirmStorage(
  databaseUrl: string,
  env: Partial<Record<string, string>> = process.env,
): Promise<{ ok: boolean; lines: string[] }> {
  const cfg = effectiveResidencyConfig(env);
  const here = deployEnv(env);
  const lines: string[] = [cfg.releaseDigest ? `Rilis: ${cfg.releaseDigest}` : "Rilis: belum terbaca"];

  if (cfg.releaseDigest === null || cfg.issues.length > 0) {
    for (const loc of cfg.locations) {
      lines.push(`${labelOf(loc.kind)}: ${loc.provider}, ${loc.region}, ${loc.country}`);
    }
    if (cfg.releaseDigest === null) {
      lines.push(
        "APP_RELEASE_DIGEST belum diisi atau bentuknya salah: isi dengan kode commit lengkap rilis ini (huruf kecil dan angka) di Coolify, lalu deploy ulang.",
      );
    }
    for (const issue of cfg.issues) {
      const code = issue.problem === "missing" ? "config_missing" : "config_invalid";
      lines.push(`${blockerText({ code, kind: issue.kind, field: issue.field })}: isi ${envKey(issue.kind, issue.field)} di Coolify, lalu deploy ulang.`);
    }
    lines.push("Tidak ada yang dikonfirmasi.");
    return { ok: false, lines };
  }

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("begin");
    try {
      await client.query("set local lock_timeout = '10s'");

      const envRows = (await client.query<{ deploy_env: string }>(`select deploy_env from public.platform_environment where id = 1`)).rows;
      if (envRows.length === 0) {
        lines.push("Database ini belum punya penanda lingkungan. Jalankan dulu deploy aplikasi (langkah migrate).");
        await client.query("rollback");
        return { ok: false, lines };
      }
      const marker = envRows[0].deploy_env;
      if (marker !== here) {
        lines.push(`DEPLOY_ENV di sini "${here}", sedangkan database ini "${marker}". Pakai aplikasi dan database dari lingkungan yang sama.`);
        await client.query("rollback");
        return { ok: false, lines };
      }

      const profileRows = (
        await client.query<{ storage_locations: unknown }>(`select storage_locations from public.vendor_profile where id = 1 for update`)
      ).rows;
      const declared = (Array.isArray(profileRows[0]?.storage_locations) ? profileRows[0].storage_locations : []).filter(
        (x): x is RawDeclared => typeof x === "object" && x !== null,
      );
      for (const kind of STORAGE_KINDS) {
        const dep = cfg.locations.find((l) => l.kind === kind)!;
        const matches = declared.filter((d) => d.kind === kind);
        const consoleText = matches.length === 0 ? "belum dicatat" : matches.map(formatDeclared).join(" dan ");
        lines.push(`${labelOf(kind)}: ${dep.provider}, ${dep.region}, ${dep.country}. Di konsol: ${consoleText}.`);
      }

      const r = await attestResidency(client, env);
      if (r.matched) {
        await client.query(
          `select public.vendor_log(null, null, null, 'residency_confirm', null, null, 'success', null, null, left($1, 64), 'terminal')`,
          [r.releaseDigest],
        );
        await client.query("commit");
        lines.push(
          `Lokasi penyimpanan dikonfirmasi untuk rilis ${r.releaseDigest}. Jalankan lagi sesudah setiap rilis dan setiap kali lokasi penyimpanan berubah.`,
        );
        return { ok: true, lines };
      }

      // residency_attest already wrote matched = false in this transaction; roll back so the previous confirmation stays intact.
      await client.query("rollback");
      const knownKinds = new Set<string>(STORAGE_KINDS);
      for (const m of r.mismatches) {
        if (knownKinds.has(m.kind) && (m.problem === "undeclared" || m.problem === "ambiguous" || m.problem === "differs")) {
          lines.push(`${blockerText({ code: "location_mismatch", kind: m.kind as StorageKind, problem: m.problem })}.`);
        } else {
          lines.push("Profil KlinikMu memuat lokasi yang tidak dikenal.");
        }
      }
      lines.push(
        "Samakan di Konsol Pengelola › Profil Perusahaan › Lokasi Data, atau perbaiki nilai RESIDENCY di Coolify lalu deploy ulang bila konfigurasinya yang salah. Sesudah itu jalankan perintah ini lagi.",
      );
      lines.push("Tidak ada yang dikonfirmasi.");
      return { ok: false, lines };
    } catch (e) {
      await client.query("rollback").catch(() => undefined);
      throw e;
    }
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error(
      "Pakai: DATABASE_URL (peran owner), DEPLOY_ENV, APP_RELEASE_DIGEST dan RESIDENCY_* dari aplikasi yang berjalan; lihat deploy/production/README.md",
    );
    process.exit(2);
  }
  try {
    const r = await confirmStorage(databaseUrl);
    console[r.ok ? "log" : "error"](r.lines.join("\n"));
    process.exit(r.ok ? 0 : 1);
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    console.error(
      code === "42501"
        ? "Ditolak: jalankan dengan DATABASE_URL peran migrasi (owner) di terminal server."
        : code === "55P03"
          ? "Profil KlinikMu sedang diubah orang lain. Jalankan lagi sebentar lagi."
          : "Gagal. Periksa DATABASE_URL dan log server.",
    );
    process.exit(1);
  }
}

if (/(^|[\\/])storage-confirm\.(js|ts)$/.test(process.argv[1] ?? "")) {
  void main();
}
