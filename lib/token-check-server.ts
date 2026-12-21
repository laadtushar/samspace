/** The placeholder check for one post or page, against the stored rates. */

import { getContent } from "@/lib/content";
import { log, errorFields } from "@/lib/log";
import { unfilledMessage, unfilledRateTokens } from "@/lib/token-check";

/**
 * The reason not to publish, or null. If the rates cannot be read there is
 * nothing to check against, and the save goes ahead.
 */
export async function publishedCopyError(
  kind: "post" | "page",
  copy: { title: string }
): Promise<string | null> {
  let rates: readonly string[];
  try {
    rates = (await getContent()).slidingScale;
  } catch (error) {
    log.warn("admin.token_check_skipped", errorFields(error));
    return null;
  }
  const found = unfilledRateTokens(copy, rates).map(({ token }) => ({
    where: `this ${kind}, "${copy.title}"`,
    token,
  }));
  return found.length > 0 ? unfilledMessage(found) : null;
}
