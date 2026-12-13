-- T5.2: Skema transactions, perluasan ledger_entries, RPC commit perolehan atomik, detail transaksi, riwayat kartu, dan pembaruan status scan.

-- 1. Tabel buku besar transaksi (akses hanya via RPC SECURITY DEFINER atau SELECT terotorisasi)
CREATE TABLE public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  outlet_id uuid NOT NULL,
  membership_id uuid NOT NULL REFERENCES public.memberships(id),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  kind text NOT NULL CHECK (kind IN ('sale', 'claim', 'reversal')),
  scan_id uuid NULL UNIQUE REFERENCES public.scan_sessions(id),
  receipt text NULL,
  business_date date NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  paid boolean NOT NULL,
  eligible_items int NULL CHECK (eligible_items IS NULL OR (eligible_items BETWEEN 1 AND 1000)),
  eligible_idr bigint NULL CHECK (eligible_idr IS NULL OR (eligible_idr BETWEEN 1 AND 100000000)),
  earned bigint NOT NULL CHECK (earned >= 0),
  spent bigint NOT NULL CHECK (spent >= 0),
  reward_id uuid NULL REFERENCES public.rewards(id),
  snapshot jsonb NOT NULL,
  reversal_of uuid NULL UNIQUE REFERENCES public.transactions(id),
  reason text NULL,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT transactions_merchant_outlet_fk
    FOREIGN KEY (merchant_id, outlet_id)
    REFERENCES public.outlets(merchant_id, id),
  CONSTRAINT transactions_merchant_membership_fk
    FOREIGN KEY (merchant_id, membership_id)
    REFERENCES public.memberships(merchant_id, id),
  CONSTRAINT transactions_receipt_format_chk CHECK (
    receipt IS NULL OR receipt ~ '^[A-Z0-9._/-]{1,64}$'
  ),
  CONSTRAINT transactions_kind_fields_chk CHECK (
    (kind = 'sale' AND paid = true AND spent = 0 AND reward_id IS NULL AND reversal_of IS NULL)
    OR (kind = 'claim' AND spent > 0 AND reward_id IS NOT NULL AND reversal_of IS NULL)
    OR (kind = 'reversal' AND reversal_of IS NOT NULL)
  ),
  CONSTRAINT transactions_reversal_self_chk CHECK (
    reversal_of IS NULL OR reversal_of <> id
  )
);

-- Satu nomor struk unik per outlet per tanggal operasional untuk sale dan claim
CREATE UNIQUE INDEX uq_transactions_outlet_date_receipt
  ON public.transactions (outlet_id, business_date, receipt)
  WHERE kind IN ('sale', 'claim') AND receipt IS NOT NULL;

CREATE INDEX idx_transactions_merchant_occurred
  ON public.transactions (merchant_id, occurred_at DESC, id DESC);

CREATE INDEX idx_transactions_membership_occurred
  ON public.transactions (membership_id, occurred_at DESC, id DESC);

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.transactions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.transactions TO authenticated;

CREATE POLICY transactions_select_authorized
  ON public.transactions
  FOR SELECT
  TO authenticated
  USING (
    public.is_owner(transactions.merchant_id)
    OR (
      transactions.actor_id = auth.uid()
      AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
      AND public.can_operate(transactions.outlet_id)
    )
    OR EXISTS (
      SELECT 1
      FROM public.memberships mb
      JOIN public.wallets w ON w.id = mb.wallet_id
      WHERE mb.id = transactions.membership_id
        AND w.user_id = auth.uid()
        AND w.state = 'active'
        AND mb.merged_into_id IS NULL
    )
  );

-- 2. Perluasan ledger_entries agar mendukung transaction_id (XOR dengan merge_id) serta jenis earn/redeem/reverse
ALTER TABLE public.ledger_entries
  ADD COLUMN transaction_id uuid NULL REFERENCES public.transactions(id);

ALTER TABLE public.ledger_entries
  ALTER COLUMN merge_id DROP NOT NULL;

ALTER TABLE public.ledger_entries
  DROP CONSTRAINT IF EXISTS ledger_entries_kind_check;

ALTER TABLE public.ledger_entries
  DROP CONSTRAINT IF EXISTS ledger_entries_delta_check;

ALTER TABLE public.ledger_entries
  ADD CONSTRAINT ledger_entries_kind_check CHECK (
    kind IN ('earn', 'redeem', 'reverse', 'transfer_in', 'transfer_out')
  );

ALTER TABLE public.ledger_entries
  ADD CONSTRAINT ledger_entries_delta_check CHECK (
    (kind IN ('earn', 'transfer_in') AND delta > 0)
    OR (kind IN ('redeem', 'transfer_out') AND delta < 0)
    OR (kind = 'reverse' AND delta <> 0)
  );

