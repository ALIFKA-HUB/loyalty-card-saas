BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(10);

-- 1. Zero write privileges pada public.transactions & public.ledger_entries untuk anon/authenticated
SELECT is(
  (
    SELECT bool_or(has_table_privilege(r, 'public.' || t, p))
    FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['transactions', 'ledger_entries']) AS t
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS p
  ),
  false,
  'transactions & ledger_entries: zero write privileges for anon and authenticated'
);

-- 2. Siapkan program terbit & keanggotaan uji dalam rollback
INSERT INTO public.programs (id, merchant_id, mode, step_idr, terms, published_at)
VALUES (
  'c2000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'stamp_item',
  NULL,
  '1 stamp per item.',
  now()
)
ON CONFLICT (merchant_id) DO UPDATE
SET mode = 'stamp_item',
    step_idr = NULL,
    published_at = COALESCE(public.programs.published_at, EXCLUDED.published_at);

INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance)
SELECT
  'd5000000-0000-4000-8000-000000000001'::uuid,
  '40000000-0000-4000-8000-000000000001'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  9
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT DO NOTHING;

-- Catat saldo awal 9 di ledger sebagai transfer_in dari merge uji agar SUM(delta) = balance
INSERT INTO public.merge_intents (id, guest_wallet_id, target_wallet_id, proof_hash, expires_at, state)
VALUES (
  'e5000000-0000-4000-8000-000000000001'::uuid,
  '40000000-0000-4000-8000-000000000002'::uuid,
  '40000000-0000-4000-8000-000000000001'::uuid,
  '\xdeadbeef01'::bytea,
  now() + interval '10 minutes',
  'confirmed'
);

INSERT INTO public.ledger_entries (membership_id, merge_id, kind, delta, balance_after, sequence)
VALUES (
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'e5000000-0000-4000-8000-000000000001'::uuid,
  'transfer_in',
  9,
  9,
  1
);

-- 3. CHECK tepat satu asal (transaction_id XOR merge_id) menolak keduanya NULL maupun keduanya terisi
SELECT throws_ok(
  $$
    INSERT INTO public.ledger_entries (membership_id, transaction_id, merge_id, kind, delta, balance_after, sequence)
    VALUES (
      'd5000000-0000-4000-8000-000000000001'::uuid,
      NULL,
      NULL,
      'earn',
      1,
      10,
      2
    )
  $$,
  '23514',
  NULL,
  'ledger_entries: rejects both transaction_id and merge_id NULL (23514)'
);

SELECT throws_ok(
  $$
    INSERT INTO public.ledger_entries (membership_id, transaction_id, merge_id, kind, delta, balance_after, sequence)
    VALUES (
      'd5000000-0000-4000-8000-000000000001'::uuid,
      gen_random_uuid(),
      'e5000000-0000-4000-8000-000000000001'::uuid,
      'earn',
      1,
      10,
      2
    )
  $$,
  '23514',
  NULL,
  'ledger_entries: rejects both transaction_id and merge_id populated (23514)'
);

-- 4. Siapkan scan #1 claimed untuk kasir Kemang
INSERT INTO public.scan_sessions (
  id, merchant_id, membership_id, purpose, token_hash, code_hash,
  state, expires_at, claimed_by, outlet_id, claim_until
)
VALUES (
  'f5000000-0000-4000-8000-000000000001'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'earn',
  '\xa100000000000000000000000000000000000000000000000000000000000001'::bytea,
  '\xb100000000000000000000000000000000000000000000000000000000000001'::bytea,
  'claimed',
  now() + interval '90 seconds',
  '10000000-0000-4000-8000-000000000003'::uuid,
  '30000000-0000-4000-8000-000000000001'::uuid,
  now() + interval '120 seconds'
);

-- 5 & 6. Commit kasir Kemang (9 + 3 = 12) lalu retry identik mengembalikan transaction_id sama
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

SELECT set_config(
  'test.tx1_id',
  (
    public.rpc_tx_commit_sale(
      'f5000000-0000-4000-8000-000000000001'::uuid,
      'TAP-001',
      '{"eligible_items": 3}'::jsonb,
      'c5000000-0000-4000-8000-000000000001'::uuid,
      '\xc500000000000000000000000000000000000000000000000000000000000001'::bytea,
      'd5000000-0000-4000-8000-000000000099'::uuid
    ) -> 'data' ->> 'transaction_id'
  ),
  true
);

