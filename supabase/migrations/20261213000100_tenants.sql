-- T2.1: Skema awal tenant, fungsi otorisasi, RLS default deny, dan minimum role grants.

CREATE TABLE public.wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'merged')),
  merged_into_id uuid NULL REFERENCES public.wallets(id),
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wallets_merge_state_check CHECK (
    (state = 'active' AND merged_into_id IS NULL)
    OR (state = 'merged' AND merged_into_id IS NOT NULL AND merged_into_id <> id)
  )
);

CREATE TABLE public.platform_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id),
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.merchants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  slug text NOT NULL UNIQUE CHECK (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    AND char_length(slug) BETWEEN 2 AND 80
  ),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'active', 'closing', 'archived')),
  closing_at timestamptz NULL,
  redeem_until timestamptz NULL,
  closing_outlet_id uuid NULL,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.outlets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  timezone text NOT NULL CHECK (timezone IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'active', 'stopped', 'redemption_only')),
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outlets_merchant_id_id_key UNIQUE (merchant_id, id)
);

ALTER TABLE public.merchants
  ADD CONSTRAINT merchants_closing_outlet_fkey
  FOREIGN KEY (id, closing_outlet_id)
  REFERENCES public.outlets(merchant_id, id);

CREATE TABLE public.staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  outlet_id uuid NULL,
  role text NOT NULL CHECK (role IN ('owner', 'cashier')),
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_role_outlet_check CHECK (
    (role = 'owner' AND outlet_id IS NULL)
    OR (role = 'cashier' AND outlet_id IS NOT NULL)
  ),
  CONSTRAINT staff_outlet_merchant_fkey
    FOREIGN KEY (merchant_id, outlet_id)
    REFERENCES public.outlets(merchant_id, id),
  CONSTRAINT staff_unique_assignment
    UNIQUE NULLS NOT DISTINCT (user_id, merchant_id, role, outlet_id)
);

CREATE INDEX idx_staff_user_active ON public.staff (user_id, active);

CREATE TABLE public.invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  outlet_id uuid NULL,
  role text NOT NULL CHECK (role IN ('owner', 'cashier')),
  email_normalized text NOT NULL CHECK (
    email_normalized = lower(trim(email_normalized))
    AND position('@' IN email_normalized) > 1
  ),
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  accepted_by uuid NULL REFERENCES auth.users(id),
  revoked_at timestamptz NULL,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invitations_role_outlet_check CHECK (
    (role = 'owner' AND outlet_id IS NULL)
    OR (role = 'cashier' AND outlet_id IS NOT NULL)
  ),
  CONSTRAINT invitations_outlet_merchant_fkey
    FOREIGN KEY (merchant_id, outlet_id)
    REFERENCES public.outlets(merchant_id, id)
);

CREATE TABLE public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outlet_id uuid NOT NULL UNIQUE REFERENCES public.outlets(id),
  monthly_idr bigint NOT NULL CHECK (monthly_idr >= 0),
  trial_ends_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'trial' CHECK (state IN ('trial', 'paid', 'stopped')),
  paid_until timestamptz NULL,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outlet_id uuid NOT NULL REFERENCES public.outlets(id),
  amount_idr bigint NOT NULL CHECK (amount_idr > 0),
  reference text NOT NULL CHECK (char_length(trim(reference)) BETWEEN 1 AND 120),
  paid_at timestamptz NOT NULL,
  covers_until timestamptz NOT NULL,
  admin_id uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payments_outlet_reference_key UNIQUE (outlet_id, reference)
);

CREATE TABLE public.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NULL REFERENCES auth.users(id),
  merchant_id uuid NULL REFERENCES public.merchants(id),
  outlet_id uuid NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  request_id uuid NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_events_outlet_requires_merchant CHECK (
    outlet_id IS NULL OR merchant_id IS NOT NULL
  ),
  CONSTRAINT audit_events_outlet_merchant_fkey
    FOREIGN KEY (merchant_id, outlet_id)
    REFERENCES public.outlets(merchant_id, id)
);

CREATE INDEX idx_audit_events_merchant_created
  ON public.audit_events (merchant_id, created_at DESC);

-- Fungsi otorisasi berhak minimum (tolak tamu anonim dan sesi kosong)
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
    AND EXISTS (
      SELECT 1
      FROM public.platform_admins pa
      WHERE pa.user_id = auth.uid()
        AND pa.active = true
    );
$$;

CREATE OR REPLACE FUNCTION public.is_owner(p_merchant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
    AND EXISTS (
      SELECT 1
      FROM public.staff s
      WHERE s.user_id = auth.uid()
        AND s.merchant_id = p_merchant_id
        AND s.role = 'owner'
        AND s.outlet_id IS NULL
        AND s.active = true
    );
$$;

CREATE OR REPLACE FUNCTION public.can_operate(p_outlet_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
    AND EXISTS (
      SELECT 1
      FROM public.outlets o
      JOIN public.merchants m ON m.id = o.merchant_id
      JOIN public.staff s ON s.merchant_id = o.merchant_id
      WHERE o.id = p_outlet_id
        AND o.state IN ('active', 'redemption_only')
        AND m.state IN ('active', 'closing')
        AND s.user_id = auth.uid()
        AND s.active = true
        AND (
          (s.role = 'owner' AND s.outlet_id IS NULL)
          OR (s.role = 'cashier' AND s.outlet_id = o.id)
        )
    );
$$;

REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_owner(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_operate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_owner(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_operate(uuid) TO authenticated;

-- RLS default deny & minimum role grants
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outlets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  public.wallets,
  public.platform_admins,
  public.merchants,
  public.outlets,
  public.staff,
  public.invitations,
  public.subscriptions,
  public.payments,
  public.audit_events
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON
  public.wallets,
  public.platform_admins,
  public.merchants,
  public.outlets,
  public.staff,
  public.invitations,
  public.subscriptions,
  public.payments,
  public.audit_events
TO authenticated;

CREATE POLICY wallets_select_own
  ON public.wallets
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY platform_admins_select_own
  ON public.platform_admins
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY merchants_select_authorized
  ON public.merchants
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR EXISTS (
      SELECT 1
      FROM public.staff s
      WHERE s.user_id = auth.uid()
        AND s.merchant_id = merchants.id
        AND s.active = true
        AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
    )
  );

CREATE POLICY outlets_select_authorized
  ON public.outlets
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_owner(merchant_id)
    OR EXISTS (
      SELECT 1
      FROM public.staff s
      WHERE s.user_id = auth.uid()
        AND s.merchant_id = outlets.merchant_id
        AND s.outlet_id = outlets.id
        AND s.role = 'cashier'
        AND s.active = true
        AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
    )
  );

CREATE POLICY staff_select_authorized
  ON public.staff
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_owner(merchant_id)
    OR (
      auth.uid() = user_id
      AND active = true
      AND NOT COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
    )
  );

CREATE POLICY invitations_select_authorized
  ON public.invitations
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_owner(merchant_id)
  );

CREATE POLICY subscriptions_select_authorized
  ON public.subscriptions
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR EXISTS (
      SELECT 1
      FROM public.outlets o
      WHERE o.id = subscriptions.outlet_id
        AND public.is_owner(o.merchant_id)
    )
  );

CREATE POLICY payments_select_admin
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (public.is_platform_admin());

CREATE POLICY audit_events_select_authorized
  ON public.audit_events
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_admin()
    OR (merchant_id IS NOT NULL AND public.is_owner(merchant_id))
  );
