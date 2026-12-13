-- T3.1: Tabel idempotency_keys serta RPC transaksional untuk undangan, outlet, dan langganan manual.

CREATE TABLE public.idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  action text NOT NULL CHECK (char_length(trim(action)) BETWEEN 1 AND 120),
  key uuid NOT NULL,
  request_hash bytea NOT NULL,
  status int NOT NULL CHECK (status BETWEEN 100 AND 599),
  response jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT idempotency_keys_actor_action_key_key UNIQUE (actor_id, action, key)
);

CREATE INDEX idx_idempotency_keys_expires_at
  ON public.idempotency_keys (expires_at);

ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.idempotency_keys FROM PUBLIC, anon, authenticated;

-- Helper internal untuk pemeriksaan idempotensi dalam transaksi yang sama.
CREATE OR REPLACE FUNCTION public._idempotency_lookup(
  p_actor_id uuid,
  p_action text,
  p_key uuid,
  p_request_hash bytea
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_existing public.idempotency_keys%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_key IS NULL OR p_request_hash IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|Kunci idempotensi wajib disertakan.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::text || ':' || p_action || ':' || p_key::text, 0)
  );

  SELECT *
  INTO v_existing
  FROM public.idempotency_keys ik
  WHERE ik.actor_id = p_actor_id
    AND ik.action = p_action
    AND ik.key = p_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_existing.request_hash <> p_request_hash THEN
    RAISE EXCEPTION 'APP_ERR|409|IDEMPOTENCY_CONFLICT|Kunci idempotensi sudah digunakan untuk payload berbeda.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object(
    'replayed', true,
    'status', v_existing.status,
    'data', v_existing.response
  );
END;
$$;

REVOKE ALL ON FUNCTION public._idempotency_lookup(uuid, text, uuid, bytea) FROM PUBLIC, anon, authenticated;

