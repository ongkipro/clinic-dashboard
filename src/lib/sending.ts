// Which outside channels really send. WhatsApp is wired: the worker's queue and Pesan pass the Cloud API port, and both send once the owner has set
// all WHATSAPP_* (deploy/whatsapp.md); without them queued work waits. SATUSEHAT and the digest have a sender but no caller. The screens read these
// answers to say so plainly.
// Whoever gives a sender its real port flips its flag in the same change: tests/platform/sending.test.ts fails when a flag and the callers
// under src disagree. Server only (whatsappConfig reads the environment); a client form gets the answer as a prop.
import { whatsappConfig } from "../modules/messaging/cloud/config";

export const SENDER_WIRED: Readonly<Record<"whatsapp" | "inbox" | "satusehat" | "digest", boolean>> = { whatsapp: true, inbox: true, satusehat: false, digest: false };

// Queued messages (bills, reminders, automations, campaigns): the wired sender and the owner's WHATSAPP_* configuration.
export const whatsappSending = () => SENDER_WIRED.whatsapp && whatsappConfig() !== null;
// Replies from Pesan go out at once through the inbox port, not the queue; without the configuration that port is the mock.
export const inboxSending = () => SENDER_WIRED.inbox && whatsappConfig() !== null;
export const satusehatSending = () => SENDER_WIRED.satusehat;
export const digestSending = () => SENDER_WIRED.digest;
