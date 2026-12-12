# SPEC — Kontrak teknis pilot v1

Dokumen ini menetapkan perilaku untuk [PRD](PRD.md) dan [DESIGN](DESIGN.md). Implementasi belum tersedia. Nama kolom dan JSON memakai `snake_case`. Waktu dikirim sebagai ISO 8601 dengan offset, tanggal sebagai `YYYY-MM-DD`, uang berupa integer rupiah, dan saldo dalam satuan utuh.

## 1. Batas layanan

Satu aplikasi Next.js App Router menjalankan Route Handlers di runtime Node.js. Pisahkan modul identitas, merchant, dompet, transaksi, laporan dan admin. Validasi input dengan Zod. Gunakan PostgreSQL sebagai pemutus akhir setiap operasi finansial loyalty. Satu RPC transaksional menangani satu perubahan bisnis, termasuk audit dan hasil idempoten.

| Lapisan | Tanggung jawab |
|---|---|
| Browser | Antarmuka React, pembacaan QR secara lokal, sesi Supabase, langganan perubahan privat. Tidak mengirim nilai saldo hasil perhitungan sendiri. |
| Route Handler | Verifikasi sesi pada server, validasi origin dan payload, otorisasi awal, pembatasan lalu lintas, pemetaan respons, serta pengubahan token menjadi HMAC. |
| PostgreSQL | Otorisasi berdasarkan pengguna, merek dan outlet di dalam operasi, penguncian saldo, validasi status, entri buku besar dan histori. |
| Realtime | Memberi sinyal perubahan saja. Browser membaca hasil definitif melalui API. |
| Storage | Logo merchant dalam bucket privat. Hanya pemilik yang mengunggah. Server memverifikasi file dan memberi tautan baca berumur pendek bagi pengguna berhak. |

### Parameter awal yang dapat disetel

Angka operasional di bawah adalah usulan awal untuk diuji selama pilot. Aturan 30 hari, satu hadiah per struk, serta satu program per merek mengikuti keputusan produk.

| Parameter | Nilai awal |
|---|---|
| Masa berlaku QR transaksi dan kode cadangan | 90 detik sejak dibuat memakai waktu server |
| Klaim kasir setelah scan berhasil | 120 detik sejak diklaim. Kedua kode langsung tidak dapat digunakan kembali. |
| Token QR | 32 byte acak kriptografis dalam base64url, tanpa PII, awalan `lc1.` |
| Kode cadangan | 8 digit acak termasuk nol awal, dikelompokkan 4 + 4, unik di antara sesi terbuka per merek |
| Batas percobaan kode salah | 5 per kasir dan 20 per outlet dalam 5 menit, tahan sampai jendela berakhir |
| Pembuatan sesi | Maksimal 12 per kartu per menit. Satu sesi aktif per kartu. |
| Tanda penggabungan tamu | 10 menit, sekali pakai, terikat browser dan akun tujuan setelah login |
| Penyimpanan hasil idempotensi | Minimal 24 jam. Keunikan struk, scan dan pembatalan tetap berlaku sesudahnya. |
| Pembaruan status | Saat membuka ulang halaman, saat mendapat sinyal, lalu setiap 3 detik selagi menunggu jika Realtime terputus. Saat kanal tersambung tetapi senyap, periksa sekali setiap 10 detik agar sinyal yang hilang tidak membuat layar macet. |
| Batas input | 1–1.000 item, belanja Rp1–100.000.000, biaya hadiah 1–1.000.000 unit, kelipatan Rp1–100.000.000. Nol hanya untuk bagian berbayar yang kosong pada penukaran. |

## 2. Model data

`id` adalah UUID primary key kecuali dinyatakan lain. Semua tabel memiliki `created_at timestamptz`. Tabel yang berubah menyimpan `updated_at` dan `version int` mulai 1 untuk pemeriksaan konflik. `?` berarti nullable. Kolom berakhiran `_id` mengacu ke tabel domain senama atau referensi yang disebut. Pengguna merujuk `auth.users.id`. Hindari penghapusan berantai atas data transaksi.

```mermaid
erDiagram
  MERCHANTS ||--o{ OUTLETS : memiliki
  MERCHANTS ||--o| PROGRAMS : mengatur
  MERCHANTS ||--o{ STAFF : memberi_akses
  OUTLETS ||--o| SUBSCRIPTIONS : ditagih
  PROGRAMS ||--o{ REWARDS : menawarkan
  PROGRAMS ||--o{ MEMBERSHIPS : menerbitkan
  WALLETS ||--o{ MEMBERSHIPS : memuat
  MEMBERSHIPS ||--o{ SCAN_SESSIONS : menampilkan
  SCAN_SESSIONS o|--o| TRANSACTIONS : digunakan
  OUTLETS ||--o{ TRANSACTIONS : mencatat
  REWARDS o|--o{ TRANSACTIONS : ditukar
  TRANSACTIONS o|--o{ LEDGER_ENTRIES : membukukan
  MEMBERSHIPS ||--o{ LEDGER_ENTRIES : memiliki
  TRANSACTIONS ||--o| REVIEW_CASES : ditinjau
```

