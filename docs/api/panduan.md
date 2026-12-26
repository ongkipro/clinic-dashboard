# Panduan menyambungkan situs klinik

Untuk pembuat situs sebuah klinik yang memakai KlinikMu. Kontrak lengkapnya ada di `openapi.json`, dibaca tanpa kunci dari `https://<host-booking>/api/v1/public/clinic/openapi.json` (berkas sumber: `src/modules/public-api/openapi.json`). Host booking diberikan KlinikMu bersama izinnya. Alamat situs klinik sendiri tidak melayani API ini.

## Pilih cara yang paling ringan

| Kebutuhan | Cara | Kunci |
|---|---|---|
| Tombol booking di situs yang sudah ada | Tautan atau tombol dari Situs Klinik, bagian Tautan Booking | Tidak perlu |
| Menampilkan perawatan, cabang, dokter, dan jam kosong | API baca dari halaman web | Kunci halaman web `kmb_…` |
| Formulir booking sendiri | API booking dari server situs | Kunci server `kms_…` |

### Tautan dan tombol

```html
<a href="https://nama-klinik.klinikmu.id/booking?layanan=facial&amp;cabang=pusat&amp;sumber=web" target="_blank" rel="noopener">Buat Janji</a>
```

`layanan`, `cabang`, dan `dokter` memakai slug yang sama dengan API. Semuanya boleh dihilangkan.

Tidak ada versi iframe. Halaman booking menolak dibingkai supaya tidak bisa dipakai situs tiruan, dan peramban memblokir cookie serta pemeriksaan pengunjung di dalam bingkai situs lain.

## Kunci

1. KlinikMu membuka izin Sambungan API untuk klinik itu.
2. Owner atau Admin Pusat membuat kunci di Situs Klinik, bagian Sambungan API. Kunci tampil sekali, berlaku paling lama satu tahun, dan klinik bisa mencabutnya kapan saja. Berhentinya langsung.
3. Untuk mengganti kunci tanpa jeda: buat yang baru, pasang, lalu cabut yang lama.

Kunci halaman web memang terlihat oleh pengunjung. Karena itu kunci ini hanya membaca, dan hanya jalan dari alamat https yang didaftarkan. Kunci server tidak boleh ada di halaman web, aplikasi, atau repositori. Panggilan dengan kunci server yang membawa header `Origin` ditolak.

Kunci menentukan kliniknya. Jangan mengirim slug atau nomor klinik: panggilannya ditolak dengan 400.

## Membaca

```js
const r = await fetch("https://<host-booking>/api/v1/public/clinic/treatments", { headers: { "X-Klinik-Key": "<kunci halaman web>" } });
const { data } = await r.json();
```

- Nama, logo, alamat, dan versi teks kebijakan ada di `/site`. Tulis alamat panggilan tanpa garis miring di ujungnya.
- Harga bertipe `amount` atau `consultation`. Untuk `consultation`, tampilkan `text` apa adanya dan jangan menulis angka.
- Bila `contraindications` terisi, tampilkan utuh di halaman perawatan itu.
- Bagian yang dimatikan klinik menjawab 404.
- Jawaban tidak boleh disimpan bersama untuk banyak pengunjung lebih dari beberapa menit. Klinik bisa mengubah atau menurunkan isinya kapan saja.

Jam kosong, paling banyak tujuh hari sekali panggil:

```sh
curl -H "Authorization: Bearer $KLINIK_KEY" "https://<host-booking>/api/v1/public/clinic/slots?treatment=facial&branch=pusat&date=2027-01-04&days=7"
```

## Membuat janji

Perlu kunci server dengan izin Membuat janji. KlinikMu lebih dulu memasukkan alamat situs ke pemeriksaan pengunjung (Cloudflare Turnstile). Sebelum itu, izin ini tidak bisa dibuat.

