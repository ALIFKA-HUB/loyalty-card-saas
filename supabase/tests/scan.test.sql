BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(22);

-- Fixture dasar idempoten agar pengujian tetap mandiri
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
VALUES
  (
    '10000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000000',
    'authenticated',
    'authenticated',
    'kasir.kemang@example.test',
    '',
    now(),
    false,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000000',
    'authenticated',
    'authenticated',
    'kasir.cipete@example.test',
    '',
    now(),
    false,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000005',
    '00000000-0000-4000-8000-000000000000',
    'authenticated',
    'authenticated',
    'revoked.sela@example.test',
    '',
    now(),
    false,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000008',
    '00000000-0000-4000-8000-000000000000',
    'authenticated',
    'authenticated',
    'pelanggan@example.test',
    '',
    now(),
    false,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000009',
    '00000000-0000-4000-8000-000000000000',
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
  ),
  (
    '10000000-0000-4000-8000-000000000095',
    '00000000-0000-4000-8000-000000000000',
    'authenticated',
    'authenticated',
    'other.scan@example.test',
    '',
    now(),
    false,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.wallets (id, user_id, state, merged_into_id)
VALUES
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000008', 'active', NULL),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000009', 'active', NULL),
  ('40000000-0000-4000-8000-000000000095', '10000000-0000-4000-8000-000000000095', 'active', NULL)
ON CONFLICT DO NOTHING;

INSERT INTO public.merchants (id, name, slug, state)
VALUES
  ('20000000-0000-4000-8000-000000000001', 'Kopi Sela', 'kopi-sela', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO public.outlets (id, merchant_id, name, timezone, state)
VALUES
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Kemang', 'Asia/Jakarta', 'active'),
  ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'Cipete', 'Asia/Jakarta', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO public.staff (id, user_id, merchant_id, outlet_id, role, active)
VALUES
  ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'cashier', true),
  ('60000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'cashier', true),
  ('60000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'cashier', false)
ON CONFLICT DO NOTHING;

INSERT INTO public.programs (id, merchant_id, mode, step_idr, terms, published_at)
VALUES (
  'c2000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'stamp_item',
  NULL,
  '1 stamp per item Kopi Sela.',
  now()
)
ON CONFLICT (merchant_id) DO UPDATE
SET published_at = COALESCE(public.programs.published_at, EXCLUDED.published_at);

INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance)
SELECT
  'd5000000-0000-4000-8000-000000000001'::uuid,
  '40000000-0000-4000-8000-000000000002'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  2
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT DO NOTHING;

INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance)
SELECT
  'd5000000-0000-4000-8000-000000000002'::uuid,
  '40000000-0000-4000-8000-000000000095'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  0
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT DO NOTHING;

SELECT set_config(
  'test.guest_card_id',
  (
    SELECT id::text
    FROM public.memberships
    WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
      AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
      AND merged_into_id IS NULL
    LIMIT 1
  ),
  true
);

SELECT set_config(
  'test.other_card_id',
  (
    SELECT id::text
    FROM public.memberships
    WHERE wallet_id = '40000000-0000-4000-8000-000000000095'::uuid
      AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
      AND merged_into_id IS NULL
    LIMIT 1
  ),
  true
);

-- 1 & 2. Zero write dan zero direct SELECT privileges pada scan_sessions & rate_buckets untuk anon & authenticated
SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.' || t, p))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['scan_sessions', 'rate_buckets']) AS t
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p
  ),
  false,
  'scan_sessions & rate_buckets: zero write privileges for anon and authenticated'
);

SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.' || t, 'SELECT'))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['scan_sessions', 'rate_buckets']) AS t
  ),
  false,
  'scan_sessions & rate_buckets: zero direct SELECT privileges for anon and authenticated'
);

-- 3–5. Akses langsung ditolak (42501) bagi anon & authenticated
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE anon;

SELECT throws_ok(
  $$SELECT id FROM public.scan_sessions$$,
  '42501',
  NULL,
  'anonDenied: anon cannot SELECT public.scan_sessions'
);

RESET ROLE;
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

SELECT throws_ok(
  $$SELECT id FROM public.scan_sessions$$,
  '42501',
  NULL,
  'authenticatedDenied: authenticated cannot SELECT public.scan_sessions directly'
);

SELECT throws_ok(
  $$SELECT id FROM public.rate_buckets$$,
  '42501',
  NULL,
  'authenticatedDenied: authenticated cannot SELECT public.rate_buckets directly'
);