### Identitas dan merchant

| Tabel | Kolom domain dan batasan |
|---|---|
| `wallets` | `user_id uuid UNIQUE, state active/merged, merged_into_id uuid? → wallets`. Tamu memiliki pengguna Auth anonim sendiri. |
| `merge_intents` | `guest_wallet_id uuid, target_wallet_id uuid?, proof_hash bytea UNIQUE, expires_at timestamptz, state pending/confirmed/cancelled, snapshot jsonb?`. Snapshot sumber dan tujuan mencakup ID, versi dan saldo. |
| `platform_admins` | `user_id uuid UNIQUE, active bool`. Provisioning awal oleh operator tepercaya, tidak ada endpoint promosi diri. |
| `merchants` | `name text, slug text UNIQUE, state draft/active/closing/archived, closing_at timestamptz?, redeem_until timestamptz?, closing_outlet_id uuid?`. |
| `outlets` | `merchant_id uuid, name text, timezone text, state draft/active/stopped/redemption_only`. Zona waktu salah satu dari `Asia/Jakarta`, `Asia/Makassar`, `Asia/Jayapura`. |
| `staff` | `user_id uuid, merchant_id uuid, outlet_id uuid?, role owner/cashier, active bool`. Owner mencakup seluruh merek dengan outlet null. Kasir wajib memiliki outlet. Unik per pengguna, merek, peran dan outlet dengan null dianggap sama. |
| `invitations` | `merchant_id uuid, outlet_id uuid?, role owner/cashier, email_normalized text, token_hash bytea UNIQUE, expires_at timestamptz, accepted_by uuid?, revoked_at timestamptz?`. Undangan 72 jam. |
| `subscriptions` | `outlet_id uuid, monthly_idr bigint, trial_ends_at timestamptz, state trial/paid/stopped, paid_until timestamptz?`. Satu baris berjalan per outlet, tarif tidak negatif. |
| `payments` | `outlet_id uuid, amount_idr bigint, reference text, paid_at timestamptz, covers_until timestamptz, admin_id uuid`. Unik per outlet dan referensi. Tidak menyimpan data kartu pembayaran. |
| `programs` | `merchant_id uuid UNIQUE, mode stamp_receipt/stamp_item/points, step_idr bigint?, terms text, brand jsonb, published_at timestamptz?, locked_at timestamptz?`. Kelipatan wajib positif khusus points. |
| `rewards` | `program_id uuid, name text, kind product/upgrade/discount, cost int, discount_idr bigint?, active bool`. Nilai diskon positif hanya untuk discount. Nonaktifkan tanpa menghapus riwayat. |

`brand` memuat `logo_path` opsional, `card_color` hex enam digit, `foil` bernilai `sweep` atau `fine_lines` dan `stamp_icon` bernilai `cup`, `bean` atau `star`. Server memeriksa kepemilikan logo dan keterbacaan warna. Setiap outlet dan program memiliki unique key tambahan `(merchant_id,id)` untuk foreign key komposit. Terapkan pola sama pada relasi anak yang membawa tenant untuk menolak kombinasi lintas merek.

### Dompet dan transaksi

| Tabel | Kolom domain dan batasan |
|---|---|
| `memberships` | `wallet_id uuid, merchant_id uuid, program_id uuid, balance bigint DEFAULT 0 CHECK ≥ 0, merged_into_id uuid? → memberships`. Unik `(wallet_id,merchant_id)` pada kartu yang belum digabung. |
| `scan_sessions` | `merchant_id uuid, membership_id uuid, purpose earn/redeem, reward_id uuid?, reward_version int?, cost int?, token_hash bytea UNIQUE, code_hash bytea, state, expires_at timestamptz, claimed_by uuid?, outlet_id uuid?, claim_until timestamptz?`. Untuk redeem simpan referensi hadiah, versi dan harga yang disetujui. Nilai `state` mengikuti diagram bagian 5. |
| `transactions` | `merchant_id uuid, outlet_id uuid, membership_id uuid, actor_id uuid, kind sale/claim/reversal, scan_id uuid? UNIQUE → scan_sessions, receipt text?, business_date date, occurred_at timestamptz, paid bool, eligible_items int?, eligible_idr bigint?, earned bigint, spent bigint, reward_id uuid?, snapshot jsonb, reversal_of uuid? UNIQUE → transactions, reason text?`. |
| `ledger_entries` | `membership_id uuid, transaction_id uuid? → transactions, merge_id uuid? → merge_intents, kind earn/redeem/reverse/transfer_in/transfer_out, delta bigint, balance_after bigint, sequence bigint`. Tepat satu referensi asal. Unik per kartu dan urutan. |
| `review_cases` | `transaction_id uuid UNIQUE, opened_by uuid, reason text, state open/resolved, resolution text?, resolved_by uuid?, resolved_at timestamptz?`. |
| `idempotency_keys` | `actor_id uuid, action text, key uuid, request_hash bytea, status int, response jsonb, expires_at timestamptz`. Unik `(actor_id,action,key)`. Jangan simpan token mentah. |
| `audit_events` | `actor_id uuid?, merchant_id uuid?, outlet_id uuid?, action text, entity_type text, entity_id uuid, request_id uuid, detail jsonb`. Hanya tambah. Filter detail melalui daftar field yang diizinkan. |
| `rate_buckets` | `scope_hash bytea, action text, window_start timestamptz, attempts int`. Unik pada tiga kolom pertama. Tingkatkan secara atomik termasuk saat validasi gagal. |

