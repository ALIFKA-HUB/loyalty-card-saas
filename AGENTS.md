# AGENTS — Panduan kerja loyalty-card-saas

Folder ini berisi rancangan. Jangan menganggap dependensi, aplikasi, layanan atau perintah proyek sudah tersedia. Ketika diminta mengimplementasikan aplikasi, mulai dengan [PLAN](PLAN.md). Kerjakan satu hasil teruji setiap kali.

## Urutan baca dan keputusan

1. [PRD](PRD.md) menentukan pengguna, manfaat, cakupan dan arti metrik.
2. [DESIGN](DESIGN.md) menentukan layar, bahasa antarmuka, token dan interaksi.
3. [SPEC](SPEC.md) menentukan skema, hak akses, invarians, API serta kondisi gagal.
4. [PLAN](PLAN.md) menentukan urutan, antarmuka internal, berkas dan bukti verifikasi.
5. [README](README.md) memandu penyiapan lingkungan.

Jika terjadi perbedaan yang memengaruhi saldo, keamanan, cakupan atau pilihan produk, sebutkan dampaknya dan selesaikan secara eksplisit sebelum mengubah perilaku itu. Ketika kontrak berubah, perbarui dokumen terkait, validator, migrasi serta tes dalam perubahan yang sama. Jangan mengaktifkan pekerjaan di luar pilot tanpa keputusan produk.

## Stack dan batas teknis

- Target Node.js 24 LTS, pnpm 11, Next.js 16 App Router, React 19 dan TypeScript strict. Kunci versi patch yang kompatibel di package.json dan pnpm-lock.yaml pada fase 1. Jangan memperbarui mayor secara implisit.
- Gunakan Tailwind CSS 4, Radix Primitives, Motion dari `motion/react`, Manrope via next/font dan Phosphor Icons. Ambil token dari [DESIGN](DESIGN.md).
- Three.js, React Three Fiber 9 dan Drei untuk kartu 3D. Pakai `qrcode` untuk membuat QR dan `@zxing/browser` untuk membaca dari kamera. Gunakan format QR saja selama pilot.
- Supabase PostgreSQL, Auth, Storage, Realtime, `@supabase/ssr` dan `@supabase/supabase-js`. Gunakan Zod untuk kontrak HTTP, RPC PostgreSQL untuk mutasi atomik.
- Vitest, Testing Library, pgTAP, Playwright dan axe-core. CI menjalankan pemeriksaan yang sama dengan lokal. Deployment target Vercel dan Supabase dengan staging terpisah.

## Struktur yang dituju

```text
src/
  app/
    (customer)/         Dompet, akun dan tautan pendaftaran
    (staff)/            Kasir dan pemilik
    admin/              Konsol platform
    api/v1/             Route Handlers tipis mengikuti SPEC
    layout.tsx          Font, bahasa dan provider
    globals.css         Token, reset dan aturan aksesibilitas
  features/
    identity/           Sesi, undangan dan penggabungan
    merchants/          Outlet, staf, program, hadiah dan merek
    wallet/             Kartu, katalog dan riwayat
    checkout/           Scan, perolehan dan penukaran
    card3d/             Renderer, fallback dan animasi
    reports/            Kelompok pelanggan dan aktivitas
    operations/         Koreksi, kasus dan langganan
  shared/
    ui/                 Kontrol aksesibel yang digunakan ulang
    server/             Auth, respons HTTP, HMAC dan pembatasan
    supabase/           Klien browser, server dan tipe database
supabase/
  migrations/           Perubahan SQL berurutan
  tests/                Kebijakan RLS dan transaksi pgTAP
  seed.sql              Data sintetis lokal
tests/
  integration/          Kontrak API dengan PostgreSQL lokal
  e2e/                  Dua sesi browser dan perjalanan per peran
  fixtures/             Identitas serta data uji terisolasi
```

Route group tidak muncul di URL. Gunakan rute konkret dari DESIGN, termasuk `/join/[slug]` dan `/wallet/[id]/qr`. Implementasikan endpoint melalui `src/app/api/v1/<segmen>/route.ts`. Gunakan folder dinamis seperti `[id]` untuk setiap parameter. Tidak perlu router kedua.

## Konvensi kerja

