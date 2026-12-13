-- T5.2: Ikatan ketat antara asal entri ledger (transaction_id vs merge_id) dan jenis entri (kind).
ALTER TABLE public.ledger_entries
  DROP CONSTRAINT IF EXISTS ledger_entries_origin_xor_check;

ALTER TABLE public.ledger_entries
  ADD CONSTRAINT ledger_entries_origin_xor_check CHECK (
    (
      transaction_id IS NOT NULL
      AND merge_id IS NULL
      AND kind IN ('earn', 'redeem', 'reverse')
    )
    OR (
      transaction_id IS NULL
      AND merge_id IS NOT NULL
      AND kind IN ('transfer_in', 'transfer_out')
    )
  );
