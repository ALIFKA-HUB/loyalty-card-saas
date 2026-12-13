BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(8);

-- 1. Zero write privileges pada public.review_cases untuk anon dan authenticated
SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.review_cases', p))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'SELECT']) AS p
  ),
  false,
  'review_cases: zero direct privileges for anon and authenticated'
);

-- 2. Siapkan program & kartu uji (saldo 8) serta transaksi sale (+5 -> 13) untuk uji pembatalan & kasus
INSERT INTO public.programs (id, merchant_id, mode, step_idr, terms, published_at)
VALUES (
  'c2000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'stamp_item',
  NULL,
  '1 stamp per item.',
  now() - interval '7 days'
)
ON CONFLICT (merchant_id) DO UPDATE
SET mode = 'stamp_item',
    step_idr = NULL,
    published_at = now() - interval '7 days';

INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance)
SELECT
  'd8000000-0000-4000-8000-000000000001'::uuid,
  '40000000-0000-4000-8000-000000000001'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  2
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT DO NOTHING;

INSERT INTO public.transactions (
  id, merchant_id, outlet_id, membership_id, actor_id, kind,
  receipt, business_date, occurred_at, paid, eligible_items, earned, spent, snapshot
)
VALUES (
  'a8000000-0000-4000-8000-000000000001'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  '30000000-0000-4000-8000-000000000001'::uuid,
  'd8000000-0000-4000-8000-000000000001'::uuid,
  '10000000-0000-4000-8000-000000000003'::uuid,
  'sale',
  'REV-INSUFF-01',
  (now() AT TIME ZONE 'Asia/Jakarta')::date,
  now(),
  true,
  5,
  5,
  0,
  '{"balance_before":0,"balance_after":5}'::jsonb
);

-- 3. Kasir ditolak memanggil rpc_tx_reverse (403)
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
    SELECT public.rpc_tx_reverse(
      'a8000000-0000-4000-8000-000000000001'::uuid,
      'Salah input kasir',
      'c8000000-0000-4000-8000-000000000001'::uuid,
      '\xc800000000000000000000000000000000000000000000000000000000000001'::bytea,
      'd8000000-0000-4000-8000-000000000099'::uuid
    )
  $$,
  'P0001',
  NULL,
  'cashierReverseDenied: cashier cannot reverse transaction'
);

-- 4–5. Owner membatalkan transaksi saat saldo (2) < earned (5) -> mengembalikan 202 dan tepat 1 review_case open, saldo tetap 2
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

SELECT set_config(
  'test.case_res_1',
  (
    public.rpc_tx_reverse(
      'a8000000-0000-4000-8000-000000000001'::uuid,
      'Saldo tidak cukup uji kasus',
      'c8000000-0000-4000-8000-000000000002'::uuid,
      '\xc800000000000000000000000000000000000000000000000000000000000002'::bytea,
      'd8000000-0000-4000-8000-000000000098'::uuid
    )::text
  ),
  true
);

SELECT is(
  (current_setting('test.case_res_1')::jsonb ->> 'status')::int,
  202,
  'insufficientCreatesOneCase: reverse returns 202 when balance would become negative'
);

SELECT is(
  (
    public.rpc_tx_reverse(
      'a8000000-0000-4000-8000-000000000001'::uuid,
      'Ulangi pembatalan saldo kurang',
      'c8000000-0000-4000-8000-000000000003'::uuid,
      '\xc800000000000000000000000000000000000000000000000000000000000003'::bytea,
      'd8000000-0000-4000-8000-000000000097'::uuid
    ) -> 'data' ->> 'case_id'
  ),
  (current_setting('test.case_res_1')::jsonb -> 'data' ->> 'case_id'),
  'insufficientCreatesOneCase: repeated reverse returns the identical case_id'
);

RESET ROLE;

SELECT is(
  (SELECT balance FROM public.memberships WHERE id = 'd8000000-0000-4000-8000-000000000001'::uuid),
  2::bigint,
  'insufficientCreatesOneCase: balance remains untouched at 2'
);

-- 6. Admin menyelesaikan kasus tanpa mengubah saldo
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000001',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);
SET LOCAL ROLE authenticated;

SELECT is(
  (
    public.rpc_admin_resolve_case(
      (current_setting('test.case_res_1')::jsonb -> 'data' ->> 'case_id')::uuid,
      'Disepakati saldo tetap dipertahankan bersama pemilik.',
      1,
      'c8000000-0000-4000-8000-000000000004'::uuid,
      '\xc800000000000000000000000000000000000000000000000000000000000004'::bytea,
      'd8000000-0000-4000-8000-000000000096'::uuid
    ) -> 'data' ->> 'state'
  ),
  'resolved',
  'adminResolutionKeepsBalance: admin resolves review case cleanly'
);

RESET ROLE;

SELECT is(
  (SELECT balance FROM public.memberships WHERE id = 'd8000000-0000-4000-8000-000000000001'::uuid),
  2::bigint,
  'adminResolutionKeepsBalance: resolving case does not alter balance'
);

-- 7. Saat saldo ditambah menjadi 10 (>= 5), owner dapat membatalkan transaksi asal tepat satu kali
UPDATE public.memberships SET balance = 10 WHERE id = 'd8000000-0000-4000-8000-000000000001'::uuid;

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '10000000-0000-4000-8000-000000000002',
    'role', 'authenticated',
    'is_anonymous', false
  )::text,
  true
);

SELECT is(
  (
    public.rpc_tx_reverse(
      'a8000000-0000-4000-8000-000000000001'::uuid,
      'Pembatalan setelah saldo cukup',
      'c8000000-0000-4000-8000-000000000005'::uuid,
      '\xc800000000000000000000000000000000000000000000000000000000000005'::bytea,
      'd8000000-0000-4000-8000-000000000095'::uuid
    ) -> 'data' ->> 'balance_after'
  )::int,
  5,
  'reverseAfterSufficientBalance: deducts 5 from 10 leaving 5'
);

SELECT * FROM finish(true);

ROLLBACK;