- Baca status Git dan perubahan lokal lebih dulu. Pertahankan perubahan pengguna. Jangan mereset basis data atau branch bersama, mendorong commit atau menerbitkan deployment tanpa mandat.
- Tulis tes perilaku gagal terlebih dahulu. Pastikan gagal karena perilaku yang dituju. Implementasikan perubahan terkecil, jalankan tes sasaran lalu pemeriksaan regresi. Buat commit terfokus setelah lolos bila bekerja dalam repo Git yang mengizinkannya.
- Nama berkas domain kebab-case, komponen PascalCase, fungsi camelCase, skema SQL dan kontrak JSON snake_case. Pilih satu kosakata, khususnya `merchant`, `outlet`, `membership`, `scan_session`, `transaction` dan `reward`.
- Gunakan tipe hasil yang membedakan sukses dan error. Hindari `any`, non-null assertion dan penekanan lint tanpa justifikasi. Pertahankan tipe hasil generator database, jangan edit manual.
- Server Components sebagai default. Tambahkan Client Component di batas kamera, state interaktif, Realtime atau Canvas. Pisahkan modul server dengan `server-only` dan jangan mengimpor rahasia dari komponen klien.
- Gunakan integer rupiah dan unit saldo. Untuk bigint periksa batas aman sebelum serialisasi JSON. Hindari floating point untuk perubahan saldo. Simpan waktu UTC, format `id-ID` di UI, hitung hari bisnis di server.
- Gunakan bahasa Indonesia untuk UI, pesan validasi dan panduan. Jangan menampilkan error mentah database. Semua tombol menjelaskan aksi dan mempunyai kondisi menunggu, gagal dan sukses.
- Setiap fungsi publik domain memiliki kontrak input/output di modul pemiliknya. Jangan membuat lapisan abstraksi untuk satu pemanggil tanpa kebutuhan konkret.

## Aturan yang wajib dipertahankan

1. Satu akun dapat memegang banyak kartu. Saldo melekat pada keanggotaan suatu merek. Outlet hanya menjadi lokasi transaksi.
2. Periksa identitas dan otorisasi pada server serta operasi database. Tamu hanya boleh memperoleh progres. Identitas staf tidak berasal dari body request. Tidak ada akses tulis langsung dari browser ke buku besar.
3. Pastikan satu scan, satu struk per outlet per hari dan satu pembatalan masing-masing hanya bisa menghasilkan satu efek. Periksa idempotensi dan gunakan constraint database. Jangan memakai pemeriksaan UI sebagai pengaman transaksi.
4. Satu transaksi PostgreSQL mengikat validasi, konsumsi token, perolehan, penukaran, saldo, audit dan hasil retry. Baris transaksi lama tidak diubah untuk mengoreksi saldo.
5. Jangan mencatat OTP, token QR, kode cadangan, cookie, kunci rahasia, foto kamera atau email pelanggan di log. Jangan memasukkan kunci berhak tinggi ke variabel `NEXT_PUBLIC_*`. Pisahkan lingkungan.
6. Gunakan migrasi baru untuk perubahan skema terpasang. Tulis tes penolakan lintas merek dan lintas outlet untuk setiap akses baru. Verifikasi jalur pemulihan sebelum perubahan data berisiko.
7. Sinyal Realtime hanya memicu pembacaan ulang. Hasil sukses di UI berasal dari transaksi committed. Jangan mengulang animasi pada refresh, polling, atau sinyal duplikat.
8. Pertahankan warna merek pada kartu, Saffron untuk aksi platform, dan QR datar putih-hitam. Jangan memuat WebGL pada layar kasir. Pakai render sesuai kebutuhan, batasi DPR, hormati reduced motion dan sediakan fallback DOM.

## Perintah yang harus disediakan

Tabel ini adalah kontrak script yang dibuat pada fase 1. Sampai scaffold tersedia, folder ini hanya dapat dibaca sebagai dokumentasi.

| Perintah | Implementasi atau hasil yang diharapkan |
|---|---|
| `pnpm install --frozen-lockfile` | Instal dari lockfile yang sudah terbentuk |
| `pnpm dev` | `next dev` di port 3000 |
| `pnpm lint` | `eslint . --max-warnings=0` |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | `vitest run --project unit`, mendukung filter path |
| `pnpm test:integration` | `vitest run --project integration` terhadap stack lokal dan server uji |
| `pnpm test:db` | `supabase test db` terhadap lokal |
| `pnpm test:e2e` | `playwright test` dengan webServer lokal |
| `pnpm db:types` | Buat ulang tipe Supabase lokal ke `src/shared/supabase/database.types.ts` dalam UTF-8 |
| `pnpm build` | `next build` tanpa akses produksi atau data pelanggan |
| `pnpm start` | `next start` setelah build |

## Definition of done

- Semua syarat penerimaan terkait punya tes yang bisa gagal jika perilakunya rusak. Tes yang dilewati dilaporkan bersama alasannya.
- Lint, typecheck, unit, database, integration, E2E dan build yang terkait lulus. Perubahan visual disertai pemeriksaan lebar kecil dan desktop, keyboard serta keadaan kosong/error.
- Tidak ada rahasia, artefak build, data produksi, atau perubahan di luar cakupan. Pastikan migrasi berlaku dari awal dan tipe database sesuai.
- Laporkan hasil perubahan, pemeriksaan yang benar-benar dijalankan, asumsi yang masih perlu diuji, dan dampak terhadap pilot. Tandai task selesai hanya setelah bukti tersedia.