**Indeks dan integritas**

- Unik `(outlet_id,business_date,receipt)` untuk sale dan claim. Struk transaksi yang dibatalkan tetap tercatat. Reversal menunjuk struk asal tanpa memakai nomor baru.
- Unik parsial `membership_id` untuk scan berstatus `open` atau `claimed`. Unik `(merchant_id,code_hash)` ketika `open`. Kedaluwarsakan baris lama dalam transaksi sebelum membuat pengganti.
- Indeks pencarian pada `staff(user_id,active)`, `memberships(wallet_id)`, `transactions(merchant_id,occurred_at)`, `transactions(membership_id,occurred_at)`, `ledger_entries(membership_id,sequence)` dan `scan_sessions(state,expires_at)`.
- Entri saldo memiliki tepat satu asal, transaksi atau penggabungan. Tolak duplikasi `(transaction_id,membership_id,kind)` dan `(merge_id,membership_id,kind)` untuk referensi non-null.
- Hasil akhir setiap operasi memenuhi `balance = SUM(delta)` pada kartu itu. Satu transfer menghasilkan dua entri berlawanan dengan jumlah bersih nol. Riwayat keuangan bersifat append-only.
- `snapshot` transaksi menyimpan aturan, nilai biaya, nama hadiah, zona outlet dan saldo akhir saat itu. Nomor struk di-trim, dikonversi ke huruf kapital, mempertahankan nol awal, panjang 1–64 karakter ASCII dari `A–Z 0–9 . _ / -` tanpa spasi. Nomor seri mesin kasir dimasukkan sebagai awalan apabila nomor lokal bertabrakan.

## 3. Identitas, isolasi dan otorisasi

Gunakan Supabase Auth anonim untuk tamu, Google OAuth dengan PKCE atau OTP email untuk akun tetap. Verifikasi identitas melalui Auth di server. Periksa klaim anonim secara eksplisit karena tamu juga memiliki sesi. Konfirmasi email dan keanggotaan staf aktif diperlukan sebelum menerima akses kedai.

| Aktor | Boleh | Dilarang |
|---|---|---|
| Publik | Baca profil program aktif via slug dan halaman undangan generik | Membaca kartu, daftar pelanggan, struk dan data staf |
| Tamu | Membuat kartu, mengumpulkan dan melihat progres sendiri | Menukar, mengambil kartu browser lain, mengelola merchant |
| Anggota tetap | Hak tamu, menukar dan menyetujui penggabungan dompet sendiri | Melihat dompet orang lain atau memodifikasi saldo langsung |
| Kasir | Klaim QR dan transaksi di outlet aktif yang ditugaskan, baca hasil operasi sendiri | Mengubah konfigurasi, membatalkan atau menelusuri direktori pelanggan |
| Pemilik | Mengatur merek, semua hak kasir di outlet miliknya, laporan, koreksi dan klaim | Membaca identitas akun pelanggan atau mengubah tagihan |
| Admin | Undangan pemilik, tagihan, laporan agregat pilot dan alasan kasus | Penyesuaian saldo bebas atau akses dompet tanpa tujuan operasional |

Aktifkan RLS pada seluruh tabel terekspos. Default tanpa akses. Tempatkan tabel internal di schema privat. Browser tidak mendapat grant tulis langsung. Gunakan RPC terbatas dengan JWT pengguna, `auth.uid()`, pemeriksaan peran aktif dan tenant saat eksekusi. Untuk `SECURITY DEFINER` tetapkan `search_path` kosong, nama tabel lengkap, pemilik berhak minimum dan cabut EXECUTE publik. Jangan percaya `merchant_id` dari browser tanpa memeriksa rantai kartu, outlet dan staf. Jangan memakai user metadata yang dapat diubah untuk hak akses.

