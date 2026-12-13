BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(10);

-- 1. idempotency_keys tidak boleh memiliki grant SELECT/INSERT/UPDATE/DELETE ke anon/authenticated
SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.idempotency_keys', p))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p
  ),
  false,
  'idempotency_keys: zero privileges for anon and authenticated'
);

-- 2. anon tidak dapat mengeksekusi RPC onboarding
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE anon;

SELECT throws_ok(
  $$SELECT public.rpc_list_staff_merchants()$$,
  '42501',
  NULL,
  'anonDenied: anon cannot execute rpc_list_staff_merchants'
);

SELECT throws_ok(
  $$SELECT public.rpc_admin_list_merchants()$$,
  '42501',
  NULL,
  'anonDenied: anon cannot execute rpc_admin_list_merchants'
);

-- 3. tamu anonim ditolak oleh RPC penerimaan undangan dan RPC admin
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
  $$
    SELECT public.rpc_accept_invitation(
      '\x0101010101010101010101010101010101010101010101010101010101010101'::bytea,
      'c0000000-0000-4000-8000-000000000001'::uuid,
      '\x0101010101010101010101010101010101010101010101010101010101010101'::bytea,
      'd0000000-0000-4000-8000-000000000001'::uuid
    )
  $$,
  'P0001',
  NULL,
  'guestDenied: anonymous guest cannot accept invitation'
);

-- 4. owner.sela ditolak menagih / mengakses endpoint admin dan ditolak mengakses Teh Rona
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
    SELECT public.rpc_admin_set_outlet_subscription(
      '30000000-0000-4000-8000-000000000001'::uuid,
      150000,
      now() + interval '14 days',
      'c0000000-0000-4000-8000-000000000002'::uuid,
      '\x0202020202020202020202020202020202020202020202020202020202020202'::bytea,
      'd0000000-0000-4000-8000-000000000002'::uuid
    )
  $$,
  'P0001',
  NULL,
  'ownerCannotBill: owner.sela denied rpc_admin_set_outlet_subscription'
);

SELECT throws_ok(
  $$
    SELECT public.rpc_admin_record_payment(
      '30000000-0000-4000-8000-000000000001'::uuid,
      150000,
      'REF-OWNER-DENIED',
      now(),
      now() + interval '30 days',
      'c0000000-0000-4000-8000-000000000003'::uuid,
      '\x0303030303030303030303030303030303030303030303030303030303030303'::bytea,
      'd0000000-0000-4000-8000-000000000003'::uuid
    )
  $$,
  'P0001',
  NULL,
  'ownerCannotBill: owner.sela denied rpc_admin_record_payment'
);

SELECT throws_ok(
  $$
    SELECT public.rpc_get_merchant_detail('20000000-0000-4000-8000-000000000002'::uuid)
  $$,
  'P0001',
  NULL,
  'crossTenantDenied: owner.sela denied rpc_get_merchant_detail for Teh Rona'
);

-- 5. kasir dicabut ditolak oleh rpc_list_staff_merchants
RESET ROLE;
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

SELECT throws_ok(
  $$SELECT public.rpc_list_staff_merchants()$$,
  'P0001',
  NULL,
  'revokedCashierDenied: revoked.sela denied rpc_list_staff_merchants'
);

-- 6. keunikan referensi pembayaran per outlet ditolak untuk admin saat duplikat
RESET ROLE;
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

SELECT throws_ok(
  $$
    SELECT public.rpc_admin_record_payment(
      '30000000-0000-4000-8000-000000000001'::uuid,
      150000,
      'SEED-KMG-001',
      now(),
      now() + interval '30 days',
      'c0000000-0000-4000-8000-000000000004'::uuid,
      '\x0404040404040404040404040404040404040404040404040404040404040404'::bytea,
      'd0000000-0000-4000-8000-000000000004'::uuid
    )
  $$,
  'P0001',
  NULL,
  'paymentReferenceUnique: duplicate reference SEED-KMG-001 on Kemang rejected'
);

-- 7. admin berhasil melihat daftar merchant tanpa token_hash
SELECT ok(
  jsonb_array_length((public.rpc_admin_list_merchants(NULL, NULL, NULL, 25)) -> 'items') >= 2,
  'adminListMerchants: admin lists at least 2 seeded merchants'
);

RESET ROLE;

SELECT * FROM finish(true);

ROLLBACK;
