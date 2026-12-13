BEGIN;

SET LOCAL search_path = extensions, public, auth;

SELECT plan(10);

-- 1. Zero direct SELECT privileges on any helper views/tables; RPCs enforce auth.
SELECT set_config('request.jwt.claims', '{}', true);
SET LOCAL ROLE authenticated;

SELECT throws_ok(
  $$
    SELECT public.rpc_admin_pilot_cohort(1)
  $$,
  'P0001',
  NULL,
  'rpc_admin_pilot_cohort: exists and denies unauthenticated caller'
);

RESET ROLE;

-- 2. Siapkan 2 outlet pada merchant seed (Kemang Asia/Jakarta + cabang kedua Asia/Jayapura) & program terbit
INSERT INTO public.programs (id, merchant_id, mode, step_idr, terms, published_at)
VALUES (
  'c2000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'stamp_item',
  NULL,
  '1 stamp per item.',
  '2026-09-01T00:00:00Z'
)
ON CONFLICT (merchant_id) DO UPDATE
SET published_at = '2026-09-01T00:00:00Z';

INSERT INTO public.outlets (id, merchant_id, name, timezone, state)
VALUES (
  '39000000-0000-4000-8000-000000000002'::uuid,
  '20000000-0000-4000-8000-000000000001'::uuid,
  'Jayapura Cabang',
  'Asia/Jayapura',
  'active'
)
ON CONFLICT DO NOTHING;

-- Bersihkan transaksi uji sebelumnya dalam rollback ini agar angka kelompok kohort deterministik
DELETE FROM public.ledger_entries;
DELETE FROM public.review_cases;
DELETE FROM public.transactions;

-- Buat 100 user + wallet + membership untuk uji kohort 99 vs 100 serta kasus batas waktu/merge/reversal
DO $seed$
DECLARE
  v_i int;
  v_uid uuid;
  v_wid uuid;
  v_mid uuid;
  v_prog_id uuid;
  v_src_uid uuid;
  v_src_wid uuid;
  v_src_mid uuid;
  v_void_tx_id uuid;