Wajib HTTPS di perangkat, cookie bukti penggabungan HttpOnly, Secure di HTTPS, SameSite=Lax, verifikasi Origin untuk mutasi berbasis cookie, redirect OAuth dari allowlist, respons privat `Cache-Control: no-store`. Gunakan sesi SSR per permintaan. Jangan menaruh token scan dalam URL, log, analitik, Realtime atau storage persisten browser. Kamera hanya aktif di layar pemindai. Aktifkan pembatasan Auth dan CAPTCHA produksi untuk pendaftaran anonim. Catat ID permintaan serta kategori error tanpa token, email pelanggan, OTP, atau gambar kamera.

## 4. Kontrak HTTP

Semua path tabel di bawah diawali `/api/v1`. `:id` mewakili UUID kecuali `:slug`. Body JSON menggunakan nama field pada skema. `?` berarti opsional. Balasan sukses `{data,request_id}`, daftar `{data:[...],next_cursor,request_id}`. Paginasi memakai `cursor` opaque dan `limit` default 25, maksimum 100. GET dan PATCH sukses 200, POST pembuatan 201, POST tindakan 200 kecuali ditentukan lain.

Setiap mutasi persisten memerlukan `Idempotency-Key` UUID baru per niat, sama untuk retry body identik. Kunci yang sama dengan body berbeda menghasilkan 409. Simpan hash payload kanonis dan respons bisnis dalam transaksi yang sama, periksa sesi dan hak akses sebelum memutar ulang hasil. Untuk penerbitan rahasia sekali tampil, simpan hanya ID dan metadata. Jika respons pertama hilang, minta sesi pengganti dengan kunci baru dan batalkan sesi terbuka sebelumnya. PATCH memakai `version` saat ini, versi lama menghasilkan 409 `STALE_VERSION`. Tolak field tambahan dan nilai di luar batas.

### Dompet dan pendaftaran

| Metode dan path | Akses dan masukan | Hasil data |
|---|---|---|
| GET `/programs/public/:slug` | Publik, QR cetak menuju halaman `/join/:slug` | `{merchant_name,slug,brand,mode,step_idr,terms,rewards,state}` |
| POST `/wallet/cards` | Tamu/anggota, `{slug}` | `Card`, 200 untuk kartu lama, 201 untuk kartu baru |
| GET `/wallet` | Sesi sendiri | `{is_guest,cards:Card[],archived:Card[]}`. Urutkan waktu aktivitas terakhir menurun. |
| GET `/wallet/cards/:id` | Pemilik kartu | `{card:Card,rewards:Reward[],terms,closing_outlet,redeem_until}` |
| GET `/wallet/cards/:id/history` | Pemilik kartu, cursor | Daftar `{transaction_id,occurred_at,outlet_name,earned,spent,kind,reward_name,reversed}` |
| POST `/wallet/merge-intents` | Tamu sebelum masuk, `{}` | `{id,expires_at}` dan cookie bukti terpisah |
| GET `/wallet/merge-intents/:id` | Akun terverifikasi dan cookie tamu | Pratinjau `{id,version,cards:[{merchant_name,source,target,result}]}` untuk akun tujuan |
| POST `/wallet/merge-intents/:id/confirm` | Akun tujuan, cookie dan `{version}` | `{merged_count,cards:Card[]}` |
| POST `/wallet/merge-intents/:id/cancel` | Pemegang bukti, `{}` | `{state:"cancelled"}`, saldo tetap terpisah |

`Card` berisi `id, merchant_id, merchant_name, brand, mode, balance, state, last_activity_at, next_reward?, redeem_until?`. `Reward` berisi `id,name,kind,cost,discount_idr?,active,version`. `id` pada Card adalah ID keanggotaan. Model publik tidak memuat email, ID Auth, atau token staf.

**Urutan penggabungan.** Sebelum berpindah sesi, server mengikat dompet tamu pada bukti acak sekali pakai. Pertahankan sesi tamu secara terpisah sampai keputusan selesai. Gunakan klien Auth kedua dengan nama cookie berbeda untuk login tujuan. Callback login mengikat intent ke akun tujuan dan menyimpan snapshot sebelum GET pratinjau. Jika dibatalkan atau kedaluwarsa, buang sesi tujuan sementara dan pulihkan tampilan tamu. Pada konfirmasi, kunci dua dompet dan kartu berdasarkan UUID terurut. Jika versi berubah, kembalikan 409 dan buat ulang pratinjau sebelum meminta persetujuan lagi.

