/**
 * The crisis helplines the site names, written once.
 *
 * Numbers are as each organisation publishes them. Vandrevala's was checked on
 * its own site on 21 December 2026 (vandrevalafoundation.com/free-counseling),
 * and iCall's on icallhelpline.org.
 */
export const ICALL = { name: "iCall", number: "9152987821", note: "" };

export const VANDREVALA = {
  name: "Vandrevala Foundation",
  number: "+91 9999 666 555",
  note: "24/7",
};

/*
  A number the organisation no longer publishes. Posts, pages and dashboard text
  written before the change are stored with it, and someone in crisis must not
  be shown it because a post was not re-edited. Group 1 is a tel: prefix, where
  the replacement cannot contain spaces.
*/
const RETIRED_VANDREVALA = /(tel:)?1860[- \u00a0]?2662[- \u00a0]?345/g;

/** Text on its way to a reader, with any retired helpline number replaced. */
export function withCurrentHelplines(text: string): string {
  return text.replace(RETIRED_VANDREVALA, (_whole, tel?: string) =>
    tel ? tel + VANDREVALA.number.replace(/ /g, "") : VANDREVALA.number
  );
}
