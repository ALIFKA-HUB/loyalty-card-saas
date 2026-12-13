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
  0
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT DO NOTHING;

-- Sisipkan entri buku besar untuk mencocokkan saldo kartu uji tersebut (saldo awal 5 selaras)
DO $$
DECLARE
  v_membership_id uuid;
  v_tx_id uuid := 'a9000000-0000-4000-8000-000000000001'::uuid;
  v_current_sum bigint;
  v_next_seq bigint;
BEGIN
  SELECT id INTO v_membership_id
  FROM public.memberships
  WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
    AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
  LIMIT 1;

  SELECT COALESCE(SUM(delta), 0) INTO v_current_sum
  FROM public.ledger_entries
  WHERE membership_id = v_membership_id;

  SELECT COALESCE(MAX(sequence), 0) + 1 INTO v_next_seq
  FROM public.ledger_entries
  WHERE membership_id = v_membership_id;

  IF v_current_sum = 0 THEN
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

    INSERT INTO public.ledger_entries (transaction_id, membership_id, kind, delta, balance_after, sequence)
    VALUES (v_tx_id, v_membership_id, 'earn', 5, 5, v_next_seq);
    v_current_sum := 5;
  END IF;

  UPDATE public.memberships
  SET balance = v_current_sum::int
  WHERE id = v_membership_id;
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
      AND d.membership_id = 'd9000000-0000-4000-8000-000000000001'::uuid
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
      AND d.membership_id = 'd9000000-0000-4000-8000-000000000001'::uuid
  ),
  7::bigint,
  'detectUnbalancedLedger: reports exact balance discrepancy when membership diverges from ledger'
);

-- 5. Simulasikan pasangan merge_id tidak seimbang (unbalanced_merge) -> terdeteksi
RESET ROLE;

DO $$
DECLARE
  v_membership_id uuid;
  v_merge_id uuid := 'f9000000-0000-4000-8000-000000000001'::uuid;
  v_next_seq bigint;
  v_current_sum bigint;
BEGIN
  SELECT id INTO v_membership_id
  FROM public.memberships
  WHERE wallet_id = '40000000-0000-4000-8000-000000000002'::uuid
    AND merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
  LIMIT 1;

  SELECT COALESCE(SUM(delta), 0) INTO v_current_sum
  FROM public.ledger_entries
  WHERE membership_id = v_membership_id;

  SELECT COALESCE(MAX(sequence), 0) + 1 INTO v_next_seq
  FROM public.ledger_entries
  WHERE membership_id = v_membership_id;

  INSERT INTO public.merge_intents (id, guest_wallet_id, target_wallet_id, proof_hash, expires_at, state)
  VALUES (
    v_merge_id,
    '40000000-0000-4000-8000-000000000001'::uuid,
    '40000000-0000-4000-8000-000000000002'::uuid,
    '\xdeadbeef09'::bytea,
    now() + interval '10 minutes',
    'confirmed'
  );

  INSERT INTO public.ledger_entries (membership_id, merge_id, kind, delta, balance_after, sequence)
  VALUES (v_membership_id, v_merge_id, 'transfer_in', 3, v_current_sum + 3, v_next_seq);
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