Untuk merek baru pindahkan kepemilikan kartu. Untuk merek yang sama pindahkan seluruh saldo melalui dua entri transfer, tandai sumber digabung dan pertahankan riwayat asli. Ikuti kartu akhir untuk laporan dan koreksi. Tolak siklus dan penggabungan dua akun permanen. Blokir saat kartu diklaim kasir, batalkan QR terbuka, matikan akses dompet sumber dan konsumsi bukti dalam satu commit. Aktifkan sesi tujuan dan hapus cookie tamu sesudah commit. Retry milik akun tujuan yang sama membaca hasil tersimpan tanpa transfer kedua. Kehilangan browser sebelum verifikasi dapat menghilangkan akses tamu.

### Scan dan transaksi

| Metode dan path | Akses dan masukan | Hasil data |
|---|---|---|
| POST `/scan-sessions` | Pemilik kartu, `{membership_id,purpose,reward_id?,reward_version?}`. Redeem memerlukan akun tetap dan dua field hadiah. | `{id,qr_payload,backup_code,expires_at,purpose,cost}`, rahasia sekali tampil |
| POST `/scan-sessions/claim` | Kasir/pemilik, `{outlet_id,qr_payload}` atau `{outlet_id,backup_code}` | `{id,purpose,mode,step_idr,reward?,balance,claim_until}` |
| GET `/scan-sessions/:id` | Pemilik kartu atau petugas pengklaim | `{id,state,expires_at,claim_until?,result?:Result}` tanpa token |
| POST `/scan-sessions/:id/cancel` | Pelanggan pemilik atau pengklaim, `{}` | `{state:"cancelled"}` bila belum committed |
| POST `/transactions` | Pengklaim, `{scan_id,receipt,purchase}` | `Result`, 201 |
| GET `/transactions/:id` | Petugas pembuat atau pemilik merek | `Result` beserta snapshot, struk dan penanda pembatalan |
| POST `/transactions/claims` | Pemilik, `{scan_id,receipt,purchase,occurred_at,reason}` dengan scan earn baru dan bukti asli | `Result`, 201, hanya perolehan |
| POST `/transactions/:id/reverse` | Pemilik, `{reason}` | `Result` atau 202 `{case_id,state:"open"}` jika saldo tidak cukup |

`purchase` adalah salah satu bentuk berikut. Bentuk kosong `null` hanya untuk penukaran tanpa bagian berbayar. Kasir mengisi bagian yang memenuhi syarat sesudah hadiah dan diskon. Untuk stamp per struk, konfirmasi eksplisit diperlukan saat transaksi gabungan. Struk penukaran gratis tetap memerlukan nomor referensi unik dari kedai.

| Mode | Bentuk purchase | Perhitungan server |
|---|---|---|
| `stamp_receipt` | `{"eligible_receipt":true}` | 1 |
| `stamp_item` | `{"eligible_items":3}` | 3 |
| `points` | `{"eligible_idr":27000}` | `floor(eligible_idr / step_idr)` |
| Penukaran saja | `null` | 0 |

**Contoh transaksi gabungan.** Kartu memiliki 12 stamp. Pelanggan memilih es kopi seharga 10 stamp, lalu membeli dua item berbayar. Kasir mengirim POST `/api/v1/transactions` dengan kunci idempotensi tersendiri.

```json
{
  "scan_id": "b7159454-4ccd-4cca-8ba6-8a87c5f6285e",
  "receipt": "KMG-0291",
  "purchase": { "eligible_items": 2 }
}
```

```json
{
  "request_id": "30559840-575b-43ce-9710-51af8e1489cc",
  "data": {
    "transaction_id": "6d92b40a-b985-4031-af70-1afc064614e8",
    "kind": "sale",
    "state": "committed",
    "earned": 2,
    "spent": 10,
    "balance_before": 12,
    "balance_after": 4,
    "occurred_at": "2026-12-13T03:12:00Z",
    "outlet_name": "Kemang",
    "reward_name": "Es kopi susu"
  }
}
```

Objek `data` di atas adalah `Result`. `reward_name` nullable. Untuk reversal, `earned` menunjukkan pengembalian biaya hadiah dan `spent` menunjukkan pencabutan perolehan awal. Laporan mengecualikan reversal dan transaksi asal yang dibatalkan.

### Merchant, outlet dan program

