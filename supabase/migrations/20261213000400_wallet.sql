-- T4.1: Skema keanggotaan dompet pelanggan (memberships), RLS default deny, dan RPC bergabung/daftar/detail kartu.

CREATE TABLE public.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.wallets(id),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  program_id uuid NOT NULL,
  balance bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  merged_into_id uuid NULL REFERENCES public.memberships(id),
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memberships_program_merchant_fkey
    FOREIGN KEY (merchant_id, program_id)
    REFERENCES public.programs(merchant_id, id),
  CONSTRAINT memberships_merge_state_check CHECK (
    merged_into_id IS NULL
    OR (merged_into_id <> id AND balance = 0)
  )
);

CREATE UNIQUE INDEX uq_memberships_wallet_merchant_active
  ON public.memberships (wallet_id, merchant_id)
  WHERE merged_into_id IS NULL;

CREATE INDEX idx_memberships_wallet_id
  ON public.memberships (wallet_id);

CREATE INDEX idx_memberships_wallet_activity
  ON public.memberships (wallet_id, last_activity_at DESC, id DESC)
  WHERE merged_into_id IS NULL;

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.memberships FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.memberships TO authenticated;

CREATE POLICY memberships_select_own
  ON public.memberships
  FOR SELECT
  TO authenticated
  USING (
    merged_into_id IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.wallets w
      WHERE w.id = memberships.wallet_id
        AND w.user_id = auth.uid()
        AND w.state = 'active'
    )
  );

-- Helper internal untuk merakit objek Card pada dompet pelanggan
CREATE OR REPLACE FUNCTION public._build_wallet_card(
  p_membership_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', mb.id,
    'merchant_id', mb.merchant_id,
    'merchant_name', m.name,
    'brand', p.brand,
    'mode', p.mode,
    'balance', mb.balance,
    'state', CASE
      WHEN m.state = 'closing'
        AND m.redeem_until IS NOT NULL
        AND pg_catalog.now() >= m.redeem_until THEN 'archived'
      ELSE m.state
    END,
    'last_activity_at', mb.last_activity_at,
    'next_reward', (
      SELECT jsonb_build_object(
        'id', r.id,
        'name', r.name,
        'kind', r.kind,
        'cost', r.cost,
        'discount_idr', r.discount_idr
      )
      FROM public.rewards r
      WHERE r.program_id = p.id
        AND r.active = true
        AND r.cost > mb.balance
      ORDER BY r.cost ASC, r.created_at ASC, r.id ASC
      LIMIT 1
    ),
    'redeem_until', m.redeem_until
  )
  FROM public.memberships mb
  JOIN public.merchants m ON m.id = mb.merchant_id
  JOIN public.programs p ON p.id = mb.program_id
  WHERE mb.id = p_membership_id;
$$;

REVOKE ALL ON FUNCTION public._build_wallet_card(uuid) FROM PUBLIC, anon, authenticated;

-- 1. Pelanggan (tamu atau akun masuk) mengambil kartu merek berdasarkan slug
CREATE OR REPLACE FUNCTION public.rpc_wallet_join_card(
  p_slug text,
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
  v_slug text := lower(trim(COALESCE(p_slug, '')));
  v_merchant_id uuid;
  v_merchant_state text;
  v_redeem_until timestamptz;
  v_program_id uuid;
  v_effective_state text;
  v_wallet public.wallets%ROWTYPE;
  v_existing public.memberships%ROWTYPE;
  v_membership_id uuid;
  v_card jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk terlebih dahulu untuk mengambil kartu.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    v_replay := public._idempotency_lookup(
      v_actor_id,
      'wallet.cards.join',
      p_idempotency_key,
      p_request_hash
    );
    IF v_replay IS NOT NULL THEN
      RETURN v_replay;
    END IF;
  END IF;

  SELECT
    m.id,
    m.state,
    m.redeem_until,
    p.id
  INTO
    v_merchant_id,
    v_merchant_state,
    v_redeem_until,
    v_program_id
  FROM public.merchants m
  JOIN public.programs p ON p.merchant_id = m.id
  WHERE m.slug = v_slug
    AND p.published_at IS NOT NULL
    AND m.state IN ('active', 'closing', 'archived');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Program merek tidak ditemukan.'
      USING ERRCODE = 'P0001';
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
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Dompet ini sudah digabungkan dan tidak dapat diakses lagi.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.memberships mb
  WHERE mb.wallet_id = v_wallet.id
    AND mb.merchant_id = v_merchant_id
    AND mb.merged_into_id IS NULL
  FOR UPDATE;

  IF FOUND THEN
    v_card := public._build_wallet_card(v_existing.id);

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
        'wallet.cards.join',
        p_idempotency_key,
        p_request_hash,
        200,
        v_card
      );
    END IF;

    RETURN jsonb_build_object(
      'replayed', false,
      'status', 200,
      'data', v_card
    );
  END IF;

  v_effective_state := CASE
    WHEN v_merchant_state = 'closing'
      AND v_redeem_until IS NOT NULL
      AND pg_catalog.now() >= v_redeem_until THEN 'archived'
    ELSE v_merchant_state
  END;

  IF v_effective_state = 'archived' THEN
    RAISE EXCEPTION 'APP_ERR|410|PROGRAM_ARCHIVED|Program merek sudah diarsipkan dan tidak menerima anggota baru.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_effective_state = 'closing' THEN
    RAISE EXCEPTION 'APP_ERR|409|REDEMPTION_ONLY|Program merek sedang dalam masa penutupan dan tidak menerima anggota baru.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.memberships (
    wallet_id,
    merchant_id,
    program_id,
    balance,
    last_activity_at
  )
  VALUES (
    v_wallet.id,
    v_merchant_id,
    v_program_id,
    0,
    pg_catalog.now()
  )
  RETURNING id INTO v_membership_id;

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
    v_merchant_id,
    NULL,
    'membership.joined',
    'membership',
    v_membership_id,
    COALESCE(p_request_id, pg_catalog.gen_random_uuid()),
    jsonb_build_object('slug', v_slug)
  );

  v_card := public._build_wallet_card(v_membership_id);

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
      'wallet.cards.join',
      p_idempotency_key,
      p_request_hash,
      201,
      v_card
    );
  END IF;

  RETURN jsonb_build_object(
    'replayed', false,
    'status', 201,
    'data', v_card
  );
