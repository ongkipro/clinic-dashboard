// The Meta messaging port for the Pesan inbox (PR-28, TD-25; T-090, DEC-102). Two adapters: the mock (mock.ts) and the Cloud API
// (../cloud/cloud.ts), which is used only once WHATSAPP_* is complete (DEC-082: no live Meta call in tests or local runs). The app calls it, then records the result through the inbox definers; the port never reaches SQL.
export type TemplateCategory = "utility" | "marketing" | "authentication";

export type SendInput =
  | { kind: "text"; metaWabaId: string; phoneNumberId: string; to: string; body: string; accessToken: string }
  | { kind: "template"; metaWabaId: string; phoneNumberId: string; to: string; templateName: string; language: string; params: string[]; accessToken: string;
      /** An authentication template's copy-code button: params[0] (the code) is sent again as the button parameter (Meta requires both). */
      otpButton?: boolean };

/** The message with a code (template of category authentication): the code in the body and again in the copy-code button. The only way to build one. */
export const codeMessage = (i: { metaWabaId: string; phoneNumberId: string; to: string; templateName: string; language: string; code: string; accessToken: string }): SendInput => ({
  kind: "template",
  metaWabaId: i.metaWabaId,
  phoneNumberId: i.phoneNumberId,
  to: i.to,
  templateName: i.templateName,
  language: i.language,
  params: [i.code],
  otpButton: true,
  accessToken: i.accessToken,
});

export type RemoteTemplate = { name: string; language: string; category: TemplateCategory; status: "pending" | "approved" | "rejected"; body: string; paramCount: number };

// What a failed send means for the message: `refused` (Meta, or a check before the call, said no: final), `not_sent` (it surely never left, or Meta
// asked to wait: it may be tried again) or `unknown` (no readable answer: it may have been sent, so it is never sent again). An adapter's error
// carries it as `outcome`; an error without one counts as refused.
export type SendFailure = "refused" | "not_sent" | "unknown";
export const sendFailureOf = (e: unknown): SendFailure => {
  const o = (e as { outcome?: unknown } | null)?.outcome;
  return o === "not_sent" || o === "unknown" ? o : "refused";
};

// Why a photo could not be fetched: `expired` (Meta no longer has it: 7 days for a photo a patient sent), `too_large`, or `unavailable` (no readable
// answer: it may be asked again).
export class MediaFetchError extends Error {
  override name = "MediaFetchError";
  constructor(readonly why: "expired" | "too_large" | "unavailable") {
    super(`whatsapp media ${why}`);
  }
}

export interface InboxPort {
  // The bytes behind Meta's media id, at most `maxBytes`; else MediaFetchError. Asking twice is harmless.
  fetchMedia(i: { mediaId: string; phoneNumberId: string; accessToken: string; maxBytes: number }): Promise<Buffer>;
  sendMessage(i: SendInput): Promise<{ providerMessageId: string }>;
  fetchTemplates(i: { metaWabaId: string; accessToken: string }): Promise<RemoteTemplate[]>;
}
