# DESIGN — Dompet Saffron

**Arah desain** · Pelanggan harus bisa menemukan kartu di antrean dengan satu tangan. Di kasir, dua hal yang paling penting adalah nama hadiah dan dampak transaksi. Kartu mendapat ruang untuk tampil setelah transaksi selesai.

Dokumen ini mengatur layar dan interaksinya. Lihat [PRD](PRD.md) untuk aturan produk dan [SPEC](SPEC.md) untuk status server. Kopi Sela, Teh Rona, nama outlet, nomor struk dan angka di wireframe adalah data ilustrasi.

## 1. Identitas dan sistem visual

### Palet Saffron

| Peran | Dompet | Kasir, pemilik dan admin | Penerapan |
|---|---|---|---|
| `canvas` | `#211F1B` | `#FFFCF4` | Latar layar |
| `surface` | `#33312D` | `#FFFFFF` | Area isi dan formulir solid |
| `divider` | `#625C52` | `#DED9D0` | Pemisah dekoratif, bukan satu-satunya batas input |
| `primary` | `#FFCB50` | `#FFCB50` | Aksi utama, pilihan aktif, cap milik platform |
| `on-primary` | `#211F1B` | `#211F1B` | Teks dan ikon pada tombol kuning |
| `text` | `#FFFCF4` | `#211F1B` | Judul, saldo dan isi |
| `secondary` | `#D4CEC1` | `#58544B` | Keterangan, input outline dan informasi tambahan |
| `success` | `#97E3BD` | `#146144` | Konfirmasi, lengkap dengan ikon dan teks |
| `danger` | `#FFAE9F` | `#A92324` | Kesalahan dan tindakan destruktif |
| `focus` | `#FFCB50` | `#684600` | Outline 3 px dengan offset 3 px |

Teks arang di tombol Saffron memiliki rasio kontras sekitar 10,9:1. Pada tema terang, beri tombol utama garis tepi arang 1 px agar bentuknya jelas. Tombol sekunder menggunakan teks dan outline netral. Status aktif selalu disertai tanda pilih atau label. Sediakan warna solid saat transparansi dikurangi. Periksa warna gabungan pada latar yang paling sulit dibaca.

### Tipografi, grid dan kontrol

Gunakan satu keluarga **Manrope** melalui next/font, fallback system-ui. Semua label memakai susunan kalimat biasa. Angka saldo dan kolom tabel memakai tabular numerals. Gunakan format `Rp27.000` serta waktu lokal seperti `13 Des 2026, 10.12 WIB`.

| Peran | Ukuran / tinggi baris | Bobot |
|---|---|---|
| Saldo atau perubahan utama | 36 / 44 px | 800 |
| Judul layar | 28 / 36 px | 750 |
| Judul bagian | 20 / 28 px | 700 |
| Isi dan input | 16 / 24 px | 500 |
| Tombol | 16 / 22 px | 700 |
| Keterangan dan tabel | 14 / 20 px | 550 |

- Gunakan kelipatan 4 px. Jarak elemen terkait 8–12 px, antarkelompok 24 px dan antarbagian 32 px. Margin layar HP 16 px, tablet 24 px dan lebar 40 px.
- Hingga 639 px gunakan satu kolom. Pada 640–1023 px dompet terpusat maksimum 480 px, kasir maksimum 560 px. Mulai 1024 px layar pemilik dan admin memakai 12 kolom dengan lebar konten maksimum 1200 px. Formulir dan preview dapat berdampingan.
- Radius kartu loyalty 20 px, bidang input 10 px, tombol 12 px. Tinggi aksi utama 52 px, input 48 px, target sentuh minimal 44 × 44 px. Beri ruang safe area di dasar layar. Saat keyboard terbuka, bidang aktif dan aksi terakhir tetap dapat dijangkau.
- Gunakan Phosphor Regular 20–24 px. Ikon tunggal punya nama aksesibel. Judul dan isi rata kiri, nilai numerik tabel rata kanan. QR dan status sukses berada di tengah.
- Panel navigasi pelanggan menggunakan warna surface pada opasitas 88%, blur 14 px dan garis terang tipis. Hindari lapisan kaca bertumpuk. Saldo, QR, ringkasan transaksi, formulir dan tabel memakai latar solid.
- Gunakan transisi opacity dan transform 140–220 ms untuk interaksi biasa. Fokus keyboard muncul langsung. Saat ditekan, tombol menyusut ke 98%. Saat menunggu, pertahankan ukuran dan ganti label menjadi kata kerja seperti **Menyimpan…**. Tombol nonaktif menjelaskan syaratnya.

