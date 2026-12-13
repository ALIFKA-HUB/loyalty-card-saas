BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(10);

-- 1. Siapkan program stamp_item (published), hadiah 10 stamp, dan keanggotaan uji saldo 12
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

INSERT INTO public.rewards (id, program_id, name, kind, cost, discount_idr, active, version)
SELECT
  'b6000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  'Es Kopi Susu Uji',
  'product',
  10,
  NULL,
  true,
  1
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT (id) DO UPDATE
SET cost = 10, active = true, version = 1;

INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance)
SELECT
  'd6000000-0000-4000-8000-000000000001'::uuid,
  '40000000-0000-4000-8000-000000000001'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  p.id,
  12
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT DO NOTHING;

INSERT INTO public.merge_intents (id, guest_wallet_id, target_wallet_id, proof_hash, expires_at, state)
VALUES (
  'e6000000-0000-4000-8000-000000000001'::uuid,
  '40000000-0000-4000-8000-000000000002'::uuid,
  '40000000-0000-4000-8000-000000000001'::uuid,
  '\xdeadbeef06'::bytea,
  now() + interval '10 minutes',
  'confirmed'
);

INSERT INTO public.ledger_entries (membership_id, merge_id, kind, delta, balance_after, sequence)
VALUES (
  'd6000000-0000-4000-8000-000000000001'::uuid,
  'e6000000-0000-4000-8000-000000000001'::uuid,
  'transfer_in',
  12,
  12,
  1
);

-- 2. Injeksi kegagalan sesudah debit redeem sebelum kredit earn (trigger pada INSERT ledger_entries kind = 'earn')
CREATE OR REPLACE FUNCTION pg_temp.fail_on_earn_ledger()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.kind = 'earn' THEN
    RAISE EXCEPTION 'injected_failure_after_debit';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_fail_on_earn_ledger
  BEFORE INSERT ON public.ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION pg_temp.fail_on_earn_ledger();

INSERT INTO public.scan_sessions (
  id, merchant_id, membership_id, purpose, reward_id, reward_version, cost,
  token_hash, code_hash, state, expires_at, claimed_by, outlet_id, claim_until
)
VALUES (
  'f6000000-0000-4000-8000-000000000001'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  'd6000000-0000-4000-8000-000000000001'::uuid,
  'redeem',
  'b6000000-0000-4000-8000-000000000001'::uuid,
  1,
  10,
  '\xa600000000000000000000000000000000000000000000000000000000000001'::bytea,
  '\xb600000000000000000000000000000000000000000000000000000000000001'::bytea,
  'claimed',
  now() + interval '90 seconds',
  '10000000-0000-4000-8000-000000000003'::uuid,
  '30000000-0000-4000-8000-000000000001'::uuid,
  now() + interval '120 seconds'
);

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

DO $test$
BEGIN
  PERFORM public.rpc_tx_commit_sale(
    'f6000000-0000-4000-8000-000000000001'::uuid,
    'FAIL-001',
    '{"eligible_items": 2}'::jsonb,
    'c6000000-0000-4000-8000-000000000001'::uuid,
    '\xc600000000000000000000000000000000000000000000000000000000000001'::bytea,
    'd6000000-0000-4000-8000-000000000099'::uuid
  );
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END
$test$;

RESET ROLE;

SELECT is(
  (SELECT balance FROM public.memberships WHERE id = 'd6000000-0000-4000-8000-000000000001'::uuid),
  12::bigint,
  'failureAfterDebit: balance stays 12 when credit throws'
);

SELECT is(
  (SELECT count(*)::int FROM public.transactions WHERE scan_id = 'f6000000-0000-4000-8000-000000000001'::uuid),
  0,
  'failureAfterDebit: no partial transaction row committed'
);

SELECT is(
  (SELECT count(*)::int FROM public.ledger_entries WHERE membership_id = 'd6000000-0000-4000-8000-000000000001'::uuid AND transaction_id IS NOT NULL),
  0,
  'failureAfterDebit: no partial debit ledger entry committed'
);

SELECT is(
  (SELECT state FROM public.scan_sessions WHERE id = 'f6000000-0000-4000-8000-000000000001'::uuid),
  'claimed',
  'failureAfterDebit: scan remains claimed after rollback'
);

-- Hapus trigger injeksi lalu jalankan commit gabungan 12 - 10 + 2 = 4 pada scan yang sama dengan struk FAIL-001
DROP TRIGGER trg_fail_on_earn_ledger ON public.ledger_entries;

SET LOCAL ROLE authenticated;

SELECT set_config(
  'test.combined_tx_id',
  (
    public.rpc_tx_commit_sale(
      'f6000000-0000-4000-8000-000000000001'::uuid,
      'FAIL-001',
      '{"eligible_items": 2}'::jsonb,
      'c6000000-0000-4000-8000-000000000002'::uuid,
      '\xc600000000000000000000000000000000000000000000000000000000000002'::bytea,
      'd6000000-0000-4000-8000-000000000098'::uuid
    ) -> 'data' ->> 'transaction_id'
  ),
  true
);

