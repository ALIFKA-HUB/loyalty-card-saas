-- Perbaiki agregasi MIN(uuid) pada rpc_reconcile_balances (PostgreSQL tidak mendukung MIN(uuid) langsung).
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
    MIN(t.merchant_id::text)::uuid AS merchant_id,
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
