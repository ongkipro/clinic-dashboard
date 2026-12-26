// Download of one photo or PDF of a supplier invoice (0234). The database decides who may read it and writes the audit row (purchasing_paper).
import { purchasingFile } from "../../../files";

export const GET = async (_req: Request, ctx: RouteContext<"/pembelian/utang/berkas/[id]">) => purchasingFile("invoice", (await ctx.params).id);