### Kartu merchant

Rasio kartu 1,586:1. Tepi nama setinggi minimal 56 px tetap terlihat ketika ditumpuk. Letakkan logo dan nama di kiri atas, progres di kanan dan area cap di tengah. Gunakan warna merek hanya pada muka kartu. Pilih hitam atau putih untuk teks berdasarkan kontras minimum 4,5:1, dengan bidang solid jika motif mengganggu. Logo opsional memakai inisial nama kedai ketika belum diunggah.

Pemilik memilih satu warna, motif foil sapuan atau garis halus, serta ikon cangkir, biji kopi atau bintang. Tampilan stamp memakai target hadiah aktif termurah berikutnya di atas saldo. Jika semua hadiah tercapai, tampilkan saldo utuh dan **Semua hadiah tersedia**. Untuk target lebih dari 12, gunakan angka dan indikator progres agar cap tidak mengecil. Kartu poin menampilkan angka saldo, nama hadiah berikutnya dan selisih. Hadiah yang sudah bisa ditukar tetap diberi tautan meskipun ada target berikutnya.

## 2. Peta perjalanan

```mermaid
flowchart TD
  A[QR cetak di kedai] --> B[Pratinjau program]
  B --> C[Ambil kartu tamu]
  C --> E[QR kartu layar penuh]
  D[Dompet dan pencarian] --> E
  D --> F[Katalog hadiah]
  E --> F
  F --> G{Akun tetap?}
  G -->|Belum| H[Masuk dan tinjau penggabungan]
  H --> F
  G -->|Ya| I[Konfirmasi biaya hadiah]
  I --> J[QR khusus hadiah]
  E --> K[Kasir scan atau masukkan kode]
  J --> K
  K --> L[Isi struk dan periksa perubahan]
  L --> M{Status server}
  M -->|Berhasil| N[Cap dan kilau foil di HP pelanggan]
  M -->|Belum pasti| O[Periksa status]
  O --> M
  M -->|Gagal definitif| P[Perbaiki input atau buat QR baru]
  N --> D
```

```mermaid
flowchart LR
  A[Admin mengundang pemilik] --> B[Outlet dan langganan]
  B --> C[Aturan]
  C --> D[Hadiah]
  D --> E[Desain kartu]
  E --> F[Tinjau dan aktifkan]
  F --> G[Undang kasir dan cetak QR]
  G --> H[Transaksi]
  H --> I[Laporan kunjungan ulang]
  H --> J[Koreksi pemilik]
  J --> K{Saldo cukup?}
  K -->|Ya| L[Pembatalan tercatat]
  K -->|Tidak| M[Tinjauan admin]
```

### Pola keadaan untuk seluruh halaman

Setiap rute di bawah mengikuti pola ini ditambah kondisi khusus pada tabel masing-masing. Saat memuat, tampilkan kerangka seukuran isi akhir dan beri `aria-busy`. Saat kosong, sebutkan tindakan yang dapat dilakukan. Saat gagal, pertahankan data yang sudah diisi dan letakkan petunjuk dekat sumber masalah. Saat sukses, tampilkan hasil definitif dan aksi selanjutnya. Untuk operasi sensitif gunakan halaman tinjauan dengan konfirmasi eksplisit. Beri fokus ke judul layar saat navigasi, kembalikan ke pemicu jika panel ditutup.

## 3. Layar pelanggan

### C1. Pendaftaran dan C2. Dompet

```text
/join/kopi-sela                     /wallet
Kopi Sela                           Dompet saya             Akun
╭─────────────────────────────╮     [ Cari nama kedai          ]
│ Kopi Sela                   │
│ ○ ○ ○ ○ ○   ○ ○ ○ ○ ○       │     ╭ Kopi Sela        9 stamp ╮
│ Es kopi susu       10 stamp │     │ ● ● ● ● ●    ● ● ● ● ○  │
╰─────────────────────────────╯     │ 1 lagi untuk es kopi     │
1 minuman berbayar = 1 stamp        │ [ Tampilkan QR ] Hadiah  │
Berlaku di semua cabang             ╭ Teh Rona          35 poin╮
[ Ambil kartu ]                     ╭ Kios Pagi         4 stamp╮
Sudah punya akun? Masuk             ╭ Titik Temu       120 poin╮
```

