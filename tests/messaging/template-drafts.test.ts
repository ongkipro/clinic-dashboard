import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TEMPLATE_DRAFTS, templateTitle, withBookingOrigin } from "../../src/modules/messaging/template-drafts";

describe("aftercare template draft (N3)", () => {
  it("includes perawatan_anda as a utility template with the three outbound_params placeholders and no em dash", () => {
    const draft = TEMPLATE_DRAFTS.find((t) => t.name === "perawatan_anda");
    expect(draft).toBeDefined();
    expect(draft!.category).toBe("utility");
    expect(draft!.body.match(/\{\{\d\}\}/g)).toEqual(["{{1}}", "{{2}}", "{{3}}"]);
    expect(draft!.body).toContain("https://<BOOKING_HOST>{{3}}");
    expect(draft!.body).not.toMatch(/\u2014|\bpesanan\b/i);
    expect(readFileSync("deploy/whatsapp.md", "utf8")).toContain(draft!.body); // one text: what the guide tells the owner to submit
    expect(templateTitle("perawatan_anda")).toBe(draft!.label);
  });

  it("fills the configured booking host automatically so clinics never type it by hand", () => {
    const draft = TEMPLATE_DRAFTS.find((t) => t.name === "perawatan_anda")!;
    expect(withBookingOrigin(draft, "https://booking.klinikmu.id").body).toContain("https://booking.klinikmu.id{{3}}");
    expect(withBookingOrigin(draft, "https://booking.klinikmu.id").body).not.toContain("<BOOKING_HOST>");
    expect(withBookingOrigin(draft, null).body).toBe(draft.body);
  });
});
