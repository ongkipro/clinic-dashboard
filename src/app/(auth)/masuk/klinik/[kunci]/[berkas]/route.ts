// Logo, icons and home screen manifest of the clinic behind one key (0647). Before the sign-in, so no session: the key is the right to see them, and only the pictures of the look in
// force. Unknown key, other file and other clinic are one 404. The proxy marks every answer under this address as a file somebody sent (SANDBOXED_APP_PREFIXES).
import { MANIFEST_ICONS } from "../../../../../../lib/icons";
import { logFailure } from "../../../../../../lib/log";
import { appPool } from "../../../../../../modules/org/context/store";
import { lookBase } from "../../../../../../modules/org/sign-in-look/device";
import { lookByKey, pictureByKey } from "../../../../../../modules/org/sign-in-look/look";

const none = (status = 404) => new Response(null, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export async function GET(_req: Request, { params }: { params: Promise<{ kunci: string; berkas: string }> }): Promise<Response> {
  const { kunci, berkas } = await params;
  try {
    const db = await appPool();
    if (berkas === "manifest.webmanifest") {
      const look = await lookByKey(db, kunci);
      if (!look) return none();
      const own = (file: string, side: number) => ({ src: `${lookBase(kunci)}/${file}`, sizes: `${side}x${side}`, type: "image/png" });
      return Response.json(
        { id: "/", name: look.name, short_name: look.name, lang: "id", start_url: "/", scope: "/", display: "standalone", background_color: "#FFFFFF", theme_color: "#FFFFFF",
          icons: look.icon && look.icon192 ? [own(look.icon192, 192), own(look.icon, 512)] : MANIFEST_ICONS },
        { headers: { "content-type": "application/manifest+json", "cache-control": "no-store", "x-content-type-options": "nosniff" } },
      );
    }
    const m = await pictureByKey(db, kunci, berkas);
    if (!m) return none();
    return new Response(new Uint8Array(m.bytes), {
      headers: { "content-type": m.contentType, "content-length": String(m.bytes.length), "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch (e) {
    logFailure("sign_in_picture_failed", e);
    return none(500);
  }
}
