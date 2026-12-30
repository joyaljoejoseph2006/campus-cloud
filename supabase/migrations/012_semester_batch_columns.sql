-- Migration 012: Add Semester (S1-S6) and Batch (A/B) to public.classes (Idempotent)

ALTER TABLE public.classes
  ADD COLUMN IF NOT EXISTS semester text CHECK (semester IS NULL OR semester IN ('S1', 'S2', 'S3', 'S4', 'S5', 'S6'));

ALTER TABLE public.classes
  ADD COLUMN IF NOT EXISTS batch text CHECK (batch IS NULL OR batch IN ('A Batch', 'B Batch'));

CREATE INDEX IF NOT EXISTS idx_classes_semester_batch ON public.classes (semester, batch);
