// Download of a photo or PDF of a transfer (0247). The database decides who may read it and writes the audit row (transfer_file).
import { stockFile } from "../../../files";

export const GET = async (_req: Request, ctx: RouteContext<"/pembelian/transfer/berkas/[id]">) => stockFile("transfer", (await ctx.params).id);
