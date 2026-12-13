BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(14);

-- Siapkan user tamu B, program terbit, dan hadiah aktif dalam transaksi rollback
INSERT INTO auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  is_anonymous,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
VALUES (
  '10000000-0000-4000-8000-000000000099',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  NULL,
  '',
  NULL,
  true,
  '{"provider":"anonymous","providers":["anonymous"]}'::jsonb,
  '{}'::jsonb,
  now(),
  now()
)
ON CONFLICT DO NOTHING;

INSERT INTO public.wallets (id, user_id, state, merged_into_id)
VALUES
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000009', 'active', NULL),
  ('40000000-0000-4000-8000-000000000099', '10000000-0000-4000-8000-000000000099', 'active', NULL)
ON CONFLICT DO NOTHING;

INSERT INTO public.programs (id, merchant_id, mode, step_idr, terms, published_at)
VALUES
  (
    'c2000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    'stamp_item',
    NULL,
    '1 stamp per minuman Kopi Sela.',
    now()
  ),
  (
    'c2000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    'stamp_receipt',
    NULL,
    '1 stamp per struk Teh Rona.',
    now()
  )
ON CONFLICT (merchant_id) DO UPDATE
SET published_at = COALESCE(public.programs.published_at, EXCLUDED.published_at);

WITH prog_ids AS (
  SELECT id, merchant_id
  FROM public.programs
  WHERE merchant_id IN (
    '20000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000002'
  )
)
INSERT INTO public.rewards (program_id, name, kind, cost, discount_idr, active)
SELECT p.id, 'Hadiah Uji ' || p.merchant_id::text, 'product', 5, NULL, true
FROM prog_ids p
WHERE NOT EXISTS (
  SELECT 1 FROM public.rewards r WHERE r.program_id = p.id AND r.active = true
);

-- 1. Zero INSERT/UPDATE/DELETE privileges pada public.memberships untuk anon & authenticated
SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.memberships', p))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p
  ),
  false,
  'memberships: zero write privileges for anon and authenticated'
);

-- 2. Zero SELECT privileges pada public.memberships untuk anon
SELECT is(
  has_table_privilege('anon', 'public.memberships', 'SELECT'),
  false,
  'memberships: zero SELECT privileges for anon'
);

-- 3 & 4. anon ditolak SELECT langsung dan ditolak eksekusi rpc_wallet_join_card
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE anon;

SELECT throws_ok(
  $$SELECT id FROM public.memberships$$,
  '42501',
  NULL,
  'anonDenied: anon cannot SELECT from public.memberships'
);

SELECT throws_ok(
  $$SELECT public.rpc_wallet_join_card('kopi-sela')$$,
  '42501',
  NULL,
  'anonDenied: anon cannot execute rpc_wallet_join_card'
);

-- 5. Foreign key lintas tenant (merchant_A, program_B) ditolak dengan 23503
RESET ROLE;

SELECT throws_ok(
  $$
    INSERT INTO public.memberships (wallet_id, merchant_id, program_id)
    VALUES (
      '40000000-0000-4000-8000-000000000002'::uuid,
      '20000000-0000-4000-8000-000000000001'::uuid,
      (SELECT id FROM public.programs WHERE merchant_id = '20000000-0000-4000-8000-000000000002'::uuid)
    )
  $$,
  '23503',
  NULL,
  'crossTenantFK: memberships_program_merchant_fkey rejects (merchant_A, program_B)'
);

-- 6. Unique index uq_memberships_wallet_merchant_active menolak duplikat kartu aktif per merek (23505)
SELECT throws_ok(
  $$
    WITH ins1 AS (
      INSERT INTO public.memberships (wallet_id, merchant_id, program_id)
      VALUES (
        '40000000-0000-4000-8000-000000000099'::uuid,
        '20000000-0000-4000-8000-000000000002'::uuid,
        (SELECT id FROM public.programs WHERE merchant_id = '20000000-0000-4000-8000-000000000002'::uuid)
      )
      RETURNING id
    )
    INSERT INTO public.memberships (wallet_id, merchant_id, program_id)
    SELECT
      '40000000-0000-4000-8000-000000000099'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      (SELECT id FROM public.programs WHERE merchant_id = '20000000-0000-4000-8000-000000000002'::uuid)
    FROM ins1
  $$,
  '23505',
  NULL,
  'uniqueBrandCard: uq_memberships_wallet_merchant_active rejects duplicate active card'
);

