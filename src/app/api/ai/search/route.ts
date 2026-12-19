import { fetchAction } from "convex/nextjs";

import { createAiSearchHandler } from "@/lib/ai/app";
import { authenticateAiRequest } from "@/lib/ai/authenticate";
import { searchRefs } from "@/lib/convex/searchApi";

export const runtime = "nodejs";

export const POST = createAiSearchHandler({
  authenticate: authenticateAiRequest,
  interpret: (args, token) =>
    fetchAction(searchRefs.interpretAi, args, { token }),
});