ALTER TABLE public.ledger_entries
  ADD CONSTRAINT ledger_entries_origin_xor_check CHECK (
    (transaction_id IS NOT NULL AND merge_id IS NULL)
    OR (transaction_id IS NULL AND merge_id IS NOT NULL)
  );

CREATE UNIQUE INDEX ledger_entries_tx_membership_kind_key
  ON public.ledger_entries (transaction_id, membership_id, kind)
  WHERE transaction_id IS NOT NULL;

-- 3. RPC commit transaksi perolehan atomik dengan idempotensi dan kunci berurutan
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
  v_scan_meta public.scan_sessions%ROWTYPE;
  v_merchant public.merchants%ROWTYPE;
  v_program public.programs%ROWTYPE;
  v_program_locked_at timestamptz;
  v_staff public.staff%ROWTYPE;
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
  -- 1. Kunci merek dan aturan (FOR SHARE bila locked_at sudah ada; FOR UPDATE bila locked_at IS NULL agar bebas deadlock)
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

  -- 2. Kunci kartu dan sesi scan secara konsisten (FOR UPDATE)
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

  -- 3. Validasi ulang seluruh hak, status, waktu, dan aturan sebelum menulis
  IF v_merchant.state = 'archived' THEN
    RAISE EXCEPTION 'APP_ERR|410|PROGRAM_ARCHIVED|Program merek sudah diarsipkan dan tidak menerima transaksi.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_merchant.state = 'closing' OR v_outlet.state = 'redemption_only' THEN
    RAISE EXCEPTION 'APP_ERR|409|REDEMPTION_ONLY|Outlet atau merek hanya melayani penukaran hadiah.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_merchant.state <> 'active' OR v_outlet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Outlet atau merek tidak sedang aktif.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_membership.merged_into_id IS NOT NULL THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Kartu pelanggan sudah digabungkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_scan.purpose <> 'earn' THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Sesi scan penukaran hadiah tidak dapat diproses sebagai transaksi perolehan saja.'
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

  -- 4. Validasi bentuk purchase sesuai mode program dan hitung perolehan di server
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

  -- 5. Hitung tanggal bisnis di server berdasarkan zona waktu outlet
  v_business_date := (v_now AT TIME ZONE v_outlet.timezone)::date;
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
    'balance_before', v_balance_before,
    'balance_after', v_balance_after
  );

  -- 6. Commit tunggal dengan penjagaan duplikat struk per outlet per hari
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
      'sale',
      v_scan.id,
      v_receipt,
      v_business_date,
      v_now,
      true,
      v_eligible_items,
      v_eligible_idr,
      v_earned,
      0,
      NULL,
      v_snapshot
    )
    RETURNING id INTO v_tx_id;

    -- Lewati ledger_entries apabila delta = 0 (mis. nominal poin < step_idr)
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
      'kind', 'sale',
      'state', 'committed',
      'earned', v_earned,
      'spent', 0,
      'balance_before', v_balance_before,
      'balance_after', v_balance_after,
      'occurred_at', v_now,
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
      'tx.sale.committed',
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

REVOKE ALL ON FUNCTION public.rpc_tx_commit_sale(uuid, text, jsonb, uuid, bytea, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_tx_commit_sale(uuid, text, jsonb, uuid, bytea, uuid) TO authenticated;

-- 4. Pembaruan rpc_scan_get_status agar menyertakan objek Result saat state = committed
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
  v_result jsonb := NULL;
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

  IF v_effective_state = 'committed' THEN
    SELECT pg_catalog.jsonb_build_object(
      'transaction_id', t.id,
      'kind', t.kind,
      'state', 'committed',
      'earned', t.earned,
      'spent', t.spent,
      'balance_before', COALESCE((t.snapshot ->> 'balance_before')::bigint, 0),
      'balance_after', COALESCE((t.snapshot ->> 'balance_after')::bigint, 0),
      'occurred_at', t.occurred_at,
      'outlet_name', o.name,
      'reward_name', rw.name
    )
    INTO v_result
    FROM public.transactions t
    JOIN public.outlets o ON o.id = t.outlet_id
    LEFT JOIN public.rewards rw ON rw.id = t.reward_id
    WHERE t.scan_id = v_scan.id;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_scan.id,
    'state', v_effective_state,
    'expires_at', v_scan.expires_at,
    'claim_until', v_scan.claim_until,
    'result', v_result
  );
END;
$$;