- **C1** menampilkan aturan, lokasi berlaku dan hadiah sebelum sesi tamu dibuat. Jika kartu sudah dimiliki, ganti aksi menjadi **Buka kartu**. Jika program ditutup, tampilkan tanggal dan outlet penukaran bagi anggota lama. Tautan tidak valid mengarahkan ke **Buka dompet**.
- **C2** mengurutkan aktivitas terbaru. Mengetuk tepi kartu mana pun membuka QR merek itu langsung. Sediakan tombol bernama aksesibel, misalnya **Tampilkan QR Teh Rona**. Gunakan daftar yang dapat digulir, tanpa gesture wajib. Jangan menumpuk area sentuh yang aktif.
- Pencarian memfilter nama tanpa membedakan kapital. Jika kosong, **Pindai QR pendaftaran di kedai dengan kamera HP**. Jika hasil nihil, **Hapus pencarian**. Jika tamu sudah punya progres, tampilkan pengingat **Simpan dompet** dan risiko kehilangan kartu bila data browser hilang. Arsip berada setelah daftar aktif.

### C3. QR dan C4. Hasil di HP pelanggan

```text
/wallet/:id/qr                      /wallet/:id/result/:scan
‹ Dompet               Kopi Sela    Kopi Sela
Kumpulkan stamp                              +1 stamp
         9 stamp                    ╭────────────────────────╮
     ┌──────────────┐               │ ● ● ● ● ●  ● ● ● ● ●  │
     │              │               │       10 stamp         │
     │      QR      │               ╰────────────────────────╯
     │              │               Es kopi susu bisa ditukar
     └──────────────┘               Kemang, 10.12 WIB
      Kode 0382 5160                [ Lihat hadiah ]
     Berlaku 01:14                  [ Selesai ]
[ Lihat hadiah ]   Riwayat          Simpan dompet
```

QR hitam solid di bidang putih, lebar 240–320 px atau selebar ruang yang tersedia pada HP kecil. Sisakan zona kosong empat modul di semua sisi. Jangan menempatkan logo, foil atau animasi pada QR. Tampilkan nama merek, tujuan dan kode cadangan yang mudah dibacakan. Hitung mundur menggunakan batas waktu server. Jangan umumkan setiap detik ke pembaca layar.

| Status | Layar pelanggan | Layar kasir |
|---|---|---|
| Terbuka | Kode dan waktu tersisa. **Batalkan** tersedia untuk QR hadiah. | Kamera dan tombol input kode |
| Diklaim | Sembunyikan QR dan kode. **Kasir sedang memeriksa struk** dengan pilihan membatalkan sebelum selesai. | Identitas program dan formulir transaksi |
| Kedaluwarsa | Hilangkan kode, sediakan **Buat QR baru** setelah cek status. | **Minta pelanggan membuka QR baru** |
| Belum pasti | **Sedang memeriksa transaksi** dan tombol **Cek status**. Tidak ada cap atau indikasi berhasil. | Pertahankan ringkasan dan cegah pengiriman kedua. |
| Dibatalkan | Saldo terakhir tetap terlihat. **Kembali ke kartu**. | Kembali ke pemindai. |
| Berhasil | Perubahan, saldo akhir, cabang, hadiah dan waktu. | Tanda centang, nomor struk dan **Scan berikutnya**. |

Pada transaksi gabungan, tampilkan **−10 untuk es kopi** dan **+2 dari pembelian** secara terpisah. Jangan hanya menampilkan selisih. Saat perolehan nol, jelaskan **Belanja ini belum mencapai Rp5.000** sesuai aturan aktual. Jangan memberi cap semu.

### C5. Katalog dan C6. Persetujuan

```text
/wallet/:id/rewards                 /wallet/:id/rewards/:reward
Kopi Sela           12 stamp        Tukar es kopi susu
Bisa ditukar                        Saldo sekarang     12 stamp
Tambah espresso      5 stamp        Biaya hadiah       10 stamp
Es kopi susu        10 stamp        Sisa                2 stamp

Kumpulkan lagi                      Saldo dipotong saat kasir
Kopi dan roti       15 stamp        mengonfirmasi penukaran.
Kurang 3 stamp                      [ Buat QR penukaran ]
                                    [ Kembali ]
```

