# WhatsApp Cloud API — owner activation checklist

HYG-AUDIT-31 (RELEASE gate 3), PR-6 (booking OTP), PR-28 / PR-31 (inbox, reminders, aftercare), DEC-082 (no live Meta call
without owner approval). Configuration template only: no account, number, token or secret exists yet, and nothing here is a
secret. Until all five variables are set, every WhatsApp path uses the mock adapter (synthetic, no network) and production booking
OTP fails closed ("send_failed").

Code: `src/modules/messaging/cloud/` (`config.ts` all-or-nothing, `cloud.ts` Graph adapter over `fetch`, no SDK), selected by
`configuredPublicBookingOtpPort` (`src/modules/public-site/booking/db.ts`) and `metaAppSecret` / `metaVerifyChallenge`
(`src/modules/messaging/inbox/inbox.ts`). Tests use recorded request/response fixtures only (`tests/messaging/cloud.test.ts`,
`tests/messaging/inbox.test.ts`).

## 1. Meta side (owner, once)

1. **Meta Business portfolio** for the platform (the vendor PT, not a clinic): complete **Business Verification** (NIB / akta,
   domain or utility proof). Without it the number stays at the low messaging tier.
2. **Meta app** (type Business) with the WhatsApp product; note the **App Secret** (App settings → Basic).
3. **Phone number** for the platform OTP sender: a number not active on the WhatsApp app (or migrated), display name approved:
   KlinikMu, the name the booking page gives for the sender. Note its **Phone number ID** (WhatsApp Manager → Phone numbers), not the
   number itself.
4. **System user** in Business Settings with `whatsapp_business_messaging` and `whatsapp_business_management` on that WABA;
   generate a **permanent token**. Store it only in Coolify (secret), never in the repository, a ticket or a chat.
5. **Payment method** on the WABA (authentication and utility conversations are billed per message).

## 2. Templates (WhatsApp Manager → Message templates, language **Indonesian (id)**)

Names must match exactly: the app looks them up by name. The variables are filled at send time from ids (no clinical content,
PRIV-15); never add a treatment, diagnosis or product name to a template.

| Name | Category | Used by | Variables (in order) |
|---|---|---|---|
| `kode_otp` | Authentication | public booking OTP (PR-6) on the platform number; the code of the patient page (PR-70) on each clinic's own WABA | `{{1}}` = 6-digit code |
| `pengingat_janji` | Utility | appointment reminder (PR-31, per clinic WABA) | `{{1}}` patient name, `{{2}}` "Klinik – Cabang, Senin 5 Januari 2027 pukul 10:00" |
| `konfirmasi_janji` | Utility | one message when a booking is made (0649, per clinic WABA); optional: without it nothing is sent | as `pengingat_janji` |
| `tagihan_kunjungan` | Utility | Kasir, Kirim Tagihan (PR-15, 0652, per clinic WABA); optional: without it Kasir says the template is missing | `{{1}}` patient name, `{{2}}` invoice number(s), `{{3}}` "Rp400.000", `{{4}}` "kasir Cabang Utama" |
| `perawatan_anda` | Utility | aftercare link (PR-70, per clinic WABA) | `{{1}}` patient name, `{{2}}` "Klinik – Cabang", `{{3}}` link path `/aftercare/<token>` |

**`kode_otp`** — Authentication templates have fixed, Meta-localised text (it cannot be typed). Choose: delivery **Copy code**,
**Add security recommendation** on, **Code expiration** 5 minutes. Meta's English source text is "{{1}} is your verification
code." + "For your security, do not share this code." + "This code expires in 5 minutes."; the Indonesian rendering is Meta's own
translation: check it in the template preview before submitting. The app sends the code twice (body and copy-code button), as
Meta requires.

**`pengingat_janji`** (body, exact text):

```
Halo {{1}}, kami mengingatkan janji Anda di {{2}}. Balas KONFIRMASI untuk hadir atau UBAH JADWAL untuk mengganti waktu.
```

Quick-reply buttons: `Konfirmasi`, `Ubah Jadwal` (the webhook maps the tap to the appointment, T-095). Sample values for review:
`Rina`, `Klinik Contoh – Cabang Utama, Senin 5 Januari 2027 pukul 10:00`.

**`konfirmasi_janji`** (body, exact text):

```
Halo {{1}}, janji Anda sudah kami catat di {{2}}. Balas UBAH JADWAL bila waktunya perlu diganti.
```

Quick-reply button: `Ubah Jadwal`. No `Konfirmasi` button here: whether the patient comes is asked by the reminder. Sample values as above.

**`tagihan_kunjungan`** (body, exact text):

```
Halo {{1}}, tagihan {{2}} sebesar {{3}} dapat dibayar di {{4}}. Balas pesan ini bila ada yang ingin ditanyakan.
```

No link: no page shows a patient her unpaid bill until online payment of invoices exists (DEC-373). Sample values: `Rina`, `INV-0001`, `Rp400.000`,
`kasir Cabang Utama`.

**`perawatan_anda`** (body, exact text; replace `<BOOKING_HOST>` with the real booking host before submitting):

```
Halo {{1}}, terima kasih telah berkunjung ke {{2}}. Petunjuk perawatan setelah tindakan Anda tersedia di tautan berikut (berlaku 7 hari, perlu kode OTP): https://<BOOKING_HOST>{{3}}
```