-- 5. RPC detail transaksi untuk petugas pembuat atau pemilik merek
CREATE OR REPLACE FUNCTION public.rpc_tx_get_detail(
  p_transaction_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_is_anonymous boolean := COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_row record;
  v_is_owner boolean := false;
  v_is_creator_staff boolean := false;
  v_reversed boolean := false;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk untuk melihat rincian transaksi.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_is_anonymous THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Rincian transaksi hanya tersedia untuk staf merek.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT
    t.*,
    o.name AS outlet_name,
    rw.name AS reward_name
  INTO v_row
  FROM public.transactions t
  JOIN public.outlets o ON o.id = t.outlet_id
  LEFT JOIN public.rewards rw ON rw.id = t.reward_id
  WHERE t.id = p_transaction_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Transaksi tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  v_is_owner := public.is_owner(v_row.merchant_id);

  IF NOT v_is_owner THEN
    IF v_row.actor_id = v_actor_id THEN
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
      INTO v_is_creator_staff;

      IF NOT v_is_creator_staff THEN
        RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Akses staf Anda untuk outlet ini telah dicabut.'
          USING ERRCODE = 'P0001';
      END IF;
    ELSE
      RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Transaksi tidak ditemukan.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.transactions rev
    WHERE rev.reversal_of = v_row.id
  )
  INTO v_reversed;

  RETURN pg_catalog.jsonb_build_object(
    'transaction_id', v_row.id,
    'kind', v_row.kind,
    'state', 'committed',
    'earned', v_row.earned,
    'spent', v_row.spent,
    'balance_before', COALESCE((v_row.snapshot ->> 'balance_before')::bigint, 0),
    'balance_after', COALESCE((v_row.snapshot ->> 'balance_after')::bigint, 0),
    'occurred_at', v_row.occurred_at,
    'outlet_name', v_row.outlet_name,
    'reward_name', v_row.reward_name,
    'receipt', v_row.receipt,
    'business_date', v_row.business_date,
    'paid', v_row.paid,
    'eligible_items', v_row.eligible_items,
    'eligible_idr', v_row.eligible_idr,
    'snapshot', v_row.snapshot,
    'reversed', v_reversed,
    'outlet_id', v_row.outlet_id,
    'merchant_id', v_row.merchant_id,
    'membership_id', v_row.membership_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_tx_get_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_tx_get_detail(uuid) TO authenticated;

-- 6. RPC riwayat transaksi kartu milik pelanggan dengan keyset cursor
CREATE OR REPLACE FUNCTION public.rpc_wallet_card_history(
  p_membership_id uuid,
  p_cursor_occurred_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit int DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_limit int := GREATEST(1, LEAST(COALESCE(p_limit, 20), 50));
  v_owns_card boolean := false;
  v_items jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_last_occurred_at timestamptz := NULL;
  v_last_id uuid := NULL;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk untuk melihat riwayat kartu.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.memberships mb
    JOIN public.wallets w ON w.id = mb.wallet_id
    WHERE mb.id = p_membership_id
      AND w.user_id = v_actor_id
      AND w.state = 'active'
      AND mb.merged_into_id IS NULL
  )
  INTO v_owns_card;

  IF NOT v_owns_card THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Kartu tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  WITH fetched AS (
    SELECT
      t.id,
      t.occurred_at,
      o.name AS outlet_name,
      t.earned,
      t.spent,
      t.kind,
      rw.name AS reward_name,
      EXISTS (
        SELECT 1
        FROM public.transactions rev
        WHERE rev.reversal_of = t.id
      ) AS reversed
    FROM public.transactions t
    JOIN public.outlets o ON o.id = t.outlet_id
    LEFT JOIN public.rewards rw ON rw.id = t.reward_id
    WHERE t.membership_id = p_membership_id
      AND (
        p_cursor_occurred_at IS NULL
        OR p_cursor_id IS NULL
        OR (t.occurred_at, t.id) < (p_cursor_occurred_at, p_cursor_id)
      )
    ORDER BY t.occurred_at DESC, t.id DESC
    LIMIT v_limit + 1
  ),
  numbered AS (
    SELECT
      f.*,
      row_number() OVER (ORDER BY f.occurred_at DESC, f.id DESC) AS rn
    FROM fetched f
  ),
  sliced AS (
    SELECT *
    FROM numbered
    WHERE rn <= v_limit
    ORDER BY rn ASC
  )
  SELECT
    COALESCE(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'transaction_id', s.id,
          'occurred_at', s.occurred_at,
          'outlet_name', s.outlet_name,
          'earned', s.earned,
          'spent', s.spent,
          'kind', s.kind,
          'reward_name', s.reward_name,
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

REVOKE ALL ON FUNCTION public.rpc_wallet_card_history(uuid, timestamptz, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_wallet_card_history(uuid, timestamptz, uuid, int) TO authenticated;
