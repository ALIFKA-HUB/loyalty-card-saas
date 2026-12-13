-- T3.2: Skema program, hadiah, bucket logo privat, dan RPC transaksi konfigurasi/publikasi program.

CREATE TABLE public.programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL UNIQUE REFERENCES public.merchants(id),
  mode text NOT NULL CHECK (mode IN ('stamp_receipt', 'stamp_item', 'points')),
  step_idr bigint NULL,
  terms text NOT NULL CHECK (char_length(trim(terms)) BETWEEN 1 AND 2000),
  brand jsonb NOT NULL DEFAULT '{"logo_path":null,"card_color":"#211F1B","foil":"sweep","stamp_icon":"cup"}'::jsonb,
  published_at timestamptz NULL,
  locked_at timestamptz NULL,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT programs_merchant_id_id_key UNIQUE (merchant_id, id),
  CONSTRAINT programs_step_idr_mode_check CHECK (
    (mode = 'points' AND step_idr IS NOT NULL AND step_idr BETWEEN 1 AND 100000000)
    OR (mode IN ('stamp_receipt', 'stamp_item') AND step_idr IS NULL)
  ),
  CONSTRAINT programs_brand_shape_check CHECK (
    jsonb_typeof(brand) = 'object'
    AND (brand ? 'card_color')
    AND (brand ? 'foil')
    AND (brand ? 'stamp_icon')
    AND (brand ->> 'card_color') ~ '^#[0-9A-Fa-f]{6}$'
    AND (brand ->> 'foil') IN ('sweep', 'fine_lines')
    AND (brand ->> 'stamp_icon') IN ('cup', 'bean', 'star')
    AND ((brand -> 'logo_path') IS NULL OR jsonb_typeof(brand -> 'logo_path') IN ('null', 'string'))
  )
);

CREATE TABLE public.rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id uuid NOT NULL REFERENCES public.programs(id),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('product', 'upgrade', 'discount')),
  cost int NOT NULL CHECK (cost BETWEEN 1 AND 1000000),
  discount_idr bigint NULL,
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rewards_program_id_id_key UNIQUE (program_id, id),
  CONSTRAINT rewards_discount_kind_check CHECK (
    (kind = 'discount' AND discount_idr IS NOT NULL AND discount_idr BETWEEN 1 AND 100000000)
    OR (kind IN ('product', 'upgrade') AND discount_idr IS NULL)
  )
);

CREATE INDEX idx_rewards_program_active
  ON public.rewards (program_id, active, cost);

-- RLS default deny & minimum role grants
ALTER TABLE public.programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rewards ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.programs, public.rewards FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.programs, public.rewards TO authenticated;

CREATE POLICY programs_select_authorized
  ON public.programs
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR EXISTS (
      SELECT 1
      FROM public.staff s
      WHERE s.user_id = auth.uid()
        AND s.merchant_id = programs.merchant_id
        AND s.active = true
        AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
    )
  );

CREATE POLICY rewards_select_authorized
  ON public.rewards
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR EXISTS (
      SELECT 1
      FROM public.programs p
      JOIN public.staff s ON s.merchant_id = p.merchant_id
      WHERE p.id = rewards.program_id
        AND s.user_id = auth.uid()
        AND s.active = true
        AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
    )
  );