-- 1. Admin membuat merchant + undangan pemilik
CREATE OR REPLACE FUNCTION public.rpc_admin_create_merchant(
  p_name text,
  p_slug text,
  p_owner_email text,
  p_token_hash bytea,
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
  v_name text := trim(COALESCE(p_name, ''));
  v_slug text := lower(trim(COALESCE(p_slug, '')));
  v_email text := lower(trim(COALESCE(p_owner_email, '')));
  v_merchant_id uuid;
  v_invitation_id uuid;
  v_expires_at timestamptz := pg_catalog.now() + interval '72 hours';
  v_response jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat membuat merek.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'admin.merchants.create',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|name|Nama merek harus terdiri dari 1 hingga 120 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' OR char_length(v_slug) < 2 OR char_length(v_slug) > 80 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|slug|Slug merek harus huruf kecil, angka, atau tanda hubung (2–80 karakter).'
      USING ERRCODE = 'P0001';
  END IF;

  IF position('@' IN v_email) <= 1 OR char_length(v_email) > 254 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|owner_email|Format email pemilik tidak valid.'
      USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.merchants (name, slug, state)
    VALUES (v_name, v_slug, 'draft')
    RETURNING id INTO v_merchant_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_INPUT|slug|Slug merek sudah digunakan.'
      USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.invitations (
    merchant_id,
    outlet_id,
    role,
    email_normalized,
    token_hash,
    expires_at
  )
  VALUES (
    v_merchant_id,
    NULL,
    'owner',
    v_email,
    p_token_hash,
    v_expires_at
  )
  RETURNING id INTO v_invitation_id;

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
    'merchant.created',
    'merchant',
    v_merchant_id,
    p_request_id,
    jsonb_build_object(
      'slug', v_slug,
      'invitation_id', v_invitation_id,
      'role', 'owner'
    )
  );

  v_response := jsonb_build_object(
    'merchant_id', v_merchant_id,
    'invitation_id', v_invitation_id,
    'expires_at', v_expires_at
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
    'admin.merchants.create',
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

-- 2. Admin daftar merek, outlet, langganan, dan undangan (tanpa token_hash)
CREATE OR REPLACE FUNCTION public.rpc_admin_list_merchants(
  p_state text DEFAULT NULL,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit int DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_items jsonb;
  v_next_cursor jsonb := NULL;
  v_last_created_at timestamptz;
  v_last_id uuid;
  v_count int := 0;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat melihat daftar merek.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_state IS NOT NULL AND p_state NOT IN ('draft', 'active', 'closing', 'archived') THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|state|Status merek tidak valid.'
      USING ERRCODE = 'P0001';
  END IF;

  WITH page_rows AS (
    SELECT m.*
    FROM public.merchants m
    WHERE (p_state IS NULL OR m.state = p_state)
      AND (
        p_cursor_created_at IS NULL
        OR p_cursor_id IS NULL
        OR (m.created_at, m.id) < (p_cursor_created_at, p_cursor_id)
      )
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT v_limit + 1
  ),
  trimmed AS (
    SELECT *
    FROM page_rows
    ORDER BY created_at DESC, id DESC
    LIMIT v_limit
  ),
  meta AS (
    SELECT
      (SELECT count(*)::int FROM page_rows) > v_limit AS has_more,
      (SELECT t.created_at FROM trimmed t ORDER BY t.created_at ASC, t.id ASC LIMIT 1) AS last_created_at,
      (SELECT t.id FROM trimmed t ORDER BY t.created_at ASC, t.id ASC LIMIT 1) AS last_id
  ),
  enriched AS (
    SELECT
      jsonb_build_object(
        'id', m.id,
        'name', m.name,
        'slug', m.slug,
        'state', m.state,
        'version', m.version,
        'created_at', m.created_at,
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
                    'id', s.id,
                    'outlet_id', s.outlet_id,
                    'monthly_idr', s.monthly_idr,
                    'trial_ends_at', s.trial_ends_at,
                    'state', s.state,
                    'paid_until', s.paid_until,
                    'version', s.version
                  )
                  FROM public.subscriptions s
                  WHERE s.outlet_id = o.id
                )
              )
              ORDER BY o.created_at ASC, o.id ASC
            )
            FROM public.outlets o
            WHERE o.merchant_id = m.id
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
            WHERE i.merchant_id = m.id
          ),
          '[]'::jsonb
        )
      ) AS item,
      m.created_at,
      m.id
    FROM trimmed m
    ORDER BY m.created_at DESC, m.id DESC
  )
  SELECT
    COALESCE((SELECT jsonb_agg(e.item ORDER BY e.created_at DESC, e.id DESC) FROM enriched e), '[]'::jsonb),
    (SELECT count(*)::int FROM trimmed),
    CASE
      WHEN (SELECT has_more FROM meta) THEN
        jsonb_build_object(
          'created_at', (SELECT last_created_at FROM meta),
          'id', (SELECT last_id FROM meta)
        )
      ELSE NULL
    END
  INTO v_items, v_count, v_next_cursor;

  RETURN jsonb_build_object(
    'items', v_items,
    'next_cursor', v_next_cursor
  );
END;
$$;

