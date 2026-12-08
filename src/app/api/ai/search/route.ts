import { fetchAction } from "convex/nextjs";

import { createAiSearchHandler } from "@/lib/ai/app";
import { authenticateAiRequest } from "@/lib/ai/authenticate";
import { hrRefs } from "@/lib/convex/hrApi";

export const runtime = "nodejs";

export const POST = createAiSearchHandler({
  authenticate: authenticateAiRequest,
  interpret: (args, token) =>
    fetchAction(hrRefs.interpretSearch, args, { token }),
});
