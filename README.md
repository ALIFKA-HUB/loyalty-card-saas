# Loyalty Card SaaS

Dompet kartu loyalty berbasis web untuk kedai kopi dan minuman di Indonesia. Pelanggan mengumpulkan stamp atau poin lintas cabang, kasir memindai QR, dan pemilik mengukur pembelian ulang selama 30 hari.

**Status proyek — Implementasi Fase 1–9.1 selesai (siap uji perangkat fisik & keputusan pilot).** Aplikasi Next.js 16 App Router, skema & RPC PostgreSQL/Supabase, tes unit/DB/integrasi/E2E (Chromium & WebKit), serta workflow CI telah terpasang dan terverifikasi pada staging. Daftar periksa perangkat fisik, cadangan/pemulihan, dan keputusan rilis pilot berada di bagian akhir [PLAN.md](PLAN.md) (T9.2).

## Mulai dari sini

| Tujuan | Dokumen |
|---|---|
| Memahami produk, model bisnis, aturan dan ukuran sukses | [PRD.md](PRD.md) |
| Meninjau layar, wireframe, Saffron dan animasi 3D | [DESIGN.md](DESIGN.md) |
| Memeriksa tabel, otorisasi, endpoint dan transaksi | [SPEC.md](SPEC.md) |
| Memulai implementasi bertahap dengan pengujian | [PLAN.md](PLAN.md) |
| Mengetahui konvensi dan perintah proyek | [AGENTS.md](AGENTS.md) |

### Contoh alur

Seorang pelanggan memindai QR pendaftaran Kopi Sela dan mengambil kartu tamu. Kasir memindai QR kartu itu lalu mencatat struk. Setelah transaksi tersimpan, cap baru muncul pada kartu. Pelanggan masuk dengan Google atau kode email untuk menyimpan seluruh dompet. Ketika saldonya cukup, pelanggan memilih hadiah dan menunjukkan QR penukaran di cabang mana pun dari Kopi Sela.

## Penyiapan lokal dan staging

Panduan berikut telah diverifikasi terhadap repositori terimplementasi (Fase 1–9.1). Jalankan perintah dari root repo yang memuat `package.json`.

### Prasyarat

- Git, Node.js 24 LTS dan pnpm 11 sesuai versi yang dikunci di `package.json` (`pnpm@11.29.1`).
- Docker Desktop aktif (opsional bila menjalankan Supabase lokal) **atau** proyek Supabase Staging Cloud yang sudah ter-link (`pnpm exec supabase link --project-ref <ref>`). Bila Docker lokal tidak berjalan, `pnpm db:types` dan `pnpm test:db` (`scripts/db-test.mjs`) otomatis mengarah ke proyek Supabase remote yang sedang ter-link.
- Supabase CLI sebagai dev dependency proyek. Tidak perlu instalasi global.
- Browser Playwright (`pnpm exec playwright install chromium webkit`) untuk E2E otomatis, serta perangkat Android (Chrome) dan iPhone (Safari) untuk uji QR kamera dan 3D fisik T9.2.
- Google OAuth client bila menguji login Google. Jalur OTP email lokal memakai kotak surat uji Supabase.

Periksa alat yang tersedia di PowerShell.

```powershell
git --version
node --version
pnpm --version
docker version
```

### 1. Instal dependensi dan mulai layanan lokal

```powershell
pnpm install --frozen-lockfile
pnpm exec supabase start
pnpm exec supabase status
```

Gunakan URL API, Studio, alamat kotak surat lokal serta kunci publik yang tercetak di terminal. Jangan membagikan output lengkap karena dapat memuat kredensial. File `supabase/config.toml` dan migrasi harus sudah disediakan proyek.

### 2. Siapkan environment

Salin template hanya ketika `.env.local` belum ada.

```powershell
if (-not (Test-Path -LiteralPath .env.local)) {
  Copy-Item -LiteralPath .env.example -Destination .env.local
}
```