-- Bucket privat logo merchant (maks 2 MiB, hanya PNG & WebP)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'merchant-logos',
  'merchant-logos',
  false,
  2097152,
  ARRAY['image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 2097152,
    allowed_mime_types = ARRAY['image/png', 'image/webp'];

CREATE POLICY merchant_logos_owner_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'merchant-logos'
    AND (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_owner(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY merchant_logos_owner_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'merchant-logos'
    AND (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_owner(((storage.foldername(name))[1])::uuid)
  )
  WITH CHECK (
    bucket_id = 'merchant-logos'
    AND (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_owner(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY merchant_logos_owner_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'merchant-logos'
    AND (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.is_owner(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY merchant_logos_select_authorized
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'merchant-logos'
    AND (
      public.is_platform_admin()
      OR (
        (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.is_owner(((storage.foldername(name))[1])::uuid)
      )
      OR EXISTS (
        SELECT 1
        FROM public.programs p
        WHERE p.merchant_id::text = (storage.foldername(name))[1]
          AND p.published_at IS NOT NULL
          AND p.brand ->> 'logo_path' = name
      )
    )
  );

CREATE POLICY merchant_logos_select_published_anon
  ON storage.objects
  FOR SELECT
  TO anon
  USING (
    bucket_id = 'merchant-logos'
    AND EXISTS (
      SELECT 1
      FROM public.programs p
      WHERE p.merchant_id::text = (storage.foldername(name))[1]
        AND p.published_at IS NOT NULL
        AND p.brand ->> 'logo_path' = name
    )
  );

-- Perbarui rpc_get_merchant_detail agar mengembalikan program_id aktual
CREATE OR REPLACE FUNCTION public.rpc_get_merchant_detail(
  p_merchant_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_merchant public.merchants%ROWTYPE;
  v_program_id uuid;
BEGIN
  IF NOT public.is_owner(p_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengakses pengaturan merek ini.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_merchant
  FROM public.merchants m
  WHERE m.id = p_merchant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Merek tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT p.id
  INTO v_program_id
  FROM public.programs p
  WHERE p.merchant_id = v_merchant.id
  LIMIT 1;

  RETURN jsonb_build_object(
    'id', v_merchant.id,
    'name', v_merchant.name,
    'slug', v_merchant.slug,
    'state', v_merchant.state,
    'program_id', v_program_id,
    'version', v_merchant.version,
    'outlets', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', o.id,
            'merchant_id', o.merchant_id,
            'name', o.name,
            'timezone', o.timezone,
            'state', o.state,
            'version', o.version,
            'subscription', (
              SELECT jsonb_build_object(
                'id', sub.id,
                'outlet_id', sub.outlet_id,
                'monthly_idr', sub.monthly_idr,
                'trial_ends_at', sub.trial_ends_at,
                'state', sub.state,
                'paid_until', sub.paid_until,
                'version', sub.version
              )
              FROM public.subscriptions sub
              WHERE sub.outlet_id = o.id
            )
          )
          ORDER BY o.created_at ASC, o.id ASC
        )
        FROM public.outlets o
        WHERE o.merchant_id = v_merchant.id
      ),
      '[]'::jsonb
    ),
    'staff', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', s.id,
            'user_id', s.user_id,
            'merchant_id', s.merchant_id,
            'outlet_id', s.outlet_id,
            'role', s.role,
            'active', s.active,
            'email', u.email,
            'version', s.version
          )
          ORDER BY s.created_at ASC, s.id ASC
        )
        FROM public.staff s
        LEFT JOIN auth.users u ON u.id = s.user_id
        WHERE s.merchant_id = v_merchant.id
      ),
      '[]'::jsonb
    ),
    'invitations', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', i.id,
            'merchant_id', i.merchant_id,
            'outlet_id', i.outlet_id,
            'role', i.role,
            'email_normalized', i.email_normalized,
            'expires_at', i.expires_at,
            'accepted_by', i.accepted_by,
            'revoked_at', i.revoked_at,
            'version', i.version
          )
          ORDER BY i.created_at DESC, i.id DESC
        )
        FROM public.invitations i
        WHERE i.merchant_id = v_merchant.id
      ),
      '[]'::jsonb
    )
  );
END;
$$;

-- Helper internal merakit JSON detail program (tanpa data staf)
CREATE OR REPLACE FUNCTION public._build_program_detail(
  p_program_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'merchant_id', p.merchant_id,
    'merchant_name', m.name,
    'merchant_slug', m.slug,
    'merchant_state', m.state,
    'mode', p.mode,
    'step_idr', p.step_idr,
    'terms', p.terms,
    'brand', p.brand,
    'published_at', p.published_at,
    'locked_at', p.locked_at,
    'version', p.version,
    'active_outlet_count', (
      SELECT count(*)::int
      FROM public.outlets o
      WHERE o.merchant_id = p.merchant_id
        AND o.state = 'active'
    ),
    'rewards', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', r.id,
            'program_id', r.program_id,
            'name', r.name,
            'kind', r.kind,
            'cost', r.cost,
            'discount_idr', r.discount_idr,
            'active', r.active,
            'version', r.version
          )
          ORDER BY r.cost ASC, r.created_at ASC, r.id ASC
        )
        FROM public.rewards r
        WHERE r.program_id = p.id
      ),
      '[]'::jsonb
    )
  )
  FROM public.programs p
  JOIN public.merchants m ON m.id = p.merchant_id
  WHERE p.id = p_program_id;
$$;

REVOKE ALL ON FUNCTION public._build_program_detail(uuid) FROM PUBLIC, anon, authenticated;