-- 7 & 8. guestA memanggil rpc_wallet_join_card dua kali -> status 201 lalu 200 dengan ID kartu sama (1 kartu)
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000009',
    'role', 'authenticated',
    'is_anonymous', true
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT is(
  (
    SELECT (public.rpc_wallet_join_card(
      'kopi-sela',
      'e1000000-0000-4000-8000-000000000001'::uuid,
      '\x0101010101010101010101010101010101010101010101010101010101010101'::bytea,
      'f1000000-0000-4000-8000-000000000001'::uuid
    )) ->> 'status'
  )::int,
  201,
  'rpc_wallet_join_card: first join returns status 201'
);

SELECT is(
  (
    WITH second_call AS (
      SELECT public.rpc_wallet_join_card(
        'kopi-sela',
        'e1000000-0000-4000-8000-000000000002'::uuid,
        '\x0202020202020202020202020202020202020202020202020202020202020202'::bytea,
        'f1000000-0000-4000-8000-000000000002'::uuid
      ) AS payload
    ),
    own_row AS (
      SELECT id FROM public.memberships
      WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
        AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
        AND merged_into_id IS NULL
    )
    SELECT
      ((second_call.payload ->> 'status')::int = 200)
      AND ((second_call.payload -> 'data' ->> 'id')::uuid = own_row.id)
    FROM second_call, own_row
  ),
  true,
  'rpc_wallet_join_card: second join returns 200 with identical membership id'
);

-- 9 & 10. RLS memberships_select_own & rpc_wallet_get_card untuk guestA
SELECT is(
  (SELECT count(*)::int FROM public.memberships),
  1,
  'memberships_select_own: guestA sees own membership'
);

SELECT is(
  (
    SELECT (public.rpc_wallet_get_card(m.id) -> 'card' ->> 'id')::uuid = m.id
    FROM public.memberships m
    LIMIT 1
  ),
  true,
  'rpc_wallet_get_card: guestA can fetch own card detail'
);

-- Simpan ID kartu guestA ke GUC transaksi sebelum beralih ke peran lain
RESET ROLE;
SELECT set_config(
  'test.guest_a_card_id',
  (
    SELECT id::text
    FROM public.memberships
    WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
      AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
    LIMIT 1
  ),
  true
);

-- 11 & 12. guestB melihat 0 kartu guestA via RLS dan ditolak rpc_wallet_get_card (P0001)
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000099',
    'role', 'authenticated',
    'is_anonymous', true
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT is_empty(
  $$SELECT id FROM public.memberships$$,
  'memberships_select_own: guestB sees 0 of guestA memberships'
);

SELECT throws_ok(
  format(
    $$SELECT public.rpc_wallet_get_card(%L::uuid)$$,
    current_setting('test.guest_a_card_id')
  ),
  'P0001',
  NULL,
  'rpc_wallet_get_card: guestB cannot access guestA card (P0001)'
);

-- 13. owner.sela melihat 0 kartu milik guestA via RLS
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

SELECT is_empty(
  format(
    $$SELECT id FROM public.memberships WHERE id = %L::uuid$$,
    current_setting('test.guest_a_card_id')
  ),
  'memberships_select_own: owner.sela sees 0 of guestA memberships'
);

-- 14. kasir.kemang melihat 0 kartu milik guestA via RLS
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

SELECT is_empty(
  format(
    $$SELECT id FROM public.memberships WHERE id = %L::uuid$$,
    current_setting('test.guest_a_card_id')
  ),
  'memberships_select_own: kasir.kemang sees 0 of guestA memberships'
);

RESET ROLE;

SELECT * FROM finish(true);

ROLLBACK;