| Variabel | Lokasi dan nilai |
|---|---|
| `NEXT_PUBLIC_APP_URL` | `.env.local` memakai `http://localhost:3000` untuk perangkat yang sama |
| `NEXT_PUBLIC_SUPABASE_URL` | URL API dari status lokal, lazimnya `http://127.0.0.1:54321` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key lokal. Jika CLI memakai kunci legacy, pakai anon key lokal yang sesuai. |
| `SCAN_HMAC_SECRET` | Rahasia server aplikasi, minimal 32 byte acak untuk token scan dan kode |
| `MERGE_HMAC_SECRET` | Rahasia server 32 byte acak yang berbeda untuk bukti penggabungan |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` | Environment proses Supabase CLI bila provider Google diaktifkan |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` | Environment rahasia proses CLI atau konfigurasi provider Supabase. Jangan kirim ke browser. |

Untuk membuat masing-masing rahasia lokal, jalankan perintah ini dua kali dan simpan hasil berbeda di variabel server yang sesuai.

```powershell
node -p "require('node:crypto').randomBytes(32).toString('base64url')"
```

Jauhkan `.env.local`, environment proses CLI dan token dari Git. Template hanya berisi nama variabel atau placeholder. Aplikasi menggunakan JWT pengguna untuk RPC terbatas. Kunci service role tidak diperlukan pada browser maupun jalur transaksi normal.

### 3. Sinkronisasi migrasi, Auth, dan data uji

- Untuk lingkungan lokal dengan Docker: `pnpm exec supabase db reset --local && pnpm db:types`.
- Untuk Supabase Staging Cloud (tanpa Docker): dorong migrasi baru dan buat ulang tipe TypeScript ke `src/shared/supabase/database.types.ts` (UTF-8):

```powershell
pnpm exec supabase db push --remote --yes
pnpm db:types
```

Jangan mereset database staging atau produksi. Data uji menggunakan domain sintetis `example.test`.

### 4. Jalankan aplikasi

```powershell
pnpm dev
```

