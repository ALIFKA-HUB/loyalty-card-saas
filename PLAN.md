# Loyalty Card SaaS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Menjalankan pilot web loyalty multi-merchant di Indonesia dengan satu dompet, transaksi QR yang dapat diaudit dan pengukuran pembelian ulang 30 hari.

**Architecture:** Satu aplikasi Next.js dengan modul domain, Route Handlers dan RPC transaksional PostgreSQL. Supabase menangani identitas, RLS, penyimpanan logo dan sinyal privat. Browser pelanggan merender kartu 3D setelah server mengonfirmasi transaksi.

**Tech Stack:** Node.js 24 LTS, pnpm 11, Next.js 16, React 19, TypeScript strict, Tailwind CSS 4, Radix, Motion, Three.js, React Three Fiber 9, Drei, Supabase, Vitest, pgTAP, Playwright dan Vercel.

**Spec:** [SPEC.md](SPEC.md) mengatur kontrak. Baca [PRD.md](PRD.md), [DESIGN.md](DESIGN.md), [AGENTS.md](AGENTS.md) dan [README.md](README.md) sebelum mengerjakan fase pertama.

---

## Global Constraints

- Satu program per merek, satu keanggotaan aktif per dompet per merek dan satu hadiah per struk. Aturan perolehan terkunci setelah transaksi pertama.
- Semua transaksi saldo online dan atomik. Saldo tidak negatif. Biaya penukaran harus tertutup sebelum perolehan baru. Perubahan saldo hanya melalui buku besar.
- Sesi QR terbuka 90 detik, klaim 120 detik, kode cadangan 8 digit. Kunci idempotensi per niat. Nomor struk unik per outlet per hari operasional.
- Tamu boleh mengumpulkan. Penukaran memerlukan akun tetap. Semua hak staf dibatasi oleh tenant dan outlet.
- Antarmuka bahasa Indonesia, integer rupiah, waktu penyimpanan UTC. Layar kecil mulai 320 px. QR solid, hasil statis saat reduced motion, tanpa ketergantungan WebGL untuk transaksi.
- **Alur Git, Atomic Commit & Pull Request:** Dilarang commit langsung ke `main`. Setiap task dikerjakan pada branch khusus (`<type>/<task-slug>`), dipecah menjadi beberapa *atomic commit* ber-komentar detail (memisahkan `test:`, `feat:`/`chore:`/`build:`, `refactor:`/`style:`, dan `docs:` saat mencentang `PLAN.md`), lalu dikirim melalui Pull Request (`gh pr create`) dan digabungkan ke `main` menggunakan `gh pr merge --merge --delete-branch`.

---

## Review Focus

1. **Jawaban hilang sesudah commit.** Retry harus membaca ulang satu hasil tanpa kredit kedua. `T5.2` dan `T9.1`.
2. **Dua kasir atau dua representasi kode.** Hanya satu klaim berhasil, termasuk saat QR dan kode cadangan digunakan bersamaan. `T5.1`.
3. **Versi dompet berubah selama login.** Penggabungan tidak boleh menghilangkan progres atau memindahkan saldo ke akun yang salah. `T4.2`.
4. **Biaya berubah atau kartu tidak cukup di tengah penukaran.** Tolak seluruh operasi dan minta persetujuan baru. `T6.2`.
5. **Pembatalan dan tanggal lokal memengaruhi metrik.** Saldo yang kurang masuk kasus. Hitung ulang kelompok dengan waktu pembelian aktual. `T8.1` dan `T8.2`.

---

## Peta Implementasi

Mulai dari repo kosong dengan enam dokumen ini. Struktur lengkap ada di [AGENTS.md](AGENTS.md). Tiap task membuat berkas yang belum tersedia dan memperbarui berkas yang sudah ada. Nama tipe TypeScript dalam kontrak internal merujuk bentuk data [SPEC.md](SPEC.md). Gunakan `UUID` untuk string UUID tervalidasi, `Actor` untuk sesi server terverifikasi, `Instant` untuk ISO 8601, dan `Result` untuk hasil transaksi.

| Area | Pemilik dan keluaran |
| :--- | :--- |
| `src/app` dan `src/shared` | Shell responsif, komponen umum, klien Supabase dan adaptor API. Buat satu `route.ts` untuk setiap path `SPEC.md` sesuai task pemilik. Beberapa metode di path yang sama berbagi berkas. |
| `src/features` | Domain `identity`, `merchants`, `wallet`, `checkout`, `card3d`, `reports` dan `operations`. Setiap modul memiliki validator dan fungsi sesuai task. |
| `supabase/migrations` | Migrasi maju. Nama file di bawah memakai urutan timestamp contoh yang tetap meningkat. |
| `supabase/tests` dan `tests` | pgTAP untuk kebijakan dan RPC, Vitest untuk domain dan API, Playwright untuk layar, kamera serta dua sesi. |

**Urutan dependensi.** `T1` membuka semua pekerjaan. `T2` menyediakan sesi dan data. `T3` menghasilkan program aktif untuk `T4`. Dompet `T4` memasok `T5`. Fase 6 memperluas transaksi, fase 7 mengganti tampilan hasil ringan. Fase 8 memakai riwayat transaksi untuk operasi. Fase 9 menyatukan rilis. Gunakan fixture lokal untuk data yang baru bisa dikelola melalui UI pada fase berikutnya.

**Kepemilikan endpoint.** Setiap path di `SPEC.md` bagian 4 memiliki adaptor HTTP, validasi masukan, penolakan akses dan tes sukses pada task domain berikut. Gunakan tabel ini untuk memeriksa kelengkapan implementasi.