-- 1. Pemilik membuat draf program
CREATE OR REPLACE FUNCTION public.rpc_owner_create_program(
  p_merchant_id uuid,
  p_mode text,
  p_step_idr bigint,
  p_terms text,
  p_idempotency_key uuid,
  p_request_hash bytea,
  p_request_id uuid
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

-- 2. Pemilik membaca detail program beserta hadiah
CREATE OR REPLACE FUNCTION public.rpc_owner_get_program(
  p_program_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_merchant_id uuid;
BEGIN
  SELECT p.merchant_id
  INTO v_merchant_id
  FROM public.programs p
  WHERE p.id = p_program_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Program tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_owner(v_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengakses program ini.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN public._build_program_detail(p_program_id);
END;
$$;

-- 3. Pemilik memperbarui draf/konfigurasi program dengan cek version & lock
CREATE OR REPLACE FUNCTION public.rpc_owner_update_program(
  p_program_id uuid,
  p_version int,
  p_mode text,
  p_step_idr bigint,
  p_terms text,
  p_brand jsonb,
  p_idempotency_key uuid,
  p_request_hash bytea,
  p_request_id uuid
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

-- 4. Pemilik menambah hadiah ke katalog program
CREATE OR REPLACE FUNCTION public.rpc_owner_create_reward(
  p_program_id uuid,
  p_name text,
  p_kind text,
  p_cost int,
  p_discount_idr bigint,
  p_idempotency_key uuid,
  p_request_hash bytea,
  p_request_id uuid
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

-- 5. Pemilik memperbarui atau menonaktifkan hadiah (tolak menonaktifkan hadiah terakhir saat aktif)
CREATE OR REPLACE FUNCTION public.rpc_owner_update_reward(
  p_program_id uuid,
  p_reward_id uuid,
  p_version int,
  p_name text,
  p_cost int,
  p_discount_idr bigint,
  p_active boolean,
  p_idempotency_key uuid,
  p_request_hash bytea,
  p_request_id uuid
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

-- 6. Pemilik memublikasikan program setelah >=1 outlet aktif, aturan valid, dan >=1 hadiah aktif
CREATE OR REPLACE FUNCTION public.rpc_owner_publish_program(
  p_program_id uuid,
  p_version int,
  p_idempotency_key uuid,
  p_request_hash bytea,
  p_request_id uuid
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
  v_published_at timestamptz;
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
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengaktifkan program.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'programs.publish',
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

  SELECT *
  INTO v_merchant
  FROM public.merchants m
  WHERE m.id = v_program.merchant_id
  FOR UPDATE;

  IF v_merchant.state IN ('closing', 'archived') THEN
    RAISE EXCEPTION 'APP_ERR|409|PROGRAM_ARCHIVED|Merek sedang ditutup atau diarsipkan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.rewards r
    WHERE r.program_id = p_program_id
      AND r.active = true
  ) THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_INPUT|rewards|Tambahkan minimal satu hadiah aktif sebelum mengaktifkan program.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.outlets o
    WHERE o.merchant_id = v_program.merchant_id
      AND o.state = 'active'
  ) THEN
    RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Minimal satu outlet harus aktif melalui admin sebelum mengaktifkan program.'
      USING ERRCODE = 'P0001';
  END IF;

  v_published_at := COALESCE(v_program.published_at, pg_catalog.now());

  UPDATE public.programs p
  SET published_at = v_published_at,
      version = p.version + 1,
      updated_at = pg_catalog.now()
  WHERE p.id = p_program_id
  RETURNING * INTO v_program;

  IF v_merchant.state = 'draft' THEN
    UPDATE public.merchants m
    SET state = 'active',
        version = m.version + 1,
        updated_at = pg_catalog.now()
    WHERE m.id = v_merchant.id
    RETURNING * INTO v_merchant;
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
    v_merchant.id,
    NULL,
    'program.published',
    'program',
    v_program.id,
    p_request_id,
    jsonb_build_object('published_at', v_published_at, 'merchant_state', v_merchant.state)
  );

  v_response := jsonb_build_object(
    'state', v_merchant.state,
    'slug', v_merchant.slug,
    'published_at', v_program.published_at,
    'version', v_program.version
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
    'programs.publish',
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

-- 7. Profil publik program melalui slug (tanpa data staf atau PII)
CREATE OR REPLACE FUNCTION public.rpc_get_public_program_by_slug(
  p_slug text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := lower(trim(COALESCE(p_slug, '')));
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'merchant_name', m.name,
    'slug', m.slug,
    'state', m.state,
    'brand', p.brand,
    'mode', p.mode,
    'step_idr', p.step_idr,
    'terms', p.terms,
    'rewards', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', r.id,
            'name', r.name,
            'kind', r.kind,
            'cost', r.cost,
            'discount_idr', r.discount_idr,
            'active', r.active,
            'version', r.version
          )
          ORDER BY r.cost ASC, r.created_at ASC, r.id ASC
        )
        FROM public.rewards r
        WHERE r.program_id = p.id
          AND r.active = true
      ),
      '[]'::jsonb
    )
  )
  INTO v_result
  FROM public.merchants m
  JOIN public.programs p ON p.merchant_id = m.id
  WHERE m.slug = v_slug
    AND p.published_at IS NOT NULL
    AND m.state IN ('active', 'closing', 'archived');

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Program merek tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN v_result;
END;
$$;

-- Hak eksekusi RPC
REVOKE ALL ON FUNCTION public.rpc_owner_create_program(uuid, text, bigint, text, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_get_program(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_update_program(uuid, int, text, bigint, text, jsonb, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_create_reward(uuid, text, text, int, bigint, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_update_reward(uuid, uuid, int, text, int, bigint, boolean, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_publish_program(uuid, int, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_get_public_program_by_slug(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.rpc_owner_create_program(uuid, text, bigint, text, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_get_program(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_update_program(uuid, int, text, bigint, text, jsonb, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_create_reward(uuid, text, text, int, bigint, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_update_reward(uuid, uuid, int, text, int, bigint, boolean, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_publish_program(uuid, int, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_program_by_slug(text) TO anon, authenticated;