RESET ROLE;

SELECT is(
  (SELECT balance FROM public.memberships WHERE id = 'd6000000-0000-4000-8000-000000000001'::uuid),
  4::bigint,
  'combined12Minus10Plus2Is4: final membership balance is 4'
);

SELECT is(
  (
    SELECT array_agg(kind || ':' || delta::text || ':' || balance_after::text ORDER BY sequence ASC)
    FROM public.ledger_entries
    WHERE transaction_id = current_setting('test.combined_tx_id')::uuid
  ),
  ARRAY['redeem:-10:2', 'earn:2:4'],
  'debitThenCreditOrder: redeem (-10 -> 2) is recorded before earn (+2 -> 4)'
);

SELECT is(
  (SELECT sum(delta)::bigint FROM public.ledger_entries WHERE membership_id = 'd6000000-0000-4000-8000-000000000001'::uuid),
  (SELECT balance FROM public.memberships WHERE id = 'd6000000-0000-4000-8000-000000000001'::uuid),
  'ledgerInvariant: SUM(delta) equals final balance 4'
);

-- Uji cannotSpendFutureEarnings: saldo tinggal 4 + 7 = 11 >= 10 tetap DITOLAK 409 INSUFFICIENT_BALANCE
INSERT INTO public.scan_sessions (
  id, merchant_id, membership_id, purpose, reward_id, reward_version, cost,
  token_hash, code_hash, state, expires_at, claimed_by, outlet_id, claim_until
)
VALUES (
  'f6000000-0000-4000-8000-000000000002'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  'd6000000-0000-4000-8000-000000000001'::uuid,
  'redeem',
  'b6000000-0000-4000-8000-000000000001'::uuid,
  1,
  10,
  '\xa600000000000000000000000000000000000000000000000000000000000002'::bytea,
  '\xb600000000000000000000000000000000000000000000000000000000000002'::bytea,
  'claimed',
  now() + interval '90 seconds',
  '10000000-0000-4000-8000-000000000003'::uuid,
  '30000000-0000-4000-8000-000000000001'::uuid,
  now() + interval '120 seconds'
);

SET LOCAL ROLE authenticated;

SELECT throws_ok(
  $$
    SELECT public.rpc_tx_commit_sale(
      'f6000000-0000-4000-8000-000000000002'::uuid,
      'FUTURE-001',
      '{"eligible_items": 7}'::jsonb,
      'c6000000-0000-4000-8000-000000000003'::uuid,
      '\xc600000000000000000000000000000000000000000000000000000000000003'::bytea,
      'd6000000-0000-4000-8000-000000000097'::uuid
    )
  $$,
  'P0001',
  NULL,
  'cannotSpendFutureEarnings: balance 4 + 7 earned cannot satisfy cost 10'
);

RESET ROLE;

-- Uji redeemOnly tanpa pembelian berbayar (saldo 4 - hadiah biaya 3 = 1, paid = false, 0 earn ledger row)
INSERT INTO public.rewards (id, program_id, name, kind, cost, discount_idr, active, version)
SELECT
  'b6000000-0000-4000-8000-000000000002'::uuid,
  p.id,
  'Extra Shot',
  'upgrade',
  3,
  NULL,
  true,
  1
FROM public.programs p
WHERE p.merchant_id = '20000000-0000-4000-8000-000000000001'::uuid
ON CONFLICT (id) DO UPDATE
SET cost = 3, active = true, version = 1;

UPDATE public.scan_sessions
SET reward_id = 'b6000000-0000-4000-8000-000000000002'::uuid,
    reward_version = 1,
    cost = 3
WHERE id = 'f6000000-0000-4000-8000-000000000002'::uuid;

SET LOCAL ROLE authenticated;

SELECT set_config(
  'test.redeem_only_tx_id',
  (
    public.rpc_tx_commit_sale(
      'f6000000-0000-4000-8000-000000000002'::uuid,
      'RDM-ONLY-01',
      NULL,
      'c6000000-0000-4000-8000-000000000004'::uuid,
      '\xc600000000000000000000000000000000000000000000000000000000000004'::bytea,
      'd6000000-0000-4000-8000-000000000096'::uuid
    ) -> 'data' ->> 'transaction_id'
  ),
  true
);

RESET ROLE;

SELECT is(
  (SELECT balance FROM public.memberships WHERE id = 'd6000000-0000-4000-8000-000000000001'::uuid),
  1::bigint,
  'redeemOnly: balance becomes 1 (4 - 3) with paid = false'
);

SELECT is(
  (SELECT count(*)::int FROM public.ledger_entries WHERE transaction_id = current_setting('test.redeem_only_tx_id')::uuid),
  1,
  'redeemOnly: records single redeem ledger row and skips zero earn delta'
);

SELECT * FROM finish(true);

ROLLBACK;
