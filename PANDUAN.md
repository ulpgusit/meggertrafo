# Panduan Megger Trafo ULP Gunungsitoli

## Memasang versi baru

Kerjakan berurutan. Backend dulu, baru halaman web, karena halaman baru tidak bisa mengirim ke backend lama.

1. **Cadangkan spreadsheet**: File > Buat salinan.
2. **Ganti backend**: di spreadsheet buka Ekstensi > Apps Script, hapus isi `Kode.gs`, lalu tempel isi `apps-script/Kode.gs`. Simpan.
3. **Jalankan `setupAwal`** sekali dari editor dan setujui izinnya. Di log harus tertulis jumlah laporan yang terbaca.
4. **Terapkan**: Terapkan > Kelola deployment > ikon pensil > Versi: **Versi baru** > Terapkan. Pastikan akses "Siapa saja". Jangan membuat deployment baru, supaya alamat `/exec` tidak berubah. Bila alamatnya berubah, ganti `SCRIPT_URL` di baris atas `app.js`.
5. **Unggah halaman web** ke tempat yang sama dengan sebelumnya: `index.html`, `style.css`, `app.js`, `sw.js`, `manifest.webmanifest`, dan semua gambar.
6. Buka aplikasi sekali saat ada sinyal di setiap HP. Setelah itu aplikasi bisa dibuka tanpa sinyal.

Kirim satu laporan percobaan, lalu batalkan dari halaman Tindak lanjut atau Monitoring.

## Alur kerja

| Status | Artinya | Siapa |
|---|---|---|
| Belum Ditindaklanjuti | Trafo kontak, baru diterima | dari petugas |
| Diajukan | Permintaan trafo atau pekerjaan diajukan | TL |
| Disetujui / Ditolak | Hasil persetujuan, dicatat dengan keterangan | pemegang PIN |
| Dalam Proses | Sedang dikerjakan | TL |
| Selesai | Merk, nomor seri, dan foto trafo pengganti sudah terisi | TL |
| Tidak Perlu Tindakan | Hasil ukur tidak kontak, menjadi arsip | otomatis |
| Dibatalkan | Salah input, tidak ikut dihitung | TL |

Penggantian trafo harus diajukan dan disetujui dulu. Perbaikan dan relokasi boleh langsung dikerjakan.

## Sheet

- **Laporan_Megger**: satu baris per laporan. Kolom dikenali dari judulnya, jadi urutannya bebas, tetapi jangan mengganti judulnya. Aplikasi membaca kolom `JSON_DATA`, sehingga mengubah sel lain secara manual tidak mengubah isi aplikasi.
- **Riwayat_Tindakan**: dibuat otomatis. Setiap perubahan dicatat dengan waktu, status, keterangan, dan nama pemegang PIN.
- **PIN**: daftar PIN yang ada tetap berlaku. Agar riwayat mencatat nama, pakai judul kolom `PIN | Nama | Peran`. Peran `MONITORING` hanya bisa melihat.
- **Daftar_Ukur_Megger** dan **Daftar_Penyulang**: tetap seperti sebelumnya.

## Yang perlu diketahui

- Foto disimpan di Drive > TEKNIK > FOTO MEGGER TRAFO dan bisa dilihat siapa saja yang memegang tautannya. Tanpa itu foto tidak tampil di laporan.
- Batas nilai rendah adalah 1 GΩ untuk semua titik (`BATAS_GOHM` di `app.js`).
