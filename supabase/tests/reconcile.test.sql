BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(5);

-- 1. Pastikan anon tidak memiliki hak eksekusi rpc_reconcile_balances
SELECT is(
  has_function_privilege('anon', 'public.rpc_reconcile_balances()', 'EXECUTE'),
  false,
  'reconcile: anon cannot execute rpc_reconcile_balances'
);

-- 2. Non-admin (owner merek) ditolak memanggil rpc_reconcile_balances (403)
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
  $$ SELECT public.rpc_reconcile_balances(); $$,
  'P0001',
  NULL,
  'reconcile: non-admin rejected by rpc_reconcile_balances'
);

-- 3. Siapkan program, transaksi, dan kartu uji dengan saldo selaras lalu uji selisih (detectUnbalancedLedger)
RESET ROLE;

INSERT INTO public.programs (id, merchant_id, mode, step_idr, terms, published_at)
VALUES (
  'c9000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'stamp_item',
  NULL,
  '1 stamp per item.',
  now() - interval '7 days'
)
ON CONFLICT (merchant_id) DO NOTHING;

INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance)
SELECT
  'd9000000-0000-4000-8000-000000000001'::uuid,
  '40000000-0000-4000-8000-000000000002'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  5
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT (wallet_id, merchant_id) DO UPDATE
SET balance = EXCLUDED.balance;

-- Sisipkan entri buku besar untuk mencocokkan selisih 5 pada kartu uji tersebut
DO $$
DECLARE
  v_membership_id uuid;
  v_tx_id uuid := 'a9000000-0000-4000-8000-000000000001'::uuid;
  v_current_sum bigint;
BEGIN
  SELECT id INTO v_membership_id
  FROM public.memberships
  WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
    AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid;

  SELECT COALESCE(SUM(delta), 0) INTO v_current_sum
  FROM public.ledger_entries
  WHERE membership_id = v_membership_id;

  IF (5 - v_current_sum) <> 0 THEN
    INSERT INTO public.transactions (
      id, merchant_id, outlet_id, membership_id, actor_id, kind,
      receipt, business_date, occurred_at, paid, eligible_items, earned, spent, snapshot
    )
    VALUES (
      v_tx_id,
      '20000000-0000-4000-8000-000000000001'::uuid,
      '30000000-0000-4000-8000-000000000001'::uuid,
      v_membership_id,
      '10000000-0000-4000-8000-000000000003'::uuid,
      'sale',
      'RECON-BASE-01',
      (now() AT TIME ZONE 'Asia/Jakarta')::date,
      now(),
      true,
      5,
      5,
      0,
      '{"balance_before":0,"balance_after":5}'::jsonb
    );

    INSERT INTO public.ledger_entries (transaction_id, membership_id, delta)
    VALUES (v_tx_id, v_membership_id, (5 - v_current_sum)::bigint);
  END IF;
END $$;

-- Admin platform: kartu uji yang selaras tidak dilaporkan sebagai mismatch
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
    SELECT count(*)::int
    FROM public.rpc_reconcile_balances() d
    WHERE d.kind = 'balance_mismatch'
      AND d.membership_id = (
        SELECT id
        FROM public.memberships
        WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
          AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
      )
  ),
  0,
  'reconcile: balanced membership reports zero balance_mismatch'
);

-- 4. Simulasikan kerusakan saldo langsung di memberships -> detectUnbalancedLedger menemukan selisihnya
RESET ROLE;

UPDATE public.memberships
SET balance = balance + 7
WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
  AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid;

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
    SELECT d.difference
    FROM public.rpc_reconcile_balances() d
    WHERE d.kind = 'balance_mismatch'
      AND d.membership_id = (
        SELECT id
        FROM public.memberships
        WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
          AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
      )
  ),
  7::bigint,
  'detectUnbalancedLedger: reports exact balance discrepancy when membership diverges from ledger'
);

-- 5. Simulasikan pasangan merge_id tidak seimbang (unbalanced_merge) -> terdeteksi
RESET ROLE;

DO $$
DECLARE
  v_membership_id uuid;
  v_tx_id uuid := 'a9000000-0000-4000-8000-000000000002'::uuid;
  v_merge_id uuid := 'f9000000-0000-4000-8000-000000000001'::uuid;
BEGIN
  SELECT id INTO v_membership_id
  FROM public.memberships
  WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
    AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid;

  INSERT INTO public.transactions (
    id, merchant_id, outlet_id, membership_id, actor_id, kind,
    receipt, business_date, occurred_at, paid, eligible_items, earned, spent, snapshot
  )
  VALUES (
    v_tx_id,
    '20000000-0000-4000-8000-000000000001'::uuid,
    NULL,
    v_membership_id,
    '10000000-0000-4000-8000-000000000009'::uuid,
    'transfer_in',
    NULL,
    (now() AT TIME ZONE 'Asia/Jakarta')::date,
    now(),
    false,
    0,
    3,
    0,
    '{"balance_before":12,"balance_after":15}'::jsonb
  );

  INSERT INTO public.ledger_entries (transaction_id, membership_id, delta, merge_id)
  VALUES (v_tx_id, v_membership_id, 3, v_merge_id);
END $$;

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
    SELECT d.difference
    FROM public.rpc_reconcile_balances() d
    WHERE d.kind = 'unbalanced_merge'
      AND d.reference_id = 'f9000000-0000-4000-8000-000000000001'
  ),
  3::bigint,
  'detectUnbalancedLedger: reports unbalanced merge pair whose ledger deltas do not sum to zero'
);

SELECT * FROM finish();
ROLLBACK;
