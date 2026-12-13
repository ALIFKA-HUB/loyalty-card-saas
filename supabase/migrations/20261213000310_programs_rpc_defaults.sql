-- T3.2: Tambahkan DEFAULT NULL pada parameter opsional RPC program & hadiah agar pemanggilan PostgREST yang menghilangkan field opsional cocok.

CREATE OR REPLACE FUNCTION public.rpc_owner_create_program(
  p_merchant_id uuid,
  p_mode text,
  p_step_idr bigint DEFAULT NULL,
  p_terms text DEFAULT '',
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
  v_terms text := trim(COALESCE(p_terms, ''));
  v_step_idr bigint;
  v_merchant public.merchants%ROWTYPE;
  v_program_id uuid;
  v_detail jsonb;
BEGIN
  IF NOT public.is_owner(p_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat membuat program loyalty.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'programs.create',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF p_mode NOT IN ('stamp_receipt', 'stamp_item', 'points') THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|mode|Mode program harus stamp_receipt, stamp_item, atau points.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_mode = 'points' THEN
    IF p_step_idr IS NULL OR p_step_idr < 1 OR p_step_idr > 100000000 THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|step_idr|Kelipatan poin harus antara Rp1 dan Rp100.000.000.'
        USING ERRCODE = 'P0001';
    END IF;
    v_step_idr := p_step_idr;
  ELSE
    v_step_idr := NULL;
  END IF;

  IF char_length(v_terms) < 1 OR char_length(v_terms) > 2000 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|terms|Syarat program wajib 1–2000 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_merchant
  FROM public.merchants m
  WHERE m.id = p_merchant_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Merek tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_merchant.state IN ('closing', 'archived') THEN
    RAISE EXCEPTION 'APP_ERR|409|PROGRAM_ARCHIVED|Merek sedang ditutup atau diarsipkan.'
      USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.programs (
      merchant_id,
      mode,
      step_idr,
      terms
    )
    VALUES (
      p_merchant_id,
      p_mode,
      v_step_idr,
      v_terms
    )
    RETURNING id INTO v_program_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_INPUT|merchant_id|Merek ini sudah memiliki program loyalty.'
      USING ERRCODE = 'P0001';
  END;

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
    p_merchant_id,
    NULL,
    'program.created',
    'program',
    v_program_id,
    p_request_id,
    jsonb_build_object('mode', p_mode, 'step_idr', v_step_idr)
  );

  v_detail := public._build_program_detail(v_program_id);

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
    'programs.create',
    p_idempotency_key,
    p_request_hash,
    201,
    v_detail
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 201,
    'data', v_detail
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_owner_update_program(
  p_program_id uuid,
  p_version int,
  p_mode text DEFAULT NULL,
  p_step_idr bigint DEFAULT NULL,
  p_terms text DEFAULT NULL,
  p_brand jsonb DEFAULT NULL,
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
  v_next_mode text;
  v_next_step_idr bigint;
  v_next_terms text;
  v_next_brand jsonb;
  v_logo_path text;
  v_detail jsonb;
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
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengubah program ini.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'programs.update',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF v_program.version <> p_version THEN
    RAISE EXCEPTION 'APP_ERR|409|STALE_VERSION|Data program telah diperbarui. Muat ulang halaman lalu coba lagi.'
      USING ERRCODE = 'P0001';
  END IF;

  v_next_mode := COALESCE(p_mode, v_program.mode);
  IF v_next_mode NOT IN ('stamp_receipt', 'stamp_item', 'points') THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|mode|Mode program tidak valid.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_mode IS NOT NULL AND p_mode <> 'points' THEN
    v_next_step_idr := NULL;
  ELSIF p_step_idr IS NOT NULL THEN
    IF v_next_mode <> 'points' THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|step_idr|Kelipatan rupiah hanya digunakan pada mode poin.'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_step_idr := p_step_idr;
  ELSE
    v_next_step_idr := CASE
      WHEN v_next_mode = 'points' THEN v_program.step_idr
      ELSE NULL
    END;
  END IF;

  IF v_next_mode = 'points' AND (v_next_step_idr IS NULL OR v_next_step_idr < 1 OR v_next_step_idr > 100000000) THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|step_idr|Kelipatan poin harus antara Rp1 dan Rp100.000.000.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_program.locked_at IS NOT NULL THEN
    IF v_next_mode <> v_program.mode OR v_next_step_idr IS DISTINCT FROM v_program.step_idr THEN
      RAISE EXCEPTION 'APP_ERR|409|PROGRAM_LOCKED|Aturan perolehan sudah terkunci setelah transaksi pertama dan tidak dapat diubah.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_terms IS NOT NULL THEN
    v_next_terms := trim(p_terms);
    IF char_length(v_next_terms) < 1 OR char_length(v_next_terms) > 2000 THEN
      RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|terms|Syarat program wajib 1–2000 karakter.'
        USING ERRCODE = 'P0001';
    END IF;
  ELSE
    v_next_terms := v_program.terms;
  END IF;

  IF p_brand IS NOT NULL THEN
    v_logo_path := NULLIF(trim(COALESCE(p_brand ->> 'logo_path', '')), '');
    IF v_logo_path IS NOT NULL AND v_logo_path NOT LIKE (v_program.merchant_id::text || '/%') THEN
      RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Logo tidak dimiliki oleh merek ini.'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_brand := jsonb_build_object(
      'logo_path', v_logo_path,
      'card_color', upper(trim(p_brand ->> 'card_color')),
      'foil', p_brand ->> 'foil',
      'stamp_icon', p_brand ->> 'stamp_icon'
    );
  ELSE
    v_next_brand := v_program.brand;
  END IF;

  UPDATE public.programs p
  SET mode = v_next_mode,
      step_idr = v_next_step_idr,
      terms = v_next_terms,
      brand = v_next_brand,
      version = p.version + 1,
      updated_at = pg_catalog.now()
  WHERE p.id = p_program_id;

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
    'program.updated',
    'program',
    p_program_id,
    p_request_id,
    jsonb_build_object('mode', v_next_mode, 'version', v_program.version + 1)
  );

  v_detail := public._build_program_detail(p_program_id);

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
    'programs.update',
    p_idempotency_key,
    p_request_hash,
    200,
    v_detail
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 200,
    'data', v_detail
  );
END;
$$;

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
