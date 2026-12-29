// Booking publik (UX-24, PR-67, PR-6; T-126) — on the clinic's own host, zero pixels (PR-39), zero internal UUIDs.
// Closed, suspended, unpublished, and unknown tenants render the identical neutral <BookingUnavailable /> screen.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { whatsappSending } from "../../../../lib/sending";
import { appPool } from "../../../../modules/org/context/store";
import {
  BOOKING_COOKIES,
  getPublicBookingCatalog,
  getPublicBookingSlots,
  INTENT_REF_RE,
  publicBookingIntentRef,
  verifyBookingCookiePayload,
} from "../../../../modules/public-site/booking/db";
import { onlineBookingOpen } from "../../../../modules/public-site/booking/open";
import { buildPage } from "../../../../modules/public-site/pages";
import { siteInput } from "../_load";
import { resolveHostName, turnstileKeys } from "../../../../modules/public-site/hosts";
import { FixedPage, loadPublicSite, NEUTRAL_NOT_FOUND_META } from "../_shared";
import {
  addDays,
  firstStep,
  isDate,
  isSlot,
  payBy,
  phoneLink,
  prefill,
  type Query,
  doctorBranches,
  rupiahText,
  type Step,
  todayJakarta,
  type Typed,
  typedKey,
  visitTime,
  whatsappLink,
  WRONG_TEXT,
  wrongFields,
} from "../../../../modules/public-site/booking/model";
import { BookingClosed, BookingUnavailable, BookingView, type BookingViewState, type SlotOption } from "./view";

