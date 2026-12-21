/**
 * The consent asked for on the intake form, shared by the form and the server.
 * No server imports: the form bundles it.
 */

/** Used when the dashboard's wording is blank. Consent is never asked blank. */
export const DEFAULT_CONSENT =
  "I agree to Samvriti.Space collecting and using what I share here, including what I say about my mental health, to reply to me and arrange sessions.";

export const CONSENT_MAX = 600;

/** The standalone page that, once published, is linked as the privacy notice. */
export const PRIVACY_SLUG = "privacy";

export function consentWording(intakeForm?: { consent?: string }): string {
  return intakeForm?.consent?.trim() || DEFAULT_CONSENT;
}