-- 6–9. RLS realtime.messages aktif, hanya SELECT authenticated lewat can_subscribe_scan, tanpa kebijakan tulis
RESET ROLE;

SELECT is(
  (
    SELECT c.relrowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'realtime' AND c.relname = 'messages'
  ),
  true,
  'realtime.messages has RLS enabled'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_policies p
    WHERE p.schemaname = 'realtime'
      AND p.tablename = 'messages'
      AND p.cmd = 'SELECT'
      AND p.roles @> ARRAY['authenticated'::name]
      AND p.qual LIKE '%can_subscribe_scan%'
  ),
  1,
  'realtime.messages has SELECT policy for authenticated guarded by can_subscribe_scan'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_policies p
    WHERE p.schemaname = 'realtime'
      AND p.tablename = 'messages'
      AND p.cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      AND p.roles && ARRAY['anon'::name, 'authenticated'::name]
  ),
  0,
  'realtime.messages has zero write policies for anon or authenticated'
);

SELECT is(
  has_function_privilege('anon', 'public.can_subscribe_scan(text)', 'EXECUTE'),
  false,
  'can_subscribe_scan: anon has zero EXECUTE privilege'
);

-- 10 & 11. Partial unique indexes uq_scan_sessions_active_membership & uq_scan_sessions_open_code
INSERT INTO public.scan_sessions (
  id,
  merchant_id,
  membership_id,
  purpose,
  token_hash,
  code_hash,
  state,
  expires_at
)
VALUES (
  'e5000000-0000-4000-8000-000000000001'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  current_setting('test.guest_card_id')::uuid,
  'earn',
  '\xaaaa000000000000000000000000000000000000000000000000000000000001'::bytea,
  '\xbbbb000000000000000000000000000000000000000000000000000000000001'::bytea,
  'open',
  now() + interval '90 seconds'
);

SELECT throws_ok(
  format(
    $$
      INSERT INTO public.scan_sessions (
        merchant_id,
        membership_id,
        purpose,
        token_hash,
        code_hash,
        state,
        expires_at
      )
      VALUES (
        '20000000-0000-4000-8000-000000000001'::uuid,
        %L::uuid,
        'earn',
        '\xaaaa000000000000000000000000000000000000000000000000000000000002'::bytea,
        '\xbbbb000000000000000000000000000000000000000000000000000000000002'::bytea,
        'open',
        now() + interval '90 seconds'
      )
    $$,
    current_setting('test.guest_card_id')
  ),
  '23505',
  NULL,
  'uq_scan_sessions_active_membership rejects second open/claimed row for same membership'
);

SELECT throws_ok(
  format(
    $$
      INSERT INTO public.scan_sessions (
        merchant_id,
        membership_id,
        purpose,
        token_hash,
        code_hash,
        state,
        expires_at
      )
      VALUES (
        '20000000-0000-4000-8000-000000000001'::uuid,
        %L::uuid,
        'earn',
        '\xaaaa000000000000000000000000000000000000000000000000000000000003'::bytea,
        '\xbbbb000000000000000000000000000000000000000000000000000000000001'::bytea,
        'open',
        now() + interval '90 seconds'
      )
    $$,
    current_setting('test.other_card_id')
  ),
  '23505',
  NULL,
  'uq_scan_sessions_open_code rejects duplicate open code_hash within same merchant'
);

-- 12–14. can_subscribe_scan untuk pemilik kartu, pelanggan lain, dan topik cacat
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
  public.can_subscribe_scan('scan:e5000000-0000-4000-8000-000000000001'),
  true,
  'can_subscribe_scan: returns true for card owner'
);

SELECT is(
  public.can_subscribe_scan('invalid-topic'),
  false,
  'can_subscribe_scan: returns false for malformed topic'
);

RESET ROLE;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000095',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT is(
  public.can_subscribe_scan('scan:e5000000-0000-4000-8000-000000000001'),
  false,
  'can_subscribe_scan: returns false for another customer'
);

-- 15 & 16. rpc_scan_claim berhasil sekali lalu klaim kedua mengembalikan 409 SCAN_USED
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

SELECT is(
  (
    public.rpc_scan_claim(
      '30000000-0000-4000-8000-000000000001'::uuid,
      '\xaaaa000000000000000000000000000000000000000000000000000000000001'::bytea,
      NULL::bytea
    ) ->> 'status'
  )::int,
  200,
  'rpc_scan_claim: first claim succeeds with status 200'
);