| Metode dan path | Masukan | Hasil data |
|---|---|---|
| POST `/merchants/invitations/accept` | Akun tetap dengan email sesuai undangan, `{token}` | `{merchant_id,role,outlet_id?}` |
| GET `/merchants` | Staf aktif | Daftar merek dan outlet sesuai haknya |
| GET `/merchants/:id` | Pemilik | `{name,slug,state,outlets,staff,program_id?,version}` |
| POST `/merchants/:id/outlets` | Pemilik, `{name,timezone}` | Outlet draf, menunggu konfigurasi langganan admin |
| PATCH `/merchants/:id/outlets/:outlet_id` | Pemilik, `{name,version}` | Outlet terbaru. Zona waktu tetap setelah bertransaksi. |
| POST `/merchants/:id/invitations` | Pemilik, `{email,outlet_id}` | Undangan kasir `{id,expires_at,invite_url}` |
| PATCH `/merchants/:id/staff/:staff_id` | Pemilik, `{active,version}` | Status kasir, pencabutan langsung berlaku |
| POST `/merchants/:id/logo` | Pemilik, multipart `file` PNG/WebP maksimum 2 MiB | `{logo_path}` setelah decoding dan encoding ulang, tanpa metadata |
| POST `/programs` | Pemilik, `{merchant_id,mode,step_idr?,terms}` | Draf program |
| GET `/programs/:id` | Pemilik | Program dengan aturan, desain, rewards dan versi |
| PATCH `/programs/:id` | Pemilik, `{version,mode?,step_idr?,terms?,brand?}` | Draf tersimpan atau program terbaru |
| POST `/programs/:id/rewards` | Pemilik, `{name,kind,cost,discount_idr?}` | `Reward` |
| PATCH `/programs/:id/rewards/:reward_id` | Pemilik, `{version,name?,cost?,discount_idr?,active?}` | `Reward`. Larang menonaktifkan hadiah terakhir saat aktif. |
| POST `/programs/:id/publish` | Pemilik, `{version}` | `{state:"active",join_url,published_at}` setelah minimal satu outlet aktif, aturan valid dan satu hadiah aktif |
| GET `/merchants/:id/transactions` | Pemilik, `outlet_id?,receipt?,from?,to?,cursor?` | Daftar struk, waktu, kasir, perubahan saldo, pembatalan |
| GET `/merchants/:id/reports` | Pemilik, `month=YYYY-MM,outlet_id?` | `{new_members,paid_sales,redemptions,eligible,returned,pending,return_rate,ready_at,as_of}` |

### Admin platform

| Metode dan path | Masukan | Hasil data |
|---|---|---|
| POST `/admin/merchants` | `{name,slug,owner_email}` | `{merchant_id,invitation_id,invite_url,expires_at}` |
| GET `/admin/merchants` | `state?,cursor?` | Merek, outlet, status, tarif dan jatuh tempo |
| POST `/admin/invitations/:id/reissue` | `{}` | URL undangan baru. Cabut token lama. |
| POST `/admin/outlets/:id/subscription` | `{monthly_idr,trial_ends_at}` | Langganan trial dan outlet aktif |
| POST `/admin/outlets/:id/payments` | `{amount_idr,reference,paid_at,covers_until}` | ID pembayaran dan perpanjangan periode |
| POST `/admin/outlets/:id/stop` | `{reason,closing_outlet_id?}` | `{outlet_state,merchant_state,redeem_until?}` |
| GET `/admin/cases` | `state?,cursor?` | Daftar kasus dengan referensi struk, alasan dan status |
| POST `/admin/cases/:id/resolve` | `{resolution,version}` | Kasus selesai beserta catatan kesepakatan dengan pemilik. Tidak mengubah saldo. |
| GET `/admin/pilot` | `cohort=1`, angka mulai 1 | `{cohort,size,matured,returned,return_rate,ready_at,as_of}` tanpa PII |

Undangan disalin oleh operator dan disampaikan kepada penerima melalui saluran yang disepakati. Gunakan fragment URL pada `/invite#token=…` untuk token undangan, hapus dari address bar setelah dibaca dan kirim lewat body. Tarif jatuh tempo memunculkan tugas admin. Hanya tindakan stop eksplisit yang menutup outlet selama pilot.

### Login, status dan kontrak lintas layar

Gunakan metode SDK Supabase untuk login anonim, OAuth Google, pengiriman dan verifikasi OTP email, serta logout. Callback `/auth/callback` memverifikasi alur PKCE dan tujuan kembali dari daftar rute lokal yang diizinkan. Tidak ada endpoint password aplikasi. Pada halaman `/invite`, pengguna yang belum masuk perlu login dan membuka kembali tautan asli untuk menuntaskan penerimaan. Hapus token dari address bar segera setelah membacanya.

Untuk daftar struk, terapkan filter `from` inklusif dan `to` eksklusif berdasarkan tanggal operasional. Pasangkan ID transaksi dengan waktu pencatatan sebagai cursor stabil. Nilai `return_rate` dan `ready_at` nullable. Jika 100 anggota pilot belum terkumpul, tanggal kesiapan belum dapat dipastikan.

### Kesalahan yang dapat ditindaklanjuti

Bentuk respons `{"error":{"code":"RECEIPT_DUPLICATE","message":"Struk sudah tercatat.","retryable":false},"request_id":"…"}`. `fields` opsional untuk kesalahan per kolom. Jangan membocorkan informasi merchant asing.

