// ============================================================================
// MEGGER TRAFO DISTRIBUSI - backend Google Apps Script
// PT PLN (Persero) UID Sumatera Utara - UP3 Nias - ULP Gunungsitoli
//
// Setelah menempel kode ini:
//   1. Jalankan fungsi setupAwal() sekali dari editor (setujui izinnya).
//   2. Terapkan > Kelola deployment > Edit (pensil) > Versi baru > Terapkan.
//      Dengan cara itu alamat /exec tetap sama.
// ============================================================================

const SPREADSHEET_ID = ""; // Kosongkan jika script terikat langsung ke spreadsheet
const ROOT_FOLDER_NAME = "TEKNIK";
const SUB_FOLDER_NAME = "FOTO MEGGER TRAFO";

const SHEET_LAPORAN = "Laporan_Megger";
const SHEET_MASTER_ITEM = "Daftar_Ukur_Megger";
const SHEET_PENYULANG = "Daftar_Penyulang";
const SHEET_PIN = "PIN";
const SHEET_RIWAYAT = "Riwayat_Tindakan";

const ST = {
  BELUM: "Belum Ditindaklanjuti",
  TIDAK_PERLU: "Tidak Perlu Tindakan",
  DIAJUKAN: "Diajukan",
  DISETUJUI: "Disetujui",
  DITOLAK: "Ditolak",
  PROSES: "Dalam Proses",
  SELESAI: "Selesai",
  BATAL: "Dibatalkan"
};

const JENIS_GANTI = "Ganti Trafo Baru";

// Perpindahan status yang diizinkan. Aksi "simpan" tidak mengubah status.
const AKSI = {
  simpan: { catatan: "Data tindak lanjut diperbarui" },
  ajukan: { dari: [ST.BELUM, ST.TIDAK_PERLU, ST.DITOLAK], ke: ST.DIAJUKAN, catatan: "Tindak lanjut diajukan" },
  setujui: { dari: [ST.DIAJUKAN], ke: ST.DISETUJUI, catatan: "Pengajuan disetujui" },
  tolak: { dari: [ST.DIAJUKAN], ke: ST.DITOLAK, wajibKeterangan: true, catatan: "Pengajuan ditolak" },
  kerjakan: { dari: [ST.BELUM, ST.TIDAK_PERLU, ST.DISETUJUI], ke: ST.PROSES, catatan: "Pekerjaan dimulai" },
  selesai: { dari: [ST.PROSES], ke: ST.SELESAI, catatan: "Pekerjaan selesai" },
  bukaKembali: { dari: [ST.SELESAI, ST.BATAL], ke: ST.BELUM, wajibKeterangan: true, catatan: "Laporan dibuka kembali" },
  batalkan: { dari: [ST.BELUM, ST.TIDAK_PERLU], ke: ST.BATAL, wajibKeterangan: true, catatan: "Laporan dibatalkan" }
};

// Kolom dicari berdasarkan NAMA judulnya, bukan nomor urut. Urutan kolom di
// spreadsheet boleh diubah dan kolom tambahan boleh disisipkan.
// [kunci, judul baku, judul lain yang juga dikenali]
const KOLOM = [
  ["id", "ID Laporan", ["ID"]],
  ["timestamp", "Timestamp", ["Waktu Kirim", "Waktu Input"]],
  ["unit", "Unit", ["ULP"]],
  ["tanggal", "Tanggal", ["Tanggal Pengukuran", "Tanggal Ukur"]],
  ["jamPengukuran", "Jam Pengukuran", ["Jam", "Jam Ukur"]],
  ["kodeGardu", "Kode Gardu", ["Gardu", "No Gardu", "Nomor Gardu"]],
  ["lokasiDesa", "Lokasi Desa", ["Lokasi", "Desa", "Lokasi Trafo", "Lokasi Trafo (Desa)", "Alamat"]],
  ["penyulang", "Penyulang", ["Feeder"]],
  ["petugas", "Petugas", ["Petugas Ukur", "Nama Petugas"]],
  ["merk", "Merk", ["Merek", "Merk Trafo"]],
  ["nomorSerial", "Nomor Serial", ["No Serial", "No. Seri", "Nomor Seri", "Serial", "Nomor Serial Trafo"]],
  ["kapasitasKva", "Kapasitas (kVA)", ["Kapasitas", "Daya (kVA)"]],
  ["tahunPembuatan", "Tahun Pembuatan", ["Tahun"]],
  ["teganganUjiVolt", "Tegangan Uji (V)", ["Tegangan Uji", "Tegangan Uji (Volt)"]],
  ["hasilDeteksi", "Hasil Deteksi", ["Deteksi", "Hasil"]],
  ["catatan", "Catatan", ["Catatan Pengukuran", "Catatan Megger", "Catatan Pengukuran Megger"]],
  ["status", "Status Tindak Lanjut", ["Status TL", "Status"]],
  ["jenis", "Jenis Penanganan", ["Jenis Tindak Lanjut", "Penanganan"]],
  ["foto", "Link Foto Drive", ["Link Foto", "Foto Drive", "Link Drive"]],
  ["json", "JSON_DATA", ["JSON", "Data JSON", "Raw JSON", "Payload"]]
];