Urutkan tiap kelompok berdasarkan biaya. Hadiah yang belum terjangkau menjelaskan selisih. Tamu yang mengetuk hadiah diarahkan ke login, lalu kembali ke hadiah dan melihat saldo terbaru. QR penukaran memakai C3 dengan judul **Tukar es kopi susu** dan biaya. Jika harga berubah, tampilkan harga terbaru dan minta persetujuan ulang. Jika katalog kosong, tampilkan **Hadiah belum tersedia** dan tautan riwayat.

### C7–C9. Akun, penggabungan dan riwayat

```text
/account               /account/merge           /wallet/:id/history
Simpan dompet          Gabungkan kartu?         Riwayat Kopi Sela
[ Masuk dengan Google ] Kopi Sela                13 Des, Kemang
atau                   Di akun       8 stamp    +2 stamp
[ Alamat email      ]  Di HP ini     2 stamp    12 Des, Cipete
[ Kirim kode        ]  Hasil        10 stamp    −10 stamp, es kopi
[ Masukkan kode     ]  [ Gabungkan kartu ]     [ Muat lebih banyak ]
[ Verifikasi        ]  [ Kembali sebagai tamu ]
```

Akun tetap menampilkan alamat email milik pengguna dan **Keluar**. Jelaskan kode salah atau kedaluwarsa dan beri aksi kirim ulang setelah jeda. Tampilkan akun tujuan sebelum penggabungan, seluruh kartu yang akan dipindah dan saldo hasil per merek. Saat versi berubah, minta tinjauan baru. Riwayat kosong memberi jalan ke **Tampilkan QR** bila aktif. Transaksi batal tetap ditampilkan beserta koreksi. Dalam arsip, ganti aksi transaksi dengan **Lihat riwayat**.

## 4. Kasir dan operasional kedai

### K1–K3. Pemindai, struk dan konfirmasi

```text
/cashier                /cashier/:scan           /cashier/:scan/done
Kemang    Ganti outlet  Tukar es kopi susu       Berhasil
Pindai QR pelanggan     Biaya 10 stamp           Struk KMG-0291
┌───────────────────┐   Struk [ KMG-0291 ]       −10  Es kopi susu
│      Kamera       │   [x] Ada pembelian lain   + 2  Item berbayar
│    ┌────────┐     │   Item dibayar [ 2 ]      Saldo akhir 4 stamp
│    └────────┘     │   12 − 10 + 2 = 4 stamp    Serahkan es kopi susu
└───────────────────┘   [ Konfirmasi transaksi ] [ Scan berikutnya ]
[ Masukkan kode ]       [ Batalkan ]
```

- **K1** tampil setelah login dan pemilihan outlet yang diizinkan. Minta akses kamera ketika kasir memulai scan. Jika ditolak, jelaskan cara membuka izin situs dan tampilkan input delapan digit. Penerima kode dibatasi oleh merek dan outlet petugas. Matikan kamera ketika meninggalkan layar atau QR berhasil dibaca.
- **K2** menampilkan nomor struk wajib. Per struk cukup konfirmasi pembelian, per item masukkan jumlah, untuk poin gunakan input rupiah bersih. Saat redeem, bagian pembelian tambahan tersembunyi sampai diaktifkan. Tampilkan instruksi menerapkan hadiah di POS sebelum mengonfirmasi. Pertahankan tombol di atas keyboard.
- **K3** hanya muncul setelah commit. Jika struk duplikat, tampilkan **Struk ini sudah tercatat. Periksa riwayat sebelum melanjutkan.** Jika sesi sudah dipakai kasir lain, jangan lanjutkan. Tombol **Scan berikutnya** membersihkan data pelanggan sebelumnya.

### M1–M5. Setup dan publikasi

```text
/owner/setup/:step                         Pratinjau langsung
Kopi Sela                                  ╭ Kopi Sela            ╮
Langkah 2 dari 4                           │ ● ● ● ○ ○  ○ ○ ○ ○ ○ │
Atur perolehan                             │ 3 dari 10 stamp      │
( ) Satu stamp per struk                   ╰───────────────────────╯
(•) Satu stamp per item                    Coba 3 item → 3 stamp
( ) Poin per kelipatan
[ Kembali ]  [ Lanjut ke hadiah ]          Draf tersimpan
```