Sample values: `Rina`, `Klinik Contoh – Cabang Utama`, `/aftercare/contohtoken`. If Meta rejects a variable directly after the
host, switch to a URL button with base `https://<BOOKING_HOST>/aftercare/{{1}}` — that needs a code change (the param today is the
whole path), so ask engineering first.

The clinic templates (`kode_otp`, `konfirmasi_janji`, `pengingat_janji`, `perawatan_anda`, `tagihan_kunjungan`, promos) live on **each clinic's own WABA**
(Embedded Signup, T-089). With all five variables set, the worker's queue, the replies from Pesan and the photos patients send go
through the Cloud API with the clinic's own token; messages that waited too long are skipped, never sent late (0451). A clinic is connected as in section 3a.

`kode_otp` is needed twice: on the platform WABA for booking and on each clinic's WABA for the patient page. Without an approved one on
the clinic's WABA the page offers no code by WhatsApp; staff can still hand one over.

## 3. Application variables (Coolify runtime, app and worker; all five or none)

| Variable | Example (not real) | Notes |
|---|---|---|
| `WHATSAPP_GRAPH_VERSION` | `vNN.N` | the **current** Graph API version at activation (versions expire about two years after release; re-check before go-live) |
| `WHATSAPP_APP_SECRET` | — | Meta App Secret (hex); verifies `X-Hub-Signature-256` on every webhook |
| `WHATSAPP_VERIFY_TOKEN` | — | 16–128 chars `A-Z a-z 0-9 _ -`, chosen by the owner; typed again in Meta's webhook form |
| `WHATSAPP_OTP_PHONE_NUMBER_ID` | `1xxxxxxxxxxxxxx` | digits only |
| `WHATSAPP_OTP_ACCESS_TOKEN` | — | the system-user token (Coolify secret) |

A partial or malformed set refuses with the variable names (never values).

## 3a. Connecting a clinic's own WhatsApp (DEC-374, `src/modules/messaging/waba/live.ts`)

Built from Meta's documentation of 27 December 2026 and tested against recorded shapes only: **never tried against Meta**. The first real connection is a
test with a number of our own (section 5).

Once, by the owner, at Meta:

1. The platform business is a **Tech Provider** (or Solution Partner) and the app has advanced access to `whatsapp_business_management` and
   `whatsapp_business_messaging` (Meta's app review).
2. Facebook Login for Business: a **configuration** of the variation WhatsApp Embedded Signup with those two rights only.
3. The system user behind `WHATSAPP_OTP_ACCESS_TOKEN` also has `business_management`: with it the server fetches the token of a clinic that signed up. No
   further variable is needed.
4. App dashboard, WhatsApp, Quickstart, View onboarding: the **onboarding page URL** (hosted Embedded Signup). It is no secret; clinics get this link.

For each clinic, by the KlinikMu team:

1. Send the link. The clinic signs in at Meta, chooses or makes its business portfolio, WhatsApp account and number, and gives the rights. The number must not be
   in use in a WhatsApp app: hosted signup opens numbers for the Cloud API only.
2. Vendor console, the clinic, WhatsApp, Hubungkan WhatsApp: the clinic's **business portfolio ID** (webhook `account_update`, `PARTNER_ADDED`, or the clinic's Meta
   business settings). The server asks Meta for the token and for the WhatsApp account the clinic opened to us, and subscribes our app.
3. Tambah Nomor: the number and its ID. They are compared with Meta before anything is stored. The number is set to keep its messages in **Indonesia**
   (local storage `ID`) before it is registered. One that was registered earlier without that is refused: deregister it at Meta, then Periksa Lagi. One with
   two-step verification already on is refused by Meta until that is switched off, because the server sets its own PIN.
4. The clinic adds a payment method to its WhatsApp account, and its templates (section 2) are made and approved.

## 4. Webhook

- **Callback URL**: `https://<APP_HOST>/api/v1/webhooks/meta` — the DNS-only **app host**, never the proxied booking host
  (AGENTS.md: Meta webhooks go to the app host).
- **Verify token**: the value of `WHATSAPP_VERIFY_TOKEN` (the GET handshake compares it in constant time; POST signatures use
  `WHATSAPP_APP_SECRET`).
- **Subscribe** the app to the WABA fields `messages` (statuses arrive on the same field), `account_update`,
  `phone_number_quality_update`, `phone_number_name_update` (notices to Owner and Admin Pusat) and `user_preferences` (promo stop).
- Signature, duplicate, late and out-of-order deliveries are handled by the existing intake (`receiveMetaWebhook`); bodies are
  sealed per tenant, never logged. A photo is fetched from Meta when staff first open it, at most 5 MB, and kept sealed in the
  database; Meta keeps it 7 days, so one that nobody opened in that time is gone.

## 5. Before the first live message

1. Owner approval recorded in `RELEASE.md` (DEC-082): who approved, date, which number.
2. Turnstile live on `/{slug}/booking` (DEC-138 (5)) in the same release as live OTP.
3. One sandbox send to the owner's own number (not a patient), result recorded in `RELEASE.md`; then enable on production.
4. Watch the first day: send failures appear as `send_failed` on booking and `failed` rows in the outbox (error name only).
