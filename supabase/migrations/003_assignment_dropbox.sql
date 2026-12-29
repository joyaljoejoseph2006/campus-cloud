-- Migration 003: Assignment Drop Box (assignments, submissions, submissions bucket + server-clock deadline RLS)

-- 1. Assignments table (deadlines stored in UTC timestamptz)
CREATE TABLE IF NOT EXISTS public.assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) >= 2),
  description text,
  deadline timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_assignments_class_deadline
  ON public.assignments (class_id, deadline ASC);

-- 2. Submissions table (one active submission per student per assignment)
CREATE TABLE IF NOT EXISTS public.submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_submissions_assignment
  ON public.submissions (assignment_id, submitted_at DESC);

-- Always stamp submitted_at using database server clock now()
CREATE OR REPLACE FUNCTION public.stamp_submission_time()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.submitted_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_submission_time ON public.submissions;
CREATE TRIGGER trg_stamp_submission_time
  BEFORE INSERT OR UPDATE ON public.submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.stamp_submission_time();

-- 3. RLS on assignments
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS assignments_select_member_or_admin ON public.assignments;
CREATE POLICY assignments_select_member_or_admin
  ON public.assignments
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND (public.is_admin() OR public.is_class_member(class_id))
  );

DROP POLICY IF EXISTS assignments_insert_teacher ON public.assignments;
CREATE POLICY assignments_insert_teacher
  ON public.assignments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_approved()
    AND (public.is_teacher() OR public.is_admin())
    AND created_by = auth.uid()
    AND public.is_class_teacher(class_id)
  );

DROP POLICY IF EXISTS assignments_update_teacher_or_admin ON public.assignments;
CREATE POLICY assignments_update_teacher_or_admin
  ON public.assignments
  FOR UPDATE
  TO authenticated
  USING (
    public.is_approved()
    AND (
      public.is_admin()
      OR ((public.is_teacher() OR public.is_admin()) AND public.is_class_teacher(class_id))
    )
  )
  WITH CHECK (
    public.is_approved()
    AND (
      public.is_admin()
      OR ((public.is_teacher() OR public.is_admin()) AND public.is_class_teacher(class_id))
    )
  );

DROP POLICY IF EXISTS assignments_delete_teacher_or_admin ON public.assignments;
CREATE POLICY assignments_delete_teacher_or_admin
  ON public.assignments
  FOR DELETE
  TO authenticated
  USING (
    public.is_approved()
    AND (
      public.is_admin()
      OR ((public.is_teacher() OR public.is_admin()) AND public.is_class_teacher(class_id))
    )
  );

-- 4. RLS on submissions (server-side deadline check with now())
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS submissions_select_authorized ON public.submissions;
CREATE POLICY submissions_select_authorized
  ON public.submissions
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND (
      student_id = auth.uid()
      OR public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.assignments a
        WHERE a.id = submissions.assignment_id
          AND public.is_class_teacher(a.class_id)
      )
    )
  );

DROP POLICY IF EXISTS submissions_insert_before_deadline ON public.submissions;
CREATE POLICY submissions_insert_before_deadline
  ON public.submissions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_approved()
    AND student_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.assignments a
      JOIN public.class_members cm ON cm.class_id = a.class_id
      WHERE a.id = submissions.assignment_id
        AND cm.user_id = auth.uid()
        AND cm.member_role = 'student'
        AND now() <= a.deadline
    )
  );

DROP POLICY IF EXISTS submissions_update_before_deadline ON public.submissions;
CREATE POLICY submissions_update_before_deadline
  ON public.submissions
  FOR UPDATE
  TO authenticated
  USING (
    public.is_approved()
    AND student_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.assignments a
      WHERE a.id = submissions.assignment_id
        AND now() <= a.deadline
    )
  )
  WITH CHECK (
    public.is_approved()
    AND student_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.assignments a
      WHERE a.id = submissions.assignment_id
        AND now() <= a.deadline
    )
  );

DROP POLICY IF EXISTS submissions_delete_before_deadline ON public.submissions;
CREATE POLICY submissions_delete_before_deadline
  ON public.submissions
  FOR DELETE
  TO authenticated
  USING (
    public.is_approved()
    AND (
      public.is_admin()
      OR (
        student_id = auth.uid()
        AND EXISTS (
          SELECT 1
          FROM public.assignments a
          WHERE a.id = submissions.assignment_id
            AND now() <= a.deadline
        )
      )
    )
  );

-- 5. Private Storage bucket 'submissions' (25 MB per-file cap)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('submissions', 'submissions', false, 26214400)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 26214400;

-- Storage RLS for submissions bucket (path: {assignment_id}/{student_id}/{filename})
DROP POLICY IF EXISTS submissions_storage_select ON storage.objects;
CREATE POLICY submissions_storage_select
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'submissions'
    AND public.is_approved()
    AND (
      (storage.foldername(name))[2] = auth.uid()::text
      OR public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.assignments a
        JOIN public.class_members cm ON cm.class_id = a.class_id
        WHERE a.id::text = (storage.foldername(name))[1]
          AND cm.user_id = auth.uid()
          AND cm.member_role = 'teacher'
      )
    )
  );

DROP POLICY IF EXISTS submissions_storage_insert_before_deadline ON storage.objects;
CREATE POLICY submissions_storage_insert_before_deadline
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'submissions'
    AND public.is_approved()
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND EXISTS (
      SELECT 1
      FROM public.assignments a
      JOIN public.class_members cm ON cm.class_id = a.class_id
      WHERE a.id::text = (storage.foldername(name))[1]
        AND cm.user_id = auth.uid()
        AND cm.member_role = 'student'
        AND now() <= a.deadline
    )
  );

DROP POLICY IF EXISTS submissions_storage_update_before_deadline ON storage.objects;
CREATE POLICY submissions_storage_update_before_deadline
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'submissions'
    AND public.is_approved()
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND EXISTS (
      SELECT 1
      FROM public.assignments a
      WHERE a.id::text = (storage.foldername(name))[1]
        AND now() <= a.deadline
    )
  );

DROP POLICY IF EXISTS submissions_storage_delete_before_deadline ON storage.objects;
CREATE POLICY submissions_storage_delete_before_deadline
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'submissions'
    AND public.is_approved()
    AND (
      public.is_admin()
      OR (
        (storage.foldername(name))[2] = auth.uid()::text
        AND EXISTS (
          SELECT 1
          FROM public.assignments a
          WHERE a.id::text = (storage.foldername(name))[1]
            AND now() <= a.deadline
        )
      )
    )
  );
