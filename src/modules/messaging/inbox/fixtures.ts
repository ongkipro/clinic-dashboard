// Recorded Meta Cloud API webhook shapes (Graph v21.0) and a recorded template list for the mock adapter (T-090). Synthetic: no real number,
// person or message. The builders return the exact JSON Meta posts, so the intake parses what production would receive.
import type { RemoteTemplate } from "./port";

export const RECORDED_TEMPLATES: RemoteTemplate[] = [
  { name: "pengingat_janji", language: "id", category: "utility", status: "approved", body: "Halo {{1}}, mengingatkan janji Anda pada {{2}}.", paramCount: 2 },
  { name: "konfirmasi_booking", language: "id", category: "utility", status: "approved", body: "Booking Anda pada {{1}} sudah kami terima.", paramCount: 1 },
  { name: "promo_bulan_ini", language: "id", category: "marketing", status: "approved", body: "Ada layanan dan jadwal dokter baru bulan ini di {{1}}. Balas BERHENTI bila tidak ingin menerima pesan promo.", paramCount: 1 },
  { name: "sapaan_baru", language: "id", category: "utility", status: "pending", body: "Terima kasih telah menghubungi kami.", paramCount: 0 },
];

type Meta = { wabaId: string; phoneNumberId: string; displayPhone?: string };
const envelope = (m: Meta, value: Record<string, unknown>) => ({
  object: "whatsapp_business_account",
  entry: [{ id: m.wabaId, changes: [{ field: "messages", value: { messaging_product: "whatsapp",
    metadata: { display_phone_number: m.displayPhone ?? "6281100000000", phone_number_id: m.phoneNumberId }, ...value } }] }],
});

// An inbound text from a contact (wa_id digits), at a unix second.
export function inboundText(m: Meta, o: { id: string; from: string; name?: string; text: string; at: number }) {
  return envelope(m, {
    contacts: [{ profile: { name: o.name ?? "Kontak Sintetis" }, wa_id: o.from }],
    messages: [{ from: o.from, id: o.id, timestamp: String(o.at), type: "text", text: { body: o.text } }],
  });
}
// An inbound image (Meta's opaque media id; the temporary URL is fetched later and never stored, TD-23).
export function inboundImage(m: Meta, o: { id: string; from: string; mediaId: string; caption?: string; at: number }) {
  return envelope(m, {
    contacts: [{ profile: { name: "Kontak Sintetis" }, wa_id: o.from }],
    messages: [{ from: o.from, id: o.id, timestamp: String(o.at), type: "image",
      image: { id: o.mediaId, mime_type: "image/jpeg", sha256: "0".repeat(64), ...(o.caption ? { caption: o.caption } : {}) } }],
  });
}
// T-095: a tap on a template's quick-reply button (Meta sends type "button" with the label, the payload set when sending, and the quoted
// template's wamid in context.id).
export function inboundButton(m: Meta, o: { id: string; from: string; text: string; payload?: string; contextId?: string; at: number }) {
  return envelope(m, {
    contacts: [{ profile: { name: "Kontak Sintetis" }, wa_id: o.from }],
    messages: [{ from: o.from, id: o.id, timestamp: String(o.at), type: "button", button: { text: o.text, payload: o.payload ?? o.text },
      ...(o.contextId ? { context: { from: m.displayPhone ?? "6281100000000", id: o.contextId } } : {}) }],
  });
}
// A status for an outbound message.
export function statusEvent(m: Meta, o: { id: string; status: "sent" | "delivered" | "read" | "failed"; to: string; at: number }) {
  return envelope(m, { statuses: [{ id: o.id, status: o.status, timestamp: String(o.at), recipient_id: o.to }] });
}
// A Coexistence echo: a reply sent from the WhatsApp Business app (TD-24).
export function echoText(m: Meta, o: { id: string; to: string; text: string; at: number }) {
  return envelope(m, {
    message_echoes: [{ from: m.displayPhone ?? "6281100000000", to: o.to, id: o.id, timestamp: String(o.at), type: "text", text: { body: o.text } }],
  });
}
// HYG-AUDIT-118: every other message type Meta posts, by its content object (recorded shapes, synthetic values). `out` sends the same object as a
// Coexistence echo.
export const INBOUND_OTHER: Record<string, Record<string, unknown>> = {
  location: { location: { latitude: -6.2, longitude: 106.8, name: "Tempat Sintetis", address: "Jl. Uji" } },
  contacts: { contacts: [{ name: { formatted_name: "Kontak Lain Sintetis", first_name: "Kontak" }, phones: [{ phone: "+6281100000009", type: "CELL" }] }] },
  reaction: { reaction: { message_id: "wamid.HBgNREAKSI", emoji: "\u{1F44D}" } },
  unsupported: { errors: [{ code: 131051, title: "Message type unknown" }] },
  interactive: { interactive: { type: "nfm_reply", nfm_reply: { name: "flow", body: "Sent", response_json: "{}" } } },
  order: { order: { catalog_id: "1", product_items: [{ product_retailer_id: "x", quantity: "1", item_price: "1", currency: "IDR" }] } },
  // a media message without its id cannot be fetched later
  sticker: { sticker: { mime_type: "image/webp" } },
};
export function inboundOther(m: Meta, o: { id: string; from: string; type: string; at: number }) {
  return envelope(m, { contacts: [{ profile: { name: "Kontak Sintetis" }, wa_id: o.from }],
    messages: [{ from: o.from, id: o.id, timestamp: String(o.at), type: o.type, ...INBOUND_OTHER[o.type] }] });
}
export function inboundListReply(m: Meta, o: { id: string; from: string; title: string; at: number }) {
  return envelope(m, { contacts: [{ profile: { name: "Kontak Sintetis" }, wa_id: o.from }],
    messages: [{ from: o.from, id: o.id, timestamp: String(o.at), type: "interactive", interactive: { type: "list_reply", list_reply: { id: "row-1", title: o.title } } }] });
}
export function echoOther(m: Meta, o: { id: string; to: string; type: string; content: Record<string, unknown>; at: number }) {
  return envelope(m, { message_echoes: [{ from: m.displayPhone ?? "6281100000000", to: o.to, id: o.id, timestamp: String(o.at), type: o.type, ...o.content }] });
}
// Meta batches several messages into one delivery.
export function batch(...deliveries: { entry: unknown[] }[]) {
  return { object: "whatsapp_business_account", entry: deliveries.flatMap((d) => d.entry) };
}
// The person turned promotions off or on in WhatsApp itself (field `user_preferences`, Meta's reference page read on 24 December 2026). `from`
// is left out when Meta sends only the business-scoped user id (a person with a username).
export function preferenceEvent(m: Meta, o: { from?: string; value: string; at: number; category?: string }) {
  const d = envelope(m, { contacts: [{ profile: { name: "Kontak Sintetis" }, ...(o.from ? { wa_id: o.from } : {}), user_id: "ID.13491208655302741918" }],
    user_preferences: [{ ...(o.from ? { wa_id: o.from } : {}), user_id: "ID.13491208655302741918", detail: `User requested to ${o.value} marketing messages`,
      category: o.category ?? "marketing_messages", value: o.value, timestamp: o.at }] });
  d.entry[0].changes[0].field = "user_preferences";
  return d;
}