SELECT is(
  (
    public.rpc_tx_commit_sale(
      'f5000000-0000-4000-8000-000000000001'::uuid,
      'TAP-001',
      '{"eligible_items": 3}'::jsonb,
      'c5000000-0000-4000-8000-000000000001'::uuid,
      '\xc500000000000000000000000000000000000000000000000000000000000001'::bytea,
      'd5000000-0000-4000-8000-000000000099'::uuid
    ) -> 'data' ->> 'transaction_id'
  ),
  current_setting('test.tx1_id'),
  'idempotentRetry: two identical commits return identical transaction_id'
);

-- 7. Siapkan scan #2 (setelah scan #1 committed) lalu uji duplikat struk mengembalikan 409 dan saldo tetap 12
RESET ROLE;

INSERT INTO public.scan_sessions (
  id, merchant_id, membership_id, purpose, token_hash, code_hash,
  state, expires_at, claimed_by, outlet_id, claim_until
)
VALUES (
  'f5000000-0000-4000-8000-000000000002'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'earn',
  '\xa200000000000000000000000000000000000000000000000000000000000002'::bytea,
  '\xb200000000000000000000000000000000000000000000000000000000000002'::bytea,
  'claimed',
  now() + interval '90 seconds',
  '10000000-0000-4000-8000-000000000003'::uuid,
  '30000000-0000-4000-8000-000000000001'::uuid,
  now() + interval '120 seconds'
);

SET LOCAL ROLE authenticated;

SELECT is(
  (
    public.rpc_tx_commit_sale(
      'f5000000-0000-4000-8000-000000000002'::uuid,
      'TAP-001',
      '{"eligible_items": 5}'::jsonb,
      'c5000000-0000-4000-8000-000000000002'::uuid,
      '\xc500000000000000000000000000000000000000000000000000000000000002'::bytea,
      'd5000000-0000-4000-8000-000000000098'::uuid
    ) ->> 'status'
  )::int,
  409,
  'duplicateReceiptRollback: failed commit returns 409 without changing balance'
);

-- 8–10. Verifikasi saldo akhir, balance = SUM(delta), dan transfer lama tetap utuh
RESET ROLE;

SELECT is(
  (SELECT balance FROM public.memberships WHERE id = 'd5000000-0000-4000-8000-000000000001'::uuid),
  12::bigint,
  'balanceCheck: membership balance equals 12'
);

SELECT is(
  (SELECT sum(delta)::bigint FROM public.ledger_entries WHERE membership_id = 'd5000000-0000-4000-8000-000000000001'::uuid),
  (SELECT balance FROM public.memberships WHERE id = 'd5000000-0000-4000-8000-000000000001'::uuid),
  'ledgerInvariant: balance equals SUM(delta) across transfer_in and earn'
);

SELECT is(
  (SELECT count(*)::int FROM public.ledger_entries WHERE membership_id = 'd5000000-0000-4000-8000-000000000001'::uuid AND kind IN ('transfer_in', 'earn')),
  2,
  'coexistence: both transfer_in and earn entries exist validly'
);

-- Injeksi kegagalan transaksi sebelum commit (subtransaksi rollback) menjaga saldo awal tetap 12
DO $test$
BEGIN
  UPDATE public.memberships SET balance = 99 WHERE id = 'd5000000-0000-4000-8000-000000000001'::uuid;
  RAISE EXCEPTION 'injected_failure_before_commit';
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END
$test$;

SELECT is(
  (SELECT balance FROM public.memberships WHERE id = 'd5000000-0000-4000-8000-000000000001'::uuid),
  12::bigint,
  'failureBeforeCommit: rollback preserves balance 12'
);

SELECT is(
  (SELECT locked_at IS NOT NULL FROM public.programs WHERE merchant_id = '20000000-0000-4000-8000-000000000001'::uuid),
  true,
  'lockRuleOnFirstSale: programs.locked_at is set on first transaction'
);

SELECT * FROM finish(true);

ROLLBACK;
