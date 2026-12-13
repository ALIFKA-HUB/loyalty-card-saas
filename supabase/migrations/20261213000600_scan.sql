-- T5.1: Skema scan_sessions, rate_buckets, kebijakan Realtime privat, RPC sesi scan sekali pakai, dan pengaman merge.

-- 1. Constraint komposit pada memberships untuk FK tenant scan_sessions
ALTER TABLE public.memberships
  ADD CONSTRAINT memberships_merchant_id_id_key UNIQUE (merchant_id, id);

-- 2. Tabel sesi scan sekali pakai (akses hanya via RPC SECURITY DEFINER)
CREATE TABLE public.scan_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  membership_id uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('earn', 'redeem')),
  reward_id uuid NULL REFERENCES public.rewards(id),
  reward_version int NULL CHECK (reward_version IS NULL OR reward_version >= 1),
  cost int NULL CHECK (cost IS NULL OR cost BETWEEN 1 AND 1000000),
  token_hash bytea NOT NULL UNIQUE,
  code_hash bytea NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'claimed', 'committed', 'cancelled', 'expired')),
  expires_at timestamptz NOT NULL,
  claimed_by uuid NULL REFERENCES auth.users(id),
  outlet_id uuid NULL,
  claim_until timestamptz NULL,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scan_sessions_membership_merchant_fkey
    FOREIGN KEY (merchant_id, membership_id)
    REFERENCES public.memberships(merchant_id, id),
  CONSTRAINT scan_sessions_outlet_merchant_fkey
    FOREIGN KEY (merchant_id, outlet_id)
    REFERENCES public.outlets(merchant_id, id),
  CONSTRAINT scan_sessions_purpose_fields_check CHECK (
    (purpose = 'earn' AND reward_id IS NULL AND reward_version IS NULL AND cost IS NULL)
    OR (purpose = 'redeem' AND reward_id IS NOT NULL AND reward_version IS NOT NULL AND cost IS NOT NULL)
  ),
  CONSTRAINT scan_sessions_state_fields_check CHECK (
    (state = 'open' AND claimed_by IS NULL AND outlet_id IS NULL AND claim_until IS NULL)
    OR (state = 'claimed' AND claimed_by IS NOT NULL AND outlet_id IS NOT NULL AND claim_until IS NOT NULL)
    OR (state IN ('committed', 'cancelled', 'expired'))
  )
);

CREATE UNIQUE INDEX uq_scan_sessions_active_membership
  ON public.scan_sessions (membership_id)
  WHERE state IN ('open', 'claimed');

CREATE UNIQUE INDEX uq_scan_sessions_open_code
  ON public.scan_sessions (merchant_id, code_hash)
  WHERE state = 'open';

CREATE INDEX idx_scan_sessions_state_expires
  ON public.scan_sessions (state, expires_at);

CREATE INDEX idx_scan_sessions_claimed_by
  ON public.scan_sessions (claimed_by)
  WHERE claimed_by IS NOT NULL;

ALTER TABLE public.scan_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scan_sessions FROM PUBLIC, anon, authenticated;

-- 3. Tabel pembatasan laju atomik di server
CREATE TABLE public.rate_buckets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_hash bytea NOT NULL,
  action text NOT NULL CHECK (char_length(trim(action)) BETWEEN 1 AND 80),
  window_start timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rate_buckets_scope_action_window_key UNIQUE (scope_hash, action, window_start)
);

ALTER TABLE public.rate_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_buckets FROM PUBLIC, anon, authenticated;

-- 4. Helper internal untuk konsumsi kuota rate_buckets secara aman terhadap balapan
CREATE OR REPLACE FUNCTION public._rate_bucket_consume(
  p_scope_hash bytea,
  p_action text,
  p_window_seconds int,
  p_limit int,
  p_increment boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_window_start timestamptz;
  v_retry_after int;
  v_attempts int := 0;
BEGIN
  v_window_start := pg_catalog.to_timestamp(
    pg_catalog.floor(pg_catalog.date_part('epoch', v_now) / p_window_seconds::double precision)
    * p_window_seconds::double precision
  );
  v_retry_after := GREATEST(
    1,
    pg_catalog.ceil(
      pg_catalog.date_part(
        'epoch',
        (v_window_start + pg_catalog.make_interval(secs => p_window_seconds)) - v_now
      )
    )::int
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      pg_catalog.encode(p_scope_hash, 'hex') || ':' || p_action,
      0
    )
  );

  SELECT rb.attempts
  INTO v_attempts
  FROM public.rate_buckets rb
  WHERE rb.scope_hash = p_scope_hash
    AND rb.action = p_action
    AND rb.window_start = v_window_start
  FOR UPDATE;

  IF NOT FOUND THEN
    v_attempts := 0;
  END IF;

  IF v_attempts >= p_limit THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'attempts', v_attempts,
      'retry_after_seconds', v_retry_after
    );
  END IF;

  IF p_increment THEN
    INSERT INTO public.rate_buckets (
      scope_hash,
      action,
      window_start,
      attempts
    )
    VALUES (
      p_scope_hash,
      p_action,
      v_window_start,
      1
    )
    ON CONFLICT (scope_hash, action, window_start) DO UPDATE
    SET attempts = public.rate_buckets.attempts + 1,
        updated_at = v_now
    RETURNING attempts INTO v_attempts;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'allowed', true,
    'attempts', v_attempts,
    'retry_after_seconds', v_retry_after
  );
END;
$$;

