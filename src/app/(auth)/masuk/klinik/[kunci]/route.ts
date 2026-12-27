// The clinic's own sign-in link (DEC-368): this browser remembers the key and goes on to the sign-in page. Nothing is looked up here, so a wrong key gets the very same answer as
// a right one; what it stands for is read when the page is drawn.
import { LINK_KEY } from "../../../../../modules/org/sign-in-look/look";
import { rememberLook } from "../../../../../modules/org/sign-in-look/device";

export async function GET(_req: Request, { params }: { params: Promise<{ kunci: string }> }): Promise<Response> {
  const { kunci } = await params;
  if (LINK_KEY.test(kunci)) await rememberLook(kunci);
  return new Response(null, { status: 303, headers: { location: "/masuk", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