-- 3. Admin menerbitkan ulang undangan dan mencabut tautan lama
CREATE OR REPLACE FUNCTION public.rpc_admin_reissue_invitation(
  p_invitation_id uuid,
  p_token_hash bytea,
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
  v_inv public.invitations%ROWTYPE;
  v_new_id uuid;
  v_expires_at timestamptz := pg_catalog.now() + interval '72 hours';
  v_response jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat menerbitkan ulang undangan.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'admin.invitations.reissue',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  SELECT *
  INTO v_inv
  FROM public.invitations i
  WHERE i.id = p_invitation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Undangan tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_inv.accepted_by IS NOT NULL THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_INPUT|Undangan ini sudah diterima dan tidak dapat diterbitkan ulang.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.invitations i
  SET revoked_at = pg_catalog.now(),
      version = i.version + 1,
      updated_at = pg_catalog.now()
  WHERE i.merchant_id = v_inv.merchant_id
    AND i.role = v_inv.role
    AND i.outlet_id IS NOT DISTINCT FROM v_inv.outlet_id
    AND i.email_normalized = v_inv.email_normalized
    AND i.accepted_by IS NULL
    AND i.revoked_at IS NULL;

  INSERT INTO public.invitations (
    merchant_id,
    outlet_id,
    role,
    email_normalized,
    token_hash,
    expires_at
  )
  VALUES (
    v_inv.merchant_id,
    v_inv.outlet_id,
    v_inv.role,
    v_inv.email_normalized,
    p_token_hash,
    v_expires_at
  )
  RETURNING id INTO v_new_id;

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
    v_inv.merchant_id,
    v_inv.outlet_id,
    'invitation.reissued',
    'invitation',
    v_new_id,
    p_request_id,
    jsonb_build_object(
      'previous_invitation_id', p_invitation_id,
      'role', v_inv.role
    )
  );

  v_response := jsonb_build_object(
    'invitation_id', v_new_id,
    'merchant_id', v_inv.merchant_id,
    'outlet_id', v_inv.outlet_id,
    'role', v_inv.role,
    'expires_at', v_expires_at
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
    'admin.invitations.reissue',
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

-- 4. Admin menyetel langganan trial dan mengaktifkan outlet
CREATE OR REPLACE FUNCTION public.rpc_admin_set_outlet_subscription(
  p_outlet_id uuid,
  p_monthly_idr bigint,
  p_trial_ends_at timestamptz,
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
  v_outlet public.outlets%ROWTYPE;
  v_sub public.subscriptions%ROWTYPE;
  v_response jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat mengatur langganan outlet.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'admin.outlets.subscription',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF p_monthly_idr IS NULL OR p_monthly_idr < 0 OR p_monthly_idr > 100000000 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|monthly_idr|Tarif bulanan harus antara Rp0 dan Rp100.000.000.'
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

  IF v_outlet.state = 'stopped' THEN
    RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Outlet yang sudah dihentikan tidak dapat diaktifkan kembali melalui langganan.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.subscriptions (
    outlet_id,
    monthly_idr,
    trial_ends_at,
    state
  )
  VALUES (
    p_outlet_id,
    p_monthly_idr,
    p_trial_ends_at,
    'trial'
  )
  ON CONFLICT (outlet_id) DO UPDATE
  SET monthly_idr = EXCLUDED.monthly_idr,
      trial_ends_at = EXCLUDED.trial_ends_at,
      state = CASE
        WHEN public.subscriptions.paid_until IS NOT NULL AND public.subscriptions.paid_until > pg_catalog.now() THEN 'paid'
        ELSE 'trial'
      END,
      version = public.subscriptions.version + 1,
      updated_at = pg_catalog.now()
  RETURNING * INTO v_sub;

  IF v_outlet.state = 'draft' THEN
    UPDATE public.outlets o
    SET state = 'active',
        version = o.version + 1,
        updated_at = pg_catalog.now()
    WHERE o.id = p_outlet_id
    RETURNING * INTO v_outlet;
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
    v_outlet.merchant_id,
    v_outlet.id,
    'subscription.configured',
    'subscription',
    v_sub.id,
    p_request_id,
    jsonb_build_object(
      'monthly_idr', v_sub.monthly_idr,
      'trial_ends_at', v_sub.trial_ends_at,
      'outlet_state', v_outlet.state
    )
  );

  v_response := jsonb_build_object(
    'subscription', jsonb_build_object(
      'id', v_sub.id,
      'outlet_id', v_sub.outlet_id,
      'monthly_idr', v_sub.monthly_idr,
      'trial_ends_at', v_sub.trial_ends_at,
      'state', v_sub.state,
      'paid_until', v_sub.paid_until,
      'version', v_sub.version
    ),
    'outlet', jsonb_build_object(
      'id', v_outlet.id,
      'merchant_id', v_outlet.merchant_id,
      'name', v_outlet.name,
      'timezone', v_outlet.timezone,
      'state', v_outlet.state,
      'version', v_outlet.version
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
    'admin.outlets.subscription',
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

-- 5. Admin mencatat pembayaran manual unik (outlet_id, reference)
CREATE OR REPLACE FUNCTION public.rpc_admin_record_payment(
  p_outlet_id uuid,
  p_amount_idr bigint,
  p_reference text,
  p_paid_at timestamptz,
  p_covers_until timestamptz,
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
  v_ref text := trim(COALESCE(p_reference, ''));
  v_outlet public.outlets%ROWTYPE;
  v_sub public.subscriptions%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_response jsonb;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat mencatat pembayaran.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'admin.outlets.payments',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF p_amount_idr IS NULL OR p_amount_idr <= 0 OR p_amount_idr > 100000000 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|amount_idr|Nominal pembayaran harus antara Rp1 dan Rp100.000.000.'
      USING ERRCODE = 'P0001';
  END IF;

  IF char_length(v_ref) < 1 OR char_length(v_ref) > 120 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|reference|Referensi pembayaran wajib 1–120 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_covers_until < p_paid_at THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|covers_until|Tanggal masa berlaku tidak boleh lebih awal dari tanggal bayar.'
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

  IF v_outlet.state = 'stopped' THEN
    RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Outlet sudah dihentikan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_sub
  FROM public.subscriptions s
  WHERE s.outlet_id = p_outlet_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Atur langganan outlet terlebih dahulu sebelum mencatat pembayaran.'
      USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.payments (
      outlet_id,
      amount_idr,
      reference,
      paid_at,
      covers_until,
      admin_id
    )
    VALUES (
      p_outlet_id,
      p_amount_idr,
      v_ref,
      p_paid_at,
      p_covers_until,
      v_actor_id
    )
    RETURNING * INTO v_payment;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'APP_ERR|409|INVALID_INPUT|reference|Referensi pembayaran sudah tercatat untuk outlet ini.'
      USING ERRCODE = 'P0001';
  END;

  UPDATE public.subscriptions s
  SET state = 'paid',
      paid_until = GREATEST(COALESCE(s.paid_until, p_covers_until), p_covers_until),
      version = s.version + 1,
      updated_at = pg_catalog.now()
  WHERE s.id = v_sub.id
  RETURNING * INTO v_sub;

  IF v_outlet.state = 'draft' THEN
    UPDATE public.outlets o
    SET state = 'active',
        version = o.version + 1,
        updated_at = pg_catalog.now()
    WHERE o.id = p_outlet_id
    RETURNING * INTO v_outlet;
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
    v_outlet.merchant_id,
    v_outlet.id,
    'payment.recorded',
    'payment',
    v_payment.id,
    p_request_id,
    jsonb_build_object(
      'amount_idr', v_payment.amount_idr,
      'reference', v_payment.reference,
      'covers_until', v_payment.covers_until
    )
  );

  v_response := jsonb_build_object(
    'payment', jsonb_build_object(
      'id', v_payment.id,
      'outlet_id', v_payment.outlet_id,
      'amount_idr', v_payment.amount_idr,
      'reference', v_payment.reference,
      'paid_at', v_payment.paid_at,
      'covers_until', v_payment.covers_until,
      'admin_id', v_payment.admin_id
    ),
    'subscription', jsonb_build_object(
      'id', v_sub.id,
      'outlet_id', v_sub.outlet_id,
      'monthly_idr', v_sub.monthly_idr,
      'trial_ends_at', v_sub.trial_ends_at,
      'state', v_sub.state,
      'paid_until', v_sub.paid_until,
      'version', v_sub.version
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
    'admin.outlets.payments',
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

-- 6. Akun tetap terverifikasi menerima undangan sesuai email
CREATE OR REPLACE FUNCTION public.rpc_accept_invitation(
  p_token_hash bytea,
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
  v_user_email text;
  v_email_confirmed_at timestamptz;
  v_replay jsonb;
  v_inv public.invitations%ROWTYPE;
  v_staff public.staff%ROWTYPE;
  v_response jsonb;
BEGIN
  IF v_actor_id IS NULL OR COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'APP_ERR|403|VERIFICATION_REQUIRED|Masuk dengan Google atau OTP email untuk menerima undangan.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT lower(trim(u.email)), u.email_confirmed_at
  INTO v_user_email, v_email_confirmed_at
  FROM auth.users u
  WHERE u.id = v_actor_id;

  IF NOT FOUND OR v_email_confirmed_at IS NULL OR v_user_email IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|403|VERIFICATION_REQUIRED|Email akun harus terverifikasi sebelum menerima undangan.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'merchants.invitations.accept',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  SELECT *
  INTO v_inv
  FROM public.invitations i
  WHERE i.token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Tautan undangan tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_inv.revoked_at IS NOT NULL OR v_inv.accepted_by IS NOT NULL OR v_inv.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'APP_ERR|410|INVITE_EXPIRED|Tautan undangan sudah digunakan, dicabut, atau kedaluwarsa. Minta undangan baru.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_inv.email_normalized <> v_user_email THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Email akun Anda tidak cocok dengan alamat email pada undangan ini.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.staff (
    user_id,
    merchant_id,
    outlet_id,
    role,
    active
  )
  VALUES (
    v_actor_id,
    v_inv.merchant_id,
    v_inv.outlet_id,
    v_inv.role,
    true
  )
  ON CONFLICT (user_id, merchant_id, role, outlet_id) DO UPDATE
  SET active = true,
      version = public.staff.version + 1,
      updated_at = pg_catalog.now()
  RETURNING * INTO v_staff;

  UPDATE public.invitations i
  SET accepted_by = v_actor_id,
      version = i.version + 1,
      updated_at = pg_catalog.now()
  WHERE i.id = v_inv.id;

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
    v_inv.merchant_id,
    v_inv.outlet_id,
    'invitation.accepted',
    'staff',
    v_staff.id,
    p_request_id,
    jsonb_build_object(
      'invitation_id', v_inv.id,
      'role', v_inv.role
    )
  );

  v_response := jsonb_build_object(
    'merchant_id', v_inv.merchant_id,
    'role', v_inv.role,
    'outlet_id', v_inv.outlet_id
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
    'merchants.invitations.accept',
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

-- 7. Daftar merek dan outlet sesuai hak staf aktif
CREATE OR REPLACE FUNCTION public.rpc_list_staff_merchants()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_items jsonb;
BEGIN
  IF v_actor_id IS NULL OR COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) THEN
    RAISE EXCEPTION 'APP_ERR|403|VERIFICATION_REQUIRED|Masuk dengan akun terverifikasi untuk melihat akses kedai.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.staff s
    WHERE s.user_id = v_actor_id
      AND s.active = true
  ) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Anda tidak memiliki akses staf aktif.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'name', m.name,
        'slug', m.slug,
        'state', m.state,
        'role', mr.effective_role,
        'version', m.version,
        'outlets', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', o.id,
                'merchant_id', o.merchant_id,
                'name', o.name,
                'timezone', o.timezone,
                'state', o.state,
                'version', o.version
              )
              ORDER BY o.created_at ASC, o.id ASC
            )
            FROM public.outlets o
            WHERE o.merchant_id = m.id
              AND (
                mr.effective_role = 'owner'
                OR EXISTS (
                  SELECT 1
                  FROM public.staff sc
                  WHERE sc.user_id = v_actor_id
                    AND sc.merchant_id = m.id
                    AND sc.outlet_id = o.id
                    AND sc.role = 'cashier'
                    AND sc.active = true
                )
              )
          ),
          '[]'::jsonb
        )
      )
      ORDER BY m.created_at ASC, m.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM (
    SELECT
      s.merchant_id,
      CASE
        WHEN bool_or(s.role = 'owner' AND s.outlet_id IS NULL) THEN 'owner'
        ELSE 'cashier'
      END AS effective_role
    FROM public.staff s
    WHERE s.user_id = v_actor_id
      AND s.active = true
    GROUP BY s.merchant_id
  ) mr
  JOIN public.merchants m ON m.id = mr.merchant_id;

  RETURN v_items;
