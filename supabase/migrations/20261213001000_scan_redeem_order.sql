-- T6.1: Pastikan validasi program, versi hadiah, dan kecukupan saldo berjalan sebelum membatalkan QR open sebelumnya.
CREATE OR REPLACE FUNCTION public.rpc_scan_issue(
  p_membership_id uuid,
  p_purpose text,
  p_token_hash bytea,
  p_code_hashes bytea[],
  p_reward_id uuid DEFAULT NULL,
  p_reward_version int DEFAULT NULL,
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
  v_membership record;
  v_rate jsonb;
  v_user_is_anon boolean;
  v_email_confirmed_at timestamptz;
  v_cancelled_open_id uuid;
  v_effective_merchant_state text;
  v_reward public.rewards%ROWTYPE;
  v_cost int := NULL;
  v_expires_at timestamptz;
  v_idx int;
  v_code_count int;
  v_scan_id uuid := NULL;
  v_chosen_index int := NULL;
  v_constraint_name text;
  v_response jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk terlebih dahulu untuk membuat kode QR.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT
    mb.id,
    mb.merchant_id,
    mb.program_id,
    mb.balance,
    m.state AS merchant_state,
    m.redeem_until
  INTO v_membership
  FROM public.memberships mb
  JOIN public.wallets w ON w.id = mb.wallet_id
  JOIN public.merchants m ON m.id = mb.merchant_id
  WHERE mb.id = p_membership_id
    AND w.user_id = v_actor_id
    AND w.state = 'active'
    AND mb.merged_into_id IS NULL
  FOR UPDATE OF mb;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Kartu tidak ditemukan di dompet Anda.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    v_replay := public._idempotency_lookup(
      v_actor_id,
      'scan_sessions.issue',
      p_idempotency_key,
      p_request_hash
    );
    IF v_replay IS NOT NULL THEN
      RETURN v_replay;
    END IF;
  END IF;

  v_rate := public._rate_bucket_consume(
    pg_catalog.sha256(('card:' || p_membership_id::text)::bytea),
    'scan.issue',
    60,
    12,
    true
  );

  IF NOT COALESCE((v_rate ->> 'allowed')::boolean, false) THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 429,
      'error', pg_catalog.jsonb_build_object(
        'code', 'RATE_LIMITED',
        'message', 'Terlalu banyak permintaan QR untuk kartu ini. Tunggu sebentar sebelum mencoba lagi.',
        'retry_after_seconds', (v_rate ->> 'retry_after_seconds')::int
      )
    );
  END IF;

  v_code_count := COALESCE(pg_catalog.array_length(p_code_hashes, 1), 0);
  IF p_purpose IS NULL
     OR p_purpose NOT IN ('earn', 'redeem')
     OR p_token_hash IS NULL
     OR v_code_count < 1 THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 400,
      'error', pg_catalog.jsonb_build_object(
        'code', 'INVALID_INPUT',
        'field', 'purpose',
        'message', 'Parameter pembuatan QR tidak valid.'
      )
    );
  END IF;

  IF p_purpose = 'redeem' THEN
    SELECT u.is_anonymous, u.email_confirmed_at
    INTO v_user_is_anon, v_email_confirmed_at
    FROM auth.users u
    WHERE u.id = v_actor_id;

    IF v_is_anonymous OR COALESCE(v_user_is_anon, true) OR v_email_confirmed_at IS NULL THEN
      RETURN pg_catalog.jsonb_build_object(
        'replayed', false,
        'status', 403,
        'error', pg_catalog.jsonb_build_object(
          'code', 'VERIFICATION_REQUIRED',
          'message', 'Masuk dengan Google atau OTP email untuk menukarkan hadiah.'
        )
      );
    END IF;

    IF p_reward_id IS NULL OR p_reward_version IS NULL OR p_reward_version < 1 THEN
      RETURN pg_catalog.jsonb_build_object(
        'replayed', false,
        'status', 400,
        'error', pg_catalog.jsonb_build_object(
          'code', 'INVALID_INPUT',
          'field', 'reward_id',
          'message', 'Hadiah dan versinya wajib disertakan untuk penukaran.'
        )
      );
    END IF;
  ELSIF p_reward_id IS NOT NULL OR p_reward_version IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 400,
      'error', pg_catalog.jsonb_build_object(
        'code', 'INVALID_INPUT',
        'field', 'reward_id',
        'message', 'QR perolehan tidak boleh menyertakan hadiah.'
      )
    );
  END IF;

  -- Kedaluwarsakan sesi lama milik kartu yang melewati batas waktunya
  UPDATE public.scan_sessions ss
  SET state = 'expired',
      version = ss.version + 1,
      updated_at = v_now
  WHERE ss.membership_id = p_membership_id
    AND (
      (ss.state = 'open' AND ss.expires_at <= v_now)
      OR (ss.state = 'claimed' AND ss.claim_until <= v_now)
    );

  IF EXISTS (
    SELECT 1
    FROM public.scan_sessions ss
    WHERE ss.membership_id = p_membership_id
      AND ss.state = 'claimed'
      AND ss.claim_until > v_now
  ) THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 409,
      'error', pg_catalog.jsonb_build_object(
        'code', 'SCAN_BUSY',
        'message', 'Kasir sedang memeriksa struk untuk kartu ini.'
      )
    );
  END IF;

  v_effective_merchant_state := CASE
    WHEN v_membership.merchant_state = 'closing'
      AND v_membership.redeem_until IS NOT NULL
      AND v_now >= v_membership.redeem_until THEN 'archived'
    ELSE v_membership.merchant_state
  END;

  IF v_effective_merchant_state IN ('draft', 'archived') THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 410,
      'error', pg_catalog.jsonb_build_object(
        'code', 'PROGRAM_ARCHIVED',
        'message', 'Program merek ini sudah diarsipkan dan tidak dapat digunakan.'
      )
    );
  END IF;

  IF v_effective_merchant_state = 'closing' AND p_purpose = 'earn' THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 409,
      'error', pg_catalog.jsonb_build_object(
        'code', 'REDEMPTION_ONLY',
        'message', 'Program merek sedang dalam masa penutupan dan hanya melayani penukaran hadiah.'
      )
    );
  END IF;

  -- Validasi hadiah, versi, dan kecukupan saldo SEBELUM membatalkan sesi open yang sedang aktif
  IF p_purpose = 'redeem' THEN
    SELECT *
    INTO v_reward
    FROM public.rewards r
    WHERE r.id = p_reward_id
      AND r.program_id = v_membership.program_id
    FOR SHARE;

    IF NOT FOUND OR NOT v_reward.active OR v_reward.version <> p_reward_version THEN
      RETURN pg_catalog.jsonb_build_object(
        'replayed', false,
        'status', 409,
        'error', pg_catalog.jsonb_build_object(
          'code', 'REWARD_CHANGED',
          'message', 'Hadiah telah berubah atau dinonaktifkan. Muat ulang kartu untuk melihat daftar terbaru.'
        )
      );
    END IF;

    IF v_membership.balance < v_reward.cost THEN
      RETURN pg_catalog.jsonb_build_object(
        'replayed', false,
        'status', 409,
        'error', pg_catalog.jsonb_build_object(
          'code', 'INSUFFICIENT_BALANCE',
          'message', 'Saldo Anda belum mencukupi untuk menukarkan hadiah ini.'
        )
      );
    END IF;

    v_cost := v_reward.cost;
  END IF;

  UPDATE public.scan_sessions ss
  SET state = 'cancelled',
      version = ss.version + 1,
      updated_at = v_now
  WHERE ss.membership_id = p_membership_id
    AND ss.state = 'open'
  RETURNING ss.id INTO v_cancelled_open_id;

  IF v_cancelled_open_id IS NOT NULL THEN
    PERFORM realtime.send(
      pg_catalog.jsonb_build_object('scan_id', v_cancelled_open_id, 'state', 'cancelled'),
      'scan_status',
      'scan:' || v_cancelled_open_id::text,
      true
    );
  END IF;

  v_expires_at := v_now + interval '90 seconds';

  FOR v_idx IN 1..v_code_count LOOP
    IF p_code_hashes[v_idx] IS NULL THEN
      RETURN pg_catalog.jsonb_build_object(
        'replayed', false,
        'status', 400,
        'error', pg_catalog.jsonb_build_object(
          'code', 'INVALID_INPUT',
          'field', 'code_hashes',
          'message', 'Hash kode cadangan tidak valid.'
        )
      );
    END IF;

    BEGIN
      INSERT INTO public.scan_sessions (
        merchant_id,
        membership_id,
        purpose,
        reward_id,
        reward_version,
        cost,
        token_hash,
        code_hash,
        state,
        expires_at
      )
      VALUES (
        v_membership.merchant_id,
        p_membership_id,
        p_purpose,
        CASE WHEN p_purpose = 'redeem' THEN p_reward_id ELSE NULL END,
        CASE WHEN p_purpose = 'redeem' THEN p_reward_version ELSE NULL END,
        v_cost,
        p_token_hash,
        p_code_hashes[v_idx],
        'open',
        v_expires_at
      )
      RETURNING id INTO v_scan_id;

      v_chosen_index := v_idx - 1;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
      IF v_constraint_name = 'uq_scan_sessions_open_code' THEN
        CONTINUE;
      END IF;
      RETURN pg_catalog.jsonb_build_object(
        'replayed', false,
        'status', 409,
        'error', pg_catalog.jsonb_build_object(
          'code', 'SCAN_BUSY',
          'message', 'Sesi scan baru berbenturan dengan sesi aktif. Silakan coba lagi.'
        )
      );
    END;
  END LOOP;

  IF v_scan_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 500,
      'error', pg_catalog.jsonb_build_object(
        'code', 'INTERNAL_ERROR',
        'message', 'Gagal membuat kode cadangan unik. Silakan coba lagi.'
      )
    );
  END IF;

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
    v_membership.merchant_id,
    NULL,
    'scan.issued',
    'scan_session',
    v_scan_id,
    COALESCE(p_request_id, pg_catalog.gen_random_uuid()),
    pg_catalog.jsonb_build_object('purpose', p_purpose, 'cost', v_cost)
  );

  v_response := pg_catalog.jsonb_build_object(
    'id', v_scan_id,
    'expires_at', v_expires_at,
    'purpose', p_purpose,
    'cost', v_cost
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
      'scan_sessions.issue',
      p_idempotency_key,
      p_request_hash,
      201,
      v_response
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'replayed', false,
    'status', 201,
    'data', v_response || pg_catalog.jsonb_build_object('code_index', v_chosen_index)
  );
END;
$$;
