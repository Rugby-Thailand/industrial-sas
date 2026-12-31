import type { MutationCtx } from "../_generated/server";

/**
 * Where a call comes from. Both are `null` when no request from outside
 * started it, or when this backend cannot say.
 */
export async function requestCaller(
  ctx: Pick<MutationCtx, "meta">,
): Promise<{ readonly ip: string | null; readonly userAgent: string | null }> {
  try {
    const { ip, userAgent } = await ctx.meta.getRequestMetadata();
    return { ip, userAgent };
  } catch {
    return { ip: null, userAgent: null };
  }
}
