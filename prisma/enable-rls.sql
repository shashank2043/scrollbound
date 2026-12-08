-- Enable Row Level Security (RLS) on all public tables exposed to Supabase PostgREST,
-- and explicitly deny Data API access for `anon` and `authenticated` roles.
-- Scrollbound accesses the database exclusively through Prisma (using the direct Postgres / table-owner role,
-- which bypasses RLS unless FORCE ROW LEVEL SECURITY is set) and authenticates via Better Auth.
-- Adding explicit `USING (false) WITH CHECK (false)` policies for `anon, authenticated` blocks all direct
-- PostgREST Data API access while also satisfying Supabase's `rls_enabled_no_policy` check.

DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'accounts',
    'bookmarks',
    'books',
    'chunks',
    'content_chunks',
    'content_sources',
    'custom_themes',
    'progress',
    'sessions',
    'users',
    'verifications'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "Deny public Data API access" ON public.%I;', tbl);
    EXECUTE format(
      'CREATE POLICY "Deny public Data API access" ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);',
      tbl
    );
  END LOOP;
END $$;
