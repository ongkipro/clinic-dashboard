// Download of one written delegation (0234). The database decides who may read it and writes the audit row (purchasing_paper).
import { purchasingFile } from "../../../files";

export const GET = async (_req: Request, ctx: RouteContext<"/pembelian/aturan-obat/berkas/[id]">) => purchasingFile("delegation", (await ctx.params).id);