| HTTP | Kode | Respons antarmuka |
|---|---|---|
| 400 / 422 | `INVALID_INPUT`, `INVALID_PURCHASE` | Tunjukkan kolom yang perlu diperbaiki. Pertahankan isian lain. |
| 401 / 403 | `AUTH_REQUIRED`, `VERIFICATION_REQUIRED`, `FORBIDDEN` | Minta login atau kembali ke outlet yang diizinkan. |
| 404 | `NOT_FOUND`, `SCAN_INVALID` | Tampilkan pesan netral untuk token asing dan resource tak berhak. |
| 409 | `SCAN_USED`, `SCAN_BUSY`, `STALE_VERSION`, `REWARD_CHANGED` | Baca status, perbarui pratinjau atau minta QR baru. |
| 409 | `RECEIPT_DUPLICATE`, `ALREADY_REVERSED`, `IDEMPOTENCY_CONFLICT` | Cek riwayat dan hentikan pengiriman berulang. |
| 409 | `INSUFFICIENT_BALANCE`, `PROGRAM_LOCKED`, `OUTLET_INACTIVE`, `REDEMPTION_ONLY` | Tampilkan alasan bisnis dan tindakan yang masih tersedia. |
| 410 | `SCAN_EXPIRED`, `INVITE_EXPIRED`, `MERGE_EXPIRED`, `PROGRAM_ARCHIVED` | Buat ulang bukti yang diperlukan atau tampilkan arsip. |
| 429 | `RATE_LIMITED` | Hormati header `Retry-After`. |
| 503 / timeout | `STATUS_UNKNOWN` | Periksa status lebih dahulu. Ulangi payload dan kunci yang sama jika perlu. |

## 5. Siklus transaksi dan kondisi balapan

```mermaid
stateDiagram-v2
  [*] --> open : terbit
  open --> claimed : satu petugas mengklaim
  open --> cancelled : dibatalkan atau diganti
  open --> expired : 90 detik
  claimed --> committed : commit sukses
  claimed --> expired : 120 detik tanpa commit
  claimed --> cancelled : dibatalkan sebelum commit
  committed --> [*]
  cancelled --> [*]
  expired --> [*]
```

1. **Penerbitan.** Verifikasi kepemilikan, status merek, jenis aksi dan biaya hadiah. Kunci kartu. Jangan menerbitkan sesi kedua ketika kasir sudah mengklaim. QR baru membatalkan sesi open sebelumnya. Simpan HMAC-SHA-256 berlabel terpisah untuk token dan kode dengan rahasia server, sertakan ID merek dalam hash kode. Ulangi pembuatan jika kode bertabrakan. QR biasa hanya mengizinkan perolehan.
2. **Klaim.** Server mencari hash dari input dan memvalidasi outlet, izin kasir, tenant, batas waktu dan status. Transisi bersyarat `open → claimed` harus memengaruhi tepat satu baris. Kunci klaim terikat pada petugas dan outlet itu. Satu kode yang berhasil otomatis menonaktifkan representasi lain. Tidak ada saldo yang berubah. Tampilkan nama hadiah, biaya dan saldo relevan kepada kasir.
3. **Konfirmasi.** Ambil kunci idempotensi, kunci baris merek/aturan dan hak dengan shared lock, lalu kartu, scan dan hadiah secara konsisten. Operasi yang menyentuh beberapa kartu menguncinya dalam urutan UUID. Validasi ulang semua hak, status, waktu, harga, versi hadiah dan saldo sebelum penulisan. Biaya penukaran tidak boleh melebihi saldo awal. Perolehan baru tidak boleh menutupi kekurangan.
4. **Commit tunggal.** Hitung tanggal bisnis dari waktu outlet dan normalisasi struk. Catat transaksi, debit hadiah lebih dahulu, kemudian kredit perolehan. Lewati entri delta nol. Simpan saldo akhir, kunci aturan pertama, ubah sesi menjadi committed, catat audit dan hasil idempoten. Kegagalan di satu langkah membatalkan seluruh perubahan. Tolak ulang struk sama walau memakai kartu lain. Koreksi input menggunakan kunci baru hanya setelah kegagalan definitif.
5. **Pemberitahuan.** Kirim sinyal privat ke `scan:<id>` sesudah commit. Atur RLS Realtime agar hanya pemilik kartu dan pengklaim dapat menerima. Browser tidak boleh mengirim sinyal bisnis. GET status menjadi acuan. Putar animasi satu kali per ID transaksi pada layar aktif. Bila halaman dimuat ulang, tampilkan hasil tanpa mengirim transaksi baru.
6. **Pemulihan.** Pada timeout, simpan ID scan dan kunci retry di sessionStorage tanpa token atau isi struk. Cek GET status. Jika committed, kembalikan hasil yang sama. Jika claimed, gunakan request asli yang masih ada di memori atau minta kasir memasukkan kembali data identik setelah memeriksa status. Jika sudah kedaluwarsa tanpa commit, minta QR baru. Saat cancel dan commit bersamaan, perubahan pertama yang berhasil menjadi keputusan akhir.
7. **Perubahan di tengah alur.** Harga berubah, hadiah nonaktif atau outlet ditutup memblokir commit. Tampilkan alasan. Pelanggan harus menyetujui harga baru dengan membuat sesi baru. Saat tepat mencapai batas waktu, anggap sudah kedaluwarsa. Gunakan waktu database untuk pemeriksaan ini, tanpa ketergantungan pada job pembersihan.

