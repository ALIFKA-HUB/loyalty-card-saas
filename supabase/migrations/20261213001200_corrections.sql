-- T8.1: Tabel review_cases, dukungan late claim & reversal append-only, daftar transaksi pemilik, dan penyelesaian kasus admin.

-- 1. Tabel review_cases (akses strictly via RPC SECURITY DEFINER)
CREATE TABLE public.review_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL UNIQUE REFERENCES public.transactions(id),
  opened_by uuid NOT NULL REFERENCES auth.users(id),
  reason text NOT NULL CHECK (char_length(trim(reason)) BETWEEN 3 AND 500),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved')),
  resolution text NULL CHECK (
    resolution IS NULL OR char_length(trim(resolution)) BETWEEN 3 AND 1000
  ),
  resolved_by uuid NULL REFERENCES auth.users(id),
  resolved_at timestamptz NULL,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_cases_state_fields_chk CHECK (
    (state = 'open' AND resolution IS NULL AND resolved_by IS NULL AND resolved_at IS NULL)
    OR (state = 'resolved' AND resolution IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL)
  )
);

CREATE INDEX idx_review_cases_state_created
  ON public.review_cases (state, created_at DESC, id DESC);

ALTER TABLE public.review_cases ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.review_cases FROM PUBLIC, anon, authenticated;

-- 2. Longgarkan CHECK transactions_kind_fields_chk agar kind = 'claim' mendukung penukaran maupun klaim susulan berbayar (paid = true, spent = 0)
ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_kind_fields_chk;

ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_kind_fields_chk CHECK (
    (kind = 'sale' AND paid = true AND spent = 0 AND reward_id IS NULL AND reversal_of IS NULL)
    OR (
      kind = 'claim'
      AND reversal_of IS NULL
      AND (
        (spent > 0 AND reward_id IS NOT NULL)
        OR (paid = true AND spent = 0 AND reward_id IS NULL AND reason IS NOT NULL)
      )
    )
    OR (kind = 'reversal' AND reversal_of IS NOT NULL)
  );

