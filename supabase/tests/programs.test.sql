BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(9);

-- 1. Zero write grants ke anon/authenticated pada programs & rewards
SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.' || t, p))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['programs', 'rewards']) AS t
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p
  ),
  false,
  'programs & rewards: zero write privileges for anon and authenticated'
);

SELECT is(
  (
    SELECT bool_or(has_table_privilege('anon', 'public.' || t, 'SELECT'))
    FROM unnest(ARRAY['programs', 'rewards']) AS t
  ),
  false,
  'programs & rewards: zero SELECT privileges for anon'
);

-- 2. Bucket merchant-logos harus privat (public = false)
SELECT is(
  (SELECT public FROM storage.buckets WHERE id = 'merchant-logos'),
  false,
  'merchant-logos bucket is private'
);

-- 3. Constraint check: points wajib step_idr positif & discount wajib discount_idr positif
SELECT throws_ok(
  $$
    INSERT INTO public.programs (merchant_id, mode, step_idr, terms)
    VALUES ('20000000-0000-4000-8000-000000000001', 'points', 0, 'Kelipatan nol tidak boleh')
  $$,
  '23514',
  NULL,
  'programs: zero step_idr rejected by CHECK constraint'
);

-- 4. RPC lintas merek ditolak: owner.sela tidak bisa membuat program untuk Teh Rona
RESET ROLE;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000002',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT throws_ok(
  $$
    SELECT public.rpc_owner_create_program(
      '20000000-0000-4000-8000-000000000002'::uuid,
      'stamp_item',
      NULL,
      'Aturan lintas tenant harus ditolak',
      'c1000000-0000-4000-8000-000000000001'::uuid,
      '\x1111111111111111111111111111111111111111111111111111111111111111'::bytea,
      'd1000000-0000-4000-8000-000000000001'::uuid
    )
  $$,
  'P0001',
  NULL,
  'crossTenantDenied: owner.sela cannot create program for Teh Rona'
);

-- 5. kasir.kemang tidak bisa membuat program untuk Kopi Sela
RESET ROLE;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000003',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT throws_ok(
  $$
    SELECT public.rpc_owner_create_program(
      '20000000-0000-4000-8000-000000000001'::uuid,
      'stamp_item',
      NULL,
      'Kasir tidak boleh buat program',
      'c1000000-0000-4000-8000-000000000002'::uuid,
      '\x2222222222222222222222222222222222222222222222222222222222222222'::bytea,
      'd1000000-0000-4000-8000-000000000002'::uuid
    )
  $$,
  'P0001',
  NULL,
  'cashierDenied: cashier cannot create program'
);

-- 6. owner.sela dapat membuat draf, menambah hadiah, dan memublikasikan Kopi Sela (dalam transaksi rollback)
RESET ROLE;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000002',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

WITH created_prog AS (
  SELECT (public.rpc_owner_create_program(
    '20000000-0000-4000-8000-000000000001'::uuid,
    'points',
    5000,
    'Rp5.000 = 1 poin.',
    'c1000000-0000-4000-8000-000000000003'::uuid,
    '\x3333333333333333333333333333333333333333333333333333333333333333'::bytea,
    'd1000000-0000-4000-8000-000000000003'::uuid
  )) -> 'data' ->> 'id' AS prog_id
)
SELECT throws_ok(
  format(
    $$SELECT public.rpc_owner_publish_program(%L::uuid, 1, 'c1000000-0000-4000-8000-000000000004'::uuid, '\x4444444444444444444444444444444444444444444444444444444444444444'::bytea, 'd1000000-0000-4000-8000-000000000004'::uuid)$$,
    prog_id
  ),
  'P0001',
  NULL,
  'noRewardBlocksPublish: publish without rewards throws P0001'
)
FROM created_prog;

-- 7. anon tidak bisa mengeksekusi rpc_owner_create_program
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE anon;

SELECT throws_ok(
  $$
    SELECT public.rpc_owner_create_program(
      '20000000-0000-4000-8000-000000000001'::uuid,
      'stamp_item',
      NULL,
      'Anon dilarang',
      'c1000000-0000-4000-8000-000000000005'::uuid,
      '\x5555555555555555555555555555555555555555555555555555555555555555'::bytea,
      'd1000000-0000-4000-8000-000000000005'::uuid
    )
  $$,
  '42501',
  NULL,
  'anonDenied: anon cannot execute rpc_owner_create_program'
);

-- 8. rpc_get_public_program_by_slug tersedia untuk anon tapi menolak slug yang belum dipublikasikan
SELECT throws_ok(
  $$SELECT public.rpc_get_public_program_by_slug('kopi-sela')$$,
  'P0001',
  NULL,
  'unpublishedProgramNotFound: unpublished kopi-sela returns NOT_FOUND'
);

RESET ROLE;

SELECT * FROM finish(true);

ROLLBACK;
