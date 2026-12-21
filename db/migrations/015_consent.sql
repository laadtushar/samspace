-- What someone agreed to when they sent the intake form, and when.
--
-- Health information is collected on the strength of this, so the wording is
-- kept with the submission: the sentence can be edited in the dashboard, and an
-- edit must not change what an earlier person is recorded as having agreed to.
--
-- Both are null for every submission made before the question existed, which
-- is the truth: those people were never asked.
--
-- Additive only, and every statement is safe to run twice.

alter table submissions
  add column if not exists consent_at   timestamptz,
  add column if not exists consent_text text;