Buka [dompet](http://localhost:3000/wallet), [kasir](http://localhost:3000/cashier), [dasbor pemilik](http://localhost:3000/owner) atau [admin](http://localhost:3000/admin/merchants) setelah modulnya tersedia. Gunakan profil browser berbeda untuk pelanggan dan kasir.

Untuk uji lintas HP gunakan deployment staging HTTPS atau jaringan uji HTTPS dengan aplikasi dan API Supabase yang dapat dijangkau kedua perangkat. `localhost` pada HP mengarah ke HP itu sendiri. Sesuaikan URL callback dan origin. Hindari mengekspos Studio, layanan email uji, database, atau kunci privat ke internet.

### 5. Verifikasi otomatis yang terbukti berfungsi

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:db
pnpm test:integration
pnpm exec playwright install chromium webkit
pnpm test:e2e
pnpm build
```

Jalankan `pnpm start` untuk memeriksa build produksi lokal setelah menghentikan dev server di port yang sama. Untuk selesai di lingkungan Docker lokal, jalankan `pnpm exec supabase stop`.

### Catatan Verifikasi Otomatis Pra-Pilot (Fase 9, 2026-12-14)

Lingkungan uji: Windows (PowerShell), Node.js 24 LTS, pnpm 11.29.1, Supabase Staging Cloud (`loyalty-card-saas-staging`), tanpa PII pelanggan nyata.

| Gerbang | Perintah | Hasil Aktual |
|---|---|---|
| Checkout bersih | `git clone` -> `pnpm install --frozen-lockfile`, `supabase migration list --remote` | Lulus (exit 0; 17 migrasi `20261213000100`–`20261213001410` sinkron) |
| Lint | `pnpm lint` (`eslint . --max-warnings=0`) | Lulus (0 error, 0 warning) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Lulus (0 error) |
| Unit | `pnpm test` (`vitest run --project unit`) | Lulus (18 file, 62 tes) |
| Database | `pnpm test:db` (`node scripts/db-test.mjs` -> staging) | Lulus (11 berkas pgTAP, 160 asersi) |
| Regresi Integrasi Penuh | `tests/integration/*.test.ts` berurutan (dari checkout bersih) | Lulus (**10/10 file, 45/45 tes**: `closure`, `corrections`, `merge`, `onboarding`, `program`, `redemption`, `reports`, `sales`, `scan`, `session`) |
| E2E Regresi & Aksesibilitas | `pnpm test:e2e tests/e2e/two-screen.spec.ts` (12/12) & `tests/e2e/accessibility.spec.ts` (6/6) | Lulus di Chromium & WebKit; mencakup 4 lebar `DESIGN.md` (`320`, `390`, `768`, `1280` px), zoom teks `200%`, keyboard-only, dan 0 pelanggaran `critical`/`serious` axe-core |
| Rekonsiliasi Saldo Staging | `public.rpc_reconcile_balances()` (read-only) | **0** `duplicate_scan_transaction`, **0** `unbalanced_merge`, **0** selisih pada data seed & Fase 7–9 (6 baris `balance_mismatch` tercatat berasal dari 3 fixture uji lama `Kopi T62` tertinggal `2026-12-13T09:30–09:32Z`) |
| Build | `pnpm build` (`next build`) | Lulus (exit 0) |

**Item manual pra-pilot yang masih terbuka (belum dijalankan secara fisik):**
- Uji perangkat fisik Android (Chrome) dan iPhone (Safari): scan kamera nyata, pantulan layar, izin ditolak, OTP/Google nyata, serta pembatalan QR berurutan.
- Profil performa 3D/animasi (>= 30 fps) dan uji screen reader pada perangkat fisik sasaran (pemeriksaan otomatis 4 viewport, zoom teks 200%, navigasi keyboard, dan axe-core sudah lulus).
- Uji pemulihan cadangan data sintetis pada staging terpisah serta verifikasi kompatibilitas mundur skema.
- Konfirmasi tarif outlet, masa uji, penanggung jawab penukaran akhir, pemberitahuan privasi, retensi, dan aktivasi outlet undangan pertama.

**Uji cepat dua layar.** Masuk sebagai kasir pada outlet Kemang. Buka `/join/kopi-sela` di profil pelanggan, ambil kartu dan tunjukkan QR. Catat dua item berbayar dengan nomor struk baru. Pastikan kedua layar menunjukkan hasil yang sama. Coba gunakan kode yang sama lagi dan pastikan saldo tidak berubah.

## Pemecahan masalah

| Gejala | Langkah perbaikan |
|---|---|
| package.json tidak ditemukan | Periksa root repo dan status fase 1. Paket dokumentasi ini memang belum punya aplikasi. |
| Docker atau Supabase tidak merespons | Jalankan Docker Desktop, periksa `docker version` dan `pnpm exec supabase status`. |
| Email berisi tautan alih-alih kode | Periksa template OTP, lalu gunakan kode terbaru di kotak surat lokal. |
| Kamera tidak dapat dibuka | Periksa HTTPS dan izin browser. Tutup aplikasi kamera lain atau gunakan kode cadangan. |
| Hasil transaksi belum muncul | Periksa GET status dan koneksi kanal privat. Jangan mengirim transaksi baru sebelum hasilnya diketahui. |
| Kartu 3D tidak terlihat | Pastikan saldo dan tombol tetap berfungsi pada fallback. Periksa reduced motion dan dukungan WebGL. |

## Referensi penyiapan

[Instalasi Next.js](https://nextjs.org/docs/app/getting-started/installation), [Supabase CLI lokal](https://supabase.com/docs/guides/local-development/cli/getting-started), [OTP email](https://supabase.com/docs/guides/auth/auth-email-passwordless), [Google OAuth](https://supabase.com/docs/guides/auth/social-login/auth-google) dan [akses kamera](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
