-- T4.2: Skema merge_intents, ledger_entries khusus transfer, RLS default deny, dan RPC penggabungan dompet dengan persetujuan.

CREATE TABLE public.merge_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guest_wallet_id uuid NOT NULL REFERENCES public.wallets(id),
  target_wallet_id uuid NULL REFERENCES public.wallets(id),
  proof_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'confirmed', 'cancelled')),
  snapshot jsonb NULL,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT merge_intents_distinct_wallets CHECK (
    target_wallet_id IS NULL OR target_wallet_id <> guest_wallet_id
  )
);

CREATE INDEX idx_merge_intents_guest_expires
  ON public.merge_intents (guest_wallet_id, expires_at DESC);

-- T4.2: ledger_entries khusus transfer (merge_id wajib NOT NULL, kind IN ('transfer_in', 'transfer_out')).
-- T5.2 akan melonggarkan merge_id nullable dan menambah transaction_id beserta jenis entri transaksi.
CREATE TABLE public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES public.memberships(id),
  merge_id uuid NOT NULL REFERENCES public.merge_intents(id),
  kind text NOT NULL CHECK (kind IN ('transfer_in', 'transfer_out')),
  delta bigint NOT NULL CHECK (
    (kind = 'transfer_out' AND delta < 0)
    OR (kind = 'transfer_in' AND delta > 0)
  ),
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  sequence bigint NOT NULL CHECK (sequence >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ledger_entries_membership_sequence_key UNIQUE (membership_id, sequence),
  CONSTRAINT ledger_entries_merge_membership_kind_key UNIQUE (merge_id, membership_id, kind)
);

CREATE INDEX idx_ledger_entries_membership_sequence
  ON public.ledger_entries (membership_id, sequence);

ALTER TABLE public.merge_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.merge_intents, public.ledger_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ledger_entries TO authenticated;

CREATE POLICY ledger_entries_select_own
  ON public.ledger_entries
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.memberships mb
      JOIN public.wallets w ON w.id = mb.wallet_id
      WHERE mb.id = ledger_entries.membership_id
        AND w.user_id = auth.uid()
        AND w.state = 'active'
    )
  );

-- Helper internal untuk menghitung snapshot pratinjau deterministik dari dompet tamu & tujuan yang terkunci.
CREATE OR REPLACE FUNCTION public._compute_merge_snapshot(
  p_guest_wallet_id uuid,
  p_target_wallet_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH guest_wallet AS (
    SELECT w.id, w.version
    FROM public.wallets w
    WHERE w.id = p_guest_wallet_id
  ),
  target_wallet AS (
    SELECT w.id, w.version
    FROM public.wallets w
    WHERE w.id = p_target_wallet_id
  ),
  guest_cards AS (
    SELECT
      mb.id,
      mb.merchant_id,
      m.name AS merchant_name,
      p.mode,
      mb.balance,
      mb.version
    FROM public.memberships mb
    JOIN public.merchants m ON m.id = mb.merchant_id
    JOIN public.programs p ON p.id = mb.program_id
    WHERE mb.wallet_id = p_guest_wallet_id
      AND mb.merged_into_id IS NULL
    ORDER BY mb.id ASC
  ),
  target_cards AS (
    SELECT
      mb.id,
      mb.merchant_id,
      mb.balance,
      mb.version
    FROM public.memberships mb
    WHERE mb.wallet_id = p_target_wallet_id
      AND mb.merged_into_id IS NULL
    ORDER BY mb.id ASC
  ),
  merged_preview AS (
    SELECT
      gc.merchant_id,
      gc.merchant_name,
      gc.mode,
      gc.balance AS source,
      COALESCE(tc.balance, 0)::bigint AS target,
      (gc.balance + COALESCE(tc.balance, 0))::bigint AS result
    FROM guest_cards gc
    LEFT JOIN target_cards tc ON tc.merchant_id = gc.merchant_id
    ORDER BY gc.merchant_name ASC, gc.merchant_id ASC
  )
  SELECT jsonb_build_object(
    'guest_wallet_version', (SELECT version FROM guest_wallet),
    'target_wallet_version', (SELECT version FROM target_wallet),
    'guest_cards', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', gc.id,
            'merchant_id', gc.merchant_id,
            'balance', gc.balance,
            'version', gc.version
          )
          ORDER BY gc.id ASC
        )
        FROM guest_cards gc
      ),
      '[]'::jsonb
    ),
    'target_cards', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', tc.id,
            'merchant_id', tc.merchant_id,
            'balance', tc.balance,
            'version', tc.version
          )
          ORDER BY tc.id ASC
        )
        FROM target_cards tc
      ),
      '[]'::jsonb
    ),
    'cards', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'merchant_id', mp.merchant_id,
            'merchant_name', mp.merchant_name,
            'mode', mp.mode,
            'source', mp.source,
            'target', mp.target,
            'result', mp.result
          )
          ORDER BY mp.merchant_name ASC, mp.merchant_id ASC
        )
        FROM merged_preview mp
      ),
      '[]'::jsonb
    )
  );
