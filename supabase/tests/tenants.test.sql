BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(52);

-- Idempotent synthetic fixtures matching tests/fixtures/identities.ts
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
    '10000000-0000-4000-8000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'admin@loyalty.example.test',
    '',
    now(),
    false,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'owner.sela@example.test',
    '',
    now(),
    false,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000003',
    '00000000-0000-0000-0000-000000000000',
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
    '00000000-0000-0000-0000-000000000000',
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
    '00000000-0000-0000-0000-000000000000',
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
    '10000000-0000-4000-8000-000000000006',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'owner.rona@example.test',
    '',
    now(),
    false,
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000007',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'kasir.rona@example.test',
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
    '00000000-0000-0000-0000-000000000000',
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

INSERT INTO public.platform_admins (id, user_id, active)
VALUES
  (
    '50000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000001',
    true
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.wallets (id, user_id, state, merged_into_id)
VALUES
  (
    '40000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000008',
    'active',
    NULL
  ),
  (
    '40000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000009',
    'active',
    NULL
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.merchants (id, name, slug, state)
VALUES
  (
    '20000000-0000-4000-8000-000000000001',
    'Kopi Sela',
    'kopi-sela',
    'active'
  ),
  (
    '20000000-0000-4000-8000-000000000002',
    'Teh Rona',
    'teh-rona',
    'active'
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.outlets (id, merchant_id, name, timezone, state)
VALUES
  (
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    'Kemang',
    'Asia/Jakarta',
    'active'
  ),
  (
    '30000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000001',
    'Cipete',
    'Asia/Jakarta',
    'active'
  ),
  (
    '30000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000002',
    'Menteng',
    'Asia/Jakarta',
    'active'
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.staff (id, user_id, merchant_id, outlet_id, role, active)
VALUES
  (
    '60000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000001',
    NULL,
    'owner',
    true
  ),
  (
    '60000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000003',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    'cashier',
    true
  ),
  (
    '60000000-0000-4000-8000-000000000003',
    '10000000-0000-4000-8000-000000000004',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000002',
    'cashier',
    true
  ),
  (
    '60000000-0000-4000-8000-000000000004',
    '10000000-0000-4000-8000-000000000005',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    'cashier',
    false
  ),
  (
    '60000000-0000-4000-8000-000000000005',
    '10000000-0000-4000-8000-000000000006',
    '20000000-0000-4000-8000-000000000002',
    NULL,
    'owner',
    true
  ),
  (
    '60000000-0000-4000-8000-000000000006',
    '10000000-0000-4000-8000-000000000007',
    '20000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000003',
    'cashier',
    true
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.subscriptions (id, outlet_id, monthly_idr, trial_ends_at, state, paid_until)
VALUES
  (
    '70000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    150000,
    now() + interval '14 days',
    'trial',
    NULL
  ),
  (
    '70000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000002',
    150000,
    now() + interval '14 days',
    'trial',
    NULL
  ),
  (
    '70000000-0000-4000-8000-000000000003',
    '30000000-0000-4000-8000-000000000003',
    150000,
    now() + interval '14 days',
    'trial',
    NULL
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.invitations (
  id,
  merchant_id,
  outlet_id,
  role,
  email_normalized,
  token_hash,
  expires_at
)
VALUES
  (
    '80000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    'cashier',
    'calon.sela@example.test',
    '\x0101010101010101010101010101010101010101010101010101010101010101'::bytea,
    now() + interval '72 hours'
  ),
  (
    '80000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000003',
    'cashier',
    'calon.rona@example.test',
    '\x0202020202020202020202020202020202020202020202020202020202020202'::bytea,
    now() + interval '72 hours'
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.payments (
  id,
  outlet_id,
  amount_idr,
  reference,
  paid_at,
  covers_until,
  admin_id
)
VALUES
  (
    '90000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    150000,
    'SEED-KMG-001',
    now(),
    now() + interval '30 days',
    '10000000-0000-4000-8000-000000000001'
  ),
  (
    '90000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000003',
    150000,
    'SEED-MNT-001',
    now(),
    now() + interval '30 days',
    '10000000-0000-4000-8000-000000000001'
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.audit_events (
  id,
  actor_id,
  merchant_id,
  outlet_id,
  action,
  entity_type,
  entity_id,
  request_id,
  detail
)
VALUES
  (
    'a0000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    'outlet.seeded',
    'outlet',
    '30000000-0000-4000-8000-000000000001',
    'b0000000-0000-4000-8000-000000000001',
    '{"source":"seed"}'::jsonb
  ),
  (
    'a0000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000006',
    '20000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000003',
    'outlet.seeded',
    'outlet',
    '30000000-0000-4000-8000-000000000003',
    'b0000000-0000-4000-8000-000000000002',
    '{"source":"seed"}'::jsonb
  )
ON CONFLICT DO NOTHING;

-- =========================================================================
-- 1. ownerAReadsA
-- =========================================================================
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

SELECT results_eq(
  $$SELECT id FROM public.merchants ORDER BY id$$,
  ARRAY['20000000-0000-4000-8000-000000000001'::uuid],
  'ownerAReadsA: owner.sela reads only Kopi Sela from merchants'
);

SELECT results_eq(
  $$SELECT id FROM public.outlets ORDER BY id$$,
  ARRAY[
    '30000000-0000-4000-8000-000000000001'::uuid,
    '30000000-0000-4000-8000-000000000002'::uuid
  ],
  'ownerAReadsA: owner.sela reads Kemang and Cipete outlets and zero Teh Rona outlets'
);

SELECT is(
  public.is_owner('20000000-0000-4000-8000-000000000001'::uuid),
  true,
  'ownerAReadsA: is_owner(kopi_sela) is true'
);

SELECT is(
  public.is_owner('20000000-0000-4000-8000-000000000002'::uuid),
  false,
  'ownerAReadsA: is_owner(teh_rona) is false'
);

SELECT is(
  public.can_operate('30000000-0000-4000-8000-000000000001'::uuid),
  true,
  'ownerAReadsA: can_operate(kemang) is true'
);

SELECT is(
  public.can_operate('30000000-0000-4000-8000-000000000003'::uuid),
  false,
  'ownerAReadsA: can_operate(menteng) is false'
);

SELECT results_eq(
  $$SELECT id FROM public.invitations ORDER BY id$$,
  ARRAY['80000000-0000-4000-8000-000000000001'::uuid],
  'ownerAReadsA: owner.sela reads only Kopi Sela invitations'
);

SELECT results_eq(
  $$SELECT id FROM public.subscriptions ORDER BY id$$,
  ARRAY[
    '70000000-0000-4000-8000-000000000001'::uuid,
    '70000000-0000-4000-8000-000000000002'::uuid
  ],
  'ownerAReadsA: owner.sela reads only Kopi Sela subscriptions'
);

SELECT results_eq(
  $$SELECT id FROM public.audit_events ORDER BY id$$,
  ARRAY['a0000000-0000-4000-8000-000000000001'::uuid],
  'ownerAReadsA: owner.sela reads only Kopi Sela audit_events'
);

SELECT is_empty(
  $$SELECT id FROM public.payments$$,
  'ownerAReadsA: owner.sela cannot read platform payments'
);

-- =========================================================================
-- 2. cashierCannotReadSibling
-- =========================================================================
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

SELECT results_eq(
  $$SELECT id FROM public.outlets ORDER BY id$$,
  ARRAY['30000000-0000-4000-8000-000000000001'::uuid],
  'cashierCannotReadSibling: kasir.kemang reads only Kemang outlet'
);

SELECT is_empty(
  $$SELECT id FROM public.invitations$$,
  'cashierCannotReadSibling: kasir.kemang cannot read invitations'
);

SELECT is_empty(
  $$SELECT id FROM public.subscriptions$$,
  'cashierCannotReadSibling: kasir.kemang cannot read subscriptions'
);

SELECT is_empty(
  $$SELECT id FROM public.audit_events$$,
  'cashierCannotReadSibling: kasir.kemang cannot read audit_events'
);

SELECT is_empty(
  $$SELECT id FROM public.payments$$,
  'cashierCannotReadSibling: kasir.kemang cannot read payments'
);

SELECT results_eq(
  $$SELECT id FROM public.staff ORDER BY id$$,
  ARRAY['60000000-0000-4000-8000-000000000002'::uuid],
  'cashierCannotReadSibling: kasir.kemang reads only own active staff row'
);

SELECT is(
  public.can_operate('30000000-0000-4000-8000-000000000001'::uuid),
  true,
  'cashierCannotReadSibling: can_operate(kemang) is true'
);

SELECT is(
  public.can_operate('30000000-0000-4000-8000-000000000002'::uuid),
  false,
  'cashierCannotReadSibling: can_operate(cipete) is false'
);

SELECT is(
  public.is_owner('20000000-0000-4000-8000-000000000001'::uuid),
  false,
  'cashierCannotReadSibling: is_owner(kopi_sela) is false'
);

-- =========================================================================
-- 3. guestDenied
-- =========================================================================
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE anon;

SELECT throws_ok(
  $$SELECT id FROM public.merchants$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on merchants (42501)'
);

SELECT throws_ok(
  $$SELECT id FROM public.outlets$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on outlets (42501)'
);

SELECT throws_ok(
  $$SELECT id FROM public.staff$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on staff (42501)'
);

SELECT throws_ok(
  $$SELECT id FROM public.wallets$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on wallets (42501)'
);

SELECT throws_ok(
  $$SELECT id FROM public.invitations$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on invitations (42501)'
);

SELECT throws_ok(
  $$SELECT id FROM public.subscriptions$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on subscriptions (42501)'
);

SELECT throws_ok(
  $$SELECT id FROM public.payments$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on payments (42501)'
);

SELECT throws_ok(
  $$SELECT id FROM public.audit_events$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on audit_events (42501)'
);

SELECT throws_ok(
  $$SELECT id FROM public.platform_admins$$,
  '42501',
  NULL,
  'guestDenied: anon is denied SELECT on platform_admins (42501)'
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

SELECT is_empty(
  $$SELECT id FROM public.merchants$$,
  'guestDenied: anonymous guest reads 0 merchants rows'
);

SELECT is_empty(
  $$SELECT id FROM public.outlets$$,
  'guestDenied: anonymous guest reads 0 outlets rows'
);

SELECT is_empty(
  $$SELECT id FROM public.staff$$,
  'guestDenied: anonymous guest reads 0 staff rows'
);

SELECT is_empty(
  $$SELECT id FROM public.invitations$$,
  'guestDenied: anonymous guest reads 0 invitations rows'
);

SELECT is_empty(
  $$SELECT id FROM public.subscriptions$$,
  'guestDenied: anonymous guest reads 0 subscriptions rows'
);

SELECT is_empty(
  $$SELECT id FROM public.payments$$,
  'guestDenied: anonymous guest reads 0 payments rows'
);

SELECT is_empty(
  $$SELECT id FROM public.audit_events$$,
  'guestDenied: anonymous guest reads 0 audit_events rows'
);

SELECT is_empty(
  $$SELECT id FROM public.platform_admins$$,
  'guestDenied: anonymous guest reads 0 platform_admins rows'
);

SELECT is(
  public.can_operate('30000000-0000-4000-8000-000000000001'::uuid),
  false,
  'guestDenied: anonymous guest can_operate(kemang) is false'
);

SELECT is(
  public.is_owner('20000000-0000-4000-8000-000000000001'::uuid),
  false,
  'guestDenied: anonymous guest is_owner(kopi_sela) is false'
);

SELECT results_eq(
  $$SELECT id FROM public.wallets ORDER BY id$$,
  ARRAY['40000000-0000-4000-8000-000000000002'::uuid],
  'guestDenied: anonymous guest reads only own wallet'
);

RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);

SELECT is_empty(
  $$
    SELECT grantee, table_name, privilege_type
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated')
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
      AND table_name IN (
        'wallets', 'platform_admins', 'merchants', 'outlets',
        'staff', 'invitations', 'subscriptions', 'payments', 'audit_events'
      )
  $$,
  'guestDenied: role_table_grants has zero INSERT/UPDATE/DELETE grants for anon or authenticated'
);

SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.' || t, p))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY[
      'wallets', 'platform_admins', 'merchants', 'outlets',
      'staff', 'invitations', 'subscriptions', 'payments', 'audit_events'
    ]) AS t
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p
  ),
  false,
  'guestDenied: has_table_privilege confirms zero write privileges for anon and authenticated'
);

SELECT is(
  (
    SELECT bool_or(has_table_privilege('anon', 'public.' || t, 'SELECT'))
    FROM unnest(ARRAY[
      'wallets', 'platform_admins', 'merchants', 'outlets',
      'staff', 'invitations', 'subscriptions', 'payments', 'audit_events'
    ]) AS t
  ),
  false,
  'guestDenied: has_table_privilege confirms zero SELECT privileges for anon'
);

-- =========================================================================
-- 4. crossTenantForeignKey
-- =========================================================================
SELECT throws_ok(
  $$
    INSERT INTO public.staff (user_id, merchant_id, outlet_id, role, active)
    VALUES (
      '10000000-0000-4000-8000-000000000008',
      '20000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000003',
      'cashier',
      true
    )
  $$,
  '23503',
  NULL,
  'crossTenantForeignKey: staff rejects Kopi Sela with Teh Rona outlet Menteng (23503)'
);

SELECT throws_ok(
  $$
    INSERT INTO public.invitations (
      merchant_id,
      outlet_id,
      role,
      email_normalized,
      token_hash,
      expires_at
    )
    VALUES (
      '20000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000003',
      'cashier',
      'cross.tenant@example.test',
      '\xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'::bytea,
      now() + interval '72 hours'
    )
  $$,
  '23503',
  NULL,
  'crossTenantForeignKey: invitations rejects Kopi Sela with Teh Rona outlet Menteng (23503)'
);

SELECT throws_ok(
  $$
    UPDATE public.merchants
    SET closing_outlet_id = '30000000-0000-4000-8000-000000000003'
    WHERE id = '20000000-0000-4000-8000-000000000001'
  $$,
  '23503',
  NULL,
  'crossTenantForeignKey: merchants.closing_outlet_id rejects Menteng for Kopi Sela (23503)'
);

-- =========================================================================
-- 5. revokedStaffDenied
-- =========================================================================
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
  public.can_operate('30000000-0000-4000-8000-000000000001'::uuid),
  false,
  'revokedStaffDenied: revoked.sela can_operate(kemang) is false'
);

SELECT is(
  public.is_owner('20000000-0000-4000-8000-000000000001'::uuid),
  false,
  'revokedStaffDenied: revoked.sela is_owner(kopi_sela) is false'
);

SELECT is_empty(
  $$SELECT id FROM public.merchants$$,
  'revokedStaffDenied: revoked.sela reads 0 merchants rows'
);

SELECT is_empty(
  $$SELECT id FROM public.outlets$$,
  'revokedStaffDenied: revoked.sela reads 0 outlets rows'
);

SELECT is_empty(
  $$SELECT id FROM public.staff$$,
  'revokedStaffDenied: revoked.sela reads 0 staff rows'
);

SELECT is_empty(
  $$SELECT id FROM public.invitations$$,
  'revokedStaffDenied: revoked.sela reads 0 invitations rows'
);

SELECT is_empty(
  $$SELECT id FROM public.audit_events$$,
  'revokedStaffDenied: revoked.sela reads 0 audit_events rows'
);

RESET ROLE;

SELECT * FROM finish(true);

ROLLBACK;