END;
$$;

-- 8. Detail merek untuk pemilik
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

  RETURN jsonb_build_object(
    'id', v_merchant.id,
    'name', v_merchant.name,
    'slug', v_merchant.slug,
    'state', v_merchant.state,
    'program_id', NULL,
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

-- 9. Pemilik menambah outlet draf
CREATE OR REPLACE FUNCTION public.rpc_owner_create_outlet(
  p_merchant_id uuid,
  p_name text,
  p_timezone text,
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
  v_name text := trim(COALESCE(p_name, ''));
  v_merchant public.merchants%ROWTYPE;
  v_outlet public.outlets%ROWTYPE;
  v_response jsonb;
BEGIN
  IF NOT public.is_owner(p_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat menambahkan outlet.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'merchants.outlets.create',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|name|Nama outlet wajib 1–120 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_timezone NOT IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura') THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|timezone|Zona waktu outlet harus Asia/Jakarta, Asia/Makassar, atau Asia/Jayapura.'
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
    RAISE EXCEPTION 'APP_ERR|409|PROGRAM_ARCHIVED|Merek sedang ditutup atau diarsipkan dan tidak dapat menambah outlet.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.outlets (
    merchant_id,
    name,
    timezone,
    state
  )
  VALUES (
    p_merchant_id,
    v_name,
    p_timezone,
    'draft'
  )
  RETURNING * INTO v_outlet;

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
    v_outlet.id,
    'outlet.created',
    'outlet',
    v_outlet.id,
    p_request_id,
    jsonb_build_object(
      'timezone', v_outlet.timezone,
      'state', v_outlet.state
    )
  );

  v_response := jsonb_build_object(
    'id', v_outlet.id,
    'merchant_id', v_outlet.merchant_id,
    'name', v_outlet.name,
    'timezone', v_outlet.timezone,
    'state', v_outlet.state,
    'version', v_outlet.version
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
    'merchants.outlets.create',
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

-- 10. Pemilik mengubah nama outlet dengan optimistic lock version
CREATE OR REPLACE FUNCTION public.rpc_owner_update_outlet(
  p_merchant_id uuid,
  p_outlet_id uuid,
  p_name text,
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
  v_name text := trim(COALESCE(p_name, ''));
  v_outlet public.outlets%ROWTYPE;
  v_response jsonb;
BEGIN
  IF NOT public.is_owner(p_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengubah outlet.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'merchants.outlets.update',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|name|Nama outlet wajib 1–120 karakter.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_outlet
  FROM public.outlets o
  WHERE o.id = p_outlet_id
    AND o.merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Outlet tidak ditemukan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_outlet.version <> p_version THEN
    RAISE EXCEPTION 'APP_ERR|409|STALE_VERSION|Data outlet telah diperbarui. Muat ulang halaman lalu coba lagi.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.outlets o
  SET name = v_name,
      version = o.version + 1,
      updated_at = pg_catalog.now()
  WHERE o.id = p_outlet_id
  RETURNING * INTO v_outlet;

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
    v_outlet.id,
    'outlet.updated',
    'outlet',
    v_outlet.id,
    p_request_id,
    jsonb_build_object(
      'version', v_outlet.version
    )
  );

  v_response := jsonb_build_object(
    'id', v_outlet.id,
    'merchant_id', v_outlet.merchant_id,
    'name', v_outlet.name,
    'timezone', v_outlet.timezone,
    'state', v_outlet.state,
    'version', v_outlet.version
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
    'merchants.outlets.update',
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

-- 11. Pemilik mengundang kasir dan menonaktifkan tautan lama yang belum diterima
CREATE OR REPLACE FUNCTION public.rpc_owner_create_cashier_invite(
  p_merchant_id uuid,
  p_outlet_id uuid,
  p_email text,
  p_token_hash bytea,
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
  v_email text := lower(trim(COALESCE(p_email, '')));
  v_outlet public.outlets%ROWTYPE;
  v_inv_id uuid;
  v_expires_at timestamptz := pg_catalog.now() + interval '72 hours';
  v_response jsonb;
BEGIN
  IF NOT public.is_owner(p_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengundang kasir.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'merchants.invitations.create',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  IF position('@' IN v_email) <= 1 OR char_length(v_email) > 254 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|email|Format email kasir tidak valid.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_outlet
  FROM public.outlets o
  WHERE o.id = p_outlet_id
    AND o.merchant_id = p_merchant_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Outlet tidak ditemukan pada merek ini.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_outlet.state = 'stopped' THEN
    RAISE EXCEPTION 'APP_ERR|409|OUTLET_INACTIVE|Outlet yang sudah dihentikan tidak dapat menerima kasir baru.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.invitations i
  SET revoked_at = pg_catalog.now(),
      version = i.version + 1,
      updated_at = pg_catalog.now()
  WHERE i.merchant_id = p_merchant_id
    AND i.outlet_id = p_outlet_id
    AND i.role = 'cashier'
    AND i.email_normalized = v_email
    AND i.accepted_by IS NULL
    AND i.revoked_at IS NULL;

  INSERT INTO public.invitations (
    merchant_id,
    outlet_id,
    role,
    email_normalized,
    token_hash,
    expires_at
  )
  VALUES (
    p_merchant_id,
    p_outlet_id,
    'cashier',
    v_email,
    p_token_hash,
    v_expires_at
  )
  RETURNING id INTO v_inv_id;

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
    p_outlet_id,
    'invitation.created',
    'invitation',
    v_inv_id,
    p_request_id,
    jsonb_build_object('role', 'cashier')
  );

  v_response := jsonb_build_object(
    'id', v_inv_id,
    'expires_at', v_expires_at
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
    'merchants.invitations.create',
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

-- 12. Pemilik mengaktifkan atau mencabut akses kasir dengan optimistic lock version
CREATE OR REPLACE FUNCTION public.rpc_owner_update_staff_status(
  p_merchant_id uuid,
  p_staff_id uuid,
  p_active boolean,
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
  v_staff public.staff%ROWTYPE;
  v_response jsonb;
BEGIN
  IF NOT public.is_owner(p_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat mengubah status kasir.'
      USING ERRCODE = 'P0001';
  END IF;

  v_replay := public._idempotency_lookup(
    v_actor_id,
    'merchants.staff.update',
    p_idempotency_key,
    p_request_hash
  );
  IF v_replay IS NOT NULL THEN
    RETURN v_replay;
  END IF;

  SELECT *
  INTO v_staff
  FROM public.staff s
  WHERE s.id = p_staff_id
    AND s.merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Staf tidak ditemukan pada merek ini.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_staff.role <> 'cashier' THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya akses kasir yang dapat diubah melalui pengaturan ini.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_staff.version <> p_version THEN
    RAISE EXCEPTION 'APP_ERR|409|STALE_VERSION|Status kasir telah diperbarui. Muat ulang halaman lalu coba lagi.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.staff s
  SET active = p_active,
      version = s.version + 1,
      updated_at = pg_catalog.now()
  WHERE s.id = p_staff_id
  RETURNING * INTO v_staff;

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
    v_staff.merchant_id,
    v_staff.outlet_id,
    CASE WHEN p_active THEN 'staff.activated' ELSE 'staff.revoked' END,
    'staff',
    v_staff.id,
    p_request_id,
    jsonb_build_object(
      'active', v_staff.active,
      'version', v_staff.version
    )
  );

  v_response := jsonb_build_object(
    'id', v_staff.id,
    'user_id', v_staff.user_id,
    'merchant_id', v_staff.merchant_id,
    'outlet_id', v_staff.outlet_id,
    'role', v_staff.role,
    'active', v_staff.active,
    'version', v_staff.version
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
    'merchants.staff.update',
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

-- Hak eksekusi RPC: cabut PUBLIC dan anon, berikan hanya ke authenticated.
REVOKE ALL ON FUNCTION public.rpc_admin_create_merchant(text, text, text, bytea, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_admin_list_merchants(text, timestamptz, uuid, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_admin_reissue_invitation(uuid, bytea, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_admin_set_outlet_subscription(uuid, bigint, timestamptz, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_admin_record_payment(uuid, bigint, text, timestamptz, timestamptz, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_accept_invitation(bytea, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_list_staff_merchants() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_get_merchant_detail(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_create_outlet(uuid, text, text, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_update_outlet(uuid, uuid, text, int, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_create_cashier_invite(uuid, uuid, text, bytea, uuid, bytea, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_owner_update_staff_status(uuid, uuid, boolean, int, uuid, bytea, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_admin_create_merchant(text, text, text, bytea, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_list_merchants(text, timestamptz, uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_reissue_invitation(uuid, bytea, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_set_outlet_subscription(uuid, bigint, timestamptz, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_record_payment(uuid, bigint, text, timestamptz, timestamptz, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_accept_invitation(bytea, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_list_staff_merchants() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_merchant_detail(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_create_outlet(uuid, text, text, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_update_outlet(uuid, uuid, text, int, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_create_cashier_invite(uuid, uuid, text, bytea, uuid, bytea, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_owner_update_staff_status(uuid, uuid, boolean, int, uuid, bytea, uuid) TO authenticated;
