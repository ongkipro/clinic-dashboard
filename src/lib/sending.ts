// Which outside channels really send today. The senders exist (runOutboundDispatch, runSatusehatSync, runDigest), but the worker calls only the
// first, and only while whatsappSending() is true, which it is not: every sender has the mock adapter only, and a mock would mark a message
// sent that nobody received. So queued work waits, and the screens read these answers to say so plainly.
// Whoever gives a sender its real port flips its flag in the same change: tests/platform/sending.test.ts fails when a flag and the callers
// under src disagree. Server only (whatsappConfig reads the environment); a client form gets the answer as a prop.
import { whatsappConfig } from "../modules/messaging/cloud/config";

export const SENDER_WIRED: Readonly<Record<"whatsapp" | "inbox" | "satusehat" | "digest", boolean>> = { whatsapp: false, inbox: false, satusehat: false, digest: false };

// Queued messages (bills, reminders, automations, campaigns): the wired sender and the owner's WHATSAPP_* configuration.
export const whatsappSending = () => SENDER_WIRED.whatsapp && whatsappConfig() !== null;
// Replies from Pesan go out at once through the inbox port, not the queue, and that port is the mock until inbox.ts gets the real one.
export const inboxSending = () => SENDER_WIRED.inbox && whatsappConfig() !== null;
export const satusehatSending = () => SENDER_WIRED.satusehat;
export const digestSending = () => SENDER_WIRED.digest;
