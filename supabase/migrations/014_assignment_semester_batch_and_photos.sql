-- Migration 014: Add Semester (S1-S6), Batch (A/B), and Question Photos to public.assignments (Idempotent)

ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS semester text CHECK (semester IS NULL OR semester IN ('S1', 'S2', 'S3', 'S4', 'S5', 'S6'));

ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS batch text CHECK (batch IS NULL OR batch IN ('A Batch', 'B Batch'));

ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS question_photos text[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_assignments_semester_batch
  ON public.assignments (class_id, semester, batch, deadline ASC);