REVOKE ALL ON FUNCTION public._rate_bucket_consume(bytea, text, int, int, boolean) FROM PUBLIC, anon, authenticated;

-- 5. Helper otorisasi langganan Realtime privat untuk topik scan:<uuid>
CREATE OR REPLACE FUNCTION public.can_subscribe_scan(
  p_topic text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND p_topic IS NOT NULL
    AND p_topic ~ '^scan:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.scan_sessions ss
      JOIN public.memberships mb ON mb.id = ss.membership_id
      JOIN public.wallets w ON w.id = mb.wallet_id
      WHERE ss.id = pg_catalog.substr(p_topic, 6)::uuid
        AND (
          (
            w.user_id = auth.uid()
            AND w.state = 'active'
            AND mb.merged_into_id IS NULL
          )
          OR (
            ss.claimed_by = auth.uid()
            AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
            AND ss.outlet_id IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM public.staff st
              WHERE st.user_id = auth.uid()
                AND st.merchant_id = ss.merchant_id
                AND st.active = true
                AND (
                  (st.role = 'owner' AND st.outlet_id IS NULL)
                  OR (st.role = 'cashier' AND st.outlet_id = ss.outlet_id)
                )
            )
          )
        )
    );
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'realtime'
      AND c.relname = 'messages'
      AND c.relrowsecurity = true
  ) THEN
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
  END IF;
END
$$;

CREATE POLICY scan_realtime_select_authorized
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    extension = 'broadcast'
    AND public.can_subscribe_scan(realtime.topic())
  );

-- 6. RPC penerbitan QR & kode cadangan sekali pakai (12/kartu/menit)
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

