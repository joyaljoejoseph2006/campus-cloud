-- Migration 006: Full-Text Search inside PDFs (file_pages + GIN index + RLS + search RPC)

CREATE TABLE IF NOT EXISTS public.file_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE CASCADE,
  page_number integer NOT NULL CHECK (page_number >= 1),
  extracted_text text NOT NULL,
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', extracted_text)) STORED,
  UNIQUE (file_id, page_number)
);

CREATE INDEX IF NOT EXISTS idx_file_pages_search_vector
  ON public.file_pages
  USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_file_pages_file_id
  ON public.file_pages (file_id);

ALTER TABLE public.file_pages ENABLE ROW LEVEL SECURITY;

-- RLS mirrors file access: own drive files + notes in classes the user belongs to (or administrator)
DROP POLICY IF EXISTS file_pages_select_mirrored ON public.file_pages;
CREATE POLICY file_pages_select_mirrored
  ON public.file_pages
  FOR SELECT
  TO authenticated
  USING (
    public.is_approved()
    AND EXISTS (
      SELECT 1
      FROM public.files f
      WHERE f.id = file_pages.file_id
        AND (
          (f.scope = 'drive' AND f.owner_id = auth.uid())
          OR (
            f.scope = 'note'
            AND (public.is_admin() OR public.is_class_member(f.class_id))
          )
        )
    )
  );

-- Note: No INSERT/UPDATE/DELETE policies for client roles.
-- The Python FastAPI service writes rows using service_role,
-- and deleting a row in public.files cascades automatically to file_pages.

-- Full-text search function (SECURITY INVOKER so RLS on file_pages & files applies to the caller)
CREATE OR REPLACE FUNCTION public.search_file_pages(
  search_query text,
  max_results integer DEFAULT 30
)
RETURNS TABLE (
  file_id uuid,
  file_name text,
  title text,
  scope text,
  class_id uuid,
  class_code text,
  class_name text,
  bucket_id text,
  storage_path text,
  page_number integer,
  snippet text,
  rank real
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH q AS (
    SELECT websearch_to_tsquery('english', trim(COALESCE(search_query, ''))) AS tsq
  )
  SELECT
    f.id AS file_id,
    f.file_name,
    f.title,
    f.scope,
    f.class_id,
    c.code AS class_code,
    c.name AS class_name,
    f.bucket_id,
    f.storage_path,
    fp.page_number,
    ts_headline(
      'english',
      fp.extracted_text,
      q.tsq,
      'StartSel=[[HL]], StopSel=[[/HL]], MaxWords=32, MinWords=12, ShortWord=2'
    ) AS snippet,
    ts_rank(fp.search_vector, q.tsq) AS rank
  FROM public.file_pages fp
  JOIN public.files f ON f.id = fp.file_id
  LEFT JOIN public.classes c ON c.id = f.class_id
  CROSS JOIN q
  WHERE trim(COALESCE(search_query, '')) <> ''
    AND fp.search_vector @@ q.tsq
  ORDER BY rank DESC, f.created_at DESC, fp.page_number ASC
  LIMIT GREATEST(1, LEAST(COALESCE(max_results, 30), 100));
$$;
