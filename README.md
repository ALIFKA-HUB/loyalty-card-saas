# Loyalty Card SaaS

Dompet kartu loyalty berbasis web untuk kedai kopi dan minuman di Indonesia. Pelanggan mengumpulkan stamp atau poin lintas cabang, kasir memindai QR, dan pemilik mengukur pembelian ulang selama 30 hari.

**Status proyek — paket perencanaan v1.** Folder ini berisi enam dokumen Markdown. Belum ada aplikasi, package.json, lockfile, migrasi atau server yang dapat dijalankan. Untuk membaca dokumen, cukup gunakan editor Markdown yang mendukung Mermaid.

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

## Penyiapan lokal setelah scaffold tersedia

Panduan berikut berlaku ketika fase terkait di [PLAN.md](PLAN.md) sudah menghasilkan berkas proyek. Untuk memulai dari folder dokumentasi ini, ikuti fase 1 dahulu. Jalankan perintah dari root repo yang memuat package.json.

### Prasyarat

- Git, Node.js 24 LTS dan pnpm 11 sesuai versi yang dikunci proyek.
- Docker Desktop aktif atau runtime kompatibel untuk layanan Supabase lokal di Windows. Pastikan virtualisasi dan engine Linux containers berfungsi.
- Supabase CLI sebagai dev dependency proyek. Tidak perlu instalasi global.
- Browser modern. Sediakan Android kelas menengah dan iPhone untuk uji QR serta 3D.
- Google OAuth client untuk menguji login Google. Jalur OTP email lokal memakai kotak surat uji Supabase.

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

### 3. Konfigurasi Auth dan data uji

- Fase 2 menyiapkan anonymous sign-ins dan template OTP email yang menampilkan `{{ .Token }}`. Buka kotak surat lokal dari output status untuk menerima kode tanpa email nyata.
- Untuk Google, gunakan callback Supabase `<SUPABASE_URL>/auth/v1/callback` pada konfigurasi OAuth. Daftarkan `<APP_URL>/auth/callback` di daftar redirect Auth yang diizinkan. Setel variabel Google sebelum menjalankan layanan dan mulai ulang stack lokal setelah mengubah konfigurasi.
- Template konfigurasi menyediakan jalur OTP tanpa Google. Gunakan fixture pengembangan untuk akun admin, pemilik, kasir dan pelanggan uji. Email memakai domain `example.test` dan data sintetis.
- Untuk mengulang setup database dari nol pada **database lokal sekali pakai** saja, periksa proyek yang sedang aktif terlebih dahulu. Reset menghapus data lokal yang ada.

```powershell
pnpm exec supabase db reset --local
pnpm db:types
```

Jangan mereset database staging atau produksi. Jangan menjalankan reset pada data lokal yang masih diperlukan.

### 4. Jalankan aplikasi

```powershell
pnpm dev
```

Buka [dompet](http://localhost:3000/wallet), [kasir](http://localhost:3000/cashier), [dasbor pemilik](http://localhost:3000/owner) atau [admin](http://localhost:3000/admin/merchants) setelah modulnya tersedia. Gunakan profil browser berbeda untuk pelanggan dan kasir.

Untuk uji lintas HP gunakan deployment staging HTTPS atau jaringan uji HTTPS dengan aplikasi dan API Supabase yang dapat dijangkau kedua perangkat. `localhost` pada HP mengarah ke HP itu sendiri. Sesuaikan URL callback dan origin. Hindari mengekspos Studio, layanan email uji, database, atau kunci privat ke internet.

### 5. Verifikasi

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm test:db
pnpm test:integration
pnpm exec playwright install chromium webkit
pnpm test:e2e
pnpm build
```

Jalankan `pnpm start` untuk memeriksa build produksi lokal setelah menghentikan dev server di port yang sama. Untuk selesai, hentikan server dengan Ctrl+C lalu jalankan `pnpm exec supabase stop`.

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
