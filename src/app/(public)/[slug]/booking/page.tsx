// Booking publik (UX-24, PR-67, PR-6; T-126) — BOOKING_HOST only, zero pixels (PR-39), zero internal UUIDs.
// Closed, suspended, unpublished, and unknown tenants render the identical neutral <BookingUnavailable /> screen.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { appPool } from "../../../../modules/org/context/store";
import { resolvePublicSiteBySlug } from "../../../../modules/public-site";
import {
  getPublicBookingCatalog,
  getPublicBookingSlots,
  verifyBookingCookiePayload,
} from "../../../../modules/public-site/booking/db";
import { PublicShell } from "../_shared";
import {
  clockLabel,
  firstStep,
  prefill,
  type Query,
  type Step,
  whatsappLink,
} from "./model";
import { BookingUnavailable, BookingView, type BookingViewState, screen, type SlotOption } from "./view";

// Blocking dynamic route so closed/unpublished/unknown tenants never stream stale/partial state.
export const instant = false;

export const metadata: Metadata = {
  title: "Buat Janji",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const INTENT_COOKIE = "cd_pub_booking_intent";
const MASK_COOKIE = "cd_pub_booking_mask";
const CONFIRM_COOKIE = "cd_pub_booking_confirm";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const one = (v: string | string[] | undefined) =>
  typeof v === "string" ? v.trim() : Array.isArray(v) ? (v[0] ?? "").trim() : "";

function todayJakarta(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}

function parseStep(raw: string, fallback: Step): Step {
  if (raw === "1") return 1;
  if (raw === "2") return 2;
  if (raw === "3") return 3;
  if (raw === "4") return 4;
  return fallback;
}

async function BookingContent({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Query>;
}) {
  await connection();
  const { slug } = await params;
  const q = await searchParams;
  const db = await appPool();

  const catalogRes = await getPublicBookingCatalog(db, slug);
  if (catalogRes.state !== "open") {
    return <BookingUnavailable />;
  }
  // The site chrome (clinic name, accent, policy links): both readers admit the same live, published, counsel-valid
  // tenants, so a published site is expected here; without it the neutral screen stays (no tenant data, PR-67).
  const site = await resolvePublicSiteBySlug(catalogRes.slug, db);
  if (site.state !== "published") {
    return <BookingUnavailable />;
  }

  const pf = prefill(q, catalogRes);
  const defaultStep = firstStep(pf);
  const requestedStep = parseStep(one(q.langkah), defaultStep);
  const chosenDate = DATE_RE.test(one(q.tanggal)) ? one(q.tanggal) : todayJakarta();
  const chosenSlotRaw = one(q.mulai);
  const chosenSlot = ISO_TS_RE.test(chosenSlotRaw) ? chosenSlotRaw : null;

  const effectiveBranchSlug =
    pf.branchSlug ??
    (pf.treatmentSlug
      ? catalogRes.treatments.find((t) => t.slug === pf.treatmentSlug)?.branchSlugs[0] ?? null
      : catalogRes.branches[0]?.slug ?? null);

  let step: Step = requestedStep;
  if (step === 3 && (!pf.treatmentSlug || !effectiveBranchSlug || !chosenSlot)) {
    step = pf.treatmentSlug ? 2 : 1;
  }
  // The step fallbacks run before the slot read, so a step 4 without its intent lands on a step 2 with its slots (HYG-AUDIT-48).
  const jar = await cookies();
  const hasIntent = Boolean(jar.get(INTENT_COOKIE)?.value);
  if (step === 4 && !hasIntent) {
    step = pf.treatmentSlug ? 2 : 1;
  }
  // Step 2 needs a treatment (a forged or stale link without one starts at the treatment choice).
  if (step === 2 && !pf.treatmentSlug) {
    step = 1;
  }

  let slots: SlotOption[] = [];
  if (step === 2 && pf.treatmentSlug && effectiveBranchSlug) {
    const slotsRes = await getPublicBookingSlots(db, {
      slug: catalogRes.slug,
      treatmentSlug: pf.treatmentSlug,
      branchSlug: effectiveBranchSlug,
      date: chosenDate,
      doctorSlug: pf.doctorSlug,
    });
    if (slotsRes.state === "open") {
      slots = slotsRes.slots.map((s) => ({
        value: s.startsAt,
        label: clockLabel(s.localTime),
      }));
    }
  }

  const errCode = one(q.galat);
  // S1: Confirmation state and masked phone are authenticated ONLY via server-signed HttpOnly cookies
  // bound to catalogRes.slug and an expiry timestamp — never spoofable via URL query parameters.
  const confirmPayload = verifyBookingCookiePayload<{ slug?: string; code?: string; status?: string }>(
    jar.get(CONFIRM_COOKIE)?.value,
  );
  const confirmedCode =
    confirmPayload?.slug === catalogRes.slug &&
    typeof confirmPayload.code === "string" &&
    /^[A-F0-9]{8}$/.test(confirmPayload.code)
      ? confirmPayload.code
      : "";
  const confirmedKind =
    confirmPayload?.slug === catalogRes.slug &&
    (confirmPayload.status === "held" || confirmPayload.status === "confirmed")
      ? confirmPayload.status
      : "";
  const maskPayload = verifyBookingCookiePayload<{ slug?: string; maskedPhone?: string }>(
    jar.get(MASK_COOKIE)?.value,
  );
  const safeMaskedPhone =
    maskPayload?.slug === catalogRes.slug &&
    typeof maskPayload.maskedPhone === "string" &&
    /^\+62\d{3}••••\d{3}$/.test(maskPayload.maskedPhone)
      ? maskPayload.maskedPhone
      : null;

  // HYG-AUDIT-48: Kirim Ulang Kode answers with a notice (a fixed map; any other value shows nothing).
  let state: BookingViewState = { kind: "ready", notice: step === 4 && one(q.info) === "kode_baru" ? "Kode baru sudah dikirim. Kode sebelumnya tidak berlaku lagi." : undefined };
  if (confirmedCode && confirmedKind) {
    state = {
      kind: "confirmed",
      bookingCode: confirmedCode,
      summary:
        confirmedKind === "held"
          ? "Jadwal sementara Anda telah ditahan menunggu pembayaran uang muka (DP). Klinik akan mengirimkan informasi lanjutan melalui WhatsApp."
          : "Jadwal kunjungan Anda telah tercatat. Klinik akan mengirimkan pengingat melalui WhatsApp.",
    };
  } else if (errCode) {
    const messages: Record<string, string> = {
      otp_salah: "Kode OTP tidak sesuai. Periksa kembali kode 6 digit Anda.",
      otp_kedaluwarsa: "Kode OTP sudah kedaluwarsa. Minta kode baru untuk melanjutkan.",
      otp_terkunci: "Batas percobaan kode OTP tercapai. Mulai ulang pembuatan janji untuk mendapatkan kode baru.",
      batas_permintaan: "Terlalu banyak permintaan kode. Tunggu beberapa menit lalu coba lagi.",
      kirim_gagal: "Kode OTP belum dapat dikirim. Silakan coba lagi beberapa saat.",
      slot_penuh: "Waktu yang dipilih sudah terisi. Silakan pilih waktu lain.",
      tidak_tersedia: "Janji online sedang tidak dapat dibuat untuk pilihan ini. Coba lagi beberapa saat lagi.",
      verifikasi: "Verifikasi keamanan belum berhasil. Selesaikan verifikasi lalu kirim lagi, atau buat janji lewat WhatsApp klinik.",
      data_diri: "Periksa nama (2–120 huruf), nomor WhatsApp (contoh 081234567890), tanggal lahir dan jenis kelamin.",
    };
    // HYG-AUDIT-22: a step 3 refusal returns here with the choices kept (otp route); the personal data never travels in the URL,
    // so the patient is told to fill it in again.
    const again = step === 3 ? " Layanan dan waktu pilihan Anda tetap; isi ulang data diri lalu kirim lagi." : "";
    state = {
      kind: "error",
      message: `${messages[errCode] ?? "Permintaan tidak dapat diproses. Silakan coba lagi."}${again}`,
      retryHref: `/${encodeURIComponent(catalogRes.slug)}/booking`,
    };
  }

  const branchForWa =
    catalogRes.branches.find((b) => b.slug === effectiveBranchSlug) ?? catalogRes.branches[0] ?? null;
  const wa = whatsappLink(branchForWa?.whatsapp ?? null, {
    brand: catalogRes.brand,
    page: pf.source.startsWith("situs-")
      ? (pf.source.slice("situs-".length) as "beranda" | "perawatan" | "cabang" | "dokter")
      : "beranda",
  });

  const basePath = `/${encodeURIComponent(catalogRes.slug)}/booking`;
  // G-07: the widget renders only when a site key is configured; the proxy widens this page's CSP to match.
  const turnstileSiteKey = step === 3 ? process.env.TURNSTILE_SITE_KEY?.trim() || null : null;
  return (
    <PublicShell site={site.dto} active="booking" cta={null}>
      <BookingView
        brand={catalogRes.brand}
        whatsapp={branchForWa?.whatsapp ?? null}
        catalog={catalogRes}
        prefill={{ ...pf, branchSlug: effectiveBranchSlug }}
        step={step}
        chosenDate={chosenDate}
        minDate={todayJakarta()}
        chosenSlot={chosenSlot}
        slots={slots}
        maskedPhone={safeMaskedPhone}
        intentId={hasIntent ? "active" : null}
        wa={wa}
        actions={{
          step1: basePath,
          step2: basePath,
          step3: `/api/v1/public/booking/otp?slug=${encodeURIComponent(catalogRes.slug)}`,
          step4: `/api/v1/public/booking/verify?slug=${encodeURIComponent(catalogRes.slug)}`,
          resend: `/api/v1/public/booking/otp?slug=${encodeURIComponent(catalogRes.slug)}&ulang=1`,
        }}
        state={state}
        privacyHref={`/${encodeURIComponent(catalogRes.slug)}/kebijakan-privasi`}
        turnstileSiteKey={turnstileSiteKey}
      />
    </PublicShell>
  );
}

export default function PublicBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Query>;
}) {
  return (
    <Suspense
      fallback={
        <main className={screen} aria-busy="true">
          <div className="mx-auto grid max-w-[640px] gap-4">
            <div className="h-9 w-48 rounded-[var(--radius-field)] bg-[var(--surface-2)]" />
            <div className="h-44 rounded-[var(--radius-group)] bg-[var(--surface-2)]" />
          </div>
        </main>
      }
    >
      <BookingContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
