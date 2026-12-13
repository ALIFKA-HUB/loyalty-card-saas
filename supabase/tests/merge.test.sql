BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(10);

-- 1 & 2. Zero write privileges untuk anon & authenticated pada merge_intents & ledger_entries; zero SELECT pada merge_intents
SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.' || t, p))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['merge_intents', 'ledger_entries']) AS t
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p
  ),
  false,
  'merge_intents & ledger_entries: zero write privileges for anon and authenticated'
);

SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.merge_intents', 'SELECT'))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
  ),
  false,
  'merge_intents: zero direct SELECT privileges for anon and authenticated'
);

SELECT is(
  has_table_privilege('anon', 'public.ledger_entries', 'SELECT'),
  false,
  'ledger_entries: zero SELECT privileges for anon'
);

-- 3. Ledger transfer-only constraint (T4.2): jenis selain transfer_in/transfer_out ditolak
SELECT throws_ok(
  $$
    INSERT INTO public.ledger_entries (membership_id, merge_id, kind, delta, balance_after, sequence)
    VALUES (
      gen_random_uuid(),
      gen_random_uuid(),
      'earn',
      1,
      1,
      1
    )
  $$,
  '23514',
  NULL,
  'ledger_entries: T4.2 rejects non-transfer kind (23514)'
);

-- 4. anon ditolak memanggil RPC merge
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE anon;

SELECT throws_ok(
  $$SELECT public.rpc_wallet_create_merge_intent('\x01'::bytea)$$,
  '42501',
  NULL,
  'anonDenied: anon cannot call rpc_wallet_create_merge_intent'
);

-- 5. Akun permanen (pelanggan@example.test) ditolak memulai merge intent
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

SELECT throws_ok(
  $$SELECT public.rpc_wallet_create_merge_intent('\x02'::bytea)$$,
  'P0001',
  NULL,
  'permanentDenied: verified account cannot create merge intent'
);

-- 6–10. Simulasi merge 2 + 8 = 10 antara guest (wallet 0002) dan pelanggan (wallet 0001) dalam rollback
RESET ROLE;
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
  'd2000000-0000-4000-8000-000000000001'::uuid,
  '40000000-0000-4000-8000-000000000002'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  2
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT DO NOTHING;

INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance)
SELECT
  'd2000000-0000-4000-8000-000000000002'::uuid,
  '40000000-0000-4000-8000-000000000001'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  8
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT DO NOTHING;

-- Tamu membuat intent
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
  (public.rpc_wallet_create_merge_intent('\xabcdef01'::bytea)) -> 'data' ->> 'id',
  true
);

-- Pelanggan tujuan membaca pratinjau lalu konfirmasi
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

SELECT is(
  (public.rpc_wallet_get_merge_preview(
    current_setting('test.merge_intent_id')::uuid,
    '\xabcdef01'::bytea
  ) -> 'cards' -> 0 ->> 'result')::int,
  10,
  'previewMerge: guest 2 + target 8 = result 10'
);

SELECT is(
  (public.rpc_wallet_confirm_merge(
    current_setting('test.merge_intent_id')::uuid,
    '\xabcdef01'::bytea,
    1
  )) ->> 'status',
  '200',
  'confirmMerge: succeeds with status 200'
);

RESET ROLE;

SELECT is(
  (
    SELECT sum(le.delta)::bigint
    FROM public.ledger_entries le
    WHERE le.merge_id = current_setting('test.merge_intent_id')::uuid
  ),
  0::bigint,
  'zeroSum: sum(delta) for transfer_in and transfer_out equals 0'
);

SELECT is(
  (
    SELECT w.state
    FROM public.wallets w
    WHERE w.id = '40000000-0000-4000-8000-000000000002'::uuid
  ),
  'merged',
  'sourceWalletDisabled: guest wallet state becomes merged'
);

SELECT * FROM finish(true);

ROLLBACK;