| Kelompok endpoint | Task |
| :--- | :--- |
| `/wallet`, kartu dan penggabungan | `T4.1` untuk daftar dan detail, `T4.2` untuk merge, `T5.2` untuk history |
| `/programs` dan logo merchant | `T3.2` |
| `/merchants`, penerimaan undangan, staf dan outlet | `T3.1`, kemudian `T8.1` untuk transaksi serta `T8.2` untuk reports |
| `/scan-sessions` | `T5.1`, perluasan redeem pada `T6.1` |
| `/transactions` dan rincian | `T5.2`, perluasan gabungan `T6.2`, claims dan reverse pada `T8.1` |
| `/admin` | `T3.1` untuk merchant, undangan, langganan dan pembayaran, `T8.1` untuk kasus, `T8.2` untuk pilot dan `T8.3` untuk stop |

**Aturan verifikasi.** Pada langkah merah, catat kegagalan perilaku yang disebut. Tes gagal karena salah konfigurasi belum membuktikan kasus. Sesudah perubahan SQL, jalankan migrasi pada instance uji sekali pakai dan `pnpm db:types`. Pada langkah hijau, tes sasaran, `pnpm lint` dan `pnpm typecheck` harus keluar dengan kode `0`. Jangan menandai selesai jika perangkat, kredensial atau layanan belum tersedia.

---

## Fase 1. Fondasi web dan sistem desain