-- 7. RPC klaim sesi scan oleh kasir/pemilik (5/kasir & 20/outlet per 5 menit untuk input salah/asing)
CREATE OR REPLACE FUNCTION public.rpc_scan_claim(
  p_outlet_id uuid,
  p_token_hash bytea DEFAULT NULL,
  p_code_hash bytea DEFAULT NULL,
  p_input_error_code text DEFAULT NULL,
  p_input_error_field text DEFAULT NULL,
  p_input_error_message text DEFAULT NULL,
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
  v_outlet record;
  v_effective_merchant_state text;
  v_cashier_scope bytea;
  v_outlet_scope bytea;
  v_cashier_rate jsonb;
  v_outlet_rate jsonb;
  v_retry_after int;
  v_scan_id uuid;
  v_membership_id uuid;
  v_membership record;
  v_scan public.scan_sessions%ROWTYPE;
  v_reward public.rewards%ROWTYPE;
  v_reward_json jsonb := NULL;
  v_claimed public.scan_sessions%ROWTYPE;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk terlebih dahulu sebagai petugas.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya petugas terverifikasi yang dapat mengklaim QR.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Pisahkan izin staf (403 FORBIDDEN) dari status outlet/merek dan rate_buckets
  SELECT
    o.id,
    o.merchant_id,
    o.name,
    o.state AS outlet_state,
    m.state AS merchant_state,
    m.redeem_until,
    p.id AS program_id,
    p.mode AS program_mode,
    p.step_idr
  INTO v_outlet
  FROM public.outlets o
  JOIN public.merchants m ON m.id = o.merchant_id
  LEFT JOIN public.programs p ON p.merchant_id = m.id
  JOIN public.staff s ON s.merchant_id = o.merchant_id
  WHERE o.id = p_outlet_id
    AND s.user_id = v_actor_id
    AND s.active = true
    AND (
      (s.role = 'owner' AND s.outlet_id IS NULL)
      OR (s.role = 'cashier' AND s.outlet_id = o.id)
    )
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Anda tidak memiliki akses kasir aktif untuk outlet ini.'
      USING ERRCODE = 'P0001';
  END IF;

  v_effective_merchant_state := CASE
    WHEN v_outlet.merchant_state = 'closing'
      AND v_outlet.redeem_until IS NOT NULL
      AND v_now >= v_outlet.redeem_until THEN 'archived'
    ELSE v_outlet.merchant_state
  END;

  IF v_effective_merchant_state = 'archived' THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 410,
      'error', pg_catalog.jsonb_build_object(
        'code', 'PROGRAM_ARCHIVED',
        'message', 'Program merek sudah diarsipkan dan tidak dapat melayani transaksi.'
      )
    );
  END IF;

  IF v_outlet.outlet_state IN ('draft', 'stopped')
     OR v_effective_merchant_state = 'draft'
     OR v_outlet.program_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 409,
      'error', pg_catalog.jsonb_build_object(
        'code', 'OUTLET_INACTIVE',
        'message', 'Outlet belum aktif atau sudah dihentikan.'
      )
    );
  END IF;

  -- Kunci & periksa kedua bucket tanpa menambah hitungan dulu
  v_cashier_scope := pg_catalog.sha256(('cashier:' || v_actor_id::text)::bytea);
  v_outlet_scope := pg_catalog.sha256(('outlet:' || p_outlet_id::text)::bytea);

  v_cashier_rate := public._rate_bucket_consume(
    v_cashier_scope,
    'scan.claim.fail.cashier',
    300,
    5,
    false
  );
  v_outlet_rate := public._rate_bucket_consume(
    v_outlet_scope,
    'scan.claim.fail.outlet',
    300,
    20,
    false
  );

  IF NOT COALESCE((v_cashier_rate ->> 'allowed')::boolean, false)
     OR NOT COALESCE((v_outlet_rate ->> 'allowed')::boolean, false) THEN
    v_retry_after := GREATEST(
      COALESCE((v_cashier_rate ->> 'retry_after_seconds')::int, 1),
      COALESCE((v_outlet_rate ->> 'retry_after_seconds')::int, 1)
    );
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 429,
      'error', pg_catalog.jsonb_build_object(
        'code', 'RATE_LIMITED',
        'message', 'Terlalu banyak percobaan kode tidak valid. Tunggu beberapa saat sebelum mencoba lagi.',
        'retry_after_seconds', v_retry_after
      )
    );
  END IF;

  -- Input cacat format -> tambah kedua bucket dan kembalikan 400 INVALID_INPUT
  IF p_input_error_code IS NOT NULL
     OR (p_token_hash IS NULL AND p_code_hash IS NULL)
     OR (p_token_hash IS NOT NULL AND p_code_hash IS NOT NULL) THEN
    PERFORM public._rate_bucket_consume(
      v_cashier_scope,
      'scan.claim.fail.cashier',
      300,
      5,
      true
    );
    PERFORM public._rate_bucket_consume(
      v_outlet_scope,
      'scan.claim.fail.outlet',
      300,
      20,
      true
    );

    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 400,
      'error', pg_catalog.jsonb_build_object(
        'code', 'INVALID_INPUT',
        'field', COALESCE(NULLIF(pg_catalog.btrim(p_input_error_field), ''), 'backup_code'),
        'message', COALESCE(NULLIF(pg_catalog.btrim(p_input_error_message), ''), 'Format QR atau kode cadangan tidak valid.')
      )
    );
  END IF;

  -- Cari sesi berdasarkan merchant_id + token_hash atau code_hash (tanpa lock dulu)
  IF p_token_hash IS NOT NULL THEN
    SELECT ss.id, ss.membership_id
    INTO v_scan_id, v_membership_id
    FROM public.scan_sessions ss
    WHERE ss.merchant_id = v_outlet.merchant_id
      AND ss.token_hash = p_token_hash
    LIMIT 1;
  ELSE
    SELECT ss.id, ss.membership_id
    INTO v_scan_id, v_membership_id
    FROM public.scan_sessions ss
    WHERE ss.merchant_id = v_outlet.merchant_id
      AND ss.code_hash = p_code_hash
    ORDER BY
      CASE WHEN ss.state = 'open' THEN 0 ELSE 1 END ASC,
      ss.created_at DESC,
      ss.id DESC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    PERFORM public._rate_bucket_consume(
      v_cashier_scope,
      'scan.claim.fail.cashier',
      300,
      5,
      true
    );
    PERFORM public._rate_bucket_consume(
      v_outlet_scope,
      'scan.claim.fail.outlet',
      300,
      20,
      true
    );

    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 404,
      'error', pg_catalog.jsonb_build_object(
        'code', 'SCAN_INVALID',
        'message', 'QR atau kode cadangan tidak dikenali atau bukan milik merek ini.'
      )
    );
  END IF;

  -- Urutan penguncian kanonis: memberships sebelum scan_sessions
  SELECT
    mb.id,
    mb.balance,
    mb.program_id,
    mb.merged_into_id,
    w.state AS wallet_state
  INTO v_membership
  FROM public.memberships mb
  JOIN public.wallets w ON w.id = mb.wallet_id
  WHERE mb.id = v_membership_id
  FOR SHARE OF mb;

  SELECT *
  INTO v_scan
  FROM public.scan_sessions ss
  WHERE ss.id = v_scan_id
  FOR UPDATE;

  IF v_scan.state = 'open' AND v_scan.expires_at <= v_now THEN
    UPDATE public.scan_sessions ss
    SET state = 'expired',
        version = ss.version + 1,
        updated_at = v_now
    WHERE ss.id = v_scan.id;

    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 410,
      'error', pg_catalog.jsonb_build_object(
        'code', 'SCAN_EXPIRED',
        'message', 'Kode QR sudah kedaluwarsa. Minta pelanggan menampilkan QR baru.'
      )
    );
  END IF;

  IF v_scan.state = 'claimed' AND v_scan.claim_until <= v_now THEN
    UPDATE public.scan_sessions ss
    SET state = 'expired',
        version = ss.version + 1,
        updated_at = v_now
    WHERE ss.id = v_scan.id;

    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 410,
      'error', pg_catalog.jsonb_build_object(
        'code', 'SCAN_EXPIRED',
        'message', 'Batas waktu klaim scan telah habis. Minta pelanggan menampilkan QR baru.'
      )
    );
  END IF;

  IF v_scan.state = 'expired' THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 410,
      'error', pg_catalog.jsonb_build_object(
        'code', 'SCAN_EXPIRED',
        'message', 'Kode QR sudah kedaluwarsa. Minta pelanggan menampilkan QR baru.'
      )
    );
  END IF;

  IF v_scan.state IN ('claimed', 'committed', 'cancelled')
     OR v_membership.merged_into_id IS NOT NULL
     OR v_membership.wallet_state <> 'active' THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 409,
      'error', pg_catalog.jsonb_build_object(
        'code', 'SCAN_USED',
        'message', 'QR atau kode ini sudah digunakan, diklaim kasir lain, atau dibatalkan.'
      )
    );
  END IF;

  IF v_scan.purpose = 'earn'
     AND (v_outlet.outlet_state = 'redemption_only' OR v_effective_merchant_state = 'closing') THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 409,
      'error', pg_catalog.jsonb_build_object(
        'code', 'REDEMPTION_ONLY',
        'message', 'Outlet atau merek sedang dalam mode penukaran saja dan tidak menerima perolehan baru.'
      )
    );
  END IF;

  IF v_scan.purpose = 'redeem' THEN
    SELECT *
    INTO v_reward
    FROM public.rewards r
    WHERE r.id = v_scan.reward_id
      AND r.program_id = v_membership.program_id
    FOR SHARE;

    IF NOT FOUND OR NOT v_reward.active OR v_reward.version <> v_scan.reward_version THEN
      RETURN pg_catalog.jsonb_build_object(
        'replayed', false,
        'status', 409,
        'error', pg_catalog.jsonb_build_object(
          'code', 'REWARD_CHANGED',
          'message', 'Hadiah telah berubah atau dinonaktifkan. Minta pelanggan membuat QR penukaran baru.'
        )
      );
    END IF;

    IF v_membership.balance < v_scan.cost THEN
      RETURN pg_catalog.jsonb_build_object(
        'replayed', false,
        'status', 409,
        'error', pg_catalog.jsonb_build_object(
          'code', 'INSUFFICIENT_BALANCE',
          'message', 'Saldo kartu tidak lagi mencukupi untuk hadiah ini.'
        )
      );
    END IF;

    v_reward_json := pg_catalog.jsonb_build_object(
      'id', v_reward.id,
      'name', v_reward.name,
      'kind', v_reward.kind,
      'cost', v_scan.cost,
      'discount_idr', v_reward.discount_idr
    );
  END IF;

  -- Transisi bersyarat atomik: hanya 1 pemenang
  UPDATE public.scan_sessions ss
  SET state = 'claimed',
      claimed_by = v_actor_id,
      outlet_id = p_outlet_id,
      claim_until = v_now + interval '120 seconds',
      version = ss.version + 1,
      updated_at = v_now
  WHERE ss.id = v_scan.id
    AND ss.state = 'open'
    AND ss.expires_at > v_now
  RETURNING * INTO v_claimed;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 409,
      'error', pg_catalog.jsonb_build_object(
        'code', 'SCAN_USED',
        'message', 'QR atau kode ini sudah diklaim atau dibatalkan.'
      )
    );
  END IF;

  PERFORM realtime.send(
    pg_catalog.jsonb_build_object('scan_id', v_claimed.id, 'state', 'claimed'),
    'scan_status',
    'scan:' || v_claimed.id::text,
    true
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
    v_outlet.merchant_id,
    p_outlet_id,
    'scan.claimed',
    'scan_session',
    v_claimed.id,
    COALESCE(p_request_id, pg_catalog.gen_random_uuid()),
    pg_catalog.jsonb_build_object('purpose', v_claimed.purpose)
  );

  RETURN pg_catalog.jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', pg_catalog.jsonb_build_object(
      'id', v_claimed.id,
      'purpose', v_claimed.purpose,
      'mode', v_outlet.program_mode,
      'step_idr', v_outlet.step_idr,
      'reward', v_reward_json,
      'balance', v_membership.balance,
      'claim_until', v_claimed.claim_until
    )
  );
