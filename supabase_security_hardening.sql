-- ============================================================================
-- RADAR EGYPT MULTI-MARKETER SECURITY & RLS MIGRATION (radaregypt.store)
-- Multi-Marketer SaaS Architecture:
--   • Marketers sign up & log in via Supabase Auth (each gets unique user_id = auth.uid()).
--   • Traders remain pure data records managed by their owning marketer ONLY.
--   • Traders do NOT log in and have NO auth accounts or RLS access.
--   • Every table is strictly isolated per marketer (user_id = auth.uid()).
-- Execute this script in Supabase SQL Editor.
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Ensure schema columns exist on traders, products, competitor_prices & create marketer_sp_api_settings
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS founder_uid UUID;
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS gmail TEXT;
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS seller_id TEXT;
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS destination_url TEXT;
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS store_url TEXT;
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS seller_link TEXT;
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS storefront_link TEXT;
ALTER TABLE public.traders ADD COLUMN IF NOT EXISTS refresh_token TEXT;

CREATE INDEX IF NOT EXISTS idx_traders_user_id ON public.traders(user_id);

-- Backfill legacy founder traders with user_id if missing
UPDATE public.traders
SET user_id = COALESCE(
  user_id,
  founder_uid,
  (SELECT id FROM auth.users WHERE LOWER(email) = 'jassmeinnour@gmail.com' LIMIT 1)
)
WHERE user_id IS NULL;

-- Ensure optional trader fields are nullable so leaving email/seller_id/phone blank never triggers constraint failures
DO $$
DECLARE
  col_name TEXT;
BEGIN
  FOREACH col_name IN ARRAY ARRAY['email', 'gmail', 'phone', 'seller_id', 'destination_url', 'store_url', 'seller_link', 'storefront_link']
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE public.traders ALTER COLUMN %I DROP NOT NULL;', col_name);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;
END $$;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS asin TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS platform TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS product_url TEXT;

CREATE INDEX IF NOT EXISTS idx_products_trader_id ON public.products(trader_id);