### Koreksi, klaim dan penutupan

- Klaim susulan memakai bukti struk asli dan QR earn baru. Hanya pemilik dapat mengirimnya. Waktu pembelian harus sejak aktivasi program hingga sekarang, pada outlet dan merek yang masih aktif. Gunakan tanggal struk saat memeriksa duplikasi. Jangan mengizinkan klaim penukaran retroaktif.
- Reversal utuh satu kali. Kunci transaksi dan kartu akhir. Batalkan efek bersih dengan `saldo sekarang + spent asal − earned asal`. Simpan transaksi kompensasi dan satu entri reverse jika delta tidak nol. Saldo negatif memicu kasus terbuka tanpa pembatalan. Kasus berulang mengembalikan ID yang sama. Admin mencatat keputusan setelah koordinasi. Pemilik dapat mencoba lagi jika saldo mencukupi. Keputusan mempertahankan transaksi tidak menghapus audit.
- Stop outlet terakhir membutuhkan lokasi penukaran yang disepakati dalam merek yang sama. Set `closing_at` dan tampilkan pengumuman dalam dompet pada saat commit. Tetapkan `redeem_until = closing_at + 720 jam`. Selama closing, izinkan hanya redeem dengan `purchase: null` di lokasi pelaksana. Bekukan katalog, blokir penerbitan kartu, earn serta klaim susulan. Tolak transaksi baru saat batas tercapai, sekalipun status arsip belum diperbarui oleh job. Riwayat dan dukungan kasus tetap tersedia.

## 6. Laporan, operasi dan verifikasi

- Gunakan transaksi sale dan claim berbayar yang tidak memiliki reversal, termasuk earned 0. Kelompokkan berdasarkan kartu akhir setelah merge dan merek. Jika waktu dua struk persis sama, pilih ID transaksi terkecil sebagai pembelian pertama. Tentukan tanggal awal dalam zona outlet pembelian pertama, lalu konversi seluruh kunjungan pasangan itu ke zona yang sama. Hari 1–30 inklusif dihitung, hari 0 dan 31 dikecualikan.
- Terapkan pemilihan kelompok dan aturan 100 anggota sesuai [PRD bagian 2](PRD.md). Pada laporan pemilik, bulan mengikuti tanggal lokal pembelian pertama. Hitung return_rate sebagai persentase satu desimal setelah kelompok lengkap. Kembalikan null ketika belum matang atau kosong. Pisahkan transaksi dan penukaran operasional per tanggal outlet dari indikator kelompok.
- Catat latensi, proporsi scan selesai, kegagalan menurut kode, konflik struk dan penggunaan fallback tanpa isi rahasia. Gunakan log terstruktur dengan `request_id` untuk investigasi. Rekonsiliasi harian jumlah delta dengan saldo, satu transaksi per scan dan pasangan transfer bersih nol. Selisih apa pun memerlukan peninjauan sebelum membuka kembali transaksi terdampak.
- Pisahkan lingkungan lokal, staging dan produksi. Migrasi maju diuji dari database kosong dan salinan data uji. Verifikasi cadangan serta pemulihan staging sebelum pilot. Jika rilis gagal, hentikan penulisan transaksi terdampak, kembali ke aplikasi kompatibel, rekonsiliasi dan koreksi melalui entri kompensasi. Jangan membuang transaksi yang sudah committed.
- Sebelum data pelanggan nyata masuk, operator menentukan jadwal retensi, kanal bantuan, teks pemberitahuan privasi dan pemilik akses produksi. Batasi log, hapus bukti penggabungan dan hash yang tidak berlaku secara berkala. Jangan menghapus saldo tamu hanya karena token login kedaluwarsa.

## Rujukan

- [OWASP Transaction Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html) dan [Business Logic Security](https://cheatsheetseries.owasp.org/cheatsheets/Business_Logic_Security_Cheat_Sheet.html) untuk otorisasi, replay dan pengujian transaksi bersamaan.
- [Supabase Auth anonim](https://supabase.com/docs/guides/auth/auth-anonymous) dan [Auth server-side](https://supabase.com/docs/guides/auth/server-side/creating-a-client) untuk sesi dan perpindahan akun.
- [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) dan [Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization) untuk isolasi akses dan kanal privat.