$$;

REVOKE ALL ON FUNCTION public._compute_merge_snapshot(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 1. Tamu memulai merge intent dan memperoleh ID serta masa berlaku 10 menit
CREATE OR REPLACE FUNCTION public.rpc_wallet_create_merge_intent(
  p_proof_hash bytea,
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
  v_replay jsonb;
  v_wallet public.wallets%ROWTYPE;
  v_intent public.merge_intents%ROWTYPE;
  v_expires_at timestamptz := pg_catalog.now() + interval '10 minutes';
  v_response jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Sesi tidak ditemukan. Silakan lanjutkan sebagai tamu terlebih dahulu.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Penggabungan hanya dapat dimulai dari dompet tamu. Dua akun tetap tidak dapat digabungkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    v_replay := public._idempotency_lookup(
      v_actor_id,
      'wallet.merge_intents.create',
      p_idempotency_key,
      p_request_hash
    );
    IF v_replay IS NOT NULL THEN
      RETURN v_replay;
    END IF;
  END IF;

  INSERT INTO public.wallets (user_id, state)
  VALUES (v_actor_id, 'active')
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_wallet
  FROM public.wallets w
  WHERE w.user_id = v_actor_id
  FOR UPDATE;

  IF v_wallet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Dompet tamu ini sudah digabungkan dan tidak dapat digabungkan ulang.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.merge_intents (
    guest_wallet_id,
    target_wallet_id,
    proof_hash,
    expires_at,
    state
  )
  VALUES (
    v_wallet.id,
    NULL,
    p_proof_hash,
    v_expires_at,
    'pending'
  )
  RETURNING * INTO v_intent;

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
    'merge_intent.created',
    'merge_intent',
    v_intent.id,
    COALESCE(p_request_id, pg_catalog.gen_random_uuid()),
    jsonb_build_object('expires_at', v_intent.expires_at)
  );

  v_response := jsonb_build_object(
    'id', v_intent.id,
    'expires_at', v_intent.expires_at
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
      'wallet.merge_intents.create',
      p_idempotency_key,
      p_request_hash,
      201,
      v_response
    );
  END IF;

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 201,
    'data', v_response
  );
END;
$$;