| Layar | Isi dan tindakan | Keadaan yang perlu ditangani |
|---|---|---|
| M1 · Outlet | Buka `/invite`, verifikasi email, isi nama outlet dan zona waktu. | Undangan habis meminta admin menerbitkan ulang. Jika langganan belum siap, tandai menunggu admin. |
| M2 · Aturan | Pilih satu mode, isi syarat item atau kelipatan rupiah. Simulasikan struk. | Tolak kelipatan nol. Setelah terkunci, tampilkan aturan dalam mode baca. |
| M3 · Hadiah | Daftar nama, jenis, biaya dan nominal diskon bila diperlukan. **Tambah hadiah**. | Minimal satu hadiah aktif sebelum publikasi. |
| M4 · Kartu | Logo, pilihan warna, foil dan ikon. Tampilkan pratinjau pada dua warna latar. | Jika logo gagal, gunakan inisial dan beri opsi ulang. |
| M5 · Tinjau | `/owner/setup/review` berisi outlet, aturan, contoh struk, katalog dan kartu. **Aktifkan program**. | Jelaskan aturan terkunci sesudah transaksi pertama. Tampilkan bagian yang harus diperbaiki. Setelah sukses tawarkan **Cetak QR** dan **Undang kasir**. |

Simpan per langkah dengan status terlihat. Pada HP pratinjau berada setelah input dan bisa dibuka lewat **Lihat pratinjau**. Pengguna dapat menutup lalu melanjutkan draf.

### M6–M9. Dasbor, transaksi dan pengaturan

```text
/owner
Kopi Sela    Ringkasan    Transaksi    Program    Outlet dan staf
[ Semua outlet ] [ Bulan pembelian pertama ]

Kunjungan ulang dalam 30 hari
27 dari 100 anggota kembali membeli
Lihat kelompok sebelumnya

Outlet asal        Anggota baru    Pembelian    Penukaran
Kemang                      62            84            7
Cipete                      38            61            4
[ Lihat transaksi ]
```

Dasbor mengutamakan kunjungan ulang. Bedakan label **Outlet asal anggota** dari **Outlet transaksi** pada rincian. Bila kelompok belum selesai diamati, tampilkan **Masih mengamati 38 anggota. Hasil lengkap tersedia …** dengan tanggal dari API. Ketika belum ada pembelian, sediakan aksi cetak QR. Filter outlet dan bulan dipertahankan di URL. Di HP, tumpuk angka utama dan ubah tabel menjadi baris ringkas yang dapat diperluas.

```text
/owner/transactions       /owner/program         /owner/outlets
[ Cari nomor struk ]      Aturan perolehan       Kemang   Aktif
[ Outlet ] [ Tanggal ]    Per item     Terkunci  Kasir 3  [ Kelola ]
KMG-0291   +2  −10        Hadiah        [ Ubah ] [ Undang kasir ]
[ Lihat rincian ]         Tampilan      [ Ubah ] [ Tambah outlet ]
[ Klaim susulan ]         [ Cetak QR ]           [ Lihat langganan ]
```

- **M7** membuka rincian struk, petugas, waktu, hadiah dan perubahan saldo. Pembatalan memperlihatkan dampak penuh, meminta alasan dan konfirmasi. Jika kurang saldo, tampilkan nomor kasus. Klaim susulan membuka scan baru, tanggal asli dan alasan. Hasil pencarian nihil menawarkan reset filter.
- **M8** memakai kembali formulir M2–M4. QR cetak menunjukkan nama merek, instruksi **Pindai untuk mengambil kartu** dan tautan pendaftaran. Perubahan hadiah mengingatkan dampak pada QR lama.
- **M9** menampilkan staf per outlet dan status langganan. Undangan menampilkan tautan sekali untuk disalin. Konfirmasi pencabutan akses menyebut kasir dan outlet. Saat kosong arahkan ke **Undang kasir**.

### A1–A3. Konsol platform

```text
/admin/merchants           /admin/billing        /admin/cases
[ Undang pemilik ]         Kemang                [ Terbuka ]
Merek       Status         Tarif per bulan       KMG-0291    Buka
Kopi Sela   Aktif          Akhir uji coba        Alasan koreksi
Teh Rona    Draf           [ Catat pembayaran ]  Catatan keputusan
[ Lihat kelompok pilot ]   [ Hentikan outlet ]   [ Selesaikan kasus ]
```

A1 menampilkan undangan, status dan hasil kelompok pilot agregat. A2 menampilkan referensi pembayaran, masa aktif dan daftar jatuh tempo. Stop terakhir memerlukan lokasi penukaran dan tinjauan tanggal arsip sebelum konfirmasi. A3 memperlihatkan perubahan yang diminta serta alasan penolakan otomatis. Keputusan admin tidak mengubah saldo. Saat antrean kosong, tampilkan **Tidak ada kasus terbuka**. Jika data telah berubah, minta muat ulang sebelum menyimpan keputusan.