const JUDUL_RIWAYAT = ["Waktu", "ID Laporan", "Kode Gardu", "Kegiatan", "Status Sebelum", "Status Sesudah", "Jenis Penanganan", "Keterangan", "Oleh"];

// ---------------------------------------------------------------- pintu masuk

function doGet(e) {
  return tangani_(function () {
    const p = (e && e.parameter) || {};
    if (p.action === "getMasterData") return masterData_();
    return { ok: true, message: "Backend Megger Trafo aktif." };
  });
}

function doPost(e) {
  return tangani_(function () {
    const b = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    switch (b.action) {
      // Petugas (tanpa PIN)
      case "getMasterData": return masterData_();
      case "getGardu": return dataGardu_(b.kode);
      case "uploadPhoto": return unggahFoto_(b);
      case "saveMeasurement": return simpanPengukuran_(b.payload || {});
      // Team Leader / manajemen (wajib PIN)
      case "verifyPin": return verifikasiPin_(b);
      case "listReports": wajibPin_(b); return daftarLaporan_();
      case "getReport": wajibPin_(b); return detailLaporan_(b.id);
      case "saveFollowUp": return simpanTindakLanjut_(b, wajibPin_(b));
    }
    throw new Error("Perintah tidak dikenal: " + b.action);
  });
}

