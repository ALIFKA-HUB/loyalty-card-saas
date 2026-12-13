-- T5.2: Hapus constraint check lama dari T4.2 pada public.ledger_entries yang menolak jenis earn/redeem/reverse.
ALTER TABLE public.ledger_entries
  DROP CONSTRAINT IF EXISTS ledger_entries_check;