## 5. Arahan animasi 3D

Kartu 3D hadir pada hasil transaksi pelanggan dan pratinjau desain. Daftar kartu, QR serta layar staf memakai DOM biasa. Saldo dan tombol tetap berupa HTML yang bisa dibaca pembaca layar.

| Waktu relatif terhadap hasil terverifikasi | Perubahan |
|---|---|
| 0–120 ms | Lepas QR, perbarui teks hasil dan kontrol segera. Beri satu pengumuman status melalui aria-live. |
| 120–320 ms | Kartu terangkat lembut dari posisi miring 6° ke depan. Gunakan geometri sudut membulat dengan ketebalan sekitar 1% lebar. |
| 320–500 ms | Cap terakhir mendarat sekali. Untuk banyak stamp, isi semua slot baru sekaligus. Untuk poin, tekankan perubahan angka. |
| 420–760 ms | Satu sapuan foil pada muka kartu, berhenti menghadap depan. Penukaran menampilkan biaya tanpa efek mendapat cap baru kecuali ada perolehan. |
| Setelahnya | Geser untuk memiringkan kartu maksimum ±10° per sumbu. Lepas untuk kembali ke tengah. Semua aksi tetap tersedia selama animasi. |

Gunakan React Three Fiber dan Three.js dengan satu Canvas, WebGL, `frameloop="demand"`, DPR 1–1,5 dan pencahayaan studio dari aset lokal. Muat modul dinamis setelah alur utama siap. Ubah transform melalui ref, invalidasi frame hanya selama animasi atau sentuhan. Jaga scroll vertikal dan hindari interaksi wajib. Lepaskan resource saat keluar. Jika Canvas belum siap ketika hasil datang, tampilkan kartu ringan tanpa mengulang animasi kemudian.

Saat WebGL gagal, context hilang atau performa buruk, gunakan kartu HTML dengan transform CSS ringan. Dalam mode reduced motion, gunakan hasil statis tanpa gerakan, tilt, atau kilau. Target uji awal minimal 30 fps pada Android kelas menengah saat bergerak dan tidak ada render berulang ketika diam. Aksi tidak pernah menunggu pemuatan 3D.

## 6. Arsitektur pengalaman

```mermaid
flowchart LR
  C[Browser pelanggan] --> N[Next.js Route Handlers]
  K[Browser kasir] --> N
  O[Pemilik dan admin] --> N
  N --> A[Supabase Auth]
  N --> D[(PostgreSQL dan RLS)]
  N --> S[Storage logo]
  D --> R[Realtime privat]
  R -. sinyal .-> C
  R -. sinyal .-> K
  C --> V[Canvas 3D atau HTML]
```

```mermaid
sequenceDiagram
  participant P as Pelanggan
  participant S as Server
  participant K as Kasir
  participant D as PostgreSQL
  P->>S: Buat sesi untuk kartu atau hadiah
  S->>D: Simpan hash dan batas waktu
  S-->>P: QR dan kode cadangan
  K->>S: Klaim QR pada outlet
  S->>D: Kunci sesi ke petugas
  S-->>K: Aturan dan biaya
  K->>S: Struk dan bagian berbayar
  S->>D: Periksa dan commit satu transaksi
  D-->>S: Hasil tersimpan
  S-->>K: Ringkasan final
  D-->>P: Sinyal privat perubahan
  P->>S: Baca status terverifikasi
  S-->>P: Saldo dan riwayat terbaru
```

### Pemeriksaan desain sebelum rilis

Uji lebar 320, 390, 768 dan 1280 px, pembesaran teks 200%, navigasi keyboard, fokus setelah error, pembaca layar, izin kamera, reduced motion dan kehilangan WebGL. Nama panjang tidak boleh menutupi angka atau QR. Gunakan perangkat nyata untuk kondisi terang, kartu warna ekstrem dan antrean dua HP. Bandingkan dengan [skenario rilis](PLAN.md).

Rujukan penerapan meliputi [Radix Colors](https://www.radix-ui.com/colors/docs/palette-composition/composing-a-palette), [Canvas dan fallback](https://r3f.docs.pmnd.rs/api/canvas), [render sesuai kebutuhan](https://r3f.docs.pmnd.rs/advanced/scaling-performance), serta [akses kamera browser](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