END;
$$;

-- 8. RPC pemulihan sesi claimed aktif pada layar C3 (tanpa rahasia)
CREATE OR REPLACE FUNCTION public.rpc_scan_get_active_for_card(
  p_membership_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_now timestamptz := pg_catalog.now();
  v_membership_id uuid;
  v_active record;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk untuk melihat sesi kartu.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT mb.id
  INTO v_membership_id
  FROM public.memberships mb
  JOIN public.wallets w ON w.id = mb.wallet_id
  WHERE mb.id = p_membership_id
    AND w.user_id = v_actor_id
    AND w.state = 'active'
    AND mb.merged_into_id IS NULL
  FOR SHARE OF mb;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Kartu tidak ditemukan di dompet Anda.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.scan_sessions ss
  SET state = 'expired',
      version = ss.version + 1,
      updated_at = v_now
  WHERE ss.membership_id = v_membership_id
    AND (
      (ss.state = 'open' AND ss.expires_at <= v_now)
      OR (ss.state = 'claimed' AND ss.claim_until <= v_now)
    );

  SELECT
    ss.id,
    ss.state,
    ss.expires_at,
    ss.claim_until
  INTO v_active
  FROM public.scan_sessions ss
  WHERE ss.membership_id = v_membership_id
    AND ss.state = 'claimed'
    AND ss.claim_until > v_now
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_active.id,
    'state', v_active.state,
    'expires_at', v_active.expires_at,
    'claim_until', v_active.claim_until
  );
END;
$$;

