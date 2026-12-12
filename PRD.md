# PRD — Dompet loyalty untuk kedai kopi dan minuman

**Versi 1.0 · Pilot Indonesia · 13 Desember 2026**

Pelanggan cukup membuka satu dompet di browser untuk mengumpulkan stamp atau poin dari berbagai kedai. Setiap merek memiliki program sendiri. Pemilik dapat melihat berapa banyak anggota yang kembali membeli, termasuk di cabang berbeda.

## 1. Masalah dan hipotesis

| Pengguna | Masalah yang akan diuji | Hasil yang diinginkan |
|---|---|---|
| Pelanggan | Kartu fisik mudah tertinggal. Mengunduh aplikasi setiap merek menambah langkah saat mengantre. | Dapat kartu dan progres sejak pembelian pertama, bisa mencari kartu lama dan memahami sisa menuju hadiah. |
| Kasir | Pencatatan tambahan memperlambat layanan dan menyulitkan koreksi ketika salah input. | Satu scan untuk mengenali tindakan, satu ringkasan untuk dikonfirmasi, satu nomor struk untuk dilacak. |
| Pemilik | Jumlah kartu beredar belum menjelaskan frekuensi kunjungan ulang. | Dapat membandingkan kelompok pelanggan baru, memantau outlet dan menelusuri transaksi. |
| Admin platform | Pilot beberapa merek membutuhkan kendali akses, penagihan dan penanganan sengketa. | Mengundang pemilik, mengelola outlet berlangganan dan menuntaskan kasus dengan jejak keputusan. |

Hipotesis pilot adalah kemudahan memperoleh kartu dan progres yang terlihat akan mendorong pelanggan kembali. Angka selama pilot menunjukkan perilaku anggota yang tercatat. Pengaruh kausal program terhadap penjualan memerlukan studi lanjutan dengan pembanding.

## 2. Sasaran dan cara mengukurnya

**Metrik utama** adalah persentase keanggotaan baru yang melakukan pembelian berbayar lagi pada hari kalender ke-1 hingga ke-30 di merek yang sama.

1. Satu pasangan pelanggan dan merek dihitung satu kali. Tamu ikut dihitung. Setelah penggabungan, gunakan identitas keanggotaan akhir beserta seluruh riwayatnya.
2. Hari 0 ialah tanggal pembelian berbayar sah pertama. Pendaftaran saja, penukaran gratis, transaksi batal, dan transfer saldo tidak dihitung. Pembelian di bawah kelipatan poin tetap dihitung.
3. Gunakan zona waktu outlet pertama untuk seluruh jendela pelanggan itu. Dua struk pada hari 0 hanya memberi satu anggota baru. Pembelian di cabang lain dari merek yang sama tetap sah.
4. Kelompok acuan platform terdiri dari 100 keanggotaan pertama, diurutkan menurut waktu pembelian pertama lalu ID keanggotaan. Tampilkan jumlah terkumpul dan tanggal kesiapan. Terbitkan persentase jika 100 anggota telah melewati akhir hari ke-30.
5. Hitung `100 × anggota yang kembali / anggota kelompok`. Bandingkan dengan kelompok 100 berikutnya. Koreksi, penggabungan, dan klaim susulan memicu penghitungan ulang dengan waktu pembaruan terlihat.
6. Pemilik hanya melihat kelompok mereknya sendiri, dibagi menurut bulan pembelian pertama. Filter outlet memilih tempat pembelian awal. Tampilkan hasil kelompok yang selesai dan jumlah yang masih diamati secara terpisah.

**Contoh uji.** Dina membeli di Kemang pada 1 Januari pukul 09.00 WIB dan 17.00 WIB. Ia kembali ke cabang Cipete pada 31 Januari. Dina terhitung kembali satu kali. Pembelian pertama pada 1 Februari setelah 1 Januari berada di luar jendela tersebut.

**Metrik pendamping** meliputi anggota baru, transaksi berbayar, penukaran, tingkat penyelesaian scan, dan waktu dari QR terbaca hingga konfirmasi. Catat penggunaan kode cadangan dan koreksi untuk menemukan hambatan di kasir. Pilot membangun angka acuan terlebih dahulu. Belum ada target persentase komersial yang disepakati.

## 3. Model bisnis dan batas layanan

- Pelanggan gratis. Merchant membayar langganan bulanan per outlet. Satu merchant mewakili satu merek.
- Admin mengundang pemilik, menetapkan tarif rupiah dan tanggal akhir uji coba per outlet, lalu mencatat pembayaran manual. Tarif dan durasi uji coba belum dipatok.
- Outlet yang berhenti berlangganan tidak melayani transaksi baru selama cabang lain masih aktif. Saldo pelanggan tetap berlaku di cabang aktif.
- Saat outlet terakhir berhenti, seluruh program memasuki periode penukaran 30 hari sejak pengumuman. Pemilik menunjuk outlet pelaksana sebelum penutupan. Tanggal akhir dan lokasi terlihat pada kartu. Tidak ada anggota atau perolehan baru selama periode ini.
- Setelah batas waktu, kartu diarsipkan dengan riwayat dan saldo terakhir untuk referensi. Saldo tidak dapat digunakan lagi. Admin memastikan komitmen penukaran disetujui merchant sebelum pilot.