BEGIN
  SELECT id INTO v_prog_id FROM public.programs WHERE merchant_id = '20000000-0000-4000-8000-000000000001'::uuid;

  FOR v_i IN 1..100 LOOP
    v_uid := ('90000000-0000-4000-8000-' || lpad(v_i::text, 12, '0'))::uuid;
    v_wid := ('91000000-0000-4000-8000-' || lpad(v_i::text, 12, '0'))::uuid;
    v_mid := ('92000000-0000-4000-8000-' || lpad(v_i::text, 12, '0'))::uuid;

    INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, is_anonymous, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'coh-' || v_i || '@example.test', '', now(), false, '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now())
    ON CONFLICT DO NOTHING;

    INSERT INTO public.wallets (id, user_id, state)
    VALUES (v_wid, v_uid, 'active')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance)
    VALUES (v_mid, v_wid, '20000000-0000-4000-8000-000000000001'::uuid, v_prog_id, 1)
    ON CONFLICT DO NOTHING;

    -- Anggota #1: sameDayExcluded (09:00 & 17:00 WIB 1 Okt) + day31Excluded (1 Nov 01:00 WIB) -> NOT returned
    IF v_i = 1 THEN
      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
      VALUES
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-1-A', '2026-10-01', '2026-10-01 09:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb),
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-1-B', '2026-10-01', '2026-10-01 17:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb),
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-1-C', '2026-11-01', '2026-11-01 01:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb);

    -- Anggota #2: crossBranchAndTimezone -> beli pertama 1 Okt 23:30 WIB (16:30 UTC), kedua di Jayapura 2 Okt 01:45 WIT (masih 1 Okt 23:45 WIB -> Day 0!), ketiga 31 Okt 23:55 WIB (Day 30!) -> returned = true
    ELSIF v_i = 2 THEN
      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
      VALUES
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-2-A', '2026-10-01', '2026-10-01 23:30:00+07'::timestamptz, true, 1, 0, '{}'::jsonb),
        ('20000000-0000-4000-8000-000000000001'::uuid, '39000000-0000-4000-8000-000000000002'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-2-B', '2026-10-02', '2026-10-02 01:45:00+09'::timestamptz, true, 1, 0, '{}'::jsonb),
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-2-C', '2026-10-31', '2026-10-31 23:55:00+07'::timestamptz, true, 1, 0, '{}'::jsonb);

    -- Anggota #3: mergedMemberOnce (pembelian Day 0 di kartu sumber merged, Day 5 di target) -> dihitung sekali dan returned = true
    ELSIF v_i = 3 THEN
      v_src_uid := '93000000-0000-4000-8000-000000000003'::uuid;
      v_src_wid := '94000000-0000-4000-8000-000000000003'::uuid;
      v_src_mid := '95000000-0000-4000-8000-000000000003'::uuid;

      INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, is_anonymous, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      VALUES (v_src_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', NULL, '', NULL, true, '{"provider":"anonymous","providers":["anonymous"]}'::jsonb, '{}'::jsonb, now(), now())
      ON CONFLICT DO NOTHING;
      INSERT INTO public.wallets (id, user_id, state, merged_into_id) VALUES (v_src_wid, v_src_uid, 'merged', v_wid);
      INSERT INTO public.memberships (id, wallet_id, merchant_id, program_id, balance, merged_into_id) VALUES (v_src_mid, v_src_wid, '20000000-0000-4000-8000-000000000001'::uuid, v_prog_id, 0, v_mid);

      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
      VALUES
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_src_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-3-SRC', '2026-10-01', '2026-10-01 10:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb),
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-3-TGT', '2026-10-06', '2026-10-06 10:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb);

    -- Anggota #4: lateClaimReorders (sale 10 Okt, lalu late claim 5 Okt menggeser Day 0 -> returned = true)
    ELSIF v_i = 4 THEN
      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot, reason)
      VALUES
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-4-SALE', '2026-10-10', '2026-10-10 12:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb, NULL),
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000002'::uuid, 'claim', 'C-4-LATE', '2026-10-05', '2026-10-05 12:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb, 'Klaim susulan');

    -- Anggota #5: voidedFirstSale (sale 1 Okt dibatalkan reversal, sale 10 Okt jadi Day 0, tanpa beli ulang -> NOT returned)
    ELSIF v_i = 5 THEN
      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
      VALUES ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-5-VOID', '2026-10-01', '2026-10-01 09:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb)
      RETURNING id INTO v_void_tx_id;

      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot, reversal_of, reason)
      VALUES ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000002'::uuid, 'reversal', NULL, '2026-10-01', '2026-10-01 10:00:00+07'::timestamptz, false, 0, 1, '{}'::jsonb, v_void_tx_id, 'Batal');

      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
      VALUES ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-5-REAL', '2026-10-10', '2026-10-10 09:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb);

    -- Anggota #6..#29 (24 anggota lagi, total 3 + 24 = 27 returned) punya Day 0 (2 Okt) & Day 1 (3 Okt)
    ELSIF v_i BETWEEN 6 AND 29 THEN
      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
      VALUES
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-' || v_i || '-A', '2026-10-02', '2026-10-02 10:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb),
        ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-' || v_i || '-B', '2026-10-03', '2026-10-03 10:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb);

    -- Anggota #30..#99 (70 anggota) hanya Day 0 (2 Okt) -> NOT returned
    ELSIF v_i BETWEEN 30 AND 99 THEN
      INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
      VALUES ('20000000-0000-4000-8000-000000000001'::uuid, '30000000-0000-4000-8000-000000000001'::uuid, v_mid, '10000000-0000-4000-8000-000000000003'::uuid, 'sale', 'C-' || v_i || '-A', '2026-10-02', '2026-10-02 10:00:00+07'::timestamptz, true, 1, 0, '{}'::jsonb);
    END IF;
  END LOOP;