function tangani_(fn) {
  let hasil;
  try {
    hasil = fn();
  } catch (err) {
    hasil = { ok: false, message: err.message || String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(hasil)).setMimeType(ContentService.MimeType.JSON);
}

function spreadsheet_() {
  return SPREADSHEET_ID.trim() ? SpreadsheetApp.openById(SPREADSHEET_ID.trim()) : SpreadsheetApp.getActiveSpreadsheet();
}

function teks_(v) {
  return v === null || v === undefined ? "" : String(v).trim();
}

function denganKunci_(fn) {
  const kunci = LockService.getScriptLock();
  kunci.waitLock(25000);
  try {
    const hasil = fn();
    SpreadsheetApp.flush();
    return hasil;
  } finally {
    kunci.releaseLock();
  }
}

// ------------------------------------------------------------------------ PIN

/**
 * Sheet PIN boleh hanya berisi PIN (seperti sebelumnya), atau memakai judul
 * kolom PIN | Nama | Peran. Peran "MONITORING" hanya bisa melihat.
 */
function cariPin_(pin) {
  const dicari = teks_(pin);
  if (!dicari) return null;
  const sh = spreadsheet_().getSheetByName(SHEET_PIN);
  if (!sh || sh.getLastRow() < 1) {
    throw new Error("Sheet PIN belum diisi. Tambahkan PIN di spreadsheet terlebih dahulu.");
  }
  const data = sh.getDataRange().getDisplayValues();
  const judul = data[0].map(function (x) { return teks_(x).toLowerCase(); });
  const kPin = judul.indexOf("pin");
  const kNama = judul.indexOf("nama");
  const kPeran = judul.indexOf("peran");

  for (let r = kPin >= 0 ? 1 : 0; r < data.length; r++) {
    const cocok = kPin >= 0
      ? teks_(data[r][kPin]) === dicari
      : data[r].some(function (c) { return teks_(c) === dicari; });
    if (!cocok) continue;
    const peran = kPin >= 0 && kPeran >= 0 ? teks_(data[r][kPeran]).toUpperCase() : "";
    return {
      nama: (kPin >= 0 && kNama >= 0 && teks_(data[r][kNama])) || "Pemegang PIN",
      hanyaLihat: peran.indexOf("MONITOR") === 0 || peran.indexOf("LIHAT") === 0
    };
  }
  return null;
}

function wajibPin_(b) {
  const cache = CacheService.getScriptCache();
  const gagal = Number(cache.get("pin_gagal") || 0);
  if (gagal >= 30) throw new Error("Terlalu banyak percobaan PIN yang salah. Coba lagi 10 menit lagi.");
  const user = cariPin_(b.pin);
  if (!user) {
    cache.put("pin_gagal", String(gagal + 1), 600);
    Utilities.sleep(700);
    throw new Error("PIN salah atau tidak terdaftar.");
  }
  return user;
}

function verifikasiPin_(b) {
  const user = wajibPin_(b);
  return { ok: true, nama: user.nama, hanyaLihat: user.hanyaLihat };
}

// ---------------------------------------------------------------- master data

function masterData_() {
  const ss = spreadsheet_();
  const mati = function (v) { return ["TIDAK", "NO", "FALSE"].indexOf(teks_(v).toUpperCase()) >= 0; };
  const items = [];
  const penyulang = [];

  const shItem = ss.getSheetByName(SHEET_MASTER_ITEM);
  if (shItem && shItem.getLastRow() >= 2) {
    shItem.getDataRange().getValues().slice(1).forEach(function (r, i) {
      if (!teks_(r[0]) || !teks_(r[2]) || mati(r[5])) return;
      items.push({
        id: teks_(r[0]),
        category: teks_(r[1]) || "Lainnya",
        label: teks_(r[2]),
        unit: teks_(r[3]) || "GΩ",
        requirePhoto: !mati(r[4]),
        order: i + 1
      });
    });
  }

  const shPyl = ss.getSheetByName(SHEET_PENYULANG);
  if (shPyl && shPyl.getLastRow() >= 2) {
    shPyl.getDataRange().getDisplayValues().slice(1).forEach(function (r) {
      const n = teks_(r[0]);
      if (n && penyulang.indexOf(n) < 0) penyulang.push(n);
    });
  }
  return { ok: true, items: items, penyulang: penyulang };
}

// ------------------------------------------------------------- sheet laporan

function normJudul_(s) {
  return teks_(s).toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Mengembalikan sheet laporan dan peta kunci -> indeks kolom (mulai 0). */
function sheetLaporan_() {
  const ss = spreadsheet_();
  let sh = ss.getSheetByName(SHEET_LAPORAN);
  if (!sh) sh = ss.insertSheet(SHEET_LAPORAN);
  const lebar = sh.getLastColumn();
  const judul = lebar ? sh.getRange(1, 1, 1, lebar).getDisplayValues()[0].map(normJudul_) : [];
  const peta = {};
  const kurang = [];

  KOLOM.forEach(function (k) {
    const nama = [k[1]].concat(k[2]).map(normJudul_);
    let idx = -1;
    for (let i = 0; i < nama.length && idx < 0; i++) idx = judul.indexOf(nama[i]);
    if (idx >= 0) peta[k[0]] = idx;
    else {
      peta[k[0]] = lebar + kurang.length;
      kurang.push(k[1]);
    }
  });

  if (kurang.length) {
    const perlu = lebar + kurang.length;
    if (perlu > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), perlu - sh.getMaxColumns());
    sh.getRange(1, lebar + 1, 1, kurang.length).setValues([kurang]);
    sh.setFrozenRows(1);
  }
  return { sh: sh, peta: peta };
}

function selTeks_(v, pola) {
  if (Object.prototype.toString.call(v) === "[object Date]") {
    return Utilities.formatDate(v, spreadsheet_().getSpreadsheetTimeZone(), pola || "yyyy-MM-dd");
  }
  return teks_(v);
}

function uraiJson_(v) {
  if (typeof v !== "string" || v.charAt(0) !== "{") return null;
  try {
    const o = JSON.parse(v);
    return o && typeof o === "object" && (o.id || o.kodeGardu) ? o : null;
  } catch (e) {
    return null;
  }
}

function barisKeRekaman_(row, peta) {
  let rec = uraiJson_(row[peta.json]);
  for (let i = 0; i < row.length && !rec; i++) rec = uraiJson_(row[i]);

  if (!rec) {
    // Tidak ada JSON: rakit dari kolom. Baris versi lama yang tergeser dikenali
    // dari kolom Kode Gardu yang berisi nama unit ("ULP ...").
    let p = peta;
    if (/^ULP\b/i.test(teks_(row[peta.kodeGardu]))) {
      p = {
        timestamp: 1, unit: 2, tanggal: 3, jamPengukuran: 4, kodeGardu: 5, lokasiDesa: 6, penyulang: 7,
        petugas: 8, merk: 9, nomorSerial: 10, kapasitasKva: 11, tahunPembuatan: 12, teganganUjiVolt: 13,
        hasilDeteksi: 14, catatan: 15, status: 16
      };
    }
    rec = {};
    ["timestamp", "unit", "kodeGardu", "lokasiDesa", "penyulang", "petugas", "merk", "nomorSerial",
      "kapasitasKva", "tahunPembuatan", "teganganUjiVolt", "hasilDeteksi", "catatan"].forEach(function (k) {
      rec[k] = selTeks_(row[p[k]], k === "timestamp" ? "yyyy-MM-dd'T'HH:mm:ssXXX" : "yyyy-MM-dd");
    });
    rec.tanggal = selTeks_(row[p.tanggal], "yyyy-MM-dd");
    rec.jamPengukuran = selTeks_(row[p.jamPengukuran], "HH:mm");
    rec.tindakLanjut = { status: teks_(row[p.status]), jenis: p.jenis === undefined ? "" : teks_(row[p.jenis]) };
  }

  rec.id = teks_(row[peta.id]) || teks_(rec.id);
  const tl = rec.tindakLanjut = rec.tindakLanjut || {};
  const dikenal = Object.keys(ST).some(function (k) { return ST[k] === tl.status; });
  if (!dikenal) tl.status = ST.BELUM;
  if (tl.status === ST.BELUM && rec.hasilDeteksi === "Tidak kontak" && !tl.updatedAt) tl.status = ST.TIDAK_PERLU;
  return rec;
}

function semuaLaporan_(S) {
  const akhir = S.sh.getLastRow();
  if (akhir < 2) return [];
  return S.sh.getRange(2, 1, akhir - 1, S.sh.getLastColumn()).getValues()
    .map(function (row, i) { return { baris: i + 2, kosong: !teks_(row[S.peta.id]), rec: barisKeRekaman_(row, S.peta) }; })
    .filter(function (x) { return !x.kosong; });
}

function tulisLaporan_(S, baris, rec) {
  const json = JSON.stringify(rec);
  if (json.length > 49000) throw new Error("Isi laporan terlalu panjang untuk satu sel. Persingkat kronologis atau catatan.");
  const tl = rec.tindakLanjut || {};
  const nilai = Object.assign({}, rec, { status: tl.status, jenis: tl.jenis, foto: tautanFoto_(rec), json: json });
  if (baris > S.sh.getMaxRows()) S.sh.insertRowsAfter(S.sh.getMaxRows(), 50);

  KOLOM.forEach(function (k) {
    let v = teks_(nilai[k[0]]);
    if (/^[=+]/.test(v)) v = "'" + v; // jangan sampai dianggap rumus
    // Format teks: tanggal, jam, dan nol di depan nomor seri tidak diubah Sheets.
    S.sh.getRange(baris, S.peta[k[0]] + 1).setNumberFormat("@").setValue(v);
  });
}

// ----------------------------------------------------------------------- foto

function folder_(induk, nama) {
  const it = induk.getFoldersByName(nama);
  return it.hasNext() ? it.next() : induk.createFolder(nama);
}

function amanNama_(s, cadangan) {
  return teks_(s).replace(/[\\\/:*?"<>|]+/g, "_").slice(0, 80) || cadangan;
}

function folderFoto_(reportId) {
  const megger = folder_(folder_(DriveApp.getRootFolder(), ROOT_FOLDER_NAME), SUB_FOLDER_NAME);
  return folder_(megger, amanNama_(reportId, "LAPORAN"));
}

/** Satu foto per permintaan. Aman diulang: pid yang sama tidak membuat file ganda. */
function unggahFoto_(b) {
  const cocok = teks_(b.dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!cocok) throw new Error("Format foto tidak dikenali.");
  if (cocok[2].length > 11000000) throw new Error("Ukuran foto terlalu besar.");
  const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[cocok[1]];
  const nama = amanNama_(b.reportId, "LAPORAN") + "_" + amanNama_(b.label, "Foto") + "_" +
    amanNama_(b.pid, String(Date.now())) + "." + ext;
  const folder = folderFoto_(b.reportId);
  const lama = folder.getFilesByName(nama);
  const file = lama.hasNext() ? lama.next()
    : folder.createFile(Utilities.newBlob(Utilities.base64Decode(cocok[2]), cocok[1], nama));
  // Diperlukan agar foto tampil di laporan web dan hasil cetak.
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return { ok: true, fileId: file.getId() };
}

function rapikanFoto_(daftar, label, reportId) {
  return (Array.isArray(daftar) ? daftar : []).map(function (p, i) {
    if (!p) return null;
    const nama = label + (i ? " " + (i + 1) : "");
    if (p.fileId) return { name: nama, fileId: teks_(p.fileId) };
    if (!p.dataUrl) return null;
    const pid = Date.now() + "_" + i;
    return { name: nama, fileId: unggahFoto_({ dataUrl: p.dataUrl, label: nama, reportId: reportId, pid: pid }).fileId };
  }).filter(Boolean);
}

function tautanFoto_(rec) {
  const baris = [];
  const tambah = function (awalan, daftar) {
    (daftar || []).forEach(function (p) {
      if (p && p.fileId) baris.push(awalan + p.name + ": https://drive.google.com/file/d/" + p.fileId + "/view");
    });
  };
  tambah("", rec.fotoNameplate);
  (rec.meggerResults || []).forEach(function (m) { tambah(m.category + " ", m.photos); });
  tambah("", (rec.tindakLanjut || {}).fotoSetelahPasang);
  return baris.length ? baris.join("\n") : (rec.photoDriveLinks || []).join("\n");
}

// ---------------------------------------------------------- laporan petugas

function simpanPengukuran_(p) {
  const wajib = { kodeGardu: "Kode gardu", tanggal: "Tanggal", jamPengukuran: "Jam", lokasiDesa: "Lokasi desa", penyulang: "Penyulang", petugas: "Petugas", hasilDeteksi: "Hasil deteksi" };
  const kosong = Object.keys(wajib).filter(function (k) { return !teks_(p[k]); }).map(function (k) { return wajib[k]; });
  if (!teks_(p.id)) kosong.unshift("ID laporan");
  if (kosong.length) throw new Error("Belum diisi: " + kosong.join(", ") + ".");

  p.fotoNameplate = rapikanFoto_(p.fotoNameplate, "Nameplate", p.id);
  p.meggerResults = (p.meggerResults || []).map(function (m) {
    return { id: m.id, category: m.category, label: m.label, unit: m.unit, value: teks_(m.value), photos: rapikanFoto_(m.photos, teks_(m.label), p.id) };
  });
  delete p.photoDriveLinks;

  return denganKunci_(function () {
    const S = sheetLaporan_();
    const semua = semuaLaporan_(S);

    // Kiriman ulang karena sinyal putus: laporan sudah tersimpan, cukup balas ID-nya.
    const sama = p.uid && semua.filter(function (x) { return x.rec.uid === p.uid; })[0];
    if (sama) return { ok: true, id: sama.rec.id, sudahAda: true };

    // Pengukuran lain pada gardu dan hari yang sama mendapat akhiran -2, -3, ...
    const ids = semua.map(function (x) { return x.rec.id; });
    const dasar = teks_(p.id);
    let id = dasar;
    for (let n = 2; ids.indexOf(id) >= 0; n++) id = dasar + "-" + n;

    const rec = Object.assign({}, p, {
      id: id,
      timestamp: new Date().toISOString(),
      unit: "ULP GUNUNGSITOLI",
      tindakLanjut: { status: p.hasilDeteksi === "Trafo kontak" ? ST.BELUM : ST.TIDAK_PERLU, jenis: "" },
      ttd: { pelaksana: teks_(p.petugas) }
    });
    tulisLaporan_(S, Math.max(S.sh.getLastRow(), 1) + 1, rec);
    catatRiwayat_(rec, "Pengukuran diterima", "", p.hasilDeteksi, p.petugas);
    return { ok: true, id: id };
  });
}

/** Data trafo terakhir pada sebuah gardu, untuk mengisi form petugas otomatis. */
function dataGardu_(kode) {
  const k = teks_(kode).toUpperCase();
  const cocok = semuaLaporan_(sheetLaporan_()).map(function (x) { return x.rec; }).filter(function (r) {
    return teks_(r.kodeGardu).toUpperCase() === k && r.tindakLanjut.status !== ST.BATAL;
  }).sort(urutWaktu_);
  if (!cocok.length) return { ok: true, gardu: null };

  const r = cocok[cocok.length - 1];
  const tl = r.tindakLanjut;
  const g = { lokasiDesa: r.lokasiDesa, penyulang: r.penyulang, terakhir: r.tanggal, hasil: r.hasilDeteksi, jumlah: cocok.length };
  if (tl.status === ST.SELESAI && tl.jenis === JENIS_GANTI) {
    Object.assign(g, { merk: tl.baruMerk, nomorSerial: tl.baruSerial, kapasitasKva: tl.baruKapasitas, tahunPembuatan: tl.baruTahun });
  } else if (!(tl.status === ST.SELESAI && /Relokasi/.test(tl.jenis))) {
    Object.assign(g, { merk: r.merk, nomorSerial: r.nomorSerial, kapasitasKva: r.kapasitasKva, tahunPembuatan: r.tahunPembuatan });
  }
  return { ok: true, gardu: g };
}

function urutWaktu_(a, b) {
  const x = teks_(a.tanggal) + teks_(a.jamPengukuran) + teks_(a.timestamp);
  const y = teks_(b.tanggal) + teks_(b.jamPengukuran) + teks_(b.timestamp);
  return x < y ? -1 : x > y ? 1 : 0;
}

// ------------------------------------------------ Team Leader dan monitoring

function daftarLaporan_() {
  const laporan = semuaLaporan_(sheetLaporan_()).map(function (x) {
    const r = x.rec;
    const tl = r.tindakLanjut;
    const o = { status: tl.status, jenis: tl.jenis || "", diperbarui: tl.updatedAt || "" };
    ["id", "timestamp", "kodeGardu", "tanggal", "jamPengukuran", "lokasiDesa", "penyulang", "petugas",
      "kapasitasKva", "merk", "nomorSerial", "hasilDeteksi"].forEach(function (k) { o[k] = teks_(r[k]); });
    return o;
  }).sort(urutWaktu_).reverse();
  return { ok: true, laporan: laporan };
}

function detailLaporan_(id) {
  const x = semuaLaporan_(sheetLaporan_()).filter(function (y) { return y.rec.id === teks_(id); })[0];
  if (!x) throw new Error("Laporan " + id + " tidak ditemukan.");
  return { ok: true, rec: x.rec, riwayat: riwayatGardu_(x.rec.kodeGardu) };
}

function simpanTindakLanjut_(b, user) {
  if (user.hanyaLihat) throw new Error("PIN ini hanya untuk melihat data.");
  const aksi = AKSI[b.aksi];
  if (!aksi) throw new Error("Aksi tidak dikenal: " + b.aksi);
  const ket = teks_(b.keterangan);
  if (aksi.wajibKeterangan && !ket) throw new Error("Isi keterangan terlebih dahulu.");
  const baru = b.tindakLanjut || {};
  baru.fotoSetelahPasang = rapikanFoto_(baru.fotoSetelahPasang, "Setelah pasang", b.id);

  return denganKunci_(function () {
    const S = sheetLaporan_();
    const x = semuaLaporan_(S).filter(function (y) { return y.rec.id === teks_(b.id); })[0];
    if (!x) throw new Error("Laporan " + b.id + " tidak ditemukan.");
    const rec = x.rec;
    const lama = rec.tindakLanjut;

    if (teks_(lama.updatedAt) !== teks_(b.versi)) {
      throw new Error("Laporan ini baru saja diubah orang lain. Muat ulang laporan sebelum menyimpan.");
    }
    if (aksi.dari && aksi.dari.indexOf(lama.status) < 0) {
      throw new Error("Tidak bisa dilakukan saat status \"" + lama.status + "\".");
    }
    const tl = Object.assign({}, lama, baru, { status: aksi.ke || lama.status, updatedAt: new Date().toISOString() });
    periksaTindakLanjut_(b.aksi, lama.status, tl);

    rec.tindakLanjut = tl;
    if (b.ttd) rec.ttd = b.ttd;
    if (Array.isArray(b.kronologis)) rec.kronologis = b.kronologis;
    tulisLaporan_(S, x.baris, rec);
    catatRiwayat_(rec, aksi.catatan, lama.status, ket, user.nama);
    return { ok: true, rec: rec, riwayat: riwayatGardu_(rec.kodeGardu) };
  });
}

function periksaTindakLanjut_(aksi, statusLama, tl) {
  const ganti = tl.jenis === JENIS_GANTI;
  if (["ajukan", "kerjakan", "selesai"].indexOf(aksi) >= 0 && !tl.jenis) throw new Error("Pilih jenis penanganan terlebih dahulu.");
  if (aksi === "ajukan" && ganti && (!teks_(tl.baruKapasitas) || !teks_(tl.baruCatatan))) {
    throw new Error("Isi kapasitas trafo yang diminta dan alasan penggantian sebelum mengajukan.");
  }
  if (aksi === "kerjakan" && ganti && statusLama !== ST.DISETUJUI) {
    throw new Error("Penggantian trafo harus diajukan dan disetujui sebelum dikerjakan.");
  }
  if (aksi === "selesai" && ganti && (!teks_(tl.baruMerk) || !teks_(tl.baruSerial))) {
    throw new Error("Isi merk dan nomor serial trafo yang terpasang sebelum menyelesaikan.");
  }
  if (aksi === "selesai" && ganti && !(tl.fotoSetelahPasang || []).length) {
    throw new Error("Tambahkan foto trafo setelah dipasang sebelum menyelesaikan.");
  }
}

// -------------------------------------------------------------------- riwayat

function sheetRiwayat_() {
  const ss = spreadsheet_();
  let sh = ss.getSheetByName(SHEET_RIWAYAT);
  if (!sh) sh = ss.insertSheet(SHEET_RIWAYAT);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, JUDUL_RIWAYAT.length).setValues([JUDUL_RIWAYAT]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function catatRiwayat_(rec, kegiatan, sebelum, keterangan, oleh) {
  const sh = sheetRiwayat_();
  const zona = spreadsheet_().getSpreadsheetTimeZone();
  const nilai = [Utilities.formatDate(new Date(), zona, "yyyy-MM-dd HH:mm:ss"), rec.id, rec.kodeGardu, kegiatan,
    sebelum, rec.tindakLanjut.status, rec.tindakLanjut.jenis, keterangan, oleh].map(function (v) {
    const t = teks_(v);
    return /^[=+]/.test(t) ? "'" + t : t;
  });
  const baris = sh.getLastRow() + 1;
  if (baris > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 200);
  sh.getRange(baris, 1, 1, nilai.length).setNumberFormat("@").setValues([nilai]);
}

function riwayatGardu_(kode) {
  const sh = sheetRiwayat_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, JUDUL_RIWAYAT.length).getValues()
    .filter(function (r) { return teks_(r[2]) === teks_(kode); })
    .map(function (r) {
      return { waktu: selTeks_(r[0], "yyyy-MM-dd HH:mm:ss"), id: teks_(r[1]), kegiatan: teks_(r[3]), sebelum: teks_(r[4]), sesudah: teks_(r[5]), jenis: teks_(r[6]), keterangan: teks_(r[7]), oleh: teks_(r[8]) };
    }).reverse();
}

// ----------------------------------------------- dijalankan manual di editor

/** Jalankan SEKALI setelah menempel kode: meminta izin dan menyiapkan sheet. */
function setupAwal() {
  const S = sheetLaporan_();
  sheetRiwayat_();
  folderFoto_("LAPORAN");
  const pin = spreadsheet_().getSheetByName(SHEET_PIN);
  Logger.log("Kolom laporan: " + JSON.stringify(S.peta));
  Logger.log("Laporan terbaca: " + semuaLaporan_(S).length);
  Logger.log(pin && pin.getLastRow() ? "Sheet PIN: ada" : "PERHATIAN: sheet PIN kosong, halaman Tindak lanjut belum bisa dibuka.");
}

/** Jalankan manual bila foto lama tidak tampil: membuka izin lihat foto lama. */
function perbaikiIzinFotoLama() {
  const megger = folder_(folder_(DriveApp.getRootFolder(), ROOT_FOLDER_NAME), SUB_FOLDER_NAME);
  const sub = megger.getFolders();
  while (sub.hasNext()) {
    const files = sub.next().getFiles();
    while (files.hasNext()) files.next().setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  }
}
