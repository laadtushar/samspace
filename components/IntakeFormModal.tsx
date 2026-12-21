"use client";

import { useState, useEffect, useMemo, useId } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Loader2,
  Check,
  Heart,
  ChevronRight,
  ChevronLeft,
  CalendarDays,
  Lock,
} from "lucide-react";
import {
  providerFor,
  embedUrlFor,
  isBookingConfirmation,
} from "@/lib/scheduling";
import ConvertedText from "./ConvertedText";
import { usePricing } from "@/lib/use-pricing";
import { swapsFor, applySwaps } from "@/lib/price-swap";
import { isStudentRate, DEFAULT_SLIDING_SCALE } from "@/lib/rates";
import { REFERRAL_SOURCES, REFERRAL_DETAIL_MAX } from "@/lib/referral";
import { setPrivateSurface, track } from "@/lib/analytics";
import { consentWording } from "@/lib/consent";
import { usePrivacyHref } from "./PrivacyLink";

interface IntakeData {
  name: string;
  email: string;
  gender: string;
  age: string;
  whatsapp: string;
  education: string;
  preferredLanguage: string;
  heardFrom: string;
  heardFromDetail: string;
  concerns: string;
  slidingScale: string;
  studentConfirmed: boolean;
  consent: boolean;
  scheduling: string;
}

const genderOptions = ["Female", "Male", "Non-binary", "Prefer not to say"];
const languageOptions = ["English", "Hindi", "Both (English + Hindi)"];

const initialData: IntakeData = {
  name: "",
  email: "",
  gender: "",
  age: "",
  whatsapp: "",
  education: "",
  preferredLanguage: "",
  heardFrom: "",
  heardFromDetail: "",
  concerns: "",
  slidingScale: "",
  studentConfirmed: false,
  consent: false,
  scheduling: "",
};

/**
 * Mirrors the server's schema in lib/validation.ts. The server remains the
 * authority — this exists so a correctable mistake is caught while the field is
 * still in front of the person, instead of after a round trip that used to say
 * only "Failed to submit".
 */
const fieldRules: Record<string, (value: string) => string | null> = {
  name: (v) =>
    !v.trim()
      ? "Please enter your name"
      : v.trim().length > 120
        ? "That name is too long"
        : null,
  age: (v) => {
    if (!v.trim()) return "Please enter your age";
    if (!/^\d{1,3}$/.test(v.trim())) return "Age should be a number, e.g. 24";
    const n = Number(v);
    if (n < 13 || n > 120) return "Please enter an age between 13 and 120";
    return null;
  },
  email: (v) =>
    !v.trim()
      ? "Please enter your email"
      : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
        ? "That doesn't look like an email address"
        : null,
  whatsapp: (v) =>
    !v.trim()
      ? "Please enter your WhatsApp number"
      : !/^[\d+\-\s()]{7,20}$/.test(v.trim())
        ? "Please enter a valid phone number"
        : null,
};

const defaultStudentNote =
  "The student rate is kept low on purpose — so someone still studying, without their own income, never has to choose between therapy and affording the month. It works because the people who can pay a little more do. If you're earning, picking a higher rate quietly keeps this slot open for someone who genuinely can't. No proof is asked for. It runs on trust.";

// An option counts as concessional when its bracketed label mentions students,
// e.g. "₹500 (Student)" — that's the only rate the honesty note applies to.
const isStudentOption = isStudentRate;