-- 3. RPC klaim susulan (pemilik, QR earn baru, bukti struk + tanggal asli sejak program terbit hingga sekarang)
CREATE OR REPLACE FUNCTION public.rpc_tx_late_claim(
  p_scan_id uuid,
  p_receipt text,
  p_purchase jsonb,
  p_occurred_at timestamptz,
  p_reason text,
  p_outlet_id uuid DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_request_hash bytea DEFAULT NULL,
  p_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_is_anonymous boolean := COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_now timestamptz := pg_catalog.now();
  v_replay jsonb;
  v_receipt text;
  v_reason text := trim(COALESCE(p_reason, ''));
  v_scan_meta public.scan_sessions%ROWTYPE;
  v_target_outlet_id uuid;
  v_merchant public.merchants%ROWTYPE;
  v_effective_merchant_state text;
  v_program public.programs%ROWTYPE;
  v_program_locked_at timestamptz;
  v_outlet public.outlets%ROWTYPE;
  v_membership public.memberships%ROWTYPE;
  v_scan public.scan_sessions%ROWTYPE;
  v_earned bigint := 0;
  v_eligible_items int := NULL;
  v_eligible_idr bigint := NULL;
  v_raw_num text;
  v_extra_keys jsonb;
  v_business_date date;
  v_balance_before bigint;
  v_balance_after bigint;
  v_next_seq bigint;
  v_tx_id uuid;
  v_snapshot jsonb;
  v_result jsonb;
  v_request_id uuid := COALESCE(p_request_id, pg_catalog.gen_random_uuid());
  v_constraint text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk sebagai pemilik merek.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Sesi tamu tidak dapat membuat klaim susulan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    v_replay := public._idempotency_lookup(
      v_actor_id,
      'tx.late_claim',
      p_idempotency_key,
      p_request_hash
    );
    IF v_replay IS NOT NULL THEN
      RETURN v_replay;
    END IF;
  END IF;

  IF p_scan_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|scan_id|ID sesi scan wajib disertakan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_occurred_at IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|occurred_at|Waktu transaksi asli wajib diisi.'
      USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|reason|Alasan klaim susulan harus 3 hingga 500 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  v_receipt := upper(trim(COALESCE(p_receipt, '')));
  IF v_receipt !~ '^[A-Z0-9._/-]{1,64}$' THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|receipt|Nomor struk harus 1 hingga 64 karakter huruf, angka, titik, garis bawah, garis miring, atau tanda hubung tanpa spasi.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT ss.*
  INTO v_scan_meta
  FROM public.scan_sessions ss
  WHERE ss.id = p_scan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Sesi scan tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_owner(v_scan_meta.merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengajukan klaim susulan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan_meta.state = 'claimed' THEN
    IF p_outlet_id IS NOT NULL AND p_outlet_id IS DISTINCT FROM v_scan_meta.outlet_id THEN
      RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Outlet klaim susulan tidak cocok dengan outlet pada sesi scan.'
        USING ERRCODE = 'P0001';
    END IF;
    v_target_outlet_id := v_scan_meta.outlet_id;
  ELSE
    IF p_outlet_id IS NULL THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|outlet_id|Outlet transaksi wajib dipilih untuk sesi scan terbuka.'
        USING ERRCODE = 'P0001';
    END IF;
    v_target_outlet_id := p_outlet_id;
  END IF;

  -- Kunci merek, program, dan outlet secara konsisten
  SELECT m.*
  INTO v_merchant
  FROM public.merchants m
  WHERE m.id = v_scan_meta.merchant_id
  FOR SHARE;

  SELECT p.locked_at
  INTO v_program_locked_at
  FROM public.programs p
  WHERE p.merchant_id = v_scan_meta.merchant_id;

  IF v_program_locked_at IS NULL THEN
    SELECT p.*
    INTO v_program
    FROM public.programs p
    WHERE p.merchant_id = v_scan_meta.merchant_id
    FOR UPDATE;
  ELSE
    SELECT p.*
    INTO v_program
    FROM public.programs p
    WHERE p.merchant_id = v_scan_meta.merchant_id
    FOR SHARE;
  END IF;

  IF NOT FOUND OR v_program.published_at IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Program loyalitas belum diterbitkan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT o.*
  INTO v_outlet
  FROM public.outlets o
  WHERE o.id = v_target_outlet_id
    AND o.merchant_id = v_scan_meta.merchant_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Outlet tidak ditemukan pada merek ini.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT mb.*
  INTO v_membership
  FROM public.memberships mb
  WHERE mb.id = v_scan_meta.membership_id
  FOR UPDATE;

  SELECT ss.*
  INTO v_scan
  FROM public.scan_sessions ss
  WHERE ss.id = p_scan_id
  FOR UPDATE;

  IF v_membership.merged_into_id IS NOT NULL THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Kartu pelanggan sudah digabungkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.purpose <> 'earn' THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Klaim susulan hanya dapat memakai sesi QR perolehan, bukan penukaran hadiah.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state = 'expired'
     OR (v_scan.state = 'open' AND v_scan.expires_at <= v_now)
     OR (v_scan.state = 'claimed' AND v_scan.claim_until <= v_now) THEN
    RAISE EXCEPTION 'APP_ERR|410|SCAN_EXPIRED|Sesi scan sudah kedaluwarsa. Minta pelanggan menampilkan QR baru.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state IN ('committed', 'cancelled') THEN
    RAISE EXCEPTION 'APP_ERR|409|SCAN_USED|Sesi scan sudah digunakan atau dibatalkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state = 'claimed' AND v_scan.claimed_by IS DISTINCT FROM v_actor_id THEN
    RAISE EXCEPTION 'APP_ERR|409|SCAN_BUSY|Sesi scan sedang diklaim oleh petugas lain.'
      USING ERRCODE = 'P0001';
  END IF;

  v_effective_merchant_state := CASE
    WHEN v_merchant.state = 'closing'
      AND v_merchant.redeem_until IS NOT NULL
      AND v_now >= v_merchant.redeem_until THEN 'archived'
    ELSE v_merchant.state
  END;

  IF v_effective_merchant_state = 'archived' THEN
    RAISE EXCEPTION 'APP_ERR|410|PROGRAM_ARCHIVED|Program merek sudah diarsipkan dan tidak menerima klaim susulan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_effective_merchant_state = 'closing' OR v_outlet.state = 'redemption_only' THEN
    RAISE EXCEPTION 'APP_ERR|409|REDEMPTION_ONLY|Merek atau outlet hanya melayani penukaran dan tidak menerima klaim susulan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_effective_merchant_state <> 'active' OR v_outlet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Merek atau outlet harus aktif untuk mencatat klaim susulan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_occurred_at > v_now THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|occurred_at|Waktu pembelian tidak boleh berada di masa depan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_occurred_at < v_program.published_at THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|occurred_at|Waktu pembelian harus sejak program diaktifkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_purchase IS NULL OR pg_catalog.jsonb_typeof(p_purchase) <> 'object' THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_PURCHASE|purchase|Rincian pembelian wajib diisi.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_program.mode = 'stamp_receipt' THEN
    v_extra_keys := p_purchase - 'eligible_receipt';
    IF v_extra_keys <> '{}'::jsonb
       OR NOT (p_purchase ? 'eligible_receipt')
       OR pg_catalog.jsonb_typeof(p_purchase -> 'eligible_receipt') <> 'boolean'
       OR NOT ((p_purchase ->> 'eligible_receipt')::boolean) THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_PURCHASE|purchase|Konfirmasi struk memenuhi syarat wajib bernilai true.'
        USING ERRCODE = 'P0001';
    END IF;
    v_earned := 1;
  ELSIF v_program.mode = 'stamp_item' THEN
    v_extra_keys := p_purchase - 'eligible_items';
    v_raw_num := p_purchase ->> 'eligible_items';
    IF v_extra_keys <> '{}'::jsonb
       OR NOT (p_purchase ? 'eligible_items')
       OR pg_catalog.jsonb_typeof(p_purchase -> 'eligible_items') <> 'number'
       OR v_raw_num IS NULL
       OR v_raw_num !~ '^[0-9]+$'
       OR length(v_raw_num) > 6 THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_PURCHASE|purchase|Jumlah item memenuhi syarat harus bilangan bulat 1 hingga 1000.'
        USING ERRCODE = 'P0001';
    END IF;
    v_eligible_items := v_raw_num::int;
    IF v_eligible_items < 1 OR v_eligible_items > 1000 THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_PURCHASE|purchase|Jumlah item memenuhi syarat harus antara 1 dan 1000.'
        USING ERRCODE = 'P0001';
    END IF;
    v_earned := v_eligible_items;
  ELSIF v_program.mode = 'points' THEN
    v_extra_keys := p_purchase - 'eligible_idr';
    v_raw_num := p_purchase ->> 'eligible_idr';
    IF v_extra_keys <> '{}'::jsonb
       OR NOT (p_purchase ? 'eligible_idr')
       OR pg_catalog.jsonb_typeof(p_purchase -> 'eligible_idr') <> 'number'
       OR v_raw_num IS NULL
       OR v_raw_num !~ '^[0-9]+$'
       OR length(v_raw_num) > 10 THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_PURCHASE|purchase|Nominal rupiah memenuhi syarat harus bilangan bulat 1 hingga 100000000.'
        USING ERRCODE = 'P0001';
    END IF;
    v_eligible_idr := v_raw_num::bigint;
    IF v_eligible_idr < 1 OR v_eligible_idr > 100000000 THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_PURCHASE|purchase|Nominal rupiah memenuhi syarat harus antara 1 dan 100000000.'
        USING ERRCODE = 'P0001';
    END IF;
    v_earned := v_eligible_idr / v_program.step_idr;
  ELSE
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Mode program tidak dikenali.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Gunakan tanggal struk asli dalam zona waktu outlet untuk pemeriksaan duplikasi
  v_business_date := (p_occurred_at AT TIME ZONE v_outlet.timezone)::date;
  v_balance_before := v_membership.balance;
  v_balance_after := v_balance_before + v_earned;

  v_snapshot := pg_catalog.jsonb_build_object(
    'program_id', v_program.id,
    'program_version', v_program.version,
    'mode', v_program.mode,
    'step_idr', v_program.step_idr,
    'outlet_id', v_outlet.id,
    'outlet_name', v_outlet.name,
    'outlet_timezone', v_outlet.timezone,
    'purchase', p_purchase,
    'reward', NULL,
    'late_claim', true,
    'balance_before', v_balance_before,
    'balance_after', v_balance_after
  );

  BEGIN
    INSERT INTO public.transactions (
      merchant_id,
      outlet_id,
      membership_id,
      actor_id,
      kind,
      scan_id,
      receipt,
      business_date,
      occurred_at,
      paid,
      eligible_items,
      eligible_idr,
      earned,
      spent,
      reward_id,
      snapshot,
      reason
    )
    VALUES (
      v_merchant.id,
      v_outlet.id,
      v_membership.id,
      v_actor_id,
      'claim',
      v_scan.id,
      v_receipt,
      v_business_date,
      p_occurred_at,
      true,
      v_eligible_items,
      v_eligible_idr,
      v_earned,
      0,
      NULL,
      v_snapshot,
      v_reason
    )
    RETURNING id INTO v_tx_id;

    IF v_earned > 0 THEN
      SELECT COALESCE(MAX(le.sequence), 0) + 1
      INTO v_next_seq
      FROM public.ledger_entries le
      WHERE le.membership_id = v_membership.id;

      INSERT INTO public.ledger_entries (
        membership_id,
        transaction_id,
        merge_id,
        kind,
        delta,
        balance_after,
        sequence,
        created_at
      )
      VALUES (
        v_membership.id,
        v_tx_id,
        NULL,
        'earn',
        v_earned,
        v_balance_after,
        v_next_seq,
        v_now
      );
    END IF;

    UPDATE public.memberships mb
    SET balance = v_balance_after,
        last_activity_at = GREATEST(mb.last_activity_at, v_now),
        version = mb.version + 1,
        updated_at = v_now
    WHERE mb.id = v_membership.id;

    UPDATE public.programs pr
    SET locked_at = v_now,
        version = pr.version + 1,
        updated_at = v_now
    WHERE pr.id = v_program.id
      AND pr.locked_at IS NULL;

    UPDATE public.scan_sessions ss
    SET state = 'committed',
        claimed_by = COALESCE(ss.claimed_by, v_actor_id),
        outlet_id = COALESCE(ss.outlet_id, v_outlet.id),
        claim_until = COALESCE(ss.claim_until, v_now),
        version = ss.version + 1,
        updated_at = v_now
    WHERE ss.id = v_scan.id
      AND ss.state IN ('open', 'claimed');

    IF NOT FOUND THEN
      RAISE EXCEPTION 'APP_ERR|409|SCAN_USED|Sesi scan sudah digunakan atau dibatalkan.'
        USING ERRCODE = 'P0001';
    END IF;

    v_result := pg_catalog.jsonb_build_object(
      'transaction_id', v_tx_id,
      'kind', 'claim',
      'state', 'committed',
      'earned', v_earned,
      'spent', 0,
      'balance_before', v_balance_before,
      'balance_after', v_balance_after,
      'occurred_at', p_occurred_at,
      'outlet_name', v_outlet.name,
      'reward_name', NULL
    );

    INSERT INTO public.audit_events (
      actor_id,
      merchant_id,
      outlet_id,
      action,
      entity_type,
      entity_id,
      request_id,
      detail
    )
    VALUES (
      v_actor_id,
      v_merchant.id,
      v_outlet.id,
      'tx.late_claim.committed',
      'transaction',
      v_tx_id,
      v_request_id,
      pg_catalog.jsonb_build_object(
        'scan_id', v_scan.id,
        'membership_id', v_membership.id,
        'earned', v_earned,
        'business_date', v_business_date
      )
    );

    IF p_idempotency_key IS NOT NULL THEN
      INSERT INTO public.idempotency_keys (
        actor_id,
        action,
        key,
        request_hash,
        status,
        response
      )
      VALUES (
        v_actor_id,
        'tx.late_claim',
        p_idempotency_key,
        p_request_hash,
        201,
        v_result
      );
    END IF;

    PERFORM realtime.send(
      pg_catalog.jsonb_build_object(
        'scan_id', v_scan.id,
        'state', 'committed'
      ),
      'scan_status',
      'scan:' || v_scan.id::text,
      true
    );

    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 201,
      'data', v_result
    );
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint = 'uq_transactions_outlet_date_receipt' THEN
        RETURN pg_catalog.jsonb_build_object(
          'replayed', false,
          'status', 409,
          'error', pg_catalog.jsonb_build_object(
            'code', 'RECEIPT_DUPLICATE',
            'message', 'Nomor struk sudah tercatat di outlet ini pada tanggal tersebut.',
            'field', 'receipt'
          )
        );
      END IF;
      RAISE;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_tx_late_claim(uuid, text, jsonb, timestamptz, text, uuid, uuid, bytea, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_tx_late_claim(uuid, text, jsonb, timestamptz, text, uuid, uuid, bytea, uuid) TO authenticated;

-- 4. RPC pembatalan transaksi utuh satu kali oleh pemilik (atau pembukaan review_case bila saldo akan menjadi negatif)
CREATE OR REPLACE FUNCTION public.rpc_tx_reverse(
  p_transaction_id uuid,
  p_reason text,
  p_idempotency_key uuid,
  p_request_hash bytea,
  p_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_is_anonymous boolean := COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_now timestamptz := pg_catalog.now();
  v_replay jsonb;
  v_reason text := trim(COALESCE(p_reason, ''));
  v_tx public.transactions%ROWTYPE;
  v_outlet public.outlets%ROWTYPE;
  v_reward_name text := NULL;
  v_target_membership_id uuid;
  v_next_id uuid;
  v_hop int;
  v_target_mb public.memberships%ROWTYPE;
  v_rev_earned bigint;
  v_rev_spent bigint;
  v_delta bigint;
  v_balance_before bigint;
  v_balance_after bigint;
  v_case_id uuid;
  v_case_state text;
  v_rev_tx_id uuid;
  v_next_seq bigint;
  v_business_date date;
  v_snapshot jsonb;
  v_result jsonb;
  v_request_id uuid := COALESCE(p_request_id, pg_catalog.gen_random_uuid());
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk sebagai pemilik merek.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Sesi tamu tidak dapat membatalkan transaksi.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'tx.reverse',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF p_transaction_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|transaction_id|ID transaksi wajib disertakan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|reason|Alasan pembatalan harus 3 hingga 500 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT t.*
  INTO v_tx
  FROM public.transactions t
  WHERE t.id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Transaksi tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_owner(v_tx.merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat membatalkan transaksi.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_tx.kind = 'reversal'
     OR EXISTS (SELECT 1 FROM public.transactions rev WHERE rev.reversal_of = v_tx.id) THEN
    RAISE EXCEPTION 'APP_ERR|409|ALREADY_REVERSED|Transaksi ini sudah pernah dibatalkan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT o.*
  INTO v_outlet
  FROM public.outlets o
  WHERE o.id = v_tx.outlet_id
  FOR SHARE;

  IF v_tx.reward_id IS NOT NULL THEN
    SELECT r.name
    INTO v_reward_name
    FROM public.rewards r
    WHERE r.id = v_tx.reward_id;
  END IF;

  -- Ikuti rantai merged_into_id hingga kartu akhir aktif
  v_target_membership_id := v_tx.membership_id;
  FOR v_hop IN 1..20 LOOP
    SELECT mb.merged_into_id
    INTO v_next_id
    FROM public.memberships mb
    WHERE mb.id = v_target_membership_id;

    EXIT WHEN NOT FOUND OR v_next_id IS NULL;
    v_target_membership_id := v_next_id;
  END LOOP;

  SELECT mb.*
  INTO v_target_mb
  FROM public.memberships mb
  WHERE mb.id = v_target_membership_id
  FOR UPDATE;

  IF NOT FOUND OR v_target_mb.merged_into_id IS NOT NULL THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Kartu akhir untuk pembatalan tidak aktif.'
      USING ERRCODE = 'P0001';
  END IF;

  v_rev_earned := v_tx.spent;
  v_rev_spent := v_tx.earned;
  v_delta := v_rev_earned - v_rev_spent;
  v_balance_before := v_target_mb.balance;
  v_balance_after := v_balance_before + v_delta;

  -- Saldo akan menjadi negatif: buka atau kembalikan review_case yang sama tanpa membatalkan transaksi
  IF v_balance_after < 0 THEN
    INSERT INTO public.review_cases (
      transaction_id,
      opened_by,
      reason,
      state
    )
    VALUES (
      v_tx.id,
      v_actor_id,
      v_reason,
      'open'
    )
    ON CONFLICT (transaction_id) DO NOTHING
    RETURNING id, state INTO v_case_id, v_case_state;

    IF v_case_id IS NULL THEN
      SELECT rc.id, rc.state
      INTO v_case_id, v_case_state
      FROM public.review_cases rc
      WHERE rc.transaction_id = v_tx.id;
    END IF;

    v_result := pg_catalog.jsonb_build_object(
      'case_id', v_case_id,
      'state', v_case_state
    );

    INSERT INTO public.audit_events (
      actor_id,
      merchant_id,
      outlet_id,
      action,
      entity_type,
      entity_id,
      request_id,
      detail
    )
    VALUES (
      v_actor_id,
      v_tx.merchant_id,
      v_tx.outlet_id,
      'tx.reverse.case_opened',
      'review_case',
      v_case_id,
      v_request_id,
      pg_catalog.jsonb_build_object(
        'transaction_id', v_tx.id,
        'target_membership_id', v_target_membership_id,
        'projected_balance', v_balance_after
      )
    );

    INSERT INTO public.idempotency_keys (
      actor_id,
      action,
      key,
      request_hash,
      status,
      response
    )
    VALUES (
      v_actor_id,
      'tx.reverse',
      p_idempotency_key,
      p_request_hash,
      202,
      v_result
    );

    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 202,
      'data', v_result
    );
  END IF;

  -- Saldo mencukupi: catat transaksi kompensasi append-only dan entri reverse bila delta <> 0
  v_business_date := (v_now AT TIME ZONE v_outlet.timezone)::date;
  v_snapshot := pg_catalog.jsonb_build_object(
    'reversal_of', v_tx.id,
    'original_receipt', v_tx.receipt,
    'original_kind', v_tx.kind,
    'outlet_id', v_outlet.id,
    'outlet_name', v_outlet.name,
    'reward', v_tx.snapshot -> 'reward',
    'balance_before', v_balance_before,
    'balance_after', v_balance_after
  );

  INSERT INTO public.transactions (
    merchant_id,
    outlet_id,
    membership_id,
    actor_id,
    kind,
    scan_id,
    receipt,
    business_date,
    occurred_at,
    paid,
    eligible_items,
    eligible_idr,
    earned,
    spent,
    reward_id,
    snapshot,
    reversal_of,
    reason
  )
  VALUES (
    v_tx.merchant_id,
    v_tx.outlet_id,
    v_target_membership_id,
    v_actor_id,
    'reversal',
    NULL,
    NULL,
    v_business_date,
    v_now,
    false,
    NULL,
    NULL,
    v_rev_earned,
    v_rev_spent,
    v_tx.reward_id,
    v_snapshot,
    v_tx.id,
    v_reason
  )
  RETURNING id INTO v_rev_tx_id;

  IF v_delta <> 0 THEN
    SELECT COALESCE(MAX(le.sequence), 0) + 1
    INTO v_next_seq
    FROM public.ledger_entries le
    WHERE le.membership_id = v_target_membership_id;

    INSERT INTO public.ledger_entries (
      membership_id,
      transaction_id,
      merge_id,
      kind,
      delta,
      balance_after,
      sequence,
      created_at
    )
    VALUES (
      v_target_membership_id,
      v_rev_tx_id,
      NULL,
      'reverse',
      v_delta,
      v_balance_after,
      v_next_seq,
      v_now
    );
  END IF;

  UPDATE public.memberships mb
  SET balance = v_balance_after,
      last_activity_at = v_now,
      version = mb.version + 1,
      updated_at = v_now
  WHERE mb.id = v_target_membership_id;

  v_result := pg_catalog.jsonb_build_object(
    'transaction_id', v_rev_tx_id,
    'kind', 'reversal',
    'state', 'committed',
    'earned', v_rev_earned,
    'spent', v_rev_spent,
    'balance_before', v_balance_before,
    'balance_after', v_balance_after,
    'occurred_at', v_now,
    'outlet_name', v_outlet.name,
    'reward_name', v_reward_name
  );

  INSERT INTO public.audit_events (
    actor_id,
    merchant_id,
    outlet_id,
    action,
    entity_type,
    entity_id,
    request_id,
    detail
  )
  VALUES (
    v_actor_id,
    v_tx.merchant_id,
    v_tx.outlet_id,
    'tx.reversed',
    'transaction',
    v_rev_tx_id,
    v_request_id,
    pg_catalog.jsonb_build_object(
      'reversal_of', v_tx.id,
      'target_membership_id', v_target_membership_id,
      'delta', v_delta
    )
  );

  INSERT INTO public.idempotency_keys (
    actor_id,
    action,
    key,
    request_hash,
    status,
    response
  )
  VALUES (
    v_actor_id,
    'tx.reverse',
    p_idempotency_key,
    p_request_hash,
    200,
    v_result
  );

  RETURN pg_catalog.jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', v_result
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_tx_reverse(uuid, text, uuid, bytea, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_tx_reverse(uuid, text, uuid, bytea, uuid) TO authenticated;

-- 5. RPC daftar transaksi pemilik merek (tanpa PII/email pelanggan, from inklusif, to eksklusif)
CREATE OR REPLACE FUNCTION public.rpc_owner_list_transactions(
  p_merchant_id uuid,
  p_outlet_id uuid DEFAULT NULL,
  p_receipt text DEFAULT NULL,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_cursor_occurred_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit int DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_limit int := GREATEST(1, LEAST(COALESCE(p_limit, 25), 100));
  v_receipt text := upper(trim(COALESCE(p_receipt, '')));
  v_receipt_like text := NULL;
  v_items jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_last_occurred_at timestamptz := NULL;
  v_last_id uuid := NULL;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk sebagai pemilik merek.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_owner(p_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat melihat daftar transaksi.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_receipt <> '' THEN
    v_receipt_like := replace(replace(replace(v_receipt, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH fetched AS (
    SELECT
      t.id,
      t.kind,
      t.occurred_at,
      t.business_date,
      t.outlet_id,
      o.name AS outlet_name,
      COALESCE(t.receipt, orig.receipt) AS receipt,
      t.paid,
      t.earned,
      t.spent,
      rw.name AS reward_name,
      CASE
        WHEN EXISTS (
          SELECT 1
          FROM public.staff st
          WHERE st.user_id = t.actor_id
            AND st.merchant_id = t.merchant_id
            AND st.role = 'owner'
        ) THEN 'Pemilik'
        ELSE 'Kasir'
      END AS actor_label,
      t.reason,
      t.reversal_of,
      EXISTS (
        SELECT 1
        FROM public.transactions rev
        WHERE rev.reversal_of = t.id
      ) AS reversed
    FROM public.transactions t
    JOIN public.outlets o ON o.id = t.outlet_id
    LEFT JOIN public.transactions orig ON orig.id = t.reversal_of
    LEFT JOIN public.rewards rw ON rw.id = t.reward_id
    WHERE t.merchant_id = p_merchant_id
      AND (p_outlet_id IS NULL OR t.outlet_id = p_outlet_id)
      AND (p_from IS NULL OR t.business_date >= p_from)
      AND (p_to IS NULL OR t.business_date < p_to)
      AND (
        v_receipt_like IS NULL
        OR COALESCE(t.receipt, orig.receipt) LIKE v_receipt_like ESCAPE '\'
      )
      AND (
        p_cursor_occurred_at IS NULL
        OR p_cursor_id IS NULL
        OR (t.occurred_at, t.id) < (p_cursor_occurred_at, p_cursor_id)
      )
    ORDER BY t.occurred_at DESC, t.id DESC
    LIMIT v_limit + 1
  ),
  numbered AS (
    SELECT f.*, row_number() OVER (ORDER BY f.occurred_at DESC, f.id DESC) AS rn
    FROM fetched f
  ),
  sliced AS (
    SELECT * FROM numbered WHERE rn <= v_limit ORDER BY rn ASC
  )
  SELECT
    COALESCE(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'transaction_id', s.id,
          'kind', s.kind,
          'occurred_at', s.occurred_at,
          'business_date', s.business_date,
          'outlet_id', s.outlet_id,
          'outlet_name', s.outlet_name,
          'receipt', s.receipt,
          'paid', s.paid,
          'earned', s.earned,
          'spent', s.spent,
          'reward_name', s.reward_name,
          'actor_label', s.actor_label,
          'reason', s.reason,
          'reversal_of', s.reversal_of,
          'reversed', s.reversed
        )
        ORDER BY s.rn ASC
      ),
      '[]'::jsonb
    ),
    EXISTS (SELECT 1 FROM numbered WHERE rn > v_limit),
    (SELECT s2.occurred_at FROM sliced s2 ORDER BY s2.rn DESC LIMIT 1),
    (SELECT s2.id FROM sliced s2 ORDER BY s2.rn DESC LIMIT 1)
  INTO v_items, v_has_more, v_last_occurred_at, v_last_id
  FROM sliced s;

  RETURN pg_catalog.jsonb_build_object(
    'items', v_items,
    'has_more', v_has_more,
    'last_occurred_at', v_last_occurred_at,
    'last_id', v_last_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_owner_list_transactions(uuid, uuid, text, date, date, timestamptz, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_owner_list_transactions(uuid, uuid, text, date, date, timestamptz, uuid, int) TO authenticated;

-- 6. RPC daftar review_cases dan penyelesaian oleh admin platform (tidak mengubah saldo)
CREATE OR REPLACE FUNCTION public.rpc_admin_list_cases(
  p_state text DEFAULT NULL,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit int DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit int := GREATEST(1, LEAST(COALESCE(p_limit, 25), 100));
  v_items jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_last_created_at timestamptz := NULL;
  v_last_id uuid := NULL;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat melihat daftar kasus.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_state IS NOT NULL AND p_state NOT IN ('open', 'resolved') THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|state|Status kasus harus open atau resolved.'
      USING ERRCODE = 'P0001';
  END IF;

  WITH fetched AS (
    SELECT
      rc.id,
      rc.transaction_id,
      t.merchant_id,
      m.name AS merchant_name,
      o.name AS outlet_name,
      t.receipt,
      t.kind AS transaction_kind,
      t.earned,
      t.spent,
      rc.reason,
      rc.state,
      rc.resolution,
      rc.resolved_at,
      rc.version,
      rc.created_at
    FROM public.review_cases rc
    JOIN public.transactions t ON t.id = rc.transaction_id
    JOIN public.merchants m ON m.id = t.merchant_id
    JOIN public.outlets o ON o.id = t.outlet_id
    WHERE (p_state IS NULL OR rc.state = p_state)
      AND (
        p_cursor_created_at IS NULL
        OR p_cursor_id IS NULL
        OR (rc.created_at, rc.id) < (p_cursor_created_at, p_cursor_id)
      )
    ORDER BY rc.created_at DESC, rc.id DESC
    LIMIT v_limit + 1
  ),
  numbered AS (
    SELECT f.*, row_number() OVER (ORDER BY f.created_at DESC, f.id DESC) AS rn
    FROM fetched f
  ),
  sliced AS (
    SELECT * FROM numbered WHERE rn <= v_limit ORDER BY rn ASC
  )
  SELECT
    COALESCE(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', s.id,
          'transaction_id', s.transaction_id,
          'merchant_id', s.merchant_id,
          'merchant_name', s.merchant_name,
          'outlet_name', s.outlet_name,
          'receipt', s.receipt,
          'transaction_kind', s.transaction_kind,
          'earned', s.earned,
          'spent', s.spent,
          'reason', s.reason,
          'state', s.state,
          'resolution', s.resolution,
          'resolved_at', s.resolved_at,
          'version', s.version,
          'created_at', s.created_at
        )
        ORDER BY s.rn ASC
      ),
      '[]'::jsonb
    ),
    EXISTS (SELECT 1 FROM numbered WHERE rn > v_limit),
    (SELECT s2.created_at FROM sliced s2 ORDER BY s2.rn DESC LIMIT 1),
    (SELECT s2.id FROM sliced s2 ORDER BY s2.rn DESC LIMIT 1)
  INTO v_items, v_has_more, v_last_created_at, v_last_id
  FROM sliced s;

  RETURN pg_catalog.jsonb_build_object(
    'items', v_items,
    'has_more', v_has_more,
    'last_created_at', v_last_created_at,
    'last_id', v_last_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_list_cases(text, timestamptz, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_list_cases(text, timestamptz, uuid, int) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_admin_resolve_case(
  p_case_id uuid,
  p_resolution text,
  p_version int,
  p_idempotency_key uuid,
  p_request_hash bytea,
  p_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_now timestamptz := pg_catalog.now();
  v_replay jsonb;
  v_resolution text := trim(COALESCE(p_resolution, ''));
  v_case public.review_cases%ROWTYPE;
  v_tx public.transactions%ROWTYPE;
  v_merchant_name text;
  v_outlet_name text;
  v_result jsonb;
  v_request_id uuid := COALESCE(p_request_id, pg_catalog.gen_random_uuid());
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat menyelesaikan kasus.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'admin.cases.resolve',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF p_case_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|id|ID kasus wajib disertakan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_resolution) < 3 OR char_length(v_resolution) > 1000 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|resolution|Catatan keputusan harus 3 hingga 1000 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_version IS NULL OR p_version < 1 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|version|Versi kasus tidak valid.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT rc.*
  INTO v_case
  FROM public.review_cases rc
  WHERE rc.id = p_case_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Kasus tinjauan tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_case.version <> p_version THEN
    RAISE EXCEPTION 'APP_ERR|409|STALE_VERSION|Data kasus telah berubah. Muat ulang sebelum menyimpan keputusan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_case.state = 'resolved' THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Kasus ini sudah diselesaikan.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.review_cases rc
  SET state = 'resolved',
      resolution = v_resolution,
      resolved_by = v_actor_id,
      resolved_at = v_now,
      version = rc.version + 1,
      updated_at = v_now
  WHERE rc.id = v_case.id
  RETURNING * INTO v_case;

  SELECT t.*
  INTO v_tx
  FROM public.transactions t
  WHERE t.id = v_case.transaction_id;

  SELECT m.name INTO v_merchant_name FROM public.merchants m WHERE m.id = v_tx.merchant_id;
  SELECT o.name INTO v_outlet_name FROM public.outlets o WHERE o.id = v_tx.outlet_id;

  v_result := pg_catalog.jsonb_build_object(
    'id', v_case.id,
    'transaction_id', v_case.transaction_id,
    'merchant_id', v_tx.merchant_id,
    'merchant_name', v_merchant_name,
    'outlet_name', v_outlet_name,
    'receipt', v_tx.receipt,
    'transaction_kind', v_tx.kind,
    'earned', v_tx.earned,
    'spent', v_tx.spent,
    'reason', v_case.reason,
    'state', v_case.state,
    'resolution', v_case.resolution,
    'resolved_at', v_case.resolved_at,
    'version', v_case.version,
    'created_at', v_case.created_at
  );

  INSERT INTO public.audit_events (
    actor_id,
    merchant_id,
    outlet_id,
    action,
    entity_type,
    entity_id,
    request_id,
    detail
  )
  VALUES (
    v_actor_id,
    v_tx.merchant_id,
    v_tx.outlet_id,
    'admin.case.resolved',
    'review_case',
    v_case.id,
    v_request_id,
    pg_catalog.jsonb_build_object('transaction_id', v_case.transaction_id)
  );

  INSERT INTO public.idempotency_keys (
    actor_id,
    action,
    key,
    request_hash,
    status,
    response
  )
  VALUES (
    v_actor_id,
    'admin.cases.resolve',
    p_idempotency_key,
    p_request_hash,
    200,
    v_result
  );

  RETURN pg_catalog.jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', v_result
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_resolve_case(uuid, text, int, uuid, bytea, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_resolve_case(uuid, text, int, uuid, bytea, uuid) TO authenticated;
