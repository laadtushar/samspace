/**
 * Refusing copy that would reach a visitor with a placeholder still in it.
 *
 * A price placeholder with nothing behind it is deliberately left as written
 * (see lib/tokens.ts), so a mistake is visible rather than a gap. Visible to
 * whom is the problem: removing the Student rate left {{rate.student}} in a FAQ
 * answer on the live home page. These checks run where copy is saved, so the
 * person saving sees it instead of the visitor.
 */

import { TOKEN_PATTERN, rateValues } from "@/lib/tokens";
import { walkStrings } from "@/lib/price-audit";
import { isStudentRate } from "@/lib/rates";

export interface Unfilled {
  /** Where in the value, e.g. `faq.items[0].answer`. */
  path: string;
  token: string;
}

/** `rate.` and the easy mistype `rates.`; other braces are not prices. */
const PRICE_NAME = /^rates?\./i;

/** Price placeholders in `value` that these rates cannot fill. */
export function unfilledRateTokens(
  value: unknown,
  rates: readonly string[]
): Unfilled[] {
  const values = rateValues(rates);
  const found: Unfilled[] = [];
  walkStrings(value, (path, text) => {
    for (const [token, name] of text.matchAll(TOKEN_PATTERN)) {
      if (PRICE_NAME.test(name) && values[name.toLowerCase()] === undefined) {
        found.push({ path, token });
      }
    }
  });
  return found;
}

/**
 * Those in site content, named the way the dashboard shows them.
 *
 * The student note is left out unless a rate is labelled Student, because that
 * is the only time it is shown.
 */
export function unfilledInContent(content: {
  slidingScale: readonly string[];
  studentNote?: string;
  faq?: { items?: { question: string }[] };
}): { where: string; token: string }[] {
  const shown = content.slidingScale.some(isStudentRate)
    ? content
    : { ...content, studentNote: "" };

  return unfilledRateTokens(shown, content.slidingScale).map(({ path, token }) => {
    const faq = /^faq\.items\[(\d+)\]/.exec(path);
    const question = faq && content.faq?.items?.[Number(faq[1])]?.question;
    const where = question
      ? `the FAQ "${question}"`
      : path
          .replace(/\[(\d+)\]/g, (_, i) => ` ${Number(i) + 1}`)
          .replace(/\./g, " → ");
    return { where, token };
  });
}

/** The message the dashboard shows when a save is refused. */
export function unfilledMessage(found: { where: string; token: string }[]): string {
  const tokens = [...new Set(found.map((f) => f.token))].join(", ");
  const places = [...new Set(found.map((f) => f.where))].join("; ");
  const student = found.some((f) => /rate\.student/i.test(f.token))
    ? " {{rate.student}} only works while a rate is labelled Student."
    : "";
  return (
    `Not saved: visitors would see ${tokens} as written, because the rates give it no value.` +
    `${student} Change the wording or the rates in: ${places}.`
  );
}