// Blocking dynamic route so closed/unpublished/unknown tenants never stream stale/partial state. No Suspense around it: streamed content
// is put in place by a script, so a visitor without JavaScript would only ever see the grey placeholder.
export const instant = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  await connection();
  const site = await loadPublicSite((await params).slug);
  if (site.state !== "published") return NEUTRAL_NOT_FOUND_META;
  return { title: `Buat Janji di ${site.dto.brand}`, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** The Turnstile key of the address this page is on: an own domain may sit on a widget of its own (0425 turnstile_slot). */
async function siteKey(slug: string): Promise<string | null> {
  const db = await appPool();
  const clinic = await resolveHostName({ kind: "sub", name: slug }, db);
  const main = clinic && (await resolveHostName(clinic.main, db));
  return main ? turnstileKeys(main.slot).siteKey : null;
}

const { intent: INTENT_COOKIE, mask: MASK_COOKIE, confirm: CONFIRM_COOKIE, form: FORM_COOKIE } = BOOKING_COOKIES;
// Step 2 looks this many days ahead for a free date. One read per day: 1 to 25 ms each (measured on 0137's public_booking_slots), so
// a page costs at most a week of them; the booking host's edge limit is 20 requests a second per visitor (deploy/production).
// lazy: seven reads in a row; one SQL reader that stops at a day's first free time if a clinic's week gets slow.
const SCAN_DAYS = 7;
const NEXT_DATES = 3;
const one = (v: string | string[] | undefined) =>
  typeof v === "string" ? v.trim() : Array.isArray(v) ? (v[0] ?? "").trim() : "";

function parseStep(raw: string, fallback: Step): Step {
  if (raw === "1") return 1;
  if (raw === "2") return 2;
  if (raw === "3") return 3;
  if (raw === "4") return 4;
  return fallback;
}

export default async function PublicBookingPage({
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
  const site = await loadPublicSite(catalogRes.slug);
  if (site.state !== "published") {
    return <BookingUnavailable />;
  }

  // No code can be sent: the page says so before anything is typed. The code route keeps its own checks.
  const open = await onlineBookingOpen(catalogRes.slug, db);
  const pf = prefill(q, catalogRes);
  const defaultStep = firstStep(pf);
  const requestedStep = parseStep(one(q.langkah), defaultStep);
  const today = todayJakarta();
  const askedDate = isDate(one(q.tanggal)) && one(q.tanggal) >= today ? one(q.tanggal) : null;
  let chosenDate = askedDate ?? today;
  const chosenSlot = isSlot(one(q.mulai)) ? one(q.mulai) : null;

  // From the page of a treatment that cannot be booked online: said on the page, never a silent list without it.
  const without = one(q.tanpa).toLowerCase();
  const notOnline = !without || catalogRes.treatments.some((t) => t.slug === without) ? null : (site.dto.treatments.find((t) => t.slug === without)?.name ?? null);

  // Without a chosen branch: the first one that offers the treatment and where the requested doctor practises.
  const offeredAt = catalogRes.treatments.find((t) => t.slug === pf.treatmentSlug)?.branchSlugs ?? catalogRes.branches.map((b) => b.slug);
  const doctorAt = doctorBranches(catalogRes, pf.doctorSlug, pf.treatmentSlug);
  // A doctor who was asked for and does not do this treatment here: said on the page, never a silent change.
  const askedDoctor = pf.doctorSlug ? null : catalogRes.doctors.find((d) => d.slug === one(q.dokter).toLowerCase());
  const effectiveBranchSlug = pf.branchSlug ?? offeredAt.find((b) => doctorAt.includes(b)) ?? offeredAt[0] ?? null;

  let step: Step = requestedStep;
  if (step === 3 && (!pf.treatmentSlug || !effectiveBranchSlug || !chosenSlot)) {
    step = pf.treatmentSlug ? 2 : 1;
  }
  // The step fallbacks run before the slot read, so a step 4 without its intent lands on a step 2 with its slots (HYG-AUDIT-48).
  const jar = await cookies();
  // HYG-AUDIT-117: the address names its booking (intent), so another person's code or confirmation on this device never answers for it.
  const ref = INTENT_REF_RE.test(one(q.intent)) ? one(q.intent) : null;
  const intentToken = jar.get(INTENT_COOKIE)?.value?.trim();
  const hasIntent = Boolean(ref && intentToken && publicBookingIntentRef(intentToken) === ref);
  if (step === 4 && !hasIntent) {
    step = pf.treatmentSlug ? 2 : 1;
  }
  // Step 2 needs a treatment (a forged or stale link without one starts at the treatment choice).
  if (step === 2 && !pf.treatmentSlug) {
    step = 1;
  }

  // The chosen date and the free ones after it. Without a chosen date the page opens on the first free one, not on a full today.
  const free: { date: string; slots: SlotOption[] }[] = [];
  const scanFrom = chosenDate;
  if (open && step === 2 && pf.treatmentSlug && effectiveBranchSlug) {
    for (let i = 0; i < SCAN_DAYS && free.length <= NEXT_DATES; i++) {
      const date = addDays(scanFrom, i);
      const res = await getPublicBookingSlots(db, {
        slug: catalogRes.slug,
        treatmentSlug: pf.treatmentSlug,
        branchSlug: effectiveBranchSlug,
        date,
        doctorSlug: pf.doctorSlug,
      });
      if (res.state !== "open") break;
      if (res.slots.length > 0) free.push({ date, slots: res.slots });
    }
    if (!askedDate && free[0]) chosenDate = free[0].date;
  }
  const slots = free.find((d) => d.date === chosenDate)?.slots ?? [];
  const nextDates = free.filter((d) => d.date !== chosenDate).map((d) => d.date).slice(0, NEXT_DATES);

  // S1: Confirmation state and masked phone are authenticated ONLY via server-signed HttpOnly cookies
  // bound to catalogRes.slug and an expiry timestamp — never spoofable via URL query parameters.
  const confirmPayload = verifyBookingCookiePayload<{
    slug?: string; intent?: string; code?: string; status?: string; layanan?: string; cabang?: string; dokter?: string; mulai?: string; tahan?: string; halaman?: string;
  }>(
    jar.get(CONFIRM_COOKIE)?.value,
  );
  const own = ref !== null && confirmPayload?.slug === catalogRes.slug && confirmPayload.intent === ref;
  const confirmedCode =
    own &&
    typeof confirmPayload.code === "string" &&
    /^[A-F0-9]{8}$/.test(confirmPayload.code)
      ? confirmPayload.code
      : "";
  const confirmedKind =
    own &&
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
  // HYG-AUDIT-117: the redirect after the booking (selesai=1) shows it; any other booking link starts a new booking. Step 4 with
  // its code already used (a second Konfirmasi Jadwal, or Back) shows it too, never "wrong code". Only the booking this address names.
  const finished = one(q.selesai) === "1" || (requestedStep === 4 && !hasIntent);
  // A step 4 whose code is gone or was replaced by another booking on this device says so, instead of a silent step 2.
  const errCode = requestedStep === 4 && ref && !hasIntent ? "sesi_berakhir" : one(q.galat);
  // A4 F17: what was typed in a refused step 3 (the otp route's cookie), for the same clinic, treatment, branch and time only.
  const typedPayload = step === 3 && errCode ? verifyBookingCookiePayload<Typed & { slug?: string; untuk?: string }>(jar.get(FORM_COOKIE)?.value) : null;
  const typed = typedPayload?.slug === catalogRes.slug && typedPayload.untuk === typedKey({ get: (k) => one(q[k]) }) ? typedPayload : null;
  const wrong = step === 3 ? wrongFields(errCode) : [];
  const wrongCode = step === 4 && errCode === "otp_salah";
  const branchHere = catalogRes.branches.find((b) => b.slug === effectiveBranchSlug) ?? catalogRes.branches[0] ?? null;
  const sourcePage = pf.source.startsWith("situs-") ? (pf.source.slice("situs-".length) as "beranda" | "perawatan" | "cabang" | "dokter") : "beranda";
  const waOf = (number: string | null | undefined) => whatsappLink(number ?? null, { brand: catalogRes.brand, page: sourcePage });
  // The code did not go out, or cannot any more: what was typed stays on the page, and the clinic is one press away.
  const notSent = errCode === "kirim_gagal" || (step === 3 && !open && errCode !== "");
  let bookedBranch: (typeof catalogRes.branches)[number] | undefined;
  if (finished && own && confirmedCode && confirmedKind) {
    // The signed confirmation holds slugs and the time; the names come from the live catalogue, the address from the published site.
    bookedBranch = catalogRes.branches.find((b) => b.slug === confirmPayload.cabang);
    const place = site.dto.branches.find((b) => b.slug === confirmPayload.cabang);
    state = {
      kind: "confirmed",
      held: confirmedKind === "held",
      payBy: payBy(confirmPayload.tahan, bookedBranch?.timezone ?? "Asia/Jakarta"),
      dp: rupiahText(catalogRes.treatments.find((t) => t.slug === confirmPayload.layanan)?.dpAmount),
      visit: {
        treatment: catalogRes.treatments.find((t) => t.slug === confirmPayload.layanan)?.name ?? null,
        doctor: catalogRes.doctors.find((d) => d.slug === confirmPayload.dokter)?.name ?? null,
        branch: bookedBranch?.name ?? null,
        address: place?.address ?? null,
        map: place?.mapUrl ?? null,
        when: confirmPayload.mulai && isSlot(confirmPayload.mulai) ? visitTime(confirmPayload.mulai, bookedBranch?.timezone ?? "Asia/Jakarta") : null,
      },
      homeHref: "/",
      pageHref: confirmPayload.halaman ?? null,
      againHref: "/booking",
      bookingCode: confirmedCode,
      // A message is promised only while the clinic's queue is really sent (lib/sending.ts).
      summary:
        confirmedKind === "held"
          ? `Jam Anda ditahan sampai batas di bawah. ${whatsappSending() ? "Klinik mengirim cara membayar DP lewat WhatsApp." : "Untuk membayar DP, hubungi klinik dan sebutkan referensi di bawah."} Kirim bukti bayar sebelum batas itu agar jamnya tidak dilepas.`
          : `Jadwal kunjungan Anda sudah tercatat. ${whatsappSending() ? "Klinik mengirim pengingat lewat WhatsApp." : "Simpan referensi di bawah untuk ditunjukkan ke klinik."}`,
    };
  } else if (errCode) {
    const messages: Record<string, string> = {
      otp_salah: "Kode OTP belum cocok. Periksa lagi 6 angkanya.",
      otp_kedaluwarsa: "Kode OTP sudah kedaluwarsa. Minta kode baru untuk melanjutkan.",
      otp_terkunci: "Kode OTP sudah terlalu sering salah. Buat janji dari awal untuk mendapat kode baru.",
      sesi_berakhir: "Pembuatan janji ini sudah tidak berlaku di perangkat ini. Pilih waktu lagi, lalu minta kode baru.",
      batas_permintaan: "Terlalu banyak permintaan kode. Tunggu beberapa menit lalu coba lagi.",
      tunggu_kode: "Kode baru saja dikirim. Tunggu 1 menit, lalu tekan Kirim Ulang Kode lagi.",
      kirim_gagal: "Kode OTP belum dapat dikirim. Coba lagi beberapa saat, atau hubungi klinik.",
      masih_ditahan: "Nomor ini masih punya booking yang menunggu DP. Bayar DP booking itu, atau hubungi klinik untuk mengubahnya.",
      slot_penuh: "Waktu yang dipilih sudah terisi. Silakan pilih waktu lain.",
      tidak_tersedia: "Janji online belum bisa dibuat untuk pilihan ini. Pilih waktu lain, atau hubungi klinik.",
      verifikasi: "Verifikasi keamanan belum berhasil. Selesaikan verifikasi lalu kirim lagi, atau buat janji lewat WhatsApp klinik.",
    };
    // HYG-AUDIT-22: a step 3 refusal returns here with the choices kept (otp route); the personal data never travels in the URL,
    // so it comes back from the cookie, and without that the patient is told to fill it in again.
    const again = step !== 3 ? "" : notSent ? (typed ? " Isian Anda masih ada di bawah." : " Layanan dan waktu pilihan Anda tetap.") : typed ? " Isian Anda masih ada di bawah. Perbaiki yang perlu, lalu kirim lagi." : " Layanan dan waktu pilihan Anda tetap; isi ulang data diri lalu kirim lagi.";
    state = {
      kind: "error",
      message: `${notSent && !open && step === 3 ? "Kode OTP tidak dapat dikirim saat ini, jadi janji ini belum dibuat. Hubungi klinik untuk membuat janji." : wrongCode && /^[1-9]$/.test(one(q.sisa)) ? `Kode OTP belum cocok. Sisa ${one(q.sisa)} percobaan.` : messages[errCode] ?? (wrong.length > 1 ? "Beberapa isian belum benar." : wrong.length === 1 ? WRONG_TEXT[wrong[0]] : "Permintaan tidak dapat diproses. Silakan coba lagi.")}${again}`,
      // One field to repair on this step: no way out that throws the whole booking away beside it.
      retryHref: wrong.length > 0 || wrongCode || notSent ? null : "/booking",
      contact: notSent || errCode === "verifikasi" || errCode === "tidak_tersedia"
        ? { link: waOf(branchHere?.whatsapp) ?? phoneLink(branchHere?.whatsapp), address: site.dto.sections?.branches ? site.dto.branches.find((b) => b.slug === branchHere?.slug)?.address ?? null : null }
        : null,
    };
  }

  // A patient who already has a code, a booking or a filled form goes on; anybody else learns it here, at the start.
  if (!open && state.kind !== "confirmed" && step !== 4 && !(step === 3 && errCode)) {
    const shown = buildPage(await siteInput(site, false), { page: "branches" }); // null: the clinic keeps its addresses off its site
    const views = shown?.page === "branches" ? shown.branches : [];
    const here = catalogRes.branches.filter((b) => offeredAt.includes(b.slug));
    return (
      <FixedPage site={site} kind="booking">
        <BookingClosed
          brand={catalogRes.brand}
          branches={[...here].sort((a, b) => Number(b.slug === effectiveBranchSlug) - Number(a.slug === effectiveBranchSlug)).map((b) => (
            { slug: b.slug, name: b.name, view: views.find((x) => x.slug === b.slug) ?? null, link: waOf(b.whatsapp) ?? phoneLink(b.whatsapp) }
          ))}
        />
      </FixedPage>
    );
  }

  const branchForWa = bookedBranch ?? branchHere;
  const wa = waOf(branchForWa?.whatsapp);

  const basePath = "/booking";
  // G-07: the widget renders only when a site key is configured; the proxy widens this page's CSP to match.
  const turnstileSiteKey = step === 3 ? await siteKey(slug) : null;
  return (
    <FixedPage site={site} kind="booking">
      <BookingView
        brand={catalogRes.brand}
        whatsapp={branchForWa?.whatsapp ?? null}
        catalog={catalogRes}
        prefill={{ ...pf, branchSlug: effectiveBranchSlug }}
        step={step}
        chosenDate={chosenDate}
        minDate={today}
        scan={{ from: scanFrom, until: addDays(scanFrom, SCAN_DAYS - 1) }}
        nextDates={nextDates}
        doctorGone={askedDoctor?.name ?? null}
        treatmentGone={step === 1 ? notOnline : null}
        chosenSlot={chosenSlot}
        wrong={wrong}
        wrongCode={wrongCode}
        typed={typed}
        slots={slots}
        maskedPhone={safeMaskedPhone}
        intentId={hasIntent ? ref : null}
        wa={wa}
        actions={{
          step1: basePath,
          step2: basePath,
          step3: "/api/v1/public/booking/otp",
          step4: "/api/v1/public/booking/verify",
          resend: "/api/v1/public/booking/otp?ulang=1",
        }}
        state={state}
        privacyHref="/kebijakan-privasi"
        turnstileSiteKey={turnstileSiteKey}
      />
    </FixedPage>
  );
}