-- Per-marketer Amazon SP-API Settings table (shared platform app OR custom marketer app keys)
CREATE TABLE IF NOT EXISTS public.marketer_sp_api_settings (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  key_mode TEXT NOT NULL DEFAULT 'shared' CHECK (key_mode IN ('shared', 'custom')),
  client_id TEXT DEFAULT '',
  client_secret TEXT DEFAULT '',
  client_secret_encrypted TEXT DEFAULT '',
  application_id TEXT DEFAULT '',
  marketplace_id TEXT DEFAULT 'ARBP9OOSHTCHU',
  iam_arn TEXT DEFAULT '',
  region TEXT DEFAULT 'eu-west-1',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.marketer_sp_api_settings ADD COLUMN IF NOT EXISTS key_mode TEXT NOT NULL DEFAULT 'shared';
ALTER TABLE public.marketer_sp_api_settings ADD COLUMN IF NOT EXISTS client_id TEXT DEFAULT '';
ALTER TABLE public.marketer_sp_api_settings ADD COLUMN IF NOT EXISTS client_secret TEXT DEFAULT '';
ALTER TABLE public.marketer_sp_api_settings ADD COLUMN IF NOT EXISTS client_secret_encrypted TEXT DEFAULT '';
ALTER TABLE public.marketer_sp_api_settings ADD COLUMN IF NOT EXISTS application_id TEXT DEFAULT '';
ALTER TABLE public.marketer_sp_api_settings ADD COLUMN IF NOT EXISTS marketplace_id TEXT DEFAULT 'ARBP9OOSHTCHU';
ALTER TABLE public.marketer_sp_api_settings ADD COLUMN IF NOT EXISTS iam_arn TEXT DEFAULT '';
ALTER TABLE public.marketer_sp_api_settings ADD COLUMN IF NOT EXISTS region TEXT DEFAULT 'eu-west-1';
GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketer_sp_api_settings TO authenticated;

-- Competitor prices table (scoped via product_id / trader ownership)
CREATE TABLE IF NOT EXISTS public.competitor_prices (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  trader_id TEXT REFERENCES public.traders(id) ON DELETE CASCADE,
  product_id TEXT,
  asin TEXT,
  competitor_price NUMERIC,
  buy_box_price NUMERIC,
  competitors_count INTEGER DEFAULT 0,
  competitor_seller_id TEXT,
  competitor_name TEXT,
  competitor_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.competitor_prices ADD COLUMN IF NOT EXISTS trader_id TEXT;

-- 2. Purge all demo products and orphan rows
DELETE FROM public.products
WHERE sku IN ('OFFICE-CHAIR-BLK-01', 'DESK-WOOD-120', 'MONITOR-MOUNT-DUAL', 'LED-DESK-LAMP-03', 'ANK-65W-EG-01', 'CBL-TC-02')
   OR trader_id IS NULL
   OR TRIM(trader_id::text) = ''
   OR trader_id NOT IN (SELECT id FROM public.traders);

-- 3. Drop ALL existing policies before installing strict multi-marketer RLS
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'traders', 'products', 'invoices', 'invoice_items',
        'inventory_sync', 'platform_connections', 'split_invoices',
        'notifications', 'competitor_prices', 'marketer_sp_api_settings'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I;', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- 4. Revoke anonymous public access and enforce RLS on every multi-marketer table
REVOKE ALL ON public.traders FROM anon;
REVOKE ALL ON public.products FROM anon;
REVOKE ALL ON public.invoices FROM anon;
REVOKE ALL ON public.invoice_items FROM anon;
REVOKE ALL ON public.inventory_sync FROM anon;
REVOKE ALL ON public.platform_connections FROM anon;
REVOKE ALL ON public.split_invoices FROM anon;
REVOKE ALL ON public.notifications FROM anon;
REVOKE ALL ON public.competitor_prices FROM anon;
REVOKE ALL ON public.marketer_sp_api_settings FROM anon;

ALTER TABLE public.traders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.traders FORCE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_sync ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_sync FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_connections FORCE ROW LEVEL SECURITY;
ALTER TABLE public.split_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.split_invoices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;
ALTER TABLE public.competitor_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competitor_prices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.marketer_sp_api_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketer_sp_api_settings FORCE ROW LEVEL SECURITY;

-- 5. Strict Per-Marketer RLS Policies (user_id = auth.uid())
-- Traders NEVER hold Supabase Auth accounts; every marketer only manages traders they own.

CREATE POLICY "marketer_own_traders" ON public.traders FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "marketer_own_products" ON public.products FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = products.trader_id::text
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = products.trader_id::text
        AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "marketer_own_invoices" ON public.invoices FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = invoices.trader_id::text
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = invoices.trader_id::text
        AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "marketer_own_invoice_items" ON public.invoice_items FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.invoices inv
      JOIN public.traders t ON t.id::text = inv.trader_id::text
      WHERE inv.id::text = invoice_items.invoice_id::text
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.invoices inv
      JOIN public.traders t ON t.id::text = inv.trader_id::text
      WHERE inv.id::text = invoice_items.invoice_id::text
        AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "marketer_own_inventory_sync" ON public.inventory_sync FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = inventory_sync.trader_id::text
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = inventory_sync.trader_id::text
        AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "marketer_own_platform_connections" ON public.platform_connections FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = platform_connections.trader_id::text
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = platform_connections.trader_id::text
        AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "marketer_own_split_invoices" ON public.split_invoices FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = split_invoices.trader_id::text
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = split_invoices.trader_id::text
        AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "marketer_own_notifications" ON public.notifications FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = notifications.trader_id::text
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = notifications.trader_id::text
        AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "marketer_own_competitor_prices" ON public.competitor_prices FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = competitor_prices.trader_id::text
        AND t.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.products p
      JOIN public.traders t ON t.id::text = p.trader_id::text
      WHERE p.id::text = competitor_prices.product_id::text
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.traders t
      WHERE t.id::text = competitor_prices.trader_id::text
        AND t.user_id = auth.uid()
    )
  );

CREATE POLICY "marketer_own_sp_api_settings" ON public.marketer_sp_api_settings FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