1. `GET /booking-terms`: tampilkan DP, tautan kebijakan privasi, dan syarat pembatalan sebelum pasien mengirim formulir. Pasang Turnstile dengan `human_check_site_key`.
2. `POST /bookings`: kirim data pasien. Pasien menerima kode lewat WhatsApp. Simpan `booking_token` di server.
3. `POST /bookings/code` bila pasien minta kode lagi, paling cepat 60 detik setelah yang terakhir.
4. `POST /bookings/confirm` dengan kode dari pasien. Janji baru ada setelah langkah ini.

```sh
curl -X POST "https://<host-booking>/api/v1/public/clinic/bookings" \
  -H "Authorization: Bearer $KLINIK_KEY" -H "Content-Type: application/json" -H "Idempotency-Key: 5f0c1a52-6f0e-4d1b-9a53-1a2b3c4d5e6f" \
  -d '{"treatment":"facial","branch":"pusat","starts_at":"2027-01-04T02:00:00Z","name":"Pasien Contoh","whatsapp":"081200000000","birth_date":"1994-05-02","sex":"female","privacy_version":1,"human_check":"<token Turnstile>","visitor_ip":"203.0.113.20"}'

curl -X POST "https://<host-booking>/api/v1/public/clinic/bookings/confirm" \
  -H "Authorization: Bearer $KLINIK_KEY" -H "Content-Type: application/json" -H "Idempotency-Key: 0b8e7a1d-2c3f-4a5b-8c6d-7e8f9a0b1c2d" \
  -d '{"booking_token":"<booking_token>","code":"123456"}'
```

`Idempotency-Key` baru untuk setiap langkah, dan sama persis saat mengulang langkah yang sama, misalnya setelah koneksi putus. Pengulangan mendapat jawaban yang sama dan tidak membuat janji kedua.

`status` pada jawaban terakhir: `confirmed` berarti janji sudah pasti, `held` berarti menunggu DP sampai `hold_until`.

## Bila ditolak

Semua penolakan berbentuk `application/problem+json`. Pakai `code` di program Anda. `detail` boleh ditampilkan ke pasien.

| Status | Artinya | Yang dilakukan |
|---|---|---|
| 400 | Isian salah atau tidak dikenal, lihat `fields` | Perbaiki isian |
| 401 | Kunci salah, berakhir, atau dicabut | Minta kunci baru ke klinik |
| 403 | Izin atau alamat tidak cocok, atau API ditutup | Periksa izin kunci |
| 404 | Tidak terbit atau tidak ada | Ambil daftar lagi |
| 409 | Jam sudah terisi, teks privasi berganti, atau Idempotency-Key dipakai untuk isi lain | Baca `detail`, lalu mulai dari langkah yang sesuai |
| 410 | Permintaan booking sudah berakhir | Mulai lagi |
| 422 | Kode salah, lihat `attempts_remaining` | Minta pasien memeriksa kodenya |
| 429 | Terlalu sering | Tunggu sebanyak `Retry-After` detik |
| 503 | Kode belum terkirim atau layanan terganggu | Coba lagi dengan Idempotency-Key baru. Untuk `/bookings/code`, tunggu satu menit; kode sebelumnya tetap berlaku |

Batas per menit: kunci halaman web 60 bacaan dan 20 pencarian jam per pengunjung, kunci server 300 bacaan, 60 pencarian jam, dan 20 langkah booking. Sisanya ada di `RateLimit-Remaining`. Panggilan yang ditolak dengan 401, atau 403 karena alamat, juga dihitung: 30 per menit dari satu alamat.

Permintaan kode punya batas sendiri dalam 15 menit: 5 untuk satu nomor WhatsApp, 20 untuk satu `visitor_ip`, dan 200 untuk satu klinik. Isi `visitor_ip` dengan alamat pengunjung, bukan alamat server Anda, supaya pengunjung lain tidak ikut tertahan.

## Yang tidak ada di API ini

- Membaca, mengubah, atau membatalkan janji.
- Data pasien, rekam medis, staf, stok, keuangan, dan harga yang belum terbit.

Jangan menulis nama, nomor WhatsApp, tanggal lahir, kode, atau kunci ke log. Jangan memasang piksel iklan atau perekam sesi di halaman formulir booking.