-- 9. RPC pembacaan status scan (pemilik kartu atau pengklaim aktif)
CREATE OR REPLACE FUNCTION public.rpc_scan_get_status(
  p_scan_id uuid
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
  v_scan public.scan_sessions%ROWTYPE;
  v_is_owner_card boolean := false;
  v_is_active_staff boolean := false;
  v_effective_state text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk untuk memeriksa status scan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT ss.*
  INTO v_scan
  FROM public.scan_sessions ss
  WHERE ss.id = p_scan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Sesi scan tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.memberships mb
    JOIN public.wallets w ON w.id = mb.wallet_id
    WHERE mb.id = v_scan.membership_id
      AND w.user_id = v_actor_id
      AND w.state = 'active'
      AND mb.merged_into_id IS NULL
  )
  INTO v_is_owner_card;

  IF NOT v_is_owner_card THEN
    IF v_scan.claimed_by = v_actor_id THEN
      SELECT
        NOT v_is_anonymous
        AND EXISTS (
          SELECT 1
          FROM public.staff st
          WHERE st.user_id = v_actor_id
            AND st.merchant_id = v_scan.merchant_id
            AND st.active = true
            AND (
              (st.role = 'owner' AND st.outlet_id IS NULL)
              OR (st.role = 'cashier' AND st.outlet_id = v_scan.outlet_id)
            )
        )
      INTO v_is_active_staff;

      IF NOT v_is_active_staff THEN
        RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Akses staf Anda untuk outlet ini telah dicabut.'
          USING ERRCODE = 'P0001';
      END IF;
    ELSE
      RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Sesi scan tidak ditemukan.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_effective_state := v_scan.state;

  IF (v_scan.state = 'open' AND v_scan.expires_at <= v_now)
     OR (v_scan.state = 'claimed' AND v_scan.claim_until <= v_now) THEN
    UPDATE public.scan_sessions ss
    SET state = 'expired',
        version = ss.version + 1,
        updated_at = v_now
    WHERE ss.id = v_scan.id
      AND ss.state = v_scan.state;
    v_effective_state := 'expired';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_scan.id,
    'state', v_effective_state,
    'expires_at', v_scan.expires_at,
    'claim_until', v_scan.claim_until,
    'result', NULL
  );
END;
$$;

-- 10. RPC detail sesi claimed milik kasir untuk layar K2
CREATE OR REPLACE FUNCTION public.rpc_scan_get_claimed_for_cashier(
  p_scan_id uuid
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
  v_row record;
  v_is_active_staff boolean := false;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk sebagai petugas.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya petugas terverifikasi yang dapat membuka halaman transaksi kasir.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT
    ss.id,
    ss.state,
    ss.merchant_id,
    ss.outlet_id,
    ss.claimed_by,
    ss.purpose,
    ss.cost,
    ss.claim_until,
    mb.balance,
    m.name AS merchant_name,
    o.name AS outlet_name,
    p.mode,
    p.step_idr,
    r.id AS reward_id,
    r.name AS reward_name,
    r.kind AS reward_kind,
    r.discount_idr AS reward_discount_idr
  INTO v_row
  FROM public.scan_sessions ss
  JOIN public.memberships mb ON mb.id = ss.membership_id
  JOIN public.merchants m ON m.id = ss.merchant_id
  JOIN public.programs p ON p.id = mb.program_id
  LEFT JOIN public.outlets o ON o.id = ss.outlet_id
  LEFT JOIN public.rewards r ON r.id = ss.reward_id
  WHERE ss.id = p_scan_id;

  IF NOT FOUND OR v_row.claimed_by IS DISTINCT FROM v_actor_id THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Sesi scan tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.staff st
    WHERE st.user_id = v_actor_id
      AND st.merchant_id = v_row.merchant_id
      AND st.active = true
      AND (
        (st.role = 'owner' AND st.outlet_id IS NULL)
        OR (st.role = 'cashier' AND st.outlet_id = v_row.outlet_id)
      )
  )
  INTO v_is_active_staff;

  IF NOT v_is_active_staff THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Akses staf Anda untuk outlet ini telah dicabut.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_row.state = 'committed' THEN
    RETURN pg_catalog.jsonb_build_object(
      'id', v_row.id,
      'state', 'committed',
      'outlet_id', v_row.outlet_id,
      'outlet_name', v_row.outlet_name,
      'merchant_id', v_row.merchant_id,
      'merchant_name', v_row.merchant_name,
      'purpose', v_row.purpose,
      'mode', v_row.mode,
      'step_idr', v_row.step_idr,
      'reward', CASE
        WHEN v_row.reward_id IS NOT NULL THEN pg_catalog.jsonb_build_object(
          'id', v_row.reward_id,
          'name', v_row.reward_name,
          'kind', v_row.reward_kind,
          'cost', v_row.cost,
          'discount_idr', v_row.reward_discount_idr
        )
        ELSE NULL
      END,
      'balance', v_row.balance,
      'claim_until', v_row.claim_until
    );
  END IF;

  IF v_row.state = 'claimed' AND v_row.claim_until <= v_now THEN
    UPDATE public.scan_sessions ss
    SET state = 'expired',
        version = ss.version + 1,
        updated_at = v_now
    WHERE ss.id = v_row.id
      AND ss.state = 'claimed';

    RAISE EXCEPTION 'APP_ERR|410|SCAN_EXPIRED|Batas waktu klaim scan telah habis. Minta pelanggan menampilkan QR baru.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_row.state = 'expired' THEN
    RAISE EXCEPTION 'APP_ERR|410|SCAN_EXPIRED|Sesi scan sudah kedaluwarsa.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_row.state <> 'claimed' THEN
    RAISE EXCEPTION 'APP_ERR|409|SCAN_USED|Sesi scan sudah tidak aktif atau telah dibatalkan.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'state', v_row.state,
    'outlet_id', v_row.outlet_id,
    'outlet_name', v_row.outlet_name,
    'merchant_id', v_row.merchant_id,
    'merchant_name', v_row.merchant_name,
    'purpose', v_row.purpose,
    'mode', v_row.mode,
    'step_idr', v_row.step_idr,
    'reward', CASE
      WHEN v_row.reward_id IS NOT NULL THEN pg_catalog.jsonb_build_object(
        'id', v_row.reward_id,
        'name', v_row.reward_name,
        'kind', v_row.reward_kind,
        'cost', v_row.cost,
        'discount_idr', v_row.reward_discount_idr
      )
      ELSE NULL
    END,
    'balance', v_row.balance,
    'claim_until', v_row.claim_until
  );
