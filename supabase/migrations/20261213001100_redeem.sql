-- T6.2: Perluas rpc_tx_commit_sale untuk penukaran hadiah (purchase: null) dan transaksi gabungan (debit redeem lalu kredit earn).
CREATE OR REPLACE FUNCTION public.rpc_tx_commit_sale(
  p_scan_id uuid,
  p_receipt text,
  p_purchase jsonb,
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
  v_receipt text;
  v_has_purchase boolean := false;
  v_scan_meta public.scan_sessions%ROWTYPE;
  v_merchant public.merchants%ROWTYPE;
  v_effective_merchant_state text;
  v_program public.programs%ROWTYPE;
  v_program_locked_at timestamptz;
  v_staff public.staff%ROWTYPE;
  v_outlet public.outlets%ROWTYPE;
  v_membership public.memberships%ROWTYPE;
  v_scan public.scan_sessions%ROWTYPE;
  v_reward public.rewards%ROWTYPE;
  v_reward_id uuid := NULL;
  v_reward_name text := NULL;
  v_reward_json jsonb := NULL;
  v_paid boolean := false;
  v_spent bigint := 0;
  v_earned bigint := 0;
  v_eligible_items int := NULL;
  v_eligible_idr bigint := NULL;
  v_raw_num text;
  v_extra_keys jsonb;
  v_business_date date;
  v_balance_before bigint;
  v_balance_after_debit bigint;
  v_balance_after bigint;
  v_next_seq bigint;
  v_tx_id uuid;
  v_tx_kind text;
  v_snapshot jsonb;
  v_result jsonb;
  v_request_id uuid := COALESCE(p_request_id, pg_catalog.gen_random_uuid());
  v_constraint text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk sebagai staf outlet.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Sesi tamu tidak dapat mencatat transaksi.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'tx.commit_sale',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF p_scan_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|scan_id|ID sesi scan wajib disertakan.'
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

  -- Pastikan pemanggil memiliki hak pada merchant/outlet terkait sebelum mengungkap status sesi
  SELECT st.*
  INTO v_staff
  FROM public.staff st
  WHERE st.user_id = v_actor_id
    AND st.merchant_id = v_scan_meta.merchant_id
    AND st.active = true
    AND (
      (st.role = 'owner' AND st.outlet_id IS NULL)
      OR (st.role = 'cashier' AND st.outlet_id = v_scan_meta.outlet_id)
    )
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Anda tidak memiliki akses staf aktif untuk mencatat transaksi di outlet ini.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Urutan penguncian sesuai SPEC bagian 5 #3:
  -- 1. Kunci merek, aturan, dan outlet secara shared lock (kecuali programs saat locked_at masih NULL)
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
  WHERE o.id = v_scan_meta.outlet_id
    AND o.merchant_id = v_scan_meta.merchant_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Sesi scan belum terikat pada outlet aktif.'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2. Kunci kartu, sesi scan, dan hadiah secara konsisten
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

  -- 3. Validasi status scan terlebih dahulu agar status kedaluwarsa/pakai akurat
  IF v_membership.merged_into_id IS NOT NULL THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Kartu pelanggan sudah digabungkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state = 'expired' THEN
    RAISE EXCEPTION 'APP_ERR|410|SCAN_EXPIRED|Sesi scan sudah kedaluwarsa. Minta pelanggan menampilkan QR baru.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state = 'claimed' AND v_scan.claim_until <= v_now THEN
    RAISE EXCEPTION 'APP_ERR|410|SCAN_EXPIRED|Batas waktu klaim scan telah habis. Minta pelanggan menampilkan QR baru.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state IN ('committed', 'cancelled') THEN
    RAISE EXCEPTION 'APP_ERR|409|SCAN_USED|Sesi scan sudah digunakan atau dibatalkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state <> 'claimed' THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Sesi scan belum diklaim kasir.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.claimed_by IS DISTINCT FROM v_actor_id THEN
    RAISE EXCEPTION 'APP_ERR|409|SCAN_BUSY|Sesi scan sedang diklaim oleh kasir lain.'
      USING ERRCODE = 'P0001';
  END IF;

  v_has_purchase := p_purchase IS NOT NULL AND pg_catalog.jsonb_typeof(p_purchase) <> 'null';

  v_effective_merchant_state := CASE
    WHEN v_merchant.state = 'closing'
      AND v_merchant.redeem_until IS NOT NULL
      AND v_now >= v_merchant.redeem_until THEN 'archived'
    ELSE v_merchant.state
  END;

  IF v_effective_merchant_state = 'archived' THEN
    RAISE EXCEPTION 'APP_ERR|410|PROGRAM_ARCHIVED|Program merek sudah diarsipkan dan tidak menerima transaksi.'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Validasi hak outlet, penutupan, hadiah, dan saldo awal sebelum penulisan
  IF v_scan.purpose = 'earn' THEN
    IF v_effective_merchant_state = 'closing' OR v_outlet.state = 'redemption_only' THEN
      RAISE EXCEPTION 'APP_ERR|409|REDEMPTION_ONLY|Outlet atau merek hanya melayani penukaran hadiah.'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_effective_merchant_state <> 'active' OR v_outlet.state <> 'active' THEN
      RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Outlet atau merek tidak sedang aktif.'
        USING ERRCODE = 'P0001';
    END IF;

    IF NOT v_has_purchase THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_PURCHASE|purchase|Rincian pembelian wajib diisi untuk transaksi perolehan.'
        USING ERRCODE = 'P0001';
    END IF;

    v_tx_kind := 'sale';
    v_spent := 0;
  ELSIF v_scan.purpose = 'redeem' THEN
    IF v_effective_merchant_state = 'draft' OR v_outlet.state IN ('draft', 'stopped') THEN
      RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Outlet atau merek tidak sedang aktif.'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_effective_merchant_state = 'closing' THEN
      IF v_merchant.closing_outlet_id IS DISTINCT FROM v_outlet.id THEN
        RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Penukaran penutupan hanya tersedia di outlet pelaksana yang ditentukan.'
          USING ERRCODE = 'P0001';
      END IF;
      IF v_has_purchase THEN
        RAISE EXCEPTION 'APP_ERR|409|REDEMPTION_ONLY|Selama masa penutupan, hanya penukaran hadiah tanpa pembelian tambahan yang diizinkan.'
          USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_outlet.state = 'redemption_only' AND v_has_purchase THEN
      RAISE EXCEPTION 'APP_ERR|409|REDEMPTION_ONLY|Outlet ini hanya melayani penukaran hadiah.'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT r.*
    INTO v_reward
    FROM public.rewards r
    WHERE r.id = v_scan.reward_id
      AND r.program_id = v_program.id
    FOR SHARE;

    IF NOT FOUND
       OR NOT v_reward.active
       OR v_reward.version IS DISTINCT FROM v_scan.reward_version
       OR v_reward.cost IS DISTINCT FROM v_scan.cost THEN
      RAISE EXCEPTION 'APP_ERR|409|REWARD_CHANGED|Hadiah telah berubah atau dinonaktifkan. Minta pelanggan membuat QR penukaran baru.'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_membership.balance < v_scan.cost THEN
      RAISE EXCEPTION 'APP_ERR|409|INSUFFICIENT_BALANCE|Saldo pelanggan tidak mencukupi untuk menukarkan hadiah ini.'
        USING ERRCODE = 'P0001';
    END IF;

    v_tx_kind := 'claim';
    v_spent := v_scan.cost;
    v_reward_id := v_reward.id;
    v_reward_name := v_reward.name;
    v_reward_json := pg_catalog.jsonb_build_object(
      'id', v_reward.id,
      'name', v_reward.name,
      'kind', v_reward.kind,
      'cost', v_scan.cost,
      'version', v_scan.reward_version,
      'discount_idr', v_reward.discount_idr
    );
  ELSE
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Tujuan sesi scan tidak dikenali.'
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Validasi bagian pembelian berbayar bila ada
  IF v_has_purchase THEN
    IF pg_catalog.jsonb_typeof(p_purchase) <> 'object' THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_PURCHASE|purchase|Format rincian pembelian tidak valid.'
        USING ERRCODE = 'P0001';
    END IF;

    v_paid := true;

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
  ELSE
    v_paid := false;
    v_earned := 0;
  END IF;

  -- 6. Hitung tanggal bisnis di zona outlet serta saldo setelah debit dan kredit
  v_business_date := (v_now AT TIME ZONE v_outlet.timezone)::date;
  v_balance_before := v_membership.balance;
  v_balance_after_debit := v_balance_before - v_spent;
  v_balance_after := v_balance_after_debit + v_earned;

  v_snapshot := pg_catalog.jsonb_build_object(
    'program_id', v_program.id,
    'program_version', v_program.version,
    'mode', v_program.mode,
    'step_idr', v_program.step_idr,
    'outlet_id', v_outlet.id,
    'outlet_name', v_outlet.name,
    'outlet_timezone', v_outlet.timezone,
    'purchase', CASE WHEN v_has_purchase THEN p_purchase ELSE 'null'::jsonb END,
    'reward', v_reward_json,
    'balance_before', v_balance_before,
    'balance_after', v_balance_after
  );

  -- 7. Commit tunggal: catat transaksi, debit hadiah lebih dahulu, kemudian kredit perolehan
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
      snapshot
    )
    VALUES (
      v_merchant.id,
      v_outlet.id,
      v_membership.id,
      v_actor_id,
      v_tx_kind,
      v_scan.id,
      v_receipt,
      v_business_date,
      v_now,
      v_paid,
      v_eligible_items,
      v_eligible_idr,
      v_earned,
      v_spent,
      v_reward_id,
      v_snapshot
    )
    RETURNING id INTO v_tx_id;

    IF v_spent > 0 OR v_earned > 0 THEN
      SELECT COALESCE(MAX(le.sequence), 0)
      INTO v_next_seq
      FROM public.ledger_entries le
      WHERE le.membership_id = v_membership.id;

      IF v_spent > 0 THEN
        v_next_seq := v_next_seq + 1;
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
          'redeem',
          -v_spent,
          v_balance_after_debit,
          v_next_seq,
          v_now
        );
      END IF;

      IF v_earned > 0 THEN
        v_next_seq := v_next_seq + 1;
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
    END IF;

    UPDATE public.memberships mb
    SET balance = v_balance_after,
        last_activity_at = v_now,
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
        version = ss.version + 1,
        updated_at = v_now
    WHERE ss.id = v_scan.id
      AND ss.state = 'claimed';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'APP_ERR|409|SCAN_USED|Sesi scan sudah digunakan atau dibatalkan.'
        USING ERRCODE = 'P0001';
    END IF;

    v_result := pg_catalog.jsonb_build_object(
      'transaction_id', v_tx_id,
      'kind', v_tx_kind,
      'state', 'committed',
      'earned', v_earned,
      'spent', v_spent,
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
      v_merchant.id,
      v_outlet.id,
      CASE WHEN v_tx_kind = 'claim' THEN 'tx.claim.committed' ELSE 'tx.sale.committed' END,
      'transaction',
      v_tx_id,
      v_request_id,
      pg_catalog.jsonb_build_object(
        'scan_id', v_scan.id,
        'membership_id', v_membership.id,
        'earned', v_earned,
        'spent', v_spent,
        'reward_id', v_reward_id,
        'business_date', v_business_date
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
      'tx.commit_sale',
      p_idempotency_key,
      p_request_hash,
      201,
      v_result
    );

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
            'message', 'Nomor struk sudah tercatat di outlet ini hari ini.',
            'field', 'receipt'
          )
        );
      END IF;
      RAISE;
  END;
END;
$$;
