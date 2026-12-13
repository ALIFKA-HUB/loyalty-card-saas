-- T8.3: Penutupan program 720 jam, pembatalan scan terbuka, pembekuan katalog hadiah saat closing, dan rekonsiliasi saldo.

-- 1. Penghentian outlet oleh admin platform (satu cabang atau penghentian outlet aktif terakhir -> masa penutupan 720 jam)
CREATE OR REPLACE FUNCTION public.rpc_admin_stop_outlet(
  p_outlet_id uuid,
  p_reason text,
  p_closing_outlet_id uuid DEFAULT NULL,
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
  v_now timestamptz := pg_catalog.now();
  v_reason text := trim(COALESCE(p_reason, ''));
  v_replay jsonb;
  v_outlet public.outlets%ROWTYPE;
  v_merchant public.merchants%ROWTYPE;
  v_closing_outlet public.outlets%ROWTYPE;
  v_effective_merchant_state text;
  v_other_active_count int := 0;
  v_redeem_until timestamptz := NULL;
  v_outlet_state text;
  v_merchant_state text;
  v_response jsonb;
  v_scan_rec record;
BEGIN
  IF v_actor_id IS NULL OR NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat menghentikan outlet.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_idempotency_key IS NULL OR p_request_hash IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|Kunci idempotensi wajib disertakan.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'admin.outlets.stop',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|reason|Alasan penghentian outlet wajib 3–500 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_outlet
  FROM public.outlets o
  WHERE o.id = p_outlet_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Outlet tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_merchant
  FROM public.merchants m
  WHERE m.id = v_outlet.merchant_id
  FOR UPDATE;

  -- Kunci seluruh outlet milik merek dalam urutan deterministik untuk mencegah perlombaan penutupan akhir.
  PERFORM 1
  FROM public.outlets o
  WHERE o.merchant_id = v_merchant.id
  ORDER BY o.id
  FOR UPDATE;

  v_effective_merchant_state := CASE
    WHEN v_merchant.state = 'closing'
      AND v_merchant.redeem_until IS NOT NULL
      AND v_now >= v_merchant.redeem_until THEN 'archived'
    ELSE v_merchant.state
  END;

  IF v_effective_merchant_state IN ('closing', 'archived') THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Merek sudah berada pada status penutupan atau arsip.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_outlet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_STATE|Hanya outlet berstatus aktif yang dapat dihentikan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*)::int
  INTO v_other_active_count
  FROM public.outlets o
  WHERE o.merchant_id = v_merchant.id
    AND o.id <> v_outlet.id
    AND o.state = 'active';

  IF v_other_active_count > 0 THEN
    IF p_closing_outlet_id IS NOT NULL THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|closing_outlet_id|Outlet penukaran penutupan hanya dipilih saat menghentikan outlet aktif terakhir.'
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.outlets o
    SET state = 'stopped',
        version = o.version + 1,
        updated_at = v_now
    WHERE o.id = v_outlet.id;

    -- Batalkan sesi scan yang terikat pada outlet terhenti agar tidak dapat diselesaikan.
    FOR v_scan_rec IN
      UPDATE public.scan_sessions ss
      SET state = 'cancelled',
          version = ss.version + 1,
          updated_at = v_now
      WHERE ss.outlet_id = v_outlet.id
        AND ss.state = 'claimed'
      RETURNING ss.id
    LOOP
      PERFORM realtime.send(
        pg_catalog.jsonb_build_object('scan_id', v_scan_rec.id, 'state', 'cancelled'),
        'scan_status',
        'scan:' || v_scan_rec.id::text,
        true
      );
    END LOOP;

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
      'outlet.stopped',
      'outlet',
      v_outlet.id,
      p_request_id,
      jsonb_build_object('reason', v_reason, 'final', false)
    );

    v_outlet_state := 'stopped';
    v_merchant_state := v_merchant.state;

    v_response := jsonb_build_object(
      'outlet_state', v_outlet_state,
      'merchant_state', v_merchant_state,
      'redeem_until', NULL,
      'closing_outlet_id', NULL
    );
  ELSE
    IF p_closing_outlet_id IS NULL THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|closing_outlet_id|Outlet penukaran hadiah wajib dipilih saat menghentikan outlet aktif terakhir.'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_closing_outlet
    FROM public.outlets o
    WHERE o.id = p_closing_outlet_id
      AND o.merchant_id = v_merchant.id
      AND o.state <> 'draft';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|closing_outlet_id|Outlet penukaran penutupan harus merupakan outlet non-draf milik merek yang sama.'
        USING ERRCODE = 'P0001';
    END IF;

    v_redeem_until := v_now + interval '720 hours';

    UPDATE public.outlets o
    SET state = CASE
          WHEN o.id = p_closing_outlet_id THEN 'redemption_only'
          ELSE 'stopped'
        END,
        version = o.version + 1,
        updated_at = v_now
    WHERE o.merchant_id = v_merchant.id
      AND (o.id = p_closing_outlet_id OR o.state <> 'stopped');

    UPDATE public.merchants m
    SET state = 'closing',
        closing_at = v_now,
        redeem_until = v_redeem_until,
        closing_outlet_id = p_closing_outlet_id,
        version = m.version + 1,
        updated_at = v_now
    WHERE m.id = v_merchant.id;

    -- Batalkan seluruh sesi scan terbuka/diklaim milik merek agar QR sebelum penutupan tidak bisa diproses.
    FOR v_scan_rec IN
      UPDATE public.scan_sessions ss
      SET state = 'cancelled',
          version = ss.version + 1,
          updated_at = v_now
      FROM public.memberships mb
      WHERE ss.membership_id = mb.id
        AND mb.merchant_id = v_merchant.id
        AND ss.state IN ('open', 'claimed')
      RETURNING ss.id
    LOOP
      PERFORM realtime.send(
        pg_catalog.jsonb_build_object('scan_id', v_scan_rec.id, 'state', 'cancelled'),
        'scan_status',
        'scan:' || v_scan_rec.id::text,
        true
      );
    END LOOP;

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
      p_closing_outlet_id,
      'program.closing_started',
      'merchant',
      v_merchant.id,
      p_request_id,
      jsonb_build_object(
        'reason', v_reason,
        'stopped_outlet_id', v_outlet.id,
        'closing_outlet_id', p_closing_outlet_id,
        'redeem_until', v_redeem_until
      )
    );

    v_outlet_state := CASE
      WHEN p_outlet_id = p_closing_outlet_id THEN 'redemption_only'
      ELSE 'stopped'
    END;
    v_merchant_state := 'closing';

    v_response := jsonb_build_object(
      'outlet_state', v_outlet_state,
      'merchant_state', v_merchant_state,
      'redeem_until', v_redeem_until,
      'closing_outlet_id', p_closing_outlet_id
    );
  END IF;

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
    'admin.outlets.stop',
    p_idempotency_key,
    p_request_hash,
    200,
    v_response
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', v_response
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_stop_outlet(uuid, text, uuid, uuid, bytea, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_stop_outlet(uuid, text, uuid, uuid, bytea, uuid) TO authenticated;

-- 2. Bekukan perubahan katalog hadiah saat merek dalam status closing atau archived
CREATE OR REPLACE FUNCTION public.rpc_owner_create_reward(
  p_program_id uuid,
  p_name text,
  p_kind text,
  p_cost int,
  p_discount_idr bigint DEFAULT NULL,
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
  v_program public.programs%ROWTYPE;
  v_merchant public.merchants%ROWTYPE;
  v_name text := trim(COALESCE(p_name, ''));
  v_discount_idr bigint;
  v_reward public.rewards%ROWTYPE;
  v_response jsonb;
BEGIN
  SELECT *
  INTO v_program
  FROM public.programs p
  WHERE p.id = p_program_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Program tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_owner(v_program.merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat menambahkan hadiah.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'programs.rewards.create',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  SELECT *
  INTO v_merchant
  FROM public.merchants m
  WHERE m.id = v_program.merchant_id
  FOR SHARE;

  IF v_merchant.state IN ('closing', 'archived') THEN
    RAISE EXCEPTION 'APP_ERR|409|PROGRAM_ARCHIVED|Merek sedang dalam penutupan atau diarsipkan dan katalog hadiah dibekukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|name|Nama hadiah wajib 1–120 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_kind NOT IN ('product', 'upgrade', 'discount') THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|kind|Jenis hadiah harus product, upgrade, atau discount.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_cost IS NULL OR p_cost < 1 OR p_cost > 1000000 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|cost|Biaya hadiah harus 1 hingga 1.000.000 unit.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_kind = 'discount' THEN
    IF p_discount_idr IS NULL OR p_discount_idr < 1 OR p_discount_idr > 100000000 THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|discount_idr|Nominal diskon harus Rp1 hingga Rp100.000.000.'
        USING ERRCODE = 'P0001';
    END IF;
    v_discount_idr := p_discount_idr;
  ELSE
    v_discount_idr := NULL;
  END IF;

  INSERT INTO public.rewards (
    program_id,
    name,
    kind,
    cost,
    discount_idr,
    active
  )
  VALUES (
    p_program_id,
    v_name,
    p_kind,
    p_cost,
    v_discount_idr,
    true
  )
  RETURNING * INTO v_reward;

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
    v_program.merchant_id,
    NULL,
    'reward.created',
    'reward',
    v_reward.id,
    p_request_id,
    jsonb_build_object('kind', v_reward.kind, 'cost', v_reward.cost)
  );

  v_response := jsonb_build_object(
    'id', v_reward.id,
    'program_id', v_reward.program_id,
    'name', v_reward.name,
    'kind', v_reward.kind,
    'cost', v_reward.cost,
    'discount_idr', v_reward.discount_idr,
    'active', v_reward.active,
    'version', v_reward.version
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
    'programs.rewards.create',
    p_idempotency_key,
    p_request_hash,
    201,
    v_response
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 201,
    'data', v_response
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_owner_update_reward(
  p_program_id uuid,
  p_reward_id uuid,
  p_version int,
  p_name text DEFAULT NULL,
  p_cost int DEFAULT NULL,
  p_discount_idr bigint DEFAULT NULL,
  p_active boolean DEFAULT NULL,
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
  v_program public.programs%ROWTYPE;
  v_merchant public.merchants%ROWTYPE;
  v_reward public.rewards%ROWTYPE;
  v_next_name text;
  v_next_cost int;
  v_next_discount_idr bigint;
  v_next_active boolean;
  v_response jsonb;
BEGIN
  SELECT *
  INTO v_program
  FROM public.programs p
  WHERE p.id = p_program_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Program tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_owner(v_program.merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengubah hadiah.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'programs.rewards.update',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  SELECT *
  INTO v_merchant
  FROM public.merchants m
  WHERE m.id = v_program.merchant_id
  FOR SHARE;

  IF v_merchant.state IN ('closing', 'archived') THEN
    RAISE EXCEPTION 'APP_ERR|409|PROGRAM_ARCHIVED|Merek sedang dalam penutupan atau diarsipkan dan katalog hadiah dibekukan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_reward
  FROM public.rewards r
  WHERE r.id = p_reward_id
    AND r.program_id = p_program_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Hadiah tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_reward.version <> p_version THEN
    RAISE EXCEPTION 'APP_ERR|409|STALE_VERSION|Data hadiah telah diperbarui. Muat ulang halaman lalu coba lagi.'
      USING ERRCODE = 'P0001';
  END IF;

  v_next_name := CASE
    WHEN p_name IS NOT NULL THEN trim(p_name)
    ELSE v_reward.name
  END;
  IF char_length(v_next_name) < 1 OR char_length(v_next_name) > 120 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|name|Nama hadiah wajib 1–120 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  v_next_cost := COALESCE(p_cost, v_reward.cost);
  IF v_next_cost < 1 OR v_next_cost > 1000000 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|cost|Biaya hadiah harus 1 hingga 1.000.000 unit.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_discount_idr IS NOT NULL THEN
    IF v_reward.kind <> 'discount' THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|discount_idr|Nominal diskon hanya berlaku untuk hadiah jenis diskon.'
        USING ERRCODE = 'P0001';
    END IF;
    IF p_discount_idr < 1 OR p_discount_idr > 100000000 THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|discount_idr|Nominal diskon harus Rp1 hingga Rp100.000.000.'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_discount_idr := p_discount_idr;
  ELSE
    v_next_discount_idr := v_reward.discount_idr;
  END IF;

  v_next_active := COALESCE(p_active, v_reward.active);

  IF v_next_active = false AND v_program.published_at IS NOT NULL AND v_reward.active = true THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.rewards r
      WHERE r.program_id = p_program_id
        AND r.id <> p_reward_id
        AND r.active = true
    ) THEN
      RAISE EXCEPTION 'APP_ERR|409|INVALID_INPUT|active|Minimal satu hadiah aktif harus tetap tersedia saat program aktif.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.rewards r
  SET name = v_next_name,
      cost = v_next_cost,
      discount_idr = v_next_discount_idr,
      active = v_next_active,
      version = r.version + 1,
      updated_at = pg_catalog.now()
  WHERE r.id = p_reward_id
  RETURNING * INTO v_reward;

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
    v_program.merchant_id,
    NULL,
    'reward.updated',
    'reward',
    v_reward.id,
    p_request_id,
    jsonb_build_object('active', v_reward.active, 'cost', v_reward.cost, 'version', v_reward.version)
  );

  v_response := jsonb_build_object(
    'id', v_reward.id,
    'program_id', v_reward.program_id,
    'name', v_reward.name,
    'kind', v_reward.kind,
    'cost', v_reward.cost,
    'discount_idr', v_reward.discount_idr,
    'active', v_reward.active,
    'version', v_reward.version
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
    'programs.rewards.update',
    p_idempotency_key,
    p_request_hash,
    200,
    v_response
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', v_response
  );
END;
$$;

-- 3. Rekonsiliasi saldo hanya-baca: cocokkan memberships.balance dengan SUM(delta), duplikasi scan_id, dan pasangan merge_id
CREATE OR REPLACE FUNCTION public.rpc_reconcile_balances()
RETURNS TABLE (
  kind text,
  membership_id uuid,
  merchant_id uuid,
  reference_id text,
  expected bigint,
  actual bigint,
  difference bigint,
  detail text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (public.is_platform_admin() OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat menjalankan rekonsiliasi saldo.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT
    'balance_mismatch'::text AS kind,
    m.id AS membership_id,
    m.merchant_id,
    m.id::text AS reference_id,
    COALESCE(l.ledger_sum, 0)::bigint AS expected,
    m.balance::bigint AS actual,
    (m.balance::bigint - COALESCE(l.ledger_sum, 0)::bigint) AS difference,
    'Saldo kartu tidak sesuai dengan jumlah entri buku besar.'::text AS detail
  FROM public.memberships m
  LEFT JOIN (
    SELECT le.membership_id, SUM(le.delta)::bigint AS ledger_sum
    FROM public.ledger_entries le
    GROUP BY le.membership_id
  ) l ON l.membership_id = m.id
  WHERE m.balance::bigint <> COALESCE(l.ledger_sum, 0)::bigint

  UNION ALL

  SELECT
    'duplicate_scan_transaction'::text AS kind,
    NULL::uuid AS membership_id,
    MIN(t.merchant_id)::uuid AS merchant_id,
    t.scan_id::text AS reference_id,
    1::bigint AS expected,
    COUNT(*)::bigint AS actual,
    (COUNT(*)::bigint - 1) AS difference,
    'Satu sesi scan tercatat pada lebih dari satu transaksi.'::text AS detail
  FROM public.transactions t
  WHERE t.scan_id IS NOT NULL
  GROUP BY t.scan_id
  HAVING COUNT(*) > 1

  UNION ALL

  SELECT
    'unbalanced_merge'::text AS kind,
    NULL::uuid AS membership_id,
    NULL::uuid AS merchant_id,
    le.merge_id::text AS reference_id,
    0::bigint AS expected,
    SUM(le.delta)::bigint AS actual,
    SUM(le.delta)::bigint AS difference,
    'Pasangan transfer penggabungan akun tidak berjumlah nol.'::text AS detail
  FROM public.ledger_entries le
  WHERE le.merge_id IS NOT NULL
  GROUP BY le.merge_id
  HAVING SUM(le.delta)::bigint <> 0;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_reconcile_balances() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reconcile_balances() TO authenticated, service_role;