export default function IntakeFormModal({
  isOpen,
  onClose,
  slidingScale: rawSlidingScale = [...DEFAULT_SLIDING_SCALE],
  // Named for Calendly for storage-compatibility; any supported provider works.
  calendlyUrl = "",
  studentNote = defaultStudentNote,
  intakeForm,
  localCurrency = false,
}: {
  isOpen: boolean;
  onClose: () => void;
  slidingScale?: string[];
  calendlyUrl?: string;
  studentNote?: string;
  /**
   * The rollout switch, decided on the server.
   *
   * Display only. The rate submitted is always the rupee string that was
   * chosen: a converted figure is an estimate of an invoice that arrives in
   * rupees, and nothing may re-derive what is owed from what was shown.
   */
  localCurrency?: boolean;
  intakeForm?: {
    heading: string;
    intro: string;
    assurances: string[];
    footnote: string;
    consent?: string;
  };
}) {
  /*
    The opening screen's copy comes from content. Optional, because a caller
    rendering this modal without it should still get a usable form rather than
    a blank panel — and because a content document written before the field
    existed has no value for it.
  */
  const copy = {
    heading: intakeForm?.heading || "Therapy Intake Form",
    intro: intakeForm?.intro || "",
    assurances: intakeForm?.assurances ?? [],
    footnote: intakeForm?.footnote || "",
    consent: consentWording(intakeForm),
  };
  const privacyHref = usePrivacyHref();
  // Default params only apply to `undefined`; an empty array (e.g. admin cleared
  // all options) would otherwise leave no price buttons and block submission.
  const slidingScale =
    rawSlidingScale.length > 0 ? rawSlidingScale : [...DEFAULT_SLIDING_SCALE];
  // Shared with every ConvertedText on the page; one request, not five.
  const pricing = usePricing(localCurrency);
  /*
    The same substitution ConvertedText performs, as a plain string.

    Three figures on this screen are not rendered as their own element and so
    could not go through that component: the note under the slider, the button
    that steps off the student rate, and the slider's aria-valuetext. All three
    stayed in rupees while the figure directly above them converted — the last
    of them meaning a screen reader announced a rupee amount while the screen
    showed dirhams.
  */
  const priceSwaps = useMemo(() => swapsFor(pricing), [pricing]);
  const inLocalMoney = (text: string) => applySwaps(text, priceSwaps);
  const [step, setStep] = useState(0);
  const [data, setData] = useState<IntakeData>(initialData);
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  // The form is saved and the booking page is on screen. Only ever true when a
  // booking link is configured; without one the form just confirms and closes.
  const [submitted, setSubmitted] = useState(false);
  const [booked, setBooked] = useState(false);
  const [error, setError] = useState("");
  const [direction, setDirection] = useState(1);
  const [embedSrc, setEmbedSrc] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Only a link to a provider we recognise switches the scheduling step on — a
  // blank or malformed value in the admin panel leaves the flow as it was.
  const provider = useMemo(() => providerFor(calendlyUrl), [calendlyUrl]);
  const schedulingEnabled = provider !== null;

  // ─── Step definitions ─────────────────────────────
  // Booking is deliberately not a step. It used to sit second, before the
  // questions, so anyone could take a slot and close the form, leaving a
  // booking with nothing to prepare from. The booking page now opens only after
  // the form has been saved, on the screen that follows "Submit".
  const steps = useMemo(
    () => [
      { id: "intro", title: "Welcome" },
      { id: "personal", title: "About You" },
      { id: "contact", title: "Contact" },
      { id: "concerns", title: "Your Concerns" },
      { id: "preferences", title: "Preferences" },
    ],
    []
  );
  const currentStep = steps[Math.min(step, steps.length - 1)].id;
  const isLastStep = step === steps.length - 1;

  // Split an option like "₹500 (Student)" into its amount and optional label
  const parseOption = (option: string) => {
    const match = option.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
    return match
      ? { amount: match[1], label: match[2] }
      : { amount: option, label: null as string | null };
  };

  // Cheapest non-student rate — offered as the one-tap alternative to someone
  // who realises the student rate isn't theirs to take.
  const nextRateUp = slidingScale.find((p) => !isStudentOption(p));

  // The concessional stop, if the configured scale has one.
  const studentRate = slidingScale.find(isStudentOption);

  const needsStudentConfirm =
    !!data.slidingScale && isStudentOption(data.slidingScale);

  // The slider always sits somewhere, so the form opens on the lowest paid rate
  // rather than pre-selecting the concessional one for someone.
  const defaultRate = nextRateUp ?? slidingScale[0];
  const rateIndex = Math.max(
    0,
    slidingScale.indexOf(data.slidingScale || defaultRate)
  );
  const selectedRate = parseOption(slidingScale[rateIndex]);

  // Calendly needs to be told the parent domain before it will frame at all, so
  // the embed URL can only be built in the browser.
  useEffect(() => {
    if (!schedulingEnabled) return;
    setEmbedSrc(embedUrlFor(calendlyUrl, window.location.hostname));
  }, [calendlyUrl, schedulingEnabled]);

  // Both providers announce a completed booking to the parent frame, so the
  // screen can say so rather than asking the person to self-report. Display
  // only: the form is already saved by the time the booking page is shown.
  useEffect(() => {
    if (!schedulingEnabled) return;
    const onMessage = (e: MessageEvent) => {
      if (!isBookingConfirmation(calendlyUrl, e.origin, e.data)) return;
      setBooked(true);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [calendlyUrl, schedulingEnabled]);

  // The slider always displays a rate, so the displayed default is committed
  // when the step is reached — otherwise submitting would complain that nothing
  // was chosen while a value is plainly visible.
  useEffect(() => {
    if (currentStep === "preferences" && !data.slidingScale && defaultRate) {
      setData((d) => ({ ...d, slidingScale: defaultRate }));
    }
  }, [currentStep, data.slidingScale, defaultRate]);

  /*
    Analytics: while the form is open no clicks are captured (its answer
    buttons are personal); progress is recorded as step names only.
  */
  useEffect(() => {
    setPrivateSurface(isOpen);
    if (isOpen) track("intake_opened");
    return () => setPrivateSurface(false);
  }, [isOpen]);
  useEffect(() => {
    if (isOpen) track("intake_step", { step: currentStep });
  }, [isOpen, currentStep]);

  // Lock body scroll when open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => { document.body.style.overflow = ""; };
  }, [isOpen]);

  const update = (field: keyof IntakeData, value: string | boolean) => {
    setData((d) => ({ ...d, [field]: value }));
    setError("");
    setFieldErrors((e) => (e[field] ? { ...e, [field]: "" } : e));
  };

  /** Runs the rules for one step; returns true when it may be left. */
  const validateFields = (fields: (keyof IntakeData)[]) => {
    const found: Record<string, string> = {};
    for (const field of fields) {
      const rule = fieldRules[field];
      const message = rule?.(String(data[field] ?? ""));
      if (message) found[field] = message;
    }
    setFieldErrors(found);
    return Object.keys(found).length === 0;
  };

  // Switching away from a student rate clears the confirmation, so the tick can
  // never travel with a rate it wasn't given for.
  const selectRate = (price: string) => {
    setData((d) => ({
      ...d,
      slidingScale: price,
      studentConfirmed: isStudentOption(price) ? d.studentConfirmed : false,
    }));
    setError("");
  };

  const next = () => {
    // Validate current step
    if (currentStep === "personal") {
      const ok = validateFields(["name", "age"]);
      if (!data.gender) {
        setError("Please choose an option for gender");
        return;
      }
      if (!ok) return;
    } else if (currentStep === "contact") {
      if (!validateFields(["email", "whatsapp"])) return;
    } else if (currentStep === "concerns") {
      if (!data.concerns) {
        setError("Please describe your concerns");
        return;
      }
    }
    setDirection(1);
    setStep((s) => Math.min(s + 1, steps.length - 1));
    setError("");
  };

  const prev = () => {
    setDirection(-1);
    setStep((s) => Math.max(s - 1, 0));
    setError("");
  };

  const handleSubmit = async () => {
    if (!data.slidingScale) {
      setError("Please select a preference");
      return;
    }
    if (needsStudentConfirm && !data.studentConfirmed) {
      setError("Please confirm you're currently a student, or pick another rate");
      return;
    }
    if (!data.consent) {
      setError("Please tick the consent box to send the form");
      return;
    }
    setIsLoading(true);
    setError("");
    try {
      const res = await fetch("/api/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        /*
          The rate submitted is the rupee string that was chosen, untouched.
          displayCurrency only records which money was on screen while it was
          chosen, so a submission can be read back later without inferring the
          currency from a date.
        */
        body: JSON.stringify({
          ...data,
          consentText: copy.consent,
          ...(pricing && !pricing.native
            ? { displayCurrency: pricing.currency }
            : {}),
        }),
      });
      if (!res.ok) {
        // The server explains precisely what it rejected — a rate limit, a
        // field that failed validation. Swallowing that leaves someone
        // retrying a form that will never go through.
        const body = await res.json().catch(() => null);
        const message =
          typeof body?.error === "string"
            ? body.error
            : "Something went wrong. Please try again, or email me directly.";
        // The reference ties this attempt to a specific line in the server log,
        // so a report of "it failed" can be traced to the check that refused it.
        throw new Error(
          body?.ref ? `${message} (ref ${body.ref})` : message
        );
      }
      setIsSuccess(true);
      track("intake_submitted");
      if (schedulingEnabled) {
        // Saved. Only now is the booking page shown, so a slot can never be
        // taken without the details that go with it. No auto-close here: the
        // person is choosing a time.
        setSubmitted(true);
        return;
      }
      setTimeout(() => {
        setIsSuccess(false);
        setData(initialData);
        setStep(0);
        onClose();
      }, 3000);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Something went wrong. Please try again, or email me directly."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    if (!isLoading) {
      setStep(0);
      setError("");
      setFieldErrors({});
      setData(initialData);
      setIsSuccess(false);
      setSubmitted(false);
      setBooked(false);
      onClose();
    }
  };

  /*
    A stray tap outside the dialog, or Escape, must not end the booking screen.
    The form is already saved there, and closing resets the modal to an empty
    form: the only way back to a slot would be to fill it in and submit again,
    leaving a duplicate intake. The Close and X buttons stay as the deliberate
    way out.
  */
  const handleOutsideClose = () => {
    if (submitted && !booked) return;
    handleClose();
  };

  // Escape closes the dialog, matching the click-outside affordance. Rebound
  // every render so it always sees the current `handleOutsideClose`, which
  // refuses to close mid-submit and while a time is being chosen.
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleOutsideClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const slideVariants = {
    enter: (dir: number) => ({ x: dir > 0 ? 300 : -300, opacity: 0 }),
    center: { x: 0, opacity: 1 },
    exit: (dir: number) => ({ x: dir > 0 ? -300 : 300, opacity: 0 }),
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-forest/70 backdrop-blur-md"
          onClick={handleOutsideClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 30 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 30 }}
            transition={{ type: "spring", stiffness: 200, damping: 25 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="intake-title"
            className={`relative w-full max-h-[90vh] overflow-y-auto bg-cream rounded-3xl shadow-2xl shadow-forest/40 transition-[max-width] duration-300 ${
              submitted ? "max-w-2xl" : "max-w-lg"
            }`}
          >
            {/* Names the dialog for screen readers on every step — the visible
                headings change as the flow advances. */}
            <h2 id="intake-title" className="sr-only">
              Therapy intake form
            </h2>

            {/* Close button */}
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close form"
              className="absolute top-4 right-4 z-10 w-8 h-8 rounded-full bg-forest/10 flex items-center justify-center hover:bg-forest/20 transition-colors"
            >
              <X className="w-4 h-4 text-forest" />
            </button>

            {/* Progress bar */}
            <div className="absolute top-0 left-0 right-0 h-1 bg-sage/20 rounded-t-3xl overflow-hidden">
              <motion.div
                className="h-full bg-clay"
                animate={{
                  width: `${submitted ? 100 : ((step + 1) / steps.length) * 100}%`,
                }}
                transition={{ duration: 0.4, ease: "easeOut" as const }}
              />
            </div>

            <div className="p-8 pt-10">
              {submitted ? (
                /*
                  Shown only once the form is saved. The booking page is mounted
                  here and nowhere before it, so there is no way to reach a slot
                  from inside the form without having sent the details first.
                */
                <div aria-live="polite">
                  <div className="w-12 h-12 bg-forest rounded-full flex items-center justify-center mx-auto mb-4">
                    <Check className="w-6 h-6 text-cream" />
                  </div>
                  <h3 className="font-serif text-xl font-semibold text-forest text-center mb-2">
                    Your form is in
                  </h3>
                  <p className="font-sans text-xs text-forest/50 text-center mb-5">
                    Thank you. I&apos;ll read it before we meet. Pick a time that
                    suits you below, or close this and I&apos;ll reach out to
                    find one.
                  </p>

                  {booked ? (
                    <div className="bg-forest/5 rounded-2xl p-8 text-center">
                      <div className="w-12 h-12 bg-forest rounded-full flex items-center justify-center mx-auto mb-4">
                        <CalendarDays className="w-6 h-6 text-cream" />
                      </div>
                      <p className="font-serif text-lg font-semibold text-forest mb-1">
                        Slot booked
                      </p>
                      <p className="font-sans text-xs text-forest/50">
                        You&apos;ll get a calendar invite by email.
                      </p>
                    </div>
                  ) : embedSrc ? (
                    <div className="rounded-2xl overflow-hidden border-2 border-sage/20 bg-white">
                      <iframe
                        src={embedSrc}
                        title="Schedule a session"
                        className="w-full h-[420px] border-0"
                      />
                    </div>
                  ) : (
                    <div className="bg-forest/5 rounded-2xl p-8 text-center">
                      <CalendarDays className="w-8 h-8 text-forest/40 mx-auto mb-3" />
                      <p className="font-sans text-xs text-forest/50">
                        Scheduling is unavailable right now. Your form is saved,
                        and I&apos;ll reach out to fix a time.
                      </p>
                    </div>
                  )}

                  <div className="flex justify-center mt-6">
                    <button
                      type="button"
                      onClick={handleClose}
                      className="font-sans text-sm font-medium bg-forest text-cream px-6 py-3 rounded-full hover:bg-forest-deep transition-colors shadow-md"
                    >
                      {booked ? "Done" : "Close — I'll pick a time later"}
                    </button>
                  </div>
                </div>
              ) : (
              <>
              {/* Step indicator */}
              <div className="flex items-center gap-2 mb-6">
                {steps.map((s, i) => (
                  <div
                    key={s.id}
                    className={`h-1.5 rounded-full flex-1 transition-colors duration-300 ${
                      i <= step ? "bg-clay" : "bg-sage/20"
                    }`}
                  />
                ))}
              </div>

              {/* Animated step content */}
              <div className="overflow-hidden min-h-[340px]">
                <AnimatePresence mode="wait" custom={direction}>
                  <motion.div
                    key={step}
                    custom={direction}
                    variants={slideVariants}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    transition={{ duration: 0.3, ease: "easeInOut" as const }}
                  >
                    {/* Intro */}
                    {currentStep === "intro" && (
                      <div>
                        <motion.div
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          transition={{ delay: 0.2, type: "spring" }}
                          className="w-16 h-16 bg-forest rounded-2xl flex items-center justify-center mb-6 mx-auto"
                        >
                          <Heart className="w-8 h-8 text-cream" />
                        </motion.div>
                        <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-forest text-center mb-4">
                          {copy.heading}
                        </h2>
                        {copy.intro && (
                          <p className="font-sans text-sm text-forest/60 leading-relaxed text-center mb-4">
                            {copy.intro}
                          </p>
                        )}
                        {copy.assurances.length > 0 && (
                          <div className="bg-forest/5 rounded-xl p-4 mb-4">
                            <p className="font-sans text-xs text-forest/50 text-center leading-relaxed">
                              {copy.assurances.map((line, i) => (
                                <span key={line}>
                                  {i > 0 && <>&nbsp;·&nbsp;</>}
                                  {/* One of these lines quotes the scale. */}
                                  <ConvertedText text={line} enabled={localCurrency} />
                                </span>
                              ))}
                            </p>
                          </div>
                        )}
                        {copy.footnote && (
                          <p className="font-sans text-xs text-forest/40 text-center italic">
                            {copy.footnote}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Personal */}
                    {currentStep === "personal" && (
                      <div>
                        <h3 className="font-serif text-xl font-semibold text-forest mb-6">
                          Tell me about yourself
                        </h3>
                        <div className="space-y-4">
                          <FormInput
                            error={fieldErrors.name}
                            label="Full Name"
                            value={data.name}
                            onChange={(v) => update("name", v)}
                            autoComplete="name"
                            required
                          />
                          <div role="group" aria-labelledby="intake-gender-label">
                            <span
                              id="intake-gender-label"
                              className="font-sans text-xs font-medium text-forest/60 uppercase tracking-wider mb-2 block"
                            >
                              Gender <span className="text-clay">*</span>
                            </span>
                            <div className="grid grid-cols-2 gap-2">
                              {genderOptions.map((g) => (
                                <button
                                  key={g}
                                  type="button"
                                  aria-pressed={data.gender === g}
                                  onClick={() => update("gender", g)}
                                  className={`font-sans text-sm py-2.5 px-4 rounded-xl border-2 transition-all duration-200 ${
                                    data.gender === g
                                      ? "border-clay bg-clay/10 text-clay font-medium"
                                      : "border-sage/20 text-forest/60 hover:border-sage/40"
                                  }`}
                                >
                                  {g}
                                </button>
                              ))}
                            </div>
                          </div>
                          <FormInput
                            error={fieldErrors.age}
                            label="Age"
                            value={data.age}
                            onChange={(v) => update("age", v)}
                            type="number"
                            inputMode="numeric"
                            required
                          />
                        </div>
                      </div>
                    )}

                    {/* Contact */}
                    {currentStep === "contact" && (
                      <div>
                        <h3 className="font-serif text-xl font-semibold text-forest mb-6">
                          How can I reach you?
                        </h3>
                        <div className="space-y-4">
                          <FormInput
                            error={fieldErrors.email}
                            label="Email Address"
                            value={data.email}
                            onChange={(v) => update("email", v)}
                            type="email"
                            autoComplete="email"
                            inputMode="email"
                            required
                          />
                          <FormInput
                            error={fieldErrors.whatsapp}
                            label="WhatsApp Number"
                            value={data.whatsapp}
                            onChange={(v) => update("whatsapp", v)}
                            type="tel"
                            autoComplete="tel"
                            inputMode="tel"
                            required
                          />
                          <FormInput
                            label="Education & Occupation"
                            value={data.education}
                            onChange={(v) => update("education", v)}
                          />
                          <div role="group" aria-labelledby="intake-language-label">
                            <span
                              id="intake-language-label"
                              className="font-sans text-xs font-medium text-forest/60 uppercase tracking-wider mb-2 block"
                            >
                              Preferred Language
                            </span>
                            <div className="flex flex-wrap gap-2">
                              {languageOptions.map((l) => (
                                <button
                                  key={l}
                                  type="button"
                                  aria-pressed={data.preferredLanguage === l}
                                  onClick={() => update("preferredLanguage", l)}
                                  className={`font-sans text-sm py-2 px-4 rounded-xl border-2 transition-all duration-200 ${
                                    data.preferredLanguage === l
                                      ? "border-clay bg-clay/10 text-clay font-medium"
                                      : "border-sage/20 text-forest/60 hover:border-sage/40"
                                  }`}
                                >
                                  {l}
                                </button>
                              ))}
                            </div>
                          </div>
                          {/* Optional: analytics can name a referring site, but
                              not the friend who recommended the practice. */}
                          <div role="group" aria-labelledby="intake-heard-label">
                            <span
                              id="intake-heard-label"
                              className="font-sans text-xs font-medium text-forest/60 uppercase tracking-wider mb-2 block"
                            >
                              How did you hear about us?{" "}
                              <span className="normal-case tracking-normal text-forest/40">
                                (optional)
                              </span>
                            </span>
                            <div className="flex flex-wrap gap-2">
                              {REFERRAL_SOURCES.map((source) => (
                                <button
                                  key={source.key}
                                  type="button"
                                  aria-pressed={data.heardFrom === source.key}
                                  onClick={() =>
                                    update(
                                      "heardFrom",
                                      data.heardFrom === source.key ? "" : source.key
                                    )
                                  }
                                  className={`font-sans text-sm py-2 px-4 rounded-xl border-2 transition-all duration-200 ${
                                    data.heardFrom === source.key
                                      ? "border-clay bg-clay/10 text-clay font-medium"
                                      : "border-sage/20 text-forest/60 hover:border-sage/40"
                                  }`}
                                >
                                  {source.label}
                                </button>
                              ))}
                            </div>
                            {data.heardFrom === "other" && (
                              <input
                                id="intake-heard-detail"
                                type="text"
                                maxLength={REFERRAL_DETAIL_MAX}
                                value={data.heardFromDetail}
                                onChange={(e) => update("heardFromDetail", e.target.value)}
                                placeholder="Where was it? (optional)"
                                aria-label="Where did you hear about us?"
                                className="mt-3 w-full font-sans text-sm bg-white/70 border-2 border-sage/20 rounded-xl px-4 py-2.5 text-forest placeholder:text-forest/30 focus:border-clay focus:outline-none transition-colors"
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Concerns */}
                    {currentStep === "concerns" && (
                      <div>
                        <h3 className="font-serif text-xl font-semibold text-forest mb-2">
                          What brings you to therapy?
                        </h3>
                        <p className="font-sans text-xs text-forest/50 mb-6">
                          Please briefly describe your concerns (e.g., stress, anxiety, relationship issues, low mood, self-esteem, etc.)
                        </p>
                        <label
                          htmlFor="intake-concerns"
                          className="font-sans text-xs font-medium text-forest/60 uppercase tracking-wider mb-1.5 block"
                        >
                          Your Concerns <span className="text-clay">*</span>
                        </label>
                        <textarea
                          id="intake-concerns"
                          value={data.concerns}
                          onChange={(e) => update("concerns", e.target.value)}
                          rows={6}
                          placeholder="Take your time — there are no wrong answers..."
                          className="w-full bg-white border-2 border-sage/20 rounded-xl px-4 py-3 font-sans text-sm text-forest placeholder:text-forest/30 focus:outline-none focus:border-clay/50 transition-colors resize-none"
                        />
                        <p className="font-sans text-[10px] text-forest/35 mt-2 text-right">
                          {data.concerns.length} characters
                        </p>
                      </div>
                    )}

                    {/* Preferences */}
                    {currentStep === "preferences" && (
                      <div>
                        <h3 className="font-serif text-xl font-semibold text-forest mb-2">
                          Almost done!
                        </h3>
                        <p className="font-sans text-xs text-forest/50 mb-6">
                          Slide to whatever you can genuinely manage — no judgement, and no proof asked for.
                        </p>
                        <div role="group" aria-labelledby="intake-rate-label">
                          <span
                            id="intake-rate-label"
                            className="font-sans text-xs font-medium text-forest/60 uppercase tracking-wider mb-3 block"
                          >
                            Sliding scale — choose your rate <span className="text-clay">*</span>
                          </span>
                          {/* A real slider, because "sliding scale" should
                              slide. Discrete stops keep it to the rates that
                              are actually configured. */}
                          <div className="px-1">
                            <div className="text-center mb-5">
                              <motion.p
                                key={selectedRate.amount}
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.18 }}
                                className="font-serif text-4xl font-semibold text-clay"
                              >
                                <ConvertedText
                                  text={selectedRate.amount}
                                  enabled={localCurrency}
                                />
                              </motion.p>
                              <p className="font-sans text-xs text-forest/50 mt-1">
                                {selectedRate.label ?? "per session"}
                              </p>
                            </div>

                            <input
                              type="range"
                              min={0}
                              max={slidingScale.length - 1}
                              step={1}
                              value={rateIndex}
                              onChange={(e) =>
                                selectRate(slidingScale[Number(e.target.value)])
                              }
                              aria-label="Session rate"
                              style={
                                {
                                  "--rate-pct": `${
                                    slidingScale.length > 1
                                      ? (rateIndex / (slidingScale.length - 1)) * 100
                                      : 100
                                  }%`,
                                } as React.CSSProperties
                              }
                              aria-valuetext={`${inLocalMoney(
                                selectedRate.amount
                              )}${
                                selectedRate.label ? `, ${selectedRate.label}` : ""
                              }`}
                              className="rate-slider w-full"
                            />

                            {/* Each stop carries its own label, so the student
                                rate identifies itself before anyone slides onto
                                it rather than after. */}
                            <div className="flex justify-between items-start mt-3 gap-1">
                              {slidingScale.map((price, i) => {
                                const { amount, label } = parseOption(price);
                                return (
                                  <button
                                    key={price}
                                    type="button"
                                    onClick={() => selectRate(price)}
                                    className={`flex flex-col items-center leading-tight transition-colors ${
                                      i === rateIndex
                                        ? "text-clay"
                                        : "text-forest/35 hover:text-forest/60"
                                    }`}
                                  >
                                    <span
                                      className={`font-sans text-[11px] ${
                                        i === rateIndex ? "font-medium" : ""
                                      }`}
                                    >
                                      <ConvertedText
                                        text={amount}
                                        enabled={localCurrency}
                                      />
                                    </span>
                                    {label && (
                                      <span
                                        className={`font-sans text-[10px] mt-0.5 ${
                                          i === rateIndex
                                            ? "text-clay/80"
                                            : "text-clay/50"
                                        }`}
                                      >
                                        {label}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {studentRate && !needsStudentConfirm && (
                              <p className="font-sans text-[11px] text-forest/45 leading-relaxed text-center mt-4">
                                {inLocalMoney(parseOption(studentRate).amount)} is
                                held for students without their own income —
                                you&apos;ll be asked to confirm if you slide there.
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Student rate — one honest note, one tick. Only ever
                            shown to the person actually taking that rate. */}
                        <AnimatePresence initial={false}>
                          {needsStudentConfirm && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: "auto" }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.25 }}
                              className="overflow-hidden"
                            >
                              <div className="bg-clay/5 border-2 border-clay/20 rounded-2xl p-5 mt-5">
                                <p className="font-serif text-sm font-semibold text-forest mb-2">
                                  Why the student rate exists
                                </p>
                                {/* Admin-editable prose that may name a rate. */}
                                <p className="font-sans text-xs text-forest/60 leading-relaxed mb-4">
                                  <ConvertedText
                                    text={studentNote}
                                    enabled={localCurrency}
                                  />
                                </p>

                                <label className="flex items-start gap-3 cursor-pointer group">
                                  <span
                                    className={`mt-0.5 w-5 h-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                                      data.studentConfirmed
                                        ? "bg-clay border-clay"
                                        : "border-sage/40 group-hover:border-clay/50"
                                    }`}
                                  >
                                    {data.studentConfirmed && (
                                      <Check className="w-3.5 h-3.5 text-cream" />
                                    )}
                                  </span>
                                  <input
                                    type="checkbox"
                                    checked={data.studentConfirmed}
                                    onChange={(e) =>
                                      update("studentConfirmed", e.target.checked)
                                    }
                                    className="sr-only"
                                  />
                                  <span className="font-sans text-xs text-forest/70 leading-relaxed">
                                    Yes — I&apos;m currently a student without an
                                    independent income.
                                  </span>
                                </label>

                                {nextRateUp && (
                                  <button
                                    type="button"
                                    onClick={() => selectRate(nextRateUp)}
                                    className="font-sans text-xs text-forest/45 hover:text-forest underline underline-offset-2 mt-3 transition-colors"
                                  >
                                    Actually, I can pay{" "}
                                    {inLocalMoney(parseOption(nextRateUp).amount)}
                                  </button>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        <div className="bg-forest/5 rounded-xl p-4 mt-6">
                          <p className="font-sans text-xs text-forest/50 text-center leading-relaxed">
                            <Lock className="inline w-3.5 h-3.5 -mt-0.5 mr-1" aria-hidden="true" strokeWidth={1.5} />
                            All information you share will remain confidential and used only for therapeutic purposes.
                          </p>
                        </div>

                        {/*
                          A real checkbox, shown: agreeing to have health
                          information kept should look like a choice. The
                          notice link sits outside the label, so following it
                          does not tick the box.
                        */}
                        <label className="flex items-start gap-3 cursor-pointer mt-4">
                          <input
                            type="checkbox"
                            checked={data.consent}
                            onChange={(e) => update("consent", e.target.checked)}
                            className="mt-0.5 w-5 h-5 flex-shrink-0 accent-clay cursor-pointer"
                          />
                          <span className="font-sans text-xs text-forest/70 leading-relaxed">
                            {copy.consent}
                          </span>
                        </label>
                        {privacyHref && (
                          <a
                            href={privacyHref}
                            target="_blank"
                            rel="noopener"
                            className="inline-block font-sans text-xs text-forest/55 hover:text-forest underline underline-offset-2 ml-8 mt-1"
                          >
                            Read the privacy notice
                          </a>
                        )}
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>

              {/* Error */}
              <AnimatePresence>
                {error && (
                  <motion.p
                    initial={{ opacity: 0, y: -5 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="font-sans text-xs text-red-500 text-center mt-2"
                  >
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>

              {/* Navigation */}
              <div className="flex items-center justify-between mt-8 pt-4 border-t border-sage/15">
                {step > 0 ? (
                  <button
                    onClick={prev}
                    className="font-sans text-sm text-forest/50 hover:text-forest flex items-center gap-1 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" /> Back
                  </button>
                ) : (
                  <div />
                )}

                {!isLastStep ? (
                  <motion.button
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={next}
                    className="font-sans text-sm font-medium bg-forest text-cream px-6 py-3 rounded-full flex items-center gap-2 hover:bg-forest-deep transition-colors shadow-md"
                  >
                    {currentStep === "intro" ? "Begin" : "Continue"}
                    <ChevronRight className="w-4 h-4" />
                  </motion.button>
                ) : (
                  <motion.button
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={handleSubmit}
                    disabled={isLoading || isSuccess}
                    className="font-sans text-sm font-medium bg-clay text-cream px-6 py-3 rounded-full flex items-center gap-2 hover:bg-clay-light transition-colors shadow-md disabled:opacity-60"
                  >
                    {isSuccess ? (
                      <>
                        <Check className="w-4 h-4" /> Submitted!
                      </>
                    ) : isLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      "Submit Form"
                    )}
                  </motion.button>
                )}
              </div>
              </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ─── Reusable Input ────────────────────────────────
function FormInput({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  autoComplete,
  inputMode,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  autoComplete?: string;
  inputMode?: "text" | "email" | "tel" | "numeric";
  error?: string;
}) {
  // Tying the label to the input keeps screen readers and browser autofill able
  // to name the field — the visual label alone doesn't.
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div>
      <label
        htmlFor={id}
        className="font-sans text-xs font-medium text-forest/60 uppercase tracking-wider mb-1.5 block"
      >
        {label} {required && <span className="text-clay">*</span>}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        autoComplete={autoComplete}
        inputMode={inputMode}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full bg-white border-2 rounded-xl px-4 py-3 font-sans text-sm text-forest placeholder:text-forest/30 focus:outline-none transition-colors ${
          error
            ? "border-red-300 focus:border-red-400"
            : "border-sage/20 focus:border-clay/50"
        }`}
      />
      {error && (
        <p id={errorId} className="font-sans text-xs text-red-500 mt-1.5">
          {error}
        </p>
      )}
    </div>
  );
}