-- 2. Akun terverifikasi tujuan + pemegang bukti mengikat intent & membaca pratinjau
CREATE OR REPLACE FUNCTION public.rpc_wallet_get_merge_preview(
  p_intent_id uuid,
  p_proof_hash bytea
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_is_anonymous boolean := COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_target_email text;
  v_email_confirmed_at timestamptz;
  v_intent public.merge_intents%ROWTYPE;
  v_target_wallet public.wallets%ROWTYPE;
  v_guest_wallet public.wallets%ROWTYPE;
  v_guest_is_anon boolean;
  v_live_snapshot jsonb;
  v_w record;
  v_mb record;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk terlebih dahulu untuk melihat pratinjau penggabungan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|VERIFICATION_REQUIRED|Masuk dengan akun Google atau OTP email untuk menggabungkan dompet.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT u.email, u.email_confirmed_at
  INTO v_target_email, v_email_confirmed_at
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
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Bukti penggabungan dompet tidak valid atau tidak cocok.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_intent.state = 'cancelled' THEN
    RAISE EXCEPTION 'APP_ERR|410|MERGE_EXPIRED|Penggabungan dompet sudah dibatalkan. Saldo tamu tetap terpisah.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_intent.state = 'confirmed' THEN
    RAISE EXCEPTION 'APP_ERR|410|MERGE_EXPIRED|Penggabungan dompet ini sudah selesai diproses.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_intent.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'APP_ERR|410|MERGE_EXPIRED|Waktu persetujuan penggabungan sudah habis. Silakan mulai ulang dari Akun.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.wallets (user_id, state)
  VALUES (v_actor_id, 'active')
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_target_wallet
  FROM public.wallets w
  WHERE w.user_id = v_actor_id;

  IF v_target_wallet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Dompet tujuan sudah tidak aktif.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_target_wallet.id = v_intent.guest_wallet_id THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Tidak dapat menggabungkan dompet yang sama.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_intent.target_wallet_id IS NOT NULL AND v_intent.target_wallet_id <> v_target_wallet.id THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Permintaan penggabungan ini sudah terikat pada akun lain.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Kunci kedua dompet dan seluruh kartu aktif dalam urutan UUID deterministik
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

  v_live_snapshot := public._compute_merge_snapshot(v_guest_wallet.id, v_target_wallet.id);

  IF v_intent.target_wallet_id IS NULL OR v_intent.snapshot IS NULL THEN
    UPDATE public.merge_intents mi
    SET target_wallet_id = v_target_wallet.id,
        snapshot = v_live_snapshot,
        updated_at = pg_catalog.now()
    WHERE mi.id = v_intent.id
    RETURNING * INTO v_intent;
  ELSIF v_intent.snapshot IS DISTINCT FROM v_live_snapshot THEN
    UPDATE public.merge_intents mi
    SET snapshot = v_live_snapshot,
        version = mi.version + 1,
        updated_at = pg_catalog.now()
    WHERE mi.id = v_intent.id
    RETURNING * INTO v_intent;
  END IF;

  RETURN jsonb_build_object(
    'id', v_intent.id,
    'version', v_intent.version,
    'expires_at', v_intent.expires_at,
    'target_email', v_target_email,
    'cards', COALESCE(v_intent.snapshot -> 'cards', '[]'::jsonb)
  );
END;
$$;

-- 3. Callback / pengikatan awal intent ke akun tujuan
CREATE OR REPLACE FUNCTION public.rpc_wallet_bind_merge_intent(
  p_intent_id uuid,
  p_proof_hash bytea
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.rpc_wallet_get_merge_preview(p_intent_id, p_proof_hash);
$$;

-- 4. Konfirmasi penggabungan atomik: cek versi snapshot, kunci UUID terurut, pindahkan/transfer, matikan dompet sumber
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
    v_result := COALESCE(v_intent.snapshot -> 'confirm_result', jsonb_build_object('merged_count', 0, 'cards', '[]'::jsonb));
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
    RETURN jsonb_build_object(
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

  -- Kunci seluruh kartu aktif di kedua dompet berdasarkan UUID terurut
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

    RETURN jsonb_build_object(
      'replayed', false,
      'status', 409,
      'error', jsonb_build_object(
        'code', 'STALE_VERSION',
        'message', 'Saldo atau daftar kartu berubah sebelum konfirmasi. Tinjau ulang pratinjau terbaru.'
      )
    );
  END IF;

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
      -- Merek baru di dompet tujuan: pindahkan kepemilikan kartu
      UPDATE public.memberships mb
      SET wallet_id = v_target_wallet.id,
          version = mb.version + 1,
          updated_at = pg_catalog.now()
      WHERE mb.id = v_g_card.id;
    ELSE
      -- Merek sama: transfer seluruh saldo melalui sepasang entri transfer_out & transfer_in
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
    jsonb_agg(
      public._build_wallet_card(mb.id)
      ORDER BY mb.last_activity_at DESC, mb.created_at DESC, mb.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_final_cards
  FROM public.memberships mb
  WHERE mb.wallet_id = v_target_wallet.id
    AND mb.merged_into_id IS NULL;

  v_result := jsonb_build_object(
    'merged_count', v_merged_count,
    'cards', v_final_cards
  );

  UPDATE public.merge_intents mi
  SET state = 'confirmed',
      target_wallet_id = v_target_wallet.id,
      version = mi.version + 1,
      snapshot = v_live_snapshot || jsonb_build_object('confirm_result', v_result),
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
    jsonb_build_object('merged_count', v_merged_count)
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

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', v_result
  );
END;
$$;

-- 5. Pemegang bukti membatalkan penggabungan; saldo dan sesi tamu tetap utuh
CREATE OR REPLACE FUNCTION public.rpc_wallet_cancel_merge(
  p_intent_id uuid,
  p_proof_hash bytea,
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
  v_replay jsonb;
  v_intent public.merge_intents%ROWTYPE;
  v_result jsonb := jsonb_build_object('state', 'cancelled');
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Sesi tidak ditemukan untuk membatalkan penggabungan.'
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

  IF p_idempotency_key IS NOT NULL THEN
    v_replay := public._idempotency_lookup(
      v_actor_id,
      'wallet.merge_intents.cancel',
      p_idempotency_key,
      p_request_hash
    );
    IF v_replay IS NOT NULL THEN
      RETURN v_replay;
    END IF;
  END IF;

  IF v_intent.state = 'confirmed' THEN
    RAISE EXCEPTION 'APP_ERR|409|STALE_VERSION|Penggabungan sudah selesai diproses dan tidak dapat dibatalkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_intent.state = 'pending' THEN
    UPDATE public.merge_intents mi
    SET state = 'cancelled',
        version = mi.version + 1,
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
      'merge_intent.cancelled',
      'merge_intent',
      v_intent.id,
      COALESCE(p_request_id, pg_catalog.gen_random_uuid()),
      '{}'::jsonb
    );
  END IF;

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
      'wallet.merge_intents.cancel',
      p_idempotency_key,
      p_request_hash,
      200,
      v_result
    );
  END IF;

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', v_result
  );
END;
$$;

-- Hak eksekusi RPC
REVOKE ALL ON FUNCTION public.rpc_wallet_create_merge_intent(bytea, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_wallet_get_merge_preview(uuid, bytea) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_wallet_bind_merge_intent(uuid, bytea) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_wallet_confirm_merge(uuid, bytea, int, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_wallet_cancel_merge(uuid, bytea, uuid, bytea, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_wallet_create_merge_intent(bytea, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_wallet_get_merge_preview(uuid, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_wallet_bind_merge_intent(uuid, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_wallet_confirm_merge(uuid, bytea, int, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_wallet_cancel_merge(uuid, bytea, uuid, bytea, uuid) TO authenticated;