### T1.1. Scaffold dan perkakas
- **Berkas:** `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `eslint.config.mjs`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `.env.example`, `.gitignore`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/shared/server/env.ts`, `tests/fixtures/server.ts`.
- **Tes:** `src/shared/server/env.test.ts`.
- **Masukan:** Variabel `README.md` dan skrip `AGENTS.md`.
- **Keluaran:** `readEnv(source: NodeJS.ProcessEnv): ServerEnv`.
- [x] Buat branch `chore/t1-1-scaffold-tooling` dari `main` (selesai via PR #1).
- [x] Tulis tes `missingSecret`, `validLocalEnv` dan `publicBundle`. Tolak konfigurasi tanpa `SCAN_HMAC_SECRET` saat runtime. Hanya variabel berawalan `NEXT_PUBLIC_` dalam `README.md` boleh dipakai klien.
- [x] Jalankan `pnpm test src/shared/server/env.test.ts` untuk membuktikan kegagalan awal. Setelah bootstrap minimal pnpm dan Vitest, uji gagal karena `readEnv` belum memvalidasi rahasia. Simpan atomic commit `chore(init): bootstrap project dependencies and test runners` serta `test(env): add runtime secret and public bundle validation tests` dengan komentar penjelasan.
- [x] Buat proyek di root tanpa menimpa dokumentasi. Kunci dependensi, pasang script `AGENTS.md`, pisahkan Vitest unit dan integration. Tes integrasi dan Playwright memulai server lokal sendiri di port uji terpisah. Validasi rahasia saat runtime, bukan pada impor modul build.
- [x] Ulangi tes sasaran bersama `pnpm build`. Pastikan build sukses, hasil clone bersih dapat diinstal dengan frozen lockfile.
- [x] Periksa diff, simpan atomic commit `feat(env): implement runtime environment validation and app shell` dan `docs(plan): mark T1.1 scaffold and tooling complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T1.2. Token dan komponen dasar
- **Berkas:** `src/app/globals.css`, `src/app/layout.tsx`, `src/shared/ui/action.tsx`, `src/shared/ui/field.tsx`, `src/shared/ui/async-region.tsx`.
- **Tes:** `src/shared/ui/action.test.tsx`.
- **Masukan:** `DESIGN.md` bagian 1–2.
- **Keluaran:** `Action(props: ActionProps): ReactElement`, `AsyncRegion(props: RegionProps): ReactElement`.
- [x] Buat branch `feat/t1-2-saffron-primitives` dari `main` (selesai via PR #2).
- [x] Tulis tes `pendingBlocksRepeat` membatasi klik saat menyimpan. `labelledField` menghubungkan error dan input. `regionStates` mencakup `loading`, `empty`, `error`, `full`.
- [x] Jalankan `pnpm test src/shared/ui/action.test.tsx` untuk membuktikan kegagalan awal. Tombol belum mencegah klik kedua atau belum menampilkan status. Simpan atomic commit `test(ui): add accessibility and state tests for base primitives` dengan komentar detail.
- [x] Pasang Manrope, Phosphor, token Saffron, tema staf, outline fokus, safe area, reduced motion serta kontrol Radix. Tetapkan bahasa halaman `id`.
- [x] Ulangi tes sasaran bersama `pnpm build`. Pastikan tidak ada impor renderer 3D pada shell, ukuran target sentuh memenuhi `DESIGN.md`.
- [x] Periksa diff, simpan atomic commit `style(theme): configure Saffron design tokens and typography`, `feat(ui): add accessible Action, Field, and AsyncRegion primitives`, serta `docs(plan): mark T1.2 design primitives complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Fase 2. Identitas dan batas data

### T2.1. Skema awal dan isolasi tenant
- **Berkas:** `supabase/config.toml`, `supabase/migrations/20261213000100_tenants.sql`, `supabase/seed.sql`, `src/shared/supabase/database.types.ts`, `tests/fixtures/identities.ts`.
- **Tes:** `supabase/tests/tenants.test.sql`.
- **Masukan:** `SPEC.md` bagian 2–3 dan konfigurasi lokal `README.md`.
- **Keluaran:** `can_operate(p_outlet_id uuid) → boolean`, `is_owner(p_merchant_id uuid) → boolean`.
- [x] Buat branch `feat/t2-1-tenant-isolation` dari `main` (selesai via PR #3).
- [x] Tulis tes `ownerAReadsA`, `cashierCannotReadSibling`, `guestDenied`, `crossTenantForeignKey`, `revokedStaffDenied`. Dua merek dan dua outlet saudara harus benar-benar terpisah.
- [x] Jalankan `pnpm test:db` untuk membuktikan kegagalan awal. Akses lintas outlet belum dibatasi atau fungsi kebijakan belum ada. Simpan atomic commit `test(db): add pgTAP tenant and outlet isolation assertions` dengan komentar detail.
- [x] Buat `wallets`, `platform_admins`, `merchants`, `outlets`, `staff`, `invitations`, `payments`, `subscriptions` dan `audit_events`. Pasang FK `closing_outlet_id` setelah kedua tabel ada. Aktifkan RLS default deny dan role grants minimum. Seed Kopi Sela di Kemang dan Cipete serta Teh Rona dengan identitas uji `example.test` di lingkungan lokal saja.
- [x] Ulangi tes sasaran bersama `pnpm db:types`. Pastikan pgTAP lolos pada database kosong setelah migrasi. Tidak ada grant tulis langsung ke tabel bisnis.
- [x] Periksa diff, simpan atomic commit `feat(db): create tenant schema with strict default-deny RLS`, `chore(db): add local merchant fixtures and generate database types`, serta `docs(plan): mark T2.1 tenant isolation complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T2.2. Auth terverifikasi dan adaptor HTTP
- **Berkas:** `src/shared/supabase/server.ts`, `src/shared/supabase/browser.ts`, `src/shared/server/http.ts`, `src/features/identity/session.ts`, `src/app/auth/callback/route.ts`, `src/app/(customer)/account/page.tsx`, `supabase/templates/otp.html`.
- **Tes:** `tests/integration/session.test.ts`.
- **Masukan:** Supabase Auth, cookie SSR, origin terkonfigurasi.
- **Keluaran:** `requireActor(request: Request): Promise<Actor>`, `requireVerified(actor: Actor): void`.
- [x] Buat branch `feat/t2-2-verified-auth-http` dari `main` (selesai via PR #4).
- [x] Tulis tes `anonymousIsGuest`, `emailOtpVerified`, `rejectForeignOrigin`, `invalidSession401` dan `noStore`. Role dalam body tidak boleh mengubah aktor.
- [x] Jalankan `pnpm test:integration tests/integration/session.test.ts` untuk membuktikan kegagalan awal. Sesi tamu belum dibedakan dari akun tetap. Simpan atomic commit `test(auth): add session verification and origin boundary tests` dengan komentar detail.
- [x] Sediakan login anonim, Google PKCE dan OTP email. Verifikasi sesi per permintaan, redirect allowlist, header `no-store` dan error standar. Gunakan kotak surat lokal untuk OTP.
- [x] Ulangi tes sasaran bersama `pnpm test:db`. Pastikan akses kedaluwarsa menghasilkan `401`. Uji Google di staging dengan callback terdaftar sebelum pilot.
- [x] Periksa diff, simpan atomic commit `feat(http): add SSR Supabase clients and strict HTTP boundary guards`, `feat(auth): implement guest, Google PKCE, and OTP authentication flows`, serta `docs(plan): mark T2.2 verified auth complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Fase 3. Aktivasi merek

### T3.1. Undangan, outlet dan langganan manual
- **Berkas:** `supabase/migrations/20261213000200_onboarding.sql`, `src/features/merchants/staff.ts`, `src/features/operations/billing.ts`, `src/app/admin/merchants/page.tsx`, `src/app/admin/billing/page.tsx`, `src/app/(staff)/owner/outlets/page.tsx`.
- **Tes:** `tests/integration/onboarding.test.ts`.
- **Masukan:** `Actor` dan kebijakan `T2`, endpoint `admin/merchants`, `invitations`, `staff`, `outlets`, `subscription` dan `payments`.
- **Keluaran:** `acceptInvite(actor: Actor, token: string): Promise<Staff>`, `recordPayment(actor: Actor, input: PaymentInput): Promise<Payment>`.
- [x] Buat branch `feat/t3-1-merchant-onboarding-billing` dari `main` (selesai via PR #5).
- [x] Tulis tes `inviteOnce`, `wrongEmailDenied`, `expiredInvitation`, `paymentReferenceUnique`, `ownerCannotBill`, `cashierRevoked`. Tautan baru menonaktifkan tautan lama.
- [x] Jalankan `pnpm test:integration tests/integration/onboarding.test.ts` untuk membuktikan kegagalan awal. Token belum terikat email atau bisa dipakai dua kali. Simpan atomic commit `test(onboarding): add staff invite and manual billing integration tests` dengan komentar detail.
- [x] Buat halaman `src/app/(staff)/invite/page.tsx`, endpoint administrasi awal dan `M1`/`M9`. Gunakan hash undangan, catatan pembayaran manual dan pemeriksaan staf aktif di setiap operasi. Buat tabel `idempotency_keys` dan helper pemakaian ulang.
- [x] Ulangi tes sasaran bersama `pnpm test:db`. Pastikan dua permintaan pembayaran dengan referensi sama hanya menghasilkan satu pembayaran.
- [x] Periksa diff, simpan atomic commit `feat(db): add onboarding migration and idempotency_keys store`, `feat(merchants): implement hashed staff invitations and outlet management`, `feat(billing): add manual subscription payment recording and admin screens`, serta `docs(plan): mark T3.1 onboarding and billing complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T3.2. Draf, katalog dan publikasi
- **Berkas:** `supabase/migrations/20261213000300_programs.sql`, `src/features/merchants/program.ts`, `src/features/merchants/brand.ts`, `src/app/(staff)/owner/setup/[step]/page.tsx`, `src/app/(staff)/owner/setup/review/page.tsx`, `src/app/(staff)/owner/program/page.tsx`.
- **Tes:** `src/features/merchants/program.test.ts`, `tests/integration/program.test.ts`.
- **Masukan:** Outlet aktif `T3.1`, kontrak `/programs` dan `/merchants/:id/logo`.
- **Keluaran:** `previewEarn(rule: Rule, purchase: Purchase): number`, `publishProgram(actor: Actor, id: UUID, version: number): Promise<Program>`.
- [x] Buat branch `feat/t3-2-program-catalog-publish` dari `main` (selesai via PR #6).
- [x] Tulis tes `receiptThreeIsOne`, `itemsThreeIsThree`, `points27000IsFive`, `zeroStepRejected`, `noRewardBlocksPublish`, `staleVersion`, `crossMerchantLogoDenied`.
- [x] Jalankan `pnpm test src/features/merchants/program.test.ts` untuk membuktikan kegagalan awal. Simulasi kelipatan salah atau publikasi tanpa hadiah diterima. Simpan atomic commit `test(program): add earning rule simulation and publish guard tests` dengan komentar detail.
- [x] Implementasikan `program`, `rewards` dan bucket privat logo, draf empat langkah serta review, simulasi dan aktivasi. Terbitkan QR cetak ke `/join/:slug`. Sediakan endpoint konfigurasi dan profil publik terbatas.
- [x] Ulangi tes sasaran bersama `pnpm test:integration tests/integration/program.test.ts`. Pastikan refresh mempertahankan draf. Program valid dapat diambil sebagai profil publik tanpa data staf.
- [x] Periksa diff, simpan atomic commit `feat(db): add programs, rewards, and private brand logo storage schema`, `feat(program): implement 4-step draft wizard, earn simulator, and publish flow`, `feat(brand): add tenant-isolated logo upload and public join QR generator`, serta `docs(plan): mark T3.2 program publish complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Fase 4. Dompet dan perpindahan akun

### T4.1. Kartu tamu dan pencarian
- **Berkas:** `supabase/migrations/20261213000400_wallet.sql`, `src/features/wallet/cards.ts`, `src/app/(customer)/join/[slug]/page.tsx`, `src/app/(customer)/wallet/page.tsx`, `src/app/(customer)/wallet/[id]/qr/page.tsx`.
- **Tes:** `tests/e2e/wallet.spec.ts`.
- **Masukan:** Program publik dan sesi `T2–3`, endpoint `/wallet` dan `/wallet/cards`.
- **Keluaran:** `joinCard(actor: Actor, slug: string): Promise<Card>`, `listCards(actor: Actor): Promise<Card[]>`.
- [x] Buat branch `feat/t4-1-guest-cards-wallet-search` dari `main`.
- [x] Tulis tes `joinTwiceOneCard`, `findEighthBrand`, `guestWarning` dan `noOtherWallet`. Sentuh tepi Teh Rona membuka rute QR yang tepat.
- [x] Jalankan `pnpm test:e2e tests/e2e/wallet.spec.ts` untuk membuktikan kegagalan awal. Pendaftaran ganda membuat dua kartu atau pencarian membuka merek lain. Simpan atomic commit `test(wallet): add e2e tests for guest card issuance and wallet search` dengan komentar detail.
- [x] Buat tabel `memberships`, `C1–C2`, tampilan akun dan kerangka `C3`. Terapkan unique key, pencarian, urutan aktivitas dan navigasi keyboard. Jangan menghasilkan QR tiruan sebelum `T5`.
- [x] Ulangi tes sasaran bersama `pnpm test:db`. Pastikan pelanggan memperoleh satu kartu per merek dan tamu berbeda tidak dapat membaca kartu tersebut.
- [x] Periksa diff, simpan atomic commit `feat(db): create memberships schema with unique brand constraint`, `feat(wallet): implement card joining, search filtering, and C1-C3 screens`, serta `docs(plan): mark T4.1 guest cards and search complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T4.2. Penggabungan yang disetujui
- **Berkas:** `supabase/migrations/20261213000500_merge.sql`, `src/features/identity/merge.ts`, `src/app/(customer)/account/merge/page.tsx`, `src/app/auth/callback/route.ts`.
- **Tes:** `tests/integration/merge.test.ts`.
- **Masukan:** Dua sesi `T2`, kartu `T4.1`, endpoint `/wallet/merge-intents`.
- **Keluaran:** `previewMerge(actor: Actor, intent: UUID): Promise<MergePreview>`, `confirmMerge(actor: Actor, intent: UUID, version: number): Promise<Card[]>`.
- [x] Buat branch `feat/t4-2-consented-wallet-merge` dari `main`.
- [x] Tulis tes `guestTwoPlusEightIsTen`, `retryStillTen`, `staleSnapshot`, `forgedProof`, `cancelRestoresGuest` dan `moveDistinctBrand`. Jumlah bersih kedua entri transfer harus nol.
- [x] Jalankan `pnpm test:integration tests/integration/merge.test.ts` untuk membuktikan kegagalan awal. Saldo gabungan tidak sesuai atau konfirmasi ulang menghasilkan transfer kedua. Simpan atomic commit `test(merge): add integration tests for consented balance merge and ledger zero-sum` dengan komentar detail.
- [x] Buat `merge_intents` dan `ledger_entries` khusus transfer. Pada migrasi ini wajibkan `merge_id` dan batasi jenis ke `transfer_in` serta `transfer_out`. Siapkan saldo awal lewat fixture terisolasi. Gunakan cookie terpisah, snapshot versi dan lock terurut. Tampilkan `C7–C8`. Pertahankan sesi tamu saat batal.
- [x] Ulangi tes sasaran bersama `pnpm test:db`. Pastikan login tujuan yang berbeda tidak bisa memakai bukti yang sudah terikat. Kartu akhir 10, asal 0 dan akses asal ditutup.
- [x] Periksa diff, simpan atomic commit `feat(db): create merge_intents and zero-sum transfer ledger_entries`, `feat(merge): implement ordered lock wallet merge preview and confirmation UI`, serta `docs(plan): mark T4.2 consented merge complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Fase 5. QR dan transaksi kasir

### T5.1. Sesi sekali pakai dan kamera
- **Berkas:** `supabase/migrations/20261213000600_scan.sql`, `src/features/checkout/scan.ts`, `src/shared/server/secrets.ts`, `src/app/(customer)/wallet/[id]/qr/page.tsx`, `src/app/(staff)/cashier/page.tsx`.
- **Tes:** `tests/integration/scan.test.ts`, `tests/e2e/scanner.spec.ts`.
- **Masukan:** Keanggotaan, staf, status outlet, kontrak `/scan-sessions`.
- **Keluaran:** `issueScan(actor: Actor, input: ScanInput): Promise<IssuedScan>`, `claimScan(actor: Actor, input: ClaimInput): Promise<ClaimedScan>`.
- [x] Buat branch `feat/t5-1-one-time-qr-scanner` dari `main`.
- [x] Tulis tes `twoCashiersOneWinner` memakai dua koneksi independen dengan barrier. `raceQrAgainstCode`, `codeLeadingZero`, `expiredAt90`, `claimExpiredAt120` dan `revokedAccess`.
- [x] Jalankan `pnpm test:integration tests/integration/scan.test.ts` untuk membuktikan kegagalan awal. Kedua pengklaim mendapat akses atau kode lama masih berlaku. Simpan atomic commit `test(scan): add concurrent claim race and TTL expiry tests` dengan komentar detail.
- [x] Tambahkan `scan_sessions`, `rate_buckets` dan RLS Realtime privat. Gunakan HMAC, kode 8 digit, limit `SPEC.md` dan transisi SQL bersyarat. Lengkapi `C3`, `K1`, fallback kode, penghentian kamera dan pembatalan QR lama. Blokir merge selama klaim.
- [x] Ulangi tes sasaran bersama `pnpm test:e2e tests/e2e/scanner.spec.ts`. Pastikan satu klaim menang, saldo belum berubah, kamera ditolak tetap memberi jalan input kode.
- [x] Periksa diff, simpan atomic commit `feat(db): create scan_sessions, rate_buckets, and private Realtime policies`, `feat(scan): implement HMAC one-time QR issuance and atomic cashier claim`, `feat(ui): build customer QR view C3 and cashier camera scanner K1 with fallback`, serta `docs(plan): mark T5.1 one-time QR sessions complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T5.2. Transaksi perolehan, retry dan riwayat
- **Berkas:** `supabase/migrations/20261213000700_sales.sql`, `src/features/checkout/commit.ts`, `src/features/wallet/history.ts`, `src/app/(staff)/cashier/[scan]/page.tsx`, `src/app/(staff)/cashier/[scan]/done/page.tsx`, `src/app/(customer)/wallet/[id]/history/page.tsx`, `src/app/(customer)/wallet/[id]/result/[scan]/page.tsx`.
- **Tes:** `tests/integration/sales.test.ts`, `supabase/tests/ledger.test.sql`.
- **Masukan:** `ClaimedScan` `T5.1`, `Rule` `T3.2`, endpoint `/transactions` dan `/wallet/cards/:id/history`.
- **Keluaran:** `commitSale(actor: Actor, input: SaleInput, key: UUID): Promise<Result>`, `readScan(actor: Actor, id: UUID): Promise<ScanStatus>`.
- [x] Buat branch `feat/t5-2-atomic-earn-retry-history` dari `main`.
- [x] Tulis tes `lostResponseReplay`, `sameKeyDifferentBody409`, `duplicateAcrossCards`, `sameNumberNextDay`, `zeroPointsPaidSale`, `lockRuleOnFirstSale`. Uji `9 + 3 = 12`.
- [x] Jalankan `pnpm test:integration tests/integration/sales.test.ts` untuk membuktikan kegagalan awal. Retry terhitung dua kali atau struk sama lolos dengan QR baru. Simpan atomic commit `test(sales): add idempotent earn commit and receipt uniqueness tests` dengan komentar detail.
- [x] Buat `transactions` lalu tambahkan `transaction_id` beserta foreign key ke `ledger_entries`. Izinkan `merge_id` null, perluas jenis entri dan tambahkan `CHECK` tepat satu asal serta indeks unik parsial sesuai `SPEC.md`. Pastikan transfer lama tetap valid. Implementasikan RPC commit, normalisasi struk, validasi batas angka, audit, idempotensi, update saldo, `K2–K3`, `C4` ringan dan `C9`. `GET` status menjadi acuan sesudah sinyal.
- [x] Ulangi tes sasaran bersama `pnpm test:db`. Pastikan injeksi kegagalan sebelum commit mempertahankan saldo awal. Dua retry identik mengembalikan `transaction_id` sama.
- [x] Periksa diff, simpan atomic commit `feat(db): add transactions table and atomic earn commit RPC`, `feat(checkout): implement receipt normalization, idempotency replay, and history`, `feat(ui): build cashier checkout K2-K3 and customer result/history C4/C9`, serta `docs(plan): mark T5.2 atomic earn and retry reconciliation complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Fase 6. Penukaran dan transaksi gabungan

### T6.1. Katalog dan QR persetujuan
- **Berkas:** `src/features/wallet/catalog.ts`, `src/app/(customer)/wallet/[id]/rewards/page.tsx`, `src/app/(customer)/wallet/[id]/rewards/[reward]/page.tsx`, `src/features/checkout/scan.ts`.
- **Tes:** `tests/e2e/rewards.spec.ts`.
- **Masukan:** Card dan Reward `T3–4`, `issueScan` `T5.1`.
- **Keluaran:** `groupRewards(balance: number, rewards: Reward[]): RewardGroups`, `requestRedemption(actor: Actor, input: RewardSelection): Promise<IssuedScan>`.
- [x] Buat branch `feat/t6-1-reward-catalog-consent-qr` dari `main`.
- [x] Tulis tes `availableFirst` menempatkan 5 dan 10 di kelompok siap, 15 kurang 3 untuk saldo 12. `guestMustVerify`, `cancelKeepsBalance` dan `staleCostNeedsConsent`.
- [x] Jalankan `pnpm test:e2e tests/e2e/rewards.spec.ts` untuk membuktikan kegagalan awal. Tamu dapat membuat QR hadiah atau saldo berubah sebelum kasir mengonfirmasi. Simpan atomic commit `test(rewards): add reward catalog grouping and redemption consent e2e tests` dengan komentar detail.
- [x] Tambahkan `C5–C6`, pratinjau biaya, kembali ke hadiah sesudah login, dan snapshot versi saat QR dibuat. Batalkan QR anggota ketika beralih jenis.
- [x] Ulangi tes sasaran bersama `pnpm test:integration tests/integration/scan.test.ts`. Pastikan QR hadiah memiliki tujuan khusus, QR earn tidak dapat digunakan untuk mendebit saldo.
- [x] Periksa diff, simpan atomic commit `feat(wallet): implement reward catalog grouping and cost-snapshotted redemption QR`, `feat(ui): add customer reward catalog C5 and redemption consent screens C6`, serta `docs(plan): mark T6.1 reward catalog and consent QR complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T6.2. Commit gabungan
- **Berkas:** `supabase/migrations/20261213000800_redeem.sql`, `src/features/checkout/commit.ts`, `src/app/(staff)/cashier/[scan]/page.tsx`.
- **Tes:** `tests/integration/redemption.test.ts`, `supabase/tests/redemption.test.sql`.
- **Masukan:** `commitSale` `T5.2` dan persetujuan `T6.1`.
- **Keluaran:** `commitSale(actor: Actor, input: SaleInput, key: UUID): Promise<Result>` dengan `purchase` nullable untuk redeem.
- [x] Buat branch `feat/t6-2-combined-redeem-earn-commit` dari `main`.
- [x] Tulis tes `redeemOnly12Minus10Is2`, `combined12Minus10Plus2Is4`, `cannotSpendFutureEarnings`, `stalePrice`, `disabledReward`, `cancellationRace` dan `failureAfterDebit`.
- [x] Jalankan `pnpm test:integration tests/integration/redemption.test.ts` untuk membuktikan kegagalan awal. Salah satu sisi transaksi tetap tersimpan saat penulisan kedua gagal. Simpan atomic commit `test(redeem): add atomic debit-then-credit and stale price guard tests` dengan komentar detail.
- [x] Perluas RPC yang sama dengan pemeriksaan saldo awal dan versi hadiah. Debit lalu kredit bagian berbayar. Tampilkan dua baris perubahan serta instruksi penyerahan hanya setelah sukses.
- [x] Ulangi tes sasaran bersama `pnpm test:db`. Pastikan pada kegagalan tidak ada debit, kredit atau transaksi setengah jadi. Nomor struk gabungan terpakai sekali.
- [x] Periksa diff, simpan atomic commit `feat(db): extend commit RPC for atomic redemption and combined checkout`, `feat(checkout): display dual ledger lines and handover prompt on cashier screen`, serta `docs(plan): mark T6.2 combined redemption complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Fase 7. Pengalaman kartu 3D

### T7.1. Cap, foil dan tampilan ringan
- **Berkas:** `src/features/card3d/card-scene.tsx`, `src/features/card3d/card-fallback.tsx`, `src/features/card3d/result-card.tsx`, `src/app/(customer)/wallet/[id]/result/[scan]/page.tsx`, `src/features/merchants/brand.ts`.
- **Tes:** `src/features/card3d/result-card.test.tsx`, `tests/e2e/card3d.spec.ts`.
- **Masukan:** `Result` terverifikasi `T5–6` dan token `DESIGN.md` bagian 5.
- **Keluaran:** `ResultCard(props: ResultCardProps): ReactElement`, `animationFor(result: Result, reducedMotion: boolean): MotionPlan`.
- [x] Buat branch `feat/t7-1-interactive-3d-foil-card` dari `main`.
- [x] Tulis tes `oncePerTransaction`, `noStampAtZero`, `reduceMotionStatic`, `contextLossKeepsActions`, `noCanvasOnCashier`.
- [x] Jalankan `pnpm test src/features/card3d/result-card.test.tsx` untuk membuktikan kegagalan awal. Sinyal ganda mengulang cap atau hasil hilang ketika Canvas gagal. Simpan atomic commit `test(card3d): add motion plan, reduced-motion, and WebGL context-loss tests` dengan komentar detail.
- [x] Muat renderer dinamis saat dibutuhkan. Gunakan geometri kartu, material foil, pencahayaan lokal, DPR 1–1,5, render demand dan tilt maksimal 10°. DOM tetap memuat saldo dan tombol. Gunakan kembali pada pratinjau `M4`.
- [x] Ulangi tes sasaran bersama `pnpm test:e2e tests/e2e/card3d.spec.ts`. Pastikan timer gerak maksimal 760 ms, kehilangan WebGL tidak menghilangkan hasil. Profil perangkat nyata di `T9.2`.
- [x] Periksa diff, simpan atomic commit `feat(card3d): build Three.js foil card scene and resilient DOM fallback`, `feat(ui): wire verified transaction result card to C4 and M4 preview`, serta `docs(plan): mark T7.1 3D foil card complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Fase 8. Operasional dan laporan

### T8.1. Klaim, pembatalan dan kasus
- **Berkas:** `supabase/migrations/20261213000900_corrections.sql`, `src/features/operations/corrections.ts`, `src/app/(staff)/owner/transactions/page.tsx`, `src/app/admin/cases/page.tsx`.
- **Tes:** `tests/integration/corrections.test.ts`.
- **Masukan:** Riwayat `T5–6`, endpoint `claims`, `reverse` dan `admin/cases`.
- **Keluaran:** `reverseSale(actor: Actor, transactionId: UUID, reason: string, key: UUID): Promise<Result | ReviewCase>`.
- [x] Buat branch `feat/t8-1-late-claims-reversals-cases` dari `main`.
- [x] Tulis tes `claimOriginalDate`, `futureClaimDenied`, `cashierReverseDenied`, `reverseTwice`, `reverseMergedSource`, `insufficientCreatesOneCase` dan `adminResolutionKeepsBalance`.
- [x] Jalankan `pnpm test:integration tests/integration/corrections.test.ts` untuk membuktikan kegagalan awal. Pembatalan berulang mengubah saldo dua kali atau saldo menjadi negatif. Simpan atomic commit `test(operations): add late claim, reversal idempotency, and review case tests` dengan komentar detail.
- [x] Buat `review_cases`, reversal append-only dan klaim pada tanggal struk. Lengkapi `M7` serta `A3`. Jalankan validasi hak owner, alasan dan referensi transaksi utuh.
- [x] Ulangi tes sasaran bersama `pnpm test:db`. Pastikan saldo kurang mengembalikan `202` tanpa mengubah transaksi. Pembatalan gabungan membalik dampak bersih.
- [x] Periksa diff, simpan atomic commit `feat(db): create review_cases and append-only reversal RPC`, `feat(operations): implement late receipt claims, owner reversals M7, and admin cases A3`, serta `docs(plan): mark T8.1 claims and reversals complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T8.2. Kunjungan ulang 30 hari
- **Berkas:** `supabase/migrations/20261213001000_cohorts.sql`, `src/features/reports/cohorts.ts`, `src/app/(staff)/owner/page.tsx`, `src/app/admin/merchants/page.tsx`.
- **Tes:** `supabase/tests/cohorts.test.sql`, `tests/integration/reports.test.ts`.
- **Masukan:** Transaksi sah setelah koreksi `T8.1`, `PRD.md` bagian 2.
- **Keluaran:** `merchantReport(actor: Actor, filter: ReportFilter): Promise<MerchantReport>`, `pilotCohort(actor: Actor, cohort: number): Promise<PilotReport>`.
- [x] Buat branch `feat/t8-2-mature-30d-cohort-reports` dari `main`.
- [x] Tulis tes `sameDayExcluded`, `day1And30Included`, `day31Excluded`, `crossBranchAndTimezone`, `mergedMemberOnce`, `lateClaimReorders`, `voidedFirstSale`, `cohort99Pending` dan `full100`.
- [x] Jalankan `pnpm test:db` untuk membuktikan kegagalan awal. Anggota yang belum matang muncul dalam penyebut atau pembelian di cabang kedua terabaikan. Simpan atomic commit `test(reports): add 30-day mature cohort and timezone boundary tests` dengan komentar detail.
- [x] Bangun query untuk kartu akhir dan tanggal outlet asal. Bedakan hitungan per bulan milik merchant dari kelompok platform per 100. Tampilkan `M6` dan ringkasan `A1` dengan tanggal kesiapan.
- [x] Ulangi tes sasaran bersama `pnpm test:integration tests/integration/reports.test.ts`. Pastikan fixture 27 kembali dari 100 matang menghasilkan `27,0%`. Angka kelompok belum lengkap tetap `null`.
- [x] Periksa diff, simpan atomic commit `feat(db): add mature 30-day repeat purchase cohort SQL views`, `feat(reports): implement merchant monthly metrics M6 and admin pilot cohorts A1`, serta `docs(plan): mark T8.2 30-day repeat reports complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T8.3. Penutupan program dan rekonsiliasi
- **Berkas:** `supabase/migrations/20261213001100_closure.sql`, `src/features/operations/billing.ts`, `src/features/operations/reconciliation.ts`, `src/app/admin/billing/page.tsx`, `src/features/wallet/cards.ts`.
- **Tes:** `tests/integration/closure.test.ts`, `supabase/tests/reconcile.test.sql`.
- **Masukan:** Langganan `T3.1`, commit `T6` dan kasus `T8.1`.
- **Keluaran:** `stopOutlet(actor: Actor, input: StopInput): Promise<Closure>`, `reconcileBalances(): Promise<Discrepancy[]>`.
- [x] Buat branch `feat/t8-3-programme-closure-reconcile` dari `main`.
- [x] Tulis tes `oneBranchStops`, `finalStopRequiresOutlet`, `closingBlocksEarn`, `redeemAt719Hours`, `archiveAt720Hours`, `staleScanRejected` dan `detectUnbalancedLedger`.
- [x] Jalankan `pnpm test:integration tests/integration/closure.test.ts` untuk membuktikan kegagalan awal. Penutupan satu outlet membekukan seluruh merek atau sesi lama masih bisa memberi progres. Simpan atomic commit `test(closure): add 720-hour redemption window and balance reconciliation tests` dengan komentar detail.
- [x] Terapkan state closing pada `join`, `issue`, `claim` dan `commit`. Beri pengumuman lokasi serta tanggal akhir di dompet. Sediakan rekonsiliasi read-only terjadwal harian dan alert untuk operator.
- [x] Ulangi tes sasaran bersama `pnpm test:db`. Pastikan akses arsip baca saja dan setiap selisih pada fixture terdeteksi.
- [x] Periksa diff, simpan atomic commit `feat(db): add outlet closure state guards and ledger reconciliation query`, `feat(operations): implement outlet stop flow, wallet closure notices, and daily audit`, serta `docs(plan): mark T8.3 closure and reconciliation complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Fase 9. Validasi dan pilot

### T9.1. Dua layar, regresi dan CI
- **Berkas:** `tests/e2e/two-screen.spec.ts`, `tests/e2e/accessibility.spec.ts`, `tests/fixtures/identities.ts`, `playwright.config.ts`, `.github/workflows/ci.yml`.
- **Tes:** `tests/e2e/two-screen.spec.ts`, `tests/e2e/accessibility.spec.ts`.
- **Masukan:** Seluruh API dan rute `DESIGN.md` `C1–C9`, `K1–K3`, `M1–M9` dan `A1–A3`.
- **Keluaran:** `twoScreenFixture(): Promise<TwoScreenFixture>` dengan konteks pelanggan dan kasir terpisah.
- [x] Buat branch `test/t9-1-two-screen-e2e-ci` dari `main`.
- [x] Tulis tes `guestToRedemption`, `networkDropAfterCommit`, `realtimeLostPolling`, `repeatedSignalOnce`, `anonymousIsolation`, `closedOutletNoWrite`, `keyboardOnly` dan `viewport320`.
- [x] Jalankan `pnpm test:e2e tests/e2e/two-screen.spec.ts` untuk membuktikan kegagalan awal. Kasus gangguan jaringan memperlihatkan hasil salah atau alur belum lengkap. Simpan atomic commit `test(e2e): add dual-context customer-cashier and accessibility test suites` dengan komentar detail.
- [x] Isolasi fixture tiap tes. Jalankan dua browser context dan instance PostgreSQL nyata. Putus respons setelah commit, cek saldo melalui status, uji fallback tanpa Realtime. Jalankan Chromium dan WebKit serta axe pada layar kunci.
- [x] Ulangi tes sasaran bersama `pnpm test:e2e`. Pastikan seluruh perjalanan lolos, tidak ada operasi berganda, pelanggaran akses atau masalah aksesibilitas serius.
- [x] Periksa diff, simpan atomic commit `ci(github): enforce lint, typecheck, db, integration, and e2e gates`, `fix(e2e): stabilize dual-context network drop polling and 320px accessibility`, serta `docs(plan): mark T9.1 regression and CI complete` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

### T9.2. Uji perangkat dan keputusan pilot
- **Berkas:** `README.md`, `.env.example`, `.github/workflows/ci.yml`. Catat perangkat, versi browser, waktu, hasil serta penanggung jawab dalam catatan rilis internal tanpa identitas pelanggan.
- [x] Buat branch `docs/t9-2-pilot-verification-runbook` dari `main`.
- [x] Mulai dari checkout bersih. Jalankan setiap langkah `README.md` dengan environment staging atau lokal terisolasi. Pastikan instalasi dari lockfile, migrasi baru, OTP lokal dan build sukses. (Catatan: dijalankan pada clone bersih terhadap Supabase Staging Cloud dengan 17 migrasi sinkron, `pnpm install --frozen-lockfile`, `lint`, `typecheck`, `test`, `test:db`, 10/10 suite integrasi, dan `build` exit 0.)
- [x] Jalankan `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db`, `pnpm test:integration`, `pnpm test:e2e` dan `pnpm build`. Hasil wajib exit `0` tanpa tes kritis dilewati. (Catatan: seluruh 10/10 suite integrasi `tests/integration/*.test.ts`, 11/11 pgTAP, unit 62/62, `two-screen` 12/12, dan `accessibility` 6/6 pada Chromium & WebKit lulus pada staging; `rpc_reconcile_balances()` menunjukkan 0 duplikat scan/unbalanced merge dan 0 selisih pada seed & Fase 7–9, dengan 6 baris fixture uji lama `Kopi T62` tercatat di `README.md`.)
- [ ] Pada Android kelas menengah dengan Chrome dan iPhone dengan Safari, tukar peran pelanggan dan kasir. Uji scan kamera asli, pantulan layar terang, penolakan izin, kode cadangan, OTP, Google, dan pembacaan QR kedua setelah yang pertama dibatalkan.
- [ ] Profilkan animasi. Target awal 30 fps atau lebih pada perangkat sasaran, diam tanpa render berulang, teks langsung siap, dan fallback statis pada reduced motion. Catat model perangkat dan hasil aktual. Jika tidak tercapai, turunkan DPR atau gunakan fallback ringan.
- [ ] Uji dominasi warna merek, pembesaran 200%, pembaca layar, navigasi keyboard dan fokus. Periksa semua lebar di `DESIGN.md`. Pastikan tidak ada teks atau kontrol tertutup pada lebar 320 px. (Catatan: uji otomatis pada Chromium & WebKit untuk 4 lebar `320`/`390`/`768`/`1280` px, pembesaran teks 200%, `keyboardOnly`, dan audit `axe-core` sudah lulus; uji pembaca layar fisik masih terbuka.)
- [ ] Pulihkan salinan data sintetis dari cadangan ke staging terpisah. Cocokkan total saldo, jumlah struk, transaksi tanpa pasangan dan hasil kelompok. Uji kembali versi aplikasi sebelumnya pada skema kompatibel.
- [ ] Konfirmasi tarif outlet, masa uji, penanggung jawab penukaran akhir, pemberitahuan privasi, jadwal retensi dan dukungan sebelum data nyata. Siapkan pemantauan kegagalan scan, latensi, selisih buku besar dan anomali duplikasi.
- [ ] Dengan persetujuan rilis terpisah, aktifkan satu outlet undangan. Periksa hasil transaksi pertama dan rekonsiliasi harian sebelum memperluas cakupan. Jika ada selisih saldo, akses lintas merek, atau kredit ganda, hentikan penulisan terdampak, pertahankan audit dan jalankan pemulihan `SPEC.md` bagian 6.
- [x] Perbarui `README.md` sesuai perintah yang terbukti berfungsi, lampirkan hasil uji aktual, simpan atomic commit `docs(readme): record verified local and staging setup commands` serta `docs(plan): record automated pilot verification results for T9.2` dengan komentar detail, lalu buka PR (`gh pr create`) dan merge ke `main` (`gh pr merge --merge --delete-branch`).

---

## Matriks Cakupan

| PRD | Implementasi | Bukti utama |
| :--- | :--- | :--- |
| `P01–P03` | `T2.2`, `T4.1–T4.2` | Tamu, delapan kartu, pemulihan dan penggabungan |
| `P04` | `T5.2`, `T7.1`, `T9.2` | Konfirmasi server, gerak tunggal dan fallback |
| `P05–P06` | `T5.1–T6.2` | Satu scan, satu struk, penukaran dan pembelian gabungan |
| `P07` | `T5.2`, `T9.1` | Kehilangan respons dan Realtime tidak menambah saldo dua kali |
| `P08` | `T3.1–T3.2` | Draf, simulasi, aktivasi dan akun kasir |
| `P09` | `T8.1–T8.2` | Filter cabang, metrik matang dan detail transaksi |
| `P10` | `T8.1` | Klaim susulan, reversal dan kasus tinjauan |
| `P11` | `T2.1`, `T3.1`, `T8.1–T8.3` | Isolasi, pembayaran, antrean dan penutupan |