END
$seed$;

-- 3–4. Sebelum anggota ke-100 bertransaksi -> cohort99Pending (size = 99, return_rate = NULL, ready_at = NULL)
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
  (public.rpc_admin_pilot_cohort(1) ->> 'size')::int,
  99,
  'cohort99Pending: cohort size is 99 before 100th member purchase'
);

SELECT is(
  (public.rpc_admin_pilot_cohort(1) -> 'return_rate'),
  'null'::jsonb,
  'cohort99Pending: return_rate is null when cohort has fewer than 100 members'
);

SELECT is(
  (public.rpc_admin_pilot_cohort(1) -> 'ready_at'),
  'null'::jsonb,
  'cohort99Pending: ready_at is null when fewer than 100 members collected'
);

-- 5–7. Tambahkan transaksi untuk anggota #100 (tanggal 3 Okt, matang!) -> full100: 27 returned of 100 = 27.0%
RESET ROLE;

INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
VALUES (
  '20000000-0000-4000-8000-000000000001'::uuid,
  '30000000-0000-4000-8000-000000000001'::uuid,
  '92000000-0000-4000-8000-000000000100'::uuid,
  '10000000-0000-4000-8000-000000000003'::uuid,
  'sale',
  'C-100-A',
  '2026-10-03',
  '2026-10-03 10:00:00+07'::timestamptz,
  true,
  1,
  0,
  '{}'::jsonb
);

SET LOCAL ROLE authenticated;

SELECT is(
  (public.rpc_admin_pilot_cohort(1) ->> 'matured')::int,
  100,
  'full100: all 100 cohort members matured'
);

SELECT is(
  (public.rpc_admin_pilot_cohort(1) ->> 'returned')::int,
  27,
  'full100: exactly 27 returned (sameDay & day31 excluded, crossBranch Day 0 tz respected, merged counted once, lateClaim & voidedFirstSale handled)'
);

SELECT is(
  (public.rpc_admin_pilot_cohort(1) ->> 'return_rate')::numeric,
  27.0,
  'full100: return_rate is 27.0'
);

-- 8–10. Laporan pemilik bulan 2026-10 dan filter keanggotaan belum matang pada bulan berjalan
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

SELECT is(
  (public.rpc_owner_merchant_report('20000000-0000-4000-8000-000000000001'::uuid, '2026-10', NULL) ->> 'eligible')::int,
  100,
  'ownerReport: 2026-10 cohort reports 100 eligible matured members'
);

SELECT is(
  (public.rpc_owner_merchant_report('20000000-0000-4000-8000-000000000001'::uuid, '2026-10', NULL) ->> 'returned')::int,
  27,
  'ownerReport: 2026-10 cohort reports 27 returned members'
);

-- Tambah pembelian belum matang hari ini untuk anggota #1 di bulan berjalan -> return_rate bulan berjalan NULL dan pending = 1
RESET ROLE;
INSERT INTO public.transactions (merchant_id, outlet_id, membership_id, actor_id, kind, receipt, business_date, occurred_at, paid, earned, spent, snapshot)
VALUES (
  '20000000-0000-4000-8000-000000000001'::uuid,
  '30000000-0000-4000-8000-000000000001'::uuid,
  '92000000-0000-4000-8000-000000000100'::uuid,
  '10000000-0000-4000-8000-000000000003'::uuid,
  'sale',
  'C-IMM-CHECK',
  '2026-11-01',
  '2026-11-01 09:00:00+07'::timestamptz,
  true,
  1,
  0,
  '{}'::jsonb
);

SET LOCAL ROLE authenticated;

SELECT is(
  (public.rpc_owner_merchant_report('20000000-0000-4000-8000-000000000001'::uuid, '2026-10', '39000000-0000-4000-8000-000000000002'::uuid) ->> 'new_members')::int,
  0,
  'ownerReport: filtering by origin outlet Jayapura excludes member #2 whose Day 0 was Kemang'
);

SELECT * FROM finish(true);

ROLLBACK;
