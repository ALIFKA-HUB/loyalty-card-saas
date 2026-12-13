-- T4.1: Sertakan merchant_id pada rpc_get_public_program_by_slug agar pencocokan kartu eksisting bebas benturan nama merek.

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
    'merchant_id', m.id,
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

REVOKE ALL ON FUNCTION public.rpc_get_public_program_by_slug(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_program_by_slug(text) TO anon, authenticated;
