import type { NextRequest } from "next/server";
import { appPool } from "../../../../../../modules/org/context/store";
import { handleScorePost } from "./handler";

export async function POST(request: NextRequest) {
  return handleScorePost(request, await appPool());
}
