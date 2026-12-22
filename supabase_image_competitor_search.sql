-- =============================================================================
-- RADAR Egypt Store — Image Competitor Search Tables & Strict Multi-Marketer RLS
-- Run this migration in Supabase SQL Editor before deploying image-competitor-search.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1) Main table: image_searches
CREATE TABLE IF NOT EXISTS public.image_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  trader_id TEXT NULL REFERENCES public.traders(id) ON DELETE SET NULL,
  product_id TEXT NULL,
  image_data_url TEXT NOT NULL,
  image_mime_type TEXT NULL,
  recognized_name_ar TEXT NOT NULL DEFAULT '',
  recognized_name_en TEXT NOT NULL DEFAULT '',
  brand TEXT NULL,
  product_type TEXT NULL,
  color TEXT NULL,
  size_or_capacity TEXT NULL,
  material TEXT NULL,
  keywords TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  lowest_price NUMERIC(12, 2) NULL,
  lowest_platform TEXT NULL,
  lowest_seller TEXT NULL,
  results_count INTEGER NOT NULL DEFAULT 0,
  platform_summary JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_image_searches_user_created
  ON public.image_searches (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_image_searches_trader
  ON public.image_searches (trader_id)
  WHERE trader_id IS NOT NULL;

-- 2) Results table: image_search_results
CREATE TABLE IF NOT EXISTS public.image_search_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  search_id UUID NOT NULL REFERENCES public.image_searches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('amazon', 'noon', 'jumia')),
  external_id TEXT NULL,
  title TEXT NOT NULL,
  seller_name TEXT NULL,
  price NUMERIC(12, 2) NULL,
  original_price NUMERIC(12, 2) NULL,
  currency TEXT NOT NULL DEFAULT 'EGP',
  shipping_info TEXT NULL,
  rating NUMERIC(3, 2) NULL,
  reviews_count INTEGER NULL,
  match_score INTEGER NOT NULL DEFAULT 0 CHECK (match_score >= 0 AND match_score <= 100),
  product_url TEXT NOT NULL,
  image_url TEXT NULL,
  added_as_competitor BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_image_search_results_search
  ON public.image_search_results (search_id, platform, price ASC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_image_search_results_user
  ON public.image_search_results (user_id, created_at DESC);

-- 3) Automatic updated_at trigger for image_searches
CREATE OR REPLACE FUNCTION public.touch_image_searches_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_image_searches_updated_at ON public.image_searches;
CREATE TRIGGER trg_image_searches_updated_at
  BEFORE UPDATE ON public.image_searches
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_image_searches_updated_at();

-- 4) Table privileges: authenticated only (zero anonymous access)
REVOKE ALL ON TABLE public.image_searches FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.image_search_results FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.image_searches TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.image_search_results TO authenticated;

-- 5) Enable Row Level Security (RLS)
ALTER TABLE public.image_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_search_results ENABLE ROW LEVEL SECURITY;

-- Drop existing policies safely for idempotency
DROP POLICY IF EXISTS image_searches_marketer_select ON public.image_searches;
DROP POLICY IF EXISTS image_searches_founder_select ON public.image_searches;
DROP POLICY IF EXISTS image_searches_marketer_insert ON public.image_searches;
DROP POLICY IF EXISTS image_searches_marketer_update ON public.image_searches;
DROP POLICY IF EXISTS image_searches_marketer_delete ON public.image_searches;

DROP POLICY IF EXISTS image_search_results_marketer_select ON public.image_search_results;
DROP POLICY IF EXISTS image_search_results_founder_select ON public.image_search_results;
DROP POLICY IF EXISTS image_search_results_marketer_insert ON public.image_search_results;
DROP POLICY IF EXISTS image_search_results_marketer_update ON public.image_search_results;
DROP POLICY IF EXISTS image_search_results_marketer_delete ON public.image_search_results;

-- 6) Policies for image_searches
-- Marketer sees only their own searches
CREATE POLICY image_searches_marketer_select
  ON public.image_searches
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- Founder sees ALL marketers' searches
CREATE POLICY image_searches_founder_select
  ON public.image_searches
  FOR SELECT
  TO authenticated
  USING (LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'jassmeinnour@gmail.com');

-- Marketer can only insert/update/delete their own searches
CREATE POLICY image_searches_marketer_insert
  ON public.image_searches
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY image_searches_marketer_update
  ON public.image_searches
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY image_searches_marketer_delete
  ON public.image_searches
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- 7) Policies for image_search_results
-- Marketer sees only their own results (double-checked against parent search ownership)
CREATE POLICY image_search_results_marketer_select
  ON public.image_search_results
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.image_searches s
      WHERE s.id = search_id AND s.user_id = auth.uid()
    )
  );

-- Founder sees ALL marketers' results
CREATE POLICY image_search_results_founder_select
  ON public.image_search_results
  FOR SELECT
  TO authenticated
  USING (LOWER(COALESCE(auth.jwt() ->> 'email', '')) = 'jassmeinnour@gmail.com');

CREATE POLICY image_search_results_marketer_insert
  ON public.image_search_results
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.image_searches s
      WHERE s.id = search_id AND s.user_id = auth.uid()
    )
  );

CREATE POLICY image_search_results_marketer_update
  ON public.image_search_results
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY image_search_results_marketer_delete
  ON public.image_search_results
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());
