-- Seed sintetik idempoten (@example.test) yang selaras 1:1 dengan tests/fixtures/identities.ts.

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
