// The public API of a clinic for its own website, on the fixed booking host only (src/lib/hosts.ts). Everything is in modules/public-api/handler.ts;
// the contract is src/modules/public-api/openapi.json.
import { appPool } from "../../../../../../modules/org/context/store";
import { handlePublicApi } from "../../../../../../modules/public-api/handler";

type Ctx = { params: Promise<{ path?: string[] }> };
const answer = async (request: Request, { params }: Ctx) => handlePublicApi(request, (await params).path ?? [], await appPool().catch(() => null));

export const GET = answer;
export const POST = answer;
export const OPTIONS = answer;
// Not in the contract: answered with its error form instead of an empty 405.
export const PUT = answer;
export const PATCH = answer;
export const DELETE = answer;