## 4. Cerita pengguna dan syarat penerimaan

| ID | Kebutuhan | Bukti selesai |
|---|---|---|
| P01 | Sebagai pelanggan baru, saya ingin ikut tanpa membuat akun lebih dahulu. | Scan QR pendaftaran, tinjau aturan, ketuk **Ambil kartu** dan tunjukkan QR pribadi. Membuka ulang tautan tidak menggandakan kartu. |
| P02 | Saya ingin membawa semua kartu dalam satu dompet. | Kartu terakhir digunakan ada di depan. Pencarian dan ketukan tepi kartu langsung membuka QR merek yang dipilih. Saldo antarmerek terpisah. |
| P03 | Saya ingin mengamankan dompet di HP lain. | Google atau OTP email memulihkan dompet. Penggabungan menampilkan rincian per merek dan memerlukan persetujuan. Tamu diberi peringatan risiko kehilangan sesi browser. |
| P04 | Saya ingin mengetahui manfaat pembelian sekarang. | Saldo, perubahan, dan hadiah tersedia muncul setelah konfirmasi server. Animasi cap dan foil dapat dilewati. |
| P05 | Saya ingin memilih hadiah atau terus menabung. | Katalog memisahkan hadiah siap ditukar dan yang masih perlu ditabung. Tidak ada pemotongan sebelum konfirmasi kasir. |
| P06 | Sebagai kasir, saya ingin memindai sekali untuk satu struk. | QR atau kode cadangan membuka formulir sesuai aturan. Satu hadiah dan perolehan atas bagian berbayar dapat diproses bersama. |
| P07 | Saya ingin memeriksa transaksi ketika koneksi bermasalah. | Status yang belum pasti bisa diperiksa kembali. Pengiriman ulang tidak mengubah saldo dua kali. |
| P08 | Sebagai pemilik, saya ingin menyiapkan program tanpa bantuan teknis. | Draf empat langkah, simulasi pembelian, pratinjau kartu, aktivasi, undangan kasir, serta QR pendaftaran siap cetak tersedia. |
| P09 | Saya ingin memeriksa aktivitas semua cabang. | Dasbor menampilkan kunjungan ulang, transaksi dan penukaran. Pemilik bisa memfilter outlet serta menelusuri struk tanpa akses ke email pelanggan. |
| P10 | Saya ingin memperbaiki kesalahan. | Hanya pemilik bisa membatalkan transaksi utuh dengan alasan atau mencatat klaim susulan berdasarkan struk. Kekurangan saldo membuat kasus tinjauan. |
| P11 | Sebagai admin, saya ingin mengoperasikan pilot. | Undangan, riwayat pembayaran, status outlet, masa penukaran dan keputusan kasus dapat diaudit. |

## 5. Aturan program

| Pilihan saat pembuatan | Dasar perolehan | Contoh hasil |
|---|---|---|
| Stamp per struk | Satu struk dengan setidaknya satu item berbayar yang memenuhi syarat | Tiga kopi dalam satu struk mendapat 1 stamp. |
| Stamp per item | Jumlah item berbayar yang memenuhi syarat | Tiga kopi mendapat 3 stamp. |
| Poin per kelipatan | Nilai bersih yang memenuhi syarat setelah diskon, dibulatkan ke bawah per struk | Rp27.000 pada aturan 1 poin per Rp5.000 mendapat 5 poin. Sisa Rp2.000 tidak dibawa. |

- Merek memilih satu aturan untuk semua cabang. Setelah transaksi pertama, jenis dan parameter perolehan dikunci selama pilot agar nilai saldo konsisten.
- Saldo tidak kedaluwarsa selama program aktif. Dari 9 stamp ditambah 3, pelanggan memiliki 12. Menukar hadiah 10 menyisakan 2.
- Hadiah dapat berupa produk, peningkatan ukuran atau potongan rupiah tetap. Kasir menerapkan manfaat di sistem kasir kedai. Aplikasi loyalty mencatat manfaat dan biaya saldonya.
- Satu hadiah per struk. Biayanya harus dapat ditutup oleh saldo sebelum transaksi. Item gratis dan bagian yang didiskon tidak menambah progres.
- Tanpa integrasi POS, bukti pembelian diperiksa oleh staf. Keunikan nomor struk membantu mencegah pencatatan ganda, tetapi keaslian struk perlu diperiksa merchant.

## 6. Di luar pilot

Aplikasi native, integrasi POS dan scanner barcode 1D, pembayaran otomatis, antrean transaksi offline, pengumpulan stamp dan poin bersamaan, tingkatan anggota, penukaran lintas merek, transfer antarpelanggan, editor desain bebas, kampanye pemasaran, dan mata uang asing ditunda.

## 7. Kesiapan pilot

Mulai dengan uji internal dua merek dan dua cabang pada salah satu merek. Aktifkan satu outlet undangan sesudah alur dua HP, pembatasan akses, koreksi, dan pemulihan transaksi lolos. Perluas secara bertahap. Hentikan sementara transaksi terdampak bila ada saldo ganda, kebocoran antarmerek atau selisih pembukuan.

Baca [pengalaman tiap layar](DESIGN.md), [kontrak teknis](SPEC.md), dan [tahap pengujian](PLAN.md) untuk menerjemahkan syarat penerimaan ini ke pekerjaan pengembangan.
