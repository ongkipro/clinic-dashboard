import type { NextRequest } from "next/server";
import { appPool } from "../../../../../../modules/org/context/store";
import { handleCheckPost } from "./handler";

export async function POST(request: NextRequest) {
  return handleCheckPost(request, await appPool());
}