END;
$$;

-- 11. RPC pembatalan scan oleh pemilik kartu atau pengklaim aktif
CREATE OR REPLACE FUNCTION public.rpc_scan_cancel(
  p_scan_id uuid,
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
  v_membership_id uuid;
  v_scan public.scan_sessions%ROWTYPE;
  v_is_owner_card boolean := false;
  v_is_active_staff boolean := false;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk untuk membatalkan sesi scan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT ss.membership_id
  INTO v_membership_id
  FROM public.scan_sessions ss
  WHERE ss.id = p_scan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Sesi scan tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Urutan penguncian kanonis: memberships sebelum scan_sessions
  PERFORM 1
  FROM public.memberships mb
  WHERE mb.id = v_membership_id
  FOR SHARE;

  SELECT *
  INTO v_scan
  FROM public.scan_sessions ss
  WHERE ss.id = p_scan_id
  FOR UPDATE;

  SELECT EXISTS (
    SELECT 1
    FROM public.memberships mb
    JOIN public.wallets w ON w.id = mb.wallet_id
    WHERE mb.id = v_scan.membership_id
      AND w.user_id = v_actor_id
      AND w.state = 'active'
      AND mb.merged_into_id IS NULL
  )
  INTO v_is_owner_card;

  IF NOT v_is_owner_card THEN
    IF v_scan.claimed_by = v_actor_id THEN
      SELECT
        NOT v_is_anonymous
        AND EXISTS (
          SELECT 1
          FROM public.staff st
          WHERE st.user_id = v_actor_id
            AND st.merchant_id = v_scan.merchant_id
            AND st.active = true
            AND (
              (st.role = 'owner' AND st.outlet_id IS NULL)
              OR (st.role = 'cashier' AND st.outlet_id = v_scan.outlet_id)
            )
        )
      INTO v_is_active_staff;

      IF NOT v_is_active_staff THEN
        RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Akses staf Anda untuk outlet ini telah dicabut.'
          USING ERRCODE = 'P0001';
      END IF;
    ELSE
      RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Sesi scan tidak ditemukan.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF (v_scan.state = 'open' AND v_scan.expires_at <= v_now)
     OR (v_scan.state = 'claimed' AND v_scan.claim_until <= v_now) THEN
    UPDATE public.scan_sessions ss
    SET state = 'expired',
        version = ss.version + 1,
        updated_at = v_now
    WHERE ss.id = v_scan.id;

    RAISE EXCEPTION 'APP_ERR|410|SCAN_EXPIRED|Sesi scan sudah kedaluwarsa.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state = 'expired' THEN
    RAISE EXCEPTION 'APP_ERR|410|SCAN_EXPIRED|Sesi scan sudah kedaluwarsa.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state = 'committed' THEN
    RAISE EXCEPTION 'APP_ERR|409|SCAN_USED|Transaksi scan sudah selesai dan tidak dapat dibatalkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.state = 'cancelled' THEN
    RETURN pg_catalog.jsonb_build_object(
      'id', v_scan.id,
      'state', 'cancelled'
    );
  END IF;

  UPDATE public.scan_sessions ss
  SET state = 'cancelled',
      version = ss.version + 1,
      updated_at = v_now
  WHERE ss.id = v_scan.id;

  PERFORM realtime.send(
    pg_catalog.jsonb_build_object('scan_id', v_scan.id, 'state', 'cancelled'),
    'scan_status',
    'scan:' || v_scan.id::text,
    true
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
    v_scan.merchant_id,
    v_scan.outlet_id,
    'scan.cancelled',
    'scan_session',
    v_scan.id,
    COALESCE(p_request_id, pg_catalog.gen_random_uuid()),
    pg_catalog.jsonb_build_object('previous_state', v_scan.state)
  );

  RETURN pg_catalog.jsonb_build_object(
    'id', v_scan.id,
    'state', 'cancelled'
  );
END;
$$;

-- 12. Pembaruan rpc_wallet_confirm_merge: blokir 409 SCAN_BUSY & batalkan open scan saat merge commit
CREATE OR REPLACE FUNCTION public.rpc_wallet_confirm_merge(
  p_intent_id uuid,
  p_proof_hash bytea,
  p_version int,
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
  v_email_confirmed_at timestamptz;
  v_intent public.merge_intents%ROWTYPE;
  v_target_wallet public.wallets%ROWTYPE;
  v_guest_wallet public.wallets%ROWTYPE;
  v_guest_is_anon boolean;
  v_replay jsonb;
  v_live_snapshot jsonb;
  v_w record;
  v_mb record;
  v_open_scan record;
  v_g_card public.memberships%ROWTYPE;
  v_t_card public.memberships%ROWTYPE;
  v_merged_count int := 0;
  v_src_seq bigint;
  v_dst_seq bigint;
  v_new_balance bigint;
  v_final_cards jsonb;
  v_result jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk terlebih dahulu untuk mengonfirmasi penggabungan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|VERIFICATION_REQUIRED|Masuk dengan akun Google atau OTP email untuk menggabungkan dompet.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT u.email_confirmed_at
  INTO v_email_confirmed_at
  FROM auth.users u
  WHERE u.id = v_actor_id;

  IF NOT FOUND OR v_email_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|403|VERIFICATION_REQUIRED|Email akun tujuan harus terverifikasi.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_intent
  FROM public.merge_intents mi
  WHERE mi.id = p_intent_id
  FOR UPDATE;

  IF NOT FOUND OR v_intent.proof_hash <> p_proof_hash THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Bukti penggabungan dompet tidak valid.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.wallets (user_id, state)
  VALUES (v_actor_id, 'active')
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_target_wallet
  FROM public.wallets w
  WHERE w.user_id = v_actor_id;

  IF v_intent.target_wallet_id IS NOT NULL AND v_intent.target_wallet_id <> v_target_wallet.id THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Permintaan penggabungan ini milik akun lain.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    v_replay := public._idempotency_lookup(
      v_actor_id,
      'wallet.merge_intents.confirm',
      p_idempotency_key,
      p_request_hash
    );
    IF v_replay IS NOT NULL THEN
      RETURN v_replay;
    END IF;
  END IF;

  IF v_intent.state = 'cancelled' THEN
    RAISE EXCEPTION 'APP_ERR|410|MERGE_EXPIRED|Penggabungan dompet sudah dibatalkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_intent.state = 'confirmed' THEN
    v_result := COALESCE(v_intent.snapshot -> 'confirm_result', pg_catalog.jsonb_build_object('merged_count', 0, 'cards', '[]'::jsonb));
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
        'wallet.merge_intents.confirm',
        p_idempotency_key,
        p_request_hash,
        200,
        v_result
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'replayed', true,
      'status', 200,
      'data', v_result
    );
  END IF;

  IF v_intent.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'APP_ERR|410|MERGE_EXPIRED|Sesi penggabungan telah kedaluwarsa. Mulai ulang dari halaman Akun.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_target_wallet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Dompet tujuan tidak aktif.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_target_wallet.id = v_intent.guest_wallet_id THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Tidak dapat menggabungkan dompet yang sama.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Kunci kedua dompet berdasarkan UUID terurut
  FOR v_w IN
    SELECT w.id
    FROM public.wallets w
    WHERE w.id IN (v_intent.guest_wallet_id, v_target_wallet.id)
    ORDER BY w.id ASC
    FOR UPDATE
  LOOP
    NULL;
  END LOOP;

  SELECT *
  INTO v_guest_wallet
  FROM public.wallets w
  WHERE w.id = v_intent.guest_wallet_id;

  IF NOT FOUND OR v_guest_wallet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|410|MERGE_EXPIRED|Dompet tamu sumber sudah digabungkan atau tidak tersedia.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT u.is_anonymous
  INTO v_guest_is_anon
  FROM auth.users u
  WHERE u.id = v_guest_wallet.user_id;

  IF NOT COALESCE(v_guest_is_anon, false) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Penggabungan dua akun permanen tidak diizinkan.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Kunci seluruh kartu aktif di kedua dompet berdasarkan UUID terurut (sebelum scan_sessions)
  FOR v_mb IN
    SELECT mb.id
    FROM public.memberships mb
    WHERE mb.wallet_id IN (v_guest_wallet.id, v_target_wallet.id)
      AND mb.merged_into_id IS NULL
    ORDER BY mb.id ASC
    FOR UPDATE
  LOOP
    NULL;
  END LOOP;

  -- Kedaluwarsakan sesi scan yang sudah melewati batas waktunya
  UPDATE public.scan_sessions ss
  SET state = 'expired',
      version = ss.version + 1,
      updated_at = pg_catalog.now()
  FROM public.memberships mb
  WHERE ss.membership_id = mb.id
    AND mb.wallet_id IN (v_guest_wallet.id, v_target_wallet.id)
    AND mb.merged_into_id IS NULL
    AND (
      (ss.state = 'open' AND ss.expires_at <= pg_catalog.now())
      OR (ss.state = 'claimed' AND ss.claim_until <= pg_catalog.now())
    );

  -- Tolak merge sebelum pemeriksaan snapshot jika ada scan aktif berstatus claimed
  IF EXISTS (
    SELECT 1
    FROM public.scan_sessions ss
    JOIN public.memberships mb ON mb.id = ss.membership_id
    WHERE mb.wallet_id IN (v_guest_wallet.id, v_target_wallet.id)
      AND mb.merged_into_id IS NULL
      AND ss.state = 'claimed'
      AND ss.claim_until > pg_catalog.now()
  ) THEN
    RAISE EXCEPTION 'APP_ERR|409|SCAN_BUSY|Ada pemindaian QR yang sedang diproses kasir. Tunggu selesai atau batalkan scan terlebih dahulu.'
      USING ERRCODE = 'P0001';
  END IF;

  v_live_snapshot := public._compute_merge_snapshot(v_guest_wallet.id, v_target_wallet.id);

  IF v_intent.version <> p_version
     OR v_intent.snapshot IS NULL
     OR v_intent.snapshot IS DISTINCT FROM v_live_snapshot THEN
    UPDATE public.merge_intents mi
    SET target_wallet_id = v_target_wallet.id,
        snapshot = v_live_snapshot,
        version = mi.version + 1,
        updated_at = pg_catalog.now()
    WHERE mi.id = v_intent.id;

    RETURN pg_catalog.jsonb_build_object(
      'replayed', false,
      'status', 409,
      'error', pg_catalog.jsonb_build_object(
        'code', 'STALE_VERSION',
        'message', 'Saldo atau daftar kartu berubah sebelum konfirmasi. Tinjau ulang pratinjau terbaru.'
      )
    );
  END IF;

  -- Batalkan seluruh sesi open pada dompet tamu sebelum memindahkan kepemilikan kartu
  FOR v_open_scan IN
    UPDATE public.scan_sessions ss
    SET state = 'cancelled',
        version = ss.version + 1,
        updated_at = pg_catalog.now()
    FROM public.memberships mb
    WHERE ss.membership_id = mb.id
      AND mb.wallet_id = v_guest_wallet.id
      AND mb.merged_into_id IS NULL
      AND ss.state = 'open'
    RETURNING ss.id
  LOOP
    PERFORM realtime.send(
      pg_catalog.jsonb_build_object('scan_id', v_open_scan.id, 'state', 'cancelled'),
      'scan_status',
      'scan:' || v_open_scan.id::text,
      true
    );
  END LOOP;

  -- Jalankan pemindahan kepemilikan atau transfer saldo net-zero per kartu tamu
  FOR v_g_card IN
    SELECT *
    FROM public.memberships mb
    WHERE mb.wallet_id = v_guest_wallet.id
      AND mb.merged_into_id IS NULL
    ORDER BY mb.id ASC
  LOOP
    v_merged_count := v_merged_count + 1;

    SELECT *
    INTO v_t_card
    FROM public.memberships mb
    WHERE mb.wallet_id = v_target_wallet.id
      AND mb.merchant_id = v_g_card.merchant_id
      AND mb.merged_into_id IS NULL;

    IF NOT FOUND THEN
      UPDATE public.memberships mb
      SET wallet_id = v_target_wallet.id,
          version = mb.version + 1,
          updated_at = pg_catalog.now()
      WHERE mb.id = v_g_card.id;
    ELSE
      IF v_g_card.balance > 0 THEN
        SELECT COALESCE(MAX(le.sequence), 0) + 1
        INTO v_src_seq
        FROM public.ledger_entries le
        WHERE le.membership_id = v_g_card.id;

        SELECT COALESCE(MAX(le.sequence), 0) + 1
        INTO v_dst_seq
        FROM public.ledger_entries le
        WHERE le.membership_id = v_t_card.id;

        v_new_balance := v_t_card.balance + v_g_card.balance;

        INSERT INTO public.ledger_entries (
          membership_id,
          merge_id,
          kind,
          delta,
          balance_after,
          sequence
        )
        VALUES
          (
            v_g_card.id,
            v_intent.id,
            'transfer_out',
            -v_g_card.balance,
            0,
            v_src_seq
          ),
          (
            v_t_card.id,
            v_intent.id,
            'transfer_in',
            v_g_card.balance,
            v_new_balance,
            v_dst_seq
          );

        UPDATE public.memberships mb
        SET balance = v_new_balance,
            last_activity_at = GREATEST(mb.last_activity_at, v_g_card.last_activity_at),
            version = mb.version + 1,
            updated_at = pg_catalog.now()
        WHERE mb.id = v_t_card.id;

        UPDATE public.memberships mb
        SET balance = 0,
            merged_into_id = v_t_card.id,
            version = mb.version + 1,
            updated_at = pg_catalog.now()
        WHERE mb.id = v_g_card.id;
      ELSE
        UPDATE public.memberships mb
        SET merged_into_id = v_t_card.id,
            version = mb.version + 1,
            updated_at = pg_catalog.now()
        WHERE mb.id = v_g_card.id;
      END IF;
    END IF;
  END LOOP;

  -- Matikan akses dompet tamu sumber dalam transaksi yang sama
  UPDATE public.wallets w
  SET state = 'merged',
      merged_into_id = v_target_wallet.id,
      version = w.version + 1,
      updated_at = pg_catalog.now()
  WHERE w.id = v_guest_wallet.id;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      public._build_wallet_card(mb.id)
      ORDER BY mb.last_activity_at DESC, mb.created_at DESC, mb.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_final_cards
  FROM public.memberships mb
  WHERE mb.wallet_id = v_target_wallet.id
    AND mb.merged_into_id IS NULL;

  v_result := pg_catalog.jsonb_build_object(
    'merged_count', v_merged_count,
    'cards', v_final_cards
  );

  UPDATE public.merge_intents mi
  SET state = 'confirmed',
      target_wallet_id = v_target_wallet.id,
      version = mi.version + 1,
      snapshot = v_live_snapshot || pg_catalog.jsonb_build_object('confirm_result', v_result),
      updated_at = pg_catalog.now()
  WHERE mi.id = v_intent.id;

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
    NULL,
    NULL,
    'wallet.merged',
    'merge_intent',
    v_intent.id,
    COALESCE(p_request_id, pg_catalog.gen_random_uuid()),
    pg_catalog.jsonb_build_object('merged_count', v_merged_count)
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
      'wallet.merge_intents.confirm',
      p_idempotency_key,
      p_request_hash,
      200,
      v_result
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', v_result
  );
END;
$$;

-- 13. Hak eksekusi minimum untuk seluruh fungsi publik scan
REVOKE ALL ON FUNCTION public.can_subscribe_scan(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_scan_issue(uuid, text, bytea, bytea[], uuid, int, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_scan_claim(uuid, bytea, bytea, text, text, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_scan_get_active_for_card(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_scan_get_status(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_scan_get_claimed_for_cashier(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_scan_cancel(uuid, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.can_subscribe_scan(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_scan_issue(uuid, text, bytea, bytea[], uuid, int, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_scan_claim(uuid, bytea, bytea, text, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_scan_get_active_for_card(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_scan_get_status(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_scan_get_claimed_for_cashier(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_scan_cancel(uuid, uuid) TO authenticated;