RESET ROLE;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000004',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT is(
  (
    SELECT jsonb_build_object(
      'status', (res ->> 'status')::int,
      'code', res -> 'error' ->> 'code'
    )
    FROM (
      SELECT public.rpc_scan_claim(
        '30000000-0000-4000-8000-000000000002'::uuid,
        '\xaaaa000000000000000000000000000000000000000000000000000000000001'::bytea,
        NULL::bytea
      ) AS res
    ) q
  ),
  jsonb_build_object('status', 409, 'code', 'SCAN_USED'),
  'rpc_scan_claim: second claim returns 409 SCAN_USED'
);

-- 17–19. can_subscribe_scan untuk pengklaim aktif, kasir lain, dan kasir dicabut
SELECT is(
  public.can_subscribe_scan('scan:e5000000-0000-4000-8000-000000000001'),
  false,
  'can_subscribe_scan: returns false for another cashier'
);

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

SELECT is(
  public.can_subscribe_scan('scan:e5000000-0000-4000-8000-000000000001'),
  true,
  'can_subscribe_scan: returns true for active claimer'
);

RESET ROLE;
INSERT INTO public.scan_sessions (
  id,
  merchant_id,
  membership_id,
  purpose,
  token_hash,
  code_hash,
  state,
  expires_at,
  claimed_by,
  outlet_id,
  claim_until
)
VALUES (
  'e5000000-0000-4000-8000-000000000002'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  current_setting('test.other_card_id')::uuid,
  'earn',
  '\xaaaa000000000000000000000000000000000000000000000000000000000004'::bytea,
  '\xbbbb000000000000000000000000000000000000000000000000000000000004'::bytea,
  'claimed',
  now() + interval '90 seconds',
  '10000000-0000-4000-8000-000000000005'::uuid,
  '30000000-0000-4000-8000-000000000001'::uuid,
  now() + interval '120 seconds'
);

SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000005',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT is(
  public.can_subscribe_scan('scan:e5000000-0000-4000-8000-000000000002'),
  false,
  'can_subscribe_scan: returns false for revoked cashier'
);

-- 20–22. rpc_wallet_confirm_merge memblokir saat claimed (SCAN_BUSY) dan membatalkan open scan saat merge sukses
RESET ROLE;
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

SELECT set_config(
  'test.merge_intent_id',
  (public.rpc_wallet_create_merge_intent('\xdeadbeef01'::bytea)) -> 'data' ->> 'id',
  true
);

RESET ROLE;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000008',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT set_config(
  'test.merge_version',
  (
    public.rpc_wallet_get_merge_preview(
      current_setting('test.merge_intent_id')::uuid,
      '\xdeadbeef01'::bytea
    ) ->> 'version'
  ),
  true
);

SELECT throws_ok(
  format(
    $$
      SELECT public.rpc_wallet_confirm_merge(
        %L::uuid,
        '\xdeadbeef01'::bytea,
        %s
      )
    $$,
    current_setting('test.merge_intent_id'),
    current_setting('test.merge_version')
  ),
  'P0001',
  NULL,
  'rpc_wallet_confirm_merge: throws 409 SCAN_BUSY while guest card has active claimed scan'
);

RESET ROLE;
UPDATE public.scan_sessions
SET state = 'cancelled', updated_at = now()
WHERE id = 'e5000000-0000-4000-8000-000000000001'::uuid;

INSERT INTO public.scan_sessions (
  id,
  merchant_id,
  membership_id,
  purpose,
  token_hash,
  code_hash,
  state,
  expires_at
)
VALUES (
  'e5000000-0000-4000-8000-000000000003'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  current_setting('test.guest_card_id')::uuid,
  'earn',
  '\xaaaa000000000000000000000000000000000000000000000000000000000005'::bytea,
  '\xbbbb000000000000000000000000000000000000000000000000000000000005'::bytea,
  'open',
  now() + interval '90 seconds'
);

SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000008',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT is(
  (
    public.rpc_wallet_confirm_merge(
      current_setting('test.merge_intent_id')::uuid,
      '\xdeadbeef01'::bytea,
      current_setting('test.merge_version')::int
    ) ->> 'status'
  )::int,
  200,
  'rpc_wallet_confirm_merge: succeeds once claimed scan is cleared even if open scan exists'
);

RESET ROLE;

SELECT is(
  (
    SELECT ss.state
    FROM public.scan_sessions ss
    WHERE ss.id = 'e5000000-0000-4000-8000-000000000003'::uuid
  ),
  'cancelled',
  'rpc_wallet_confirm_merge: cancels open scan on guest card in same commit'
);

SELECT * FROM finish(true);

ROLLBACK;
