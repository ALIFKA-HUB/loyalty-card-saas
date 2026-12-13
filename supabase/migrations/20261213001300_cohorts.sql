-- T8.2: Laporan kunjungan ulang 30 hari matang per merek/bulan dan kelompok acuan pilot platform 100 anggota.

-- 1. Helper internal perhitungan kohort per (final_membership_id, merchant_id) dengan pelacakan rantai merge & zona waktu outlet asal
CREATE OR REPLACE FUNCTION public._cohort_membership_outcomes(
  p_merchant_id uuid DEFAULT NULL
)
RETURNS TABLE (
  final_membership_id uuid,
  merchant_id uuid,
  first_occurred_at timestamptz,
  first_outlet_id uuid,
  first_outlet_tz text,
  day0 date,
  has_returned boolean,
  is_matured boolean,
  ready_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH RECURSIVE mb_chain AS (
    SELECT mb.id AS orig_id, mb.id AS cur_id, mb.merged_into_id, mb.merchant_id, 0 AS depth
    FROM public.memberships mb
    WHERE p_merchant_id IS NULL OR mb.merchant_id = p_merchant_id
    UNION ALL
    SELECT c.orig_id, p.id AS cur_id, p.merged_into_id, p.merchant_id, c.depth + 1
    FROM mb_chain c
    JOIN public.memberships p ON p.id = c.merged_into_id
    WHERE c.merged_into_id IS NOT NULL AND c.depth < 20
  ),
  final_map AS (
    SELECT orig_id, cur_id AS final_membership_id, merchant_id
    FROM mb_chain
    WHERE merged_into_id IS NULL
  ),
  valid_paid_tx AS (
    SELECT
      fm.final_membership_id,
      t.merchant_id,
      t.id AS tx_id,
      t.outlet_id,
      o.timezone AS outlet_tz,
      t.occurred_at
    FROM public.transactions t
    JOIN final_map fm
      ON fm.orig_id = t.membership_id
     AND fm.merchant_id = t.merchant_id
    JOIN public.outlets o
      ON o.id = t.outlet_id
    WHERE t.kind IN ('sale', 'claim')
      AND t.paid = true
      AND (p_merchant_id IS NULL OR t.merchant_id = p_merchant_id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions rev
        WHERE rev.reversal_of = t.id
      )
  ),
  first_tx AS (
    SELECT DISTINCT ON (v.final_membership_id, v.merchant_id)
      v.final_membership_id,
      v.merchant_id,
      v.tx_id AS first_tx_id,
      v.occurred_at AS first_occurred_at,
      v.outlet_id AS first_outlet_id,
      v.outlet_tz AS first_outlet_tz,
      (v.occurred_at AT TIME ZONE v.outlet_tz)::date AS day0
    FROM valid_paid_tx v
    ORDER BY v.final_membership_id, v.merchant_id, v.occurred_at ASC, v.tx_id ASC
  )
  SELECT
    f.final_membership_id,
    f.merchant_id,
    f.first_occurred_at,
    f.first_outlet_id,
    f.first_outlet_tz,
    f.day0,
    EXISTS (
      SELECT 1
      FROM valid_paid_tx v2
      WHERE v2.final_membership_id = f.final_membership_id
        AND v2.merchant_id = f.merchant_id
        AND v2.tx_id <> f.first_tx_id
        AND (v2.occurred_at AT TIME ZONE f.first_outlet_tz)::date
            BETWEEN f.day0 + 1 AND f.day0 + 30
    ) AS has_returned,
    ((pg_catalog.now() AT TIME ZONE f.first_outlet_tz)::date > (f.day0 + 30)) AS is_matured,
    (((f.day0 + 31)::timestamp) AT TIME ZONE f.first_outlet_tz) AS ready_at
  FROM first_tx f;
$$;

REVOKE ALL ON FUNCTION public._cohort_membership_outcomes(uuid) FROM PUBLIC, anon, authenticated;

-- 2. RPC laporan bulanan pemilik merek (kohort menurut bulan pembelian pertama & filter outlet asal)
CREATE OR REPLACE FUNCTION public.rpc_owner_merchant_report(
  p_merchant_id uuid,
  p_month text DEFAULT NULL,
  p_outlet_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_now timestamptz := pg_catalog.now();
  v_month text := COALESCE(
    NULLIF(trim(COALESCE(p_month, '')), ''),
    to_char((v_now AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM')
  );
  v_month_start date;
  v_month_end date;
  v_new_members int := 0;
  v_eligible int := 0;
  v_returned int := 0;
  v_pending int := 0;
  v_ready_at timestamptz := NULL;
  v_return_rate numeric := NULL;
  v_paid_sales int := 0;
  v_redemptions int := 0;
  v_by_outlet jsonb := '[]'::jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'APP_ERR|401|AUTH_REQUIRED|Silakan masuk sebagai pemilik merek.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_owner(p_merchant_id) THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya pemilik merek yang dapat melihat laporan.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|month|Format bulan harus YYYY-MM.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_outlet_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.outlets o
    WHERE o.id = p_outlet_id
      AND o.merchant_id = p_merchant_id
  ) THEN
    RAISE EXCEPTION 'APP_ERR|404|NOT_FOUND|Outlet tidak ditemukan pada merek ini.'
      USING ERRCODE = 'P0001';
  END IF;

  v_month_start := to_date(v_month || '-01', 'YYYY-MM-DD');
  v_month_end := (v_month_start + interval '1 month')::date;

  WITH cohort_rows AS (
    SELECT c.*
    FROM public._cohort_membership_outcomes(p_merchant_id) c
    WHERE c.day0 >= v_month_start
      AND c.day0 < v_month_end
      AND (p_outlet_id IS NULL OR c.first_outlet_id = p_outlet_id)
  )
  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE cr.is_matured)::int,
    COUNT(*) FILTER (WHERE cr.is_matured AND cr.has_returned)::int,
    COUNT(*) FILTER (WHERE NOT cr.is_matured)::int,
    MAX(cr.ready_at) FILTER (WHERE NOT cr.is_matured)
  INTO v_new_members, v_eligible, v_returned, v_pending, v_ready_at
  FROM cohort_rows cr;

  IF v_eligible > 0 AND v_pending = 0 THEN
    v_return_rate := round((100.0 * v_returned) / v_eligible, 1);
  ELSE
    v_return_rate := NULL;
  END IF;

  -- Hitungan operasional per tanggal outlet (terpisah dari kohort 30 hari)
  SELECT
    COUNT(*) FILTER (WHERE t.kind IN ('sale', 'claim') AND t.paid = true)::int,
    COUNT(*) FILTER (WHERE t.kind = 'claim' AND t.spent > 0)::int
  INTO v_paid_sales, v_redemptions
  FROM public.transactions t
  WHERE t.merchant_id = p_merchant_id
    AND t.business_date >= v_month_start
    AND t.business_date < v_month_end
    AND (p_outlet_id IS NULL OR t.outlet_id = p_outlet_id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.transactions rev
      WHERE rev.reversal_of = t.id
    );

  WITH cohort_all_outlets AS (
    SELECT c.*
    FROM public._cohort_membership_outcomes(p_merchant_id) c
    WHERE c.day0 >= v_month_start
      AND c.day0 < v_month_end
  ),
  ops_by_outlet AS (
    SELECT
      t.outlet_id,
      COUNT(*) FILTER (WHERE t.kind IN ('sale', 'claim') AND t.paid = true)::int AS paid_sales,
      COUNT(*) FILTER (WHERE t.kind = 'claim' AND t.spent > 0)::int AS redemptions
    FROM public.transactions t
    WHERE t.merchant_id = p_merchant_id
      AND t.business_date >= v_month_start
      AND t.business_date < v_month_end
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions rev
        WHERE rev.reversal_of = t.id
      )
    GROUP BY t.outlet_id
  ),
  cohort_by_outlet AS (
    SELECT
      co.first_outlet_id AS outlet_id,
      COUNT(*)::int AS new_members,
      COUNT(*) FILTER (WHERE co.is_matured)::int AS eligible,
      COUNT(*) FILTER (WHERE co.is_matured AND co.has_returned)::int AS returned,
      COUNT(*) FILTER (WHERE NOT co.is_matured)::int AS pending
    FROM cohort_all_outlets co
    GROUP BY co.first_outlet_id
  )
  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'outlet_id', o.id,
        'outlet_name', o.name,
        'new_members', COALESCE(cb.new_members, 0),
        'eligible', COALESCE(cb.eligible, 0),
        'returned', COALESCE(cb.returned, 0),
        'pending', COALESCE(cb.pending, 0),
        'return_rate', CASE
          WHEN COALESCE(cb.eligible, 0) > 0 AND COALESCE(cb.pending, 0) = 0
            THEN round((100.0 * COALESCE(cb.returned, 0)) / cb.eligible, 1)::float8
          ELSE NULL
        END,
        'paid_sales', COALESCE(ob.paid_sales, 0),
        'redemptions', COALESCE(ob.redemptions, 0)
      )
      ORDER BY o.created_at ASC, o.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_by_outlet
  FROM public.outlets o
  LEFT JOIN cohort_by_outlet cb ON cb.outlet_id = o.id
  LEFT JOIN ops_by_outlet ob ON ob.outlet_id = o.id
  WHERE o.merchant_id = p_merchant_id
    AND (p_outlet_id IS NULL OR o.id = p_outlet_id);

  RETURN pg_catalog.jsonb_build_object(
    'new_members', v_new_members,
    'paid_sales', v_paid_sales,
    'redemptions', v_redemptions,
    'eligible', v_eligible,
    'returned', v_returned,
    'pending', v_pending,
    'return_rate', CASE WHEN v_return_rate IS NOT NULL THEN v_return_rate::float8 ELSE NULL END,
    'ready_at', v_ready_at,
    'as_of', v_now,
    'by_origin_outlet', v_by_outlet
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_owner_merchant_report(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_owner_merchant_report(uuid, text, uuid) TO authenticated;

-- 3. RPC kelompok acuan pilot platform (100 keanggotaan per kohort, tanpa PII)
CREATE OR REPLACE FUNCTION public.rpc_admin_pilot_cohort(
  p_cohort int DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_offset int;
  v_size int := 0;
  v_matured int := 0;
  v_returned int := 0;
  v_ready_at timestamptz := NULL;
  v_return_rate numeric := NULL;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'APP_ERR|403|FORBIDDEN|Hanya admin platform yang dapat melihat laporan kelompok pilot.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_cohort IS NULL OR p_cohort < 1 THEN
    RAISE EXCEPTION 'APP_ERR|400|INVALID_INPUT|cohort|Nomor kelompok pilot harus mulai dari 1.'
      USING ERRCODE = 'P0001';
  END IF;

  v_offset := (p_cohort - 1) * 100;

  WITH ordered_members AS (
    SELECT c.*
    FROM public._cohort_membership_outcomes(NULL) c
    ORDER BY c.first_occurred_at ASC, c.final_membership_id ASC
    OFFSET v_offset
    LIMIT 100
  )
  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE om.is_matured)::int,
    COUNT(*) FILTER (WHERE om.is_matured AND om.has_returned)::int,
    CASE WHEN COUNT(*) = 100 THEN MAX(om.ready_at) ELSE NULL END
  INTO v_size, v_matured, v_returned, v_ready_at
  FROM ordered_members om;

  IF v_size = 100 AND v_matured = 100 THEN
    v_return_rate := round((100.0 * v_returned) / 100.0, 1);
  ELSE
    v_return_rate := NULL;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'cohort', p_cohort,
    'size', v_size,
    'matured', v_matured,
    'returned', v_returned,
    'return_rate', CASE WHEN v_return_rate IS NOT NULL THEN v_return_rate::float8 ELSE NULL END,
    'ready_at', v_ready_at,
    'as_of', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_pilot_cohort(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_pilot_cohort(int) TO authenticated;
