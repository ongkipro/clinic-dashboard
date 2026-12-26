// Download of the file a held batch was released with (0247, STOCK-14). The database decides who may read it and writes the audit row (transfer_file).
import { stockFile } from "../../../../pembelian/files";

export const GET = async (_req: Request, ctx: RouteContext<"/stok/item/berkas/[id]">) => stockFile("release", (await ctx.params).id);