END;
$$;

-- 2. Daftar seluruh kartu di dompet pelanggan (aktif/closing vs arsip)
CREATE OR REPLACE FUNCTION public.rpc_wallet_list_cards()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_is_guest boolean := COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_wallet public.wallets%ROWTYPE;
  v_cards jsonb;
  v_archived jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk untuk melihat dompet Anda.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_wallet
  FROM public.wallets w
  WHERE w.user_id = v_actor_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'is_guest', v_is_guest,
      'cards', '[]'::jsonb,
      'archived', '[]'::jsonb
    );
  END IF;

  IF v_wallet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Dompet ini sudah digabungkan dan tidak dapat diakses lagi.'
      USING ERRCODE = 'P0001';
  END IF;

  WITH rows AS (
    SELECT
      mb.last_activity_at,
      mb.created_at,
      mb.id,
      public._build_wallet_card(mb.id) AS card
    FROM public.memberships mb
    WHERE mb.wallet_id = v_wallet.id
      AND mb.merged_into_id IS NULL
  )
  SELECT
    COALESCE(
      (
        SELECT jsonb_agg(r.card ORDER BY r.last_activity_at DESC, r.created_at DESC, r.id DESC)
        FROM rows r
        WHERE (r.card ->> 'state') IN ('active', 'closing')
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(r.card ORDER BY r.last_activity_at DESC, r.created_at DESC, r.id DESC)
        FROM rows r
        WHERE (r.card ->> 'state') = 'archived'
      ),
      '[]'::jsonb
    )
  INTO v_cards, v_archived;

  RETURN jsonb_build_object(
    'is_guest', v_is_guest,
    'cards', v_cards,
    'archived', v_archived
  );
END;
$$;

-- 3. Detail satu kartu milik pelanggan beserta hadiah aktif, syarat, dan info penutupan
CREATE OR REPLACE FUNCTION public.rpc_wallet_get_card(
  p_membership_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_wallet public.wallets%ROWTYPE;
  v_row record;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk untuk melihat detail kartu.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_wallet
  FROM public.wallets w
  WHERE w.user_id = v_actor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Kartu tidak ditemukan di dompet Anda.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_wallet.state <> 'active' THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Dompet ini sudah digabungkan dan tidak dapat diakses lagi.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT
    mb.id AS membership_id,
    p.id AS program_id,
    p.terms,
    m.redeem_until,
    co.id AS closing_outlet_id,
    co.name AS closing_outlet_name
  INTO v_row
  FROM public.memberships mb
  JOIN public.merchants m ON m.id = mb.merchant_id
  JOIN public.programs p ON p.id = mb.program_id
  LEFT JOIN public.outlets co
    ON co.merchant_id = m.id
   AND co.id = m.closing_outlet_id
  WHERE mb.id = p_membership_id
    AND mb.wallet_id = v_wallet.id
    AND mb.merged_into_id IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Kartu tidak ditemukan di dompet Anda.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object(
    'card', public._build_wallet_card(v_row.membership_id),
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
        WHERE r.program_id = v_row.program_id
          AND r.active = true
      ),
      '[]'::jsonb
    ),
    'terms', v_row.terms,
    'closing_outlet', CASE
      WHEN v_row.closing_outlet_id IS NOT NULL THEN
        jsonb_build_object(
          'id', v_row.closing_outlet_id,
          'name', v_row.closing_outlet_name
        )
      ELSE NULL
    END,
    'redeem_until', v_row.redeem_until
  );
END;
$$;

-- 4. Perbarui rpc_get_public_program_by_slug agar menyertakan metadata penutupan (opsional untuk C1)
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
    'state', CASE
      WHEN m.state = 'closing'
        AND m.redeem_until IS NOT NULL
        AND pg_catalog.now() >= m.redeem_until THEN 'archived'
      ELSE m.state
    END,
    'brand', p.brand,
    'mode', p.mode,
    'step_idr', p.step_idr,
    'terms', p.terms,
    'redeem_until', m.redeem_until,
    'closing_outlet_name', co.name,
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
  LEFT JOIN public.outlets co
    ON co.merchant_id = m.id
   AND co.id = m.closing_outlet_id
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

-- Hak eksekusi RPC dompet & program publik
REVOKE ALL ON FUNCTION public.rpc_wallet_join_card(text, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_wallet_list_cards() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_wallet_get_card(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_get_public_program_by_slug(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.rpc_wallet_join_card(text, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_wallet_list_cards() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_wallet_get_card(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_program_by_slug(text) TO anon, authenticated;
