"use strict";

// Alamat Web App Google Apps Script (Terapkan > Kelola deployment).
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwnJQCZXX8HxwYkMBlBKTA3ZOAisWftA641Om_DEvS0Jc_kzslLuYElhMFhriGteqeB/exec";

const BATAS_GOHM = 1; // nilai di bawah ini ditandai rendah
const GANTI = "Ganti Trafo Baru";
const PERBAIKAN = "Perbaikan (Pengetatan Baut / Penambahan Minyak)";
const RELOKASI = "Manajemen Relokasi Trafo Lain";

const ST = {
  BELUM: "Belum Ditindaklanjuti", TIDAK_PERLU: "Tidak Perlu Tindakan", DIAJUKAN: "Diajukan", DISETUJUI: "Disetujui",
  DITOLAK: "Ditolak", PROSES: "Dalam Proses", SELESAI: "Selesai", BATAL: "Dibatalkan"
};
const WARNA_ST = {
  [ST.BELUM]: "gawat", [ST.DITOLAK]: "gawat", [ST.DIAJUKAN]: "awas", [ST.DISETUJUI]: "info", [ST.PROSES]: "info", [ST.SELESAI]: "baik"
};

const ITEM_BAWAAN = [
  ["Primer - Body", "PB", ["R - Body", "S - Body", "T - Body"]],
  ["Primer - Primer", "PP", ["R - S", "R - T", "S - T"]],
  ["Primer - Sekunder", "PS", ["R - r", "S - s", "T - t"]],
  ["Sekunder - Body", "SB", ["r - Body", "s - Body", "t - Body", "n - Body"]],
  ["Sekunder - Sekunder", "SS", ["r - s", "s - t", "r - t", "r - n", "s - n", "t - n"]]
].flatMap(([category, kode, label]) => label.map(l => {
  const [a, b] = l.toUpperCase().split(" - ");
  return { id: `${kode}_${kode === "PB" || kode === "SB" ? a : a + b}`, category, label: l, unit: "GΩ", requirePhoto: true };
}));

// ------------------------------------------------------------------ alat bantu

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const strip = v => (v === "" || v === null || v === undefined ? "-" : esc(v));
const dua = n => String(n).padStart(2, "0");
const buatId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hariIni = (d = new Date()) => `${d.getFullYear()}-${dua(d.getMonth() + 1)}-${dua(d.getDate())}`;
const jamIni = (d = new Date()) => `${dua(d.getHours())}:${dua(d.getMinutes())}`;

function tgl(iso, panjang) {
  const m = String(iso || "").match(/^(\d{4})-(\d\d)-(\d\d)/);
  if (!m) return iso || "-";
  return new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString("id-ID", { day: "numeric", month: panjang ? "long" : "short", year: "numeric" });
}

function pesan(teks, gawat) {
  const d = document.createElement("div");
  d.textContent = teks;
  if (gawat) d.className = "gawat";
  $("#pesan").append(d);
  setTimeout(() => d.remove(), gawat ? 7000 : 3800);
}

/** Dialog konfirmasi. Mengembalikan null bila batal, atau teks keterangan ("" bila tanpa isian). */
function tanya({ judul, isi = "", ok, keterangan, wajib, bahaya }) {
  const d = $("#dialog");
  d.innerHTML = `<form method="dialog"><h2>${esc(judul)}</h2><p>${esc(isi)}</p>
    ${keterangan ? `<textarea aria-label="${esc(keterangan)}" placeholder="${esc(keterangan)}" ${wajib ? "required" : ""}></textarea>` : ""}
    <div class="baris"><button type="button" value="">Batal</button><button value="ok" class="${bahaya ? "bahaya" : "utama"}">${esc(ok)}</button></div></form>`;
  d.returnValue = "";
  $("button[type=button]", d).onclick = () => d.close("");
  d.showModal();
  return new Promise(r => d.addEventListener("close", () => {
    r(d.returnValue === "ok" ? ($("textarea", d)?.value.trim() ?? "") : null);
  }, { once: true }));
}

/** Nilai megger dalam GΩ. Menerima "0,5", ">200", dan "OL" (di atas jangkauan alat). null bila tidak terbaca. */
function keGohm(v, unit) {
  const s = String(v ?? "").trim().toUpperCase().replace(",", ".");
  if (!s) return null;
  if (/^>?\s*(OL|OVER)$/.test(s)) return Infinity;
  const m = s.match(/^[><]?\s*(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  return parseFloat(m[1]) * ({ "TΩ": 1000, "GΩ": 1, "MΩ": 1e-3, "KΩ": 1e-6 }[String(unit).toUpperCase()] ?? 1);
}
const rendah = (v, u) => { const g = keGohm(v, u); return g !== null && g < BATAS_GOHM; };

/** Nilai beserta satuannya untuk ditampilkan. OL tidak memakai satuan. */
const nilaiTeks = m => (/OL|OVER/i.test(m.value) ? m.value : `${m.value} ${m.unit || "GΩ"}`);

function kodeGardu(raw) {
  const s = String(raw || "").toUpperCase().trim();
  const m = s.replace(/[^A-Z0-9]/g, "").match(/^([A-Z]{2})(\d{1,3})$/);
  return m ? { kode: `${m[1]} ${m[2].padStart(3, "0")}`, sah: true } : { kode: s, sah: false };
}

function idLaporan(l) {
  const bersih = s => String(s || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const [y, m, d] = String(l.tanggal || "").split("-");
  return `MEG-${bersih(kodeGardu(l.kodeGardu).kode) || "?"}-${bersih(l.kapasitasKva) || "0"}${d || ""}${m || ""}${y || ""}`;
}

/** "R - Body" menjadi dua terminal berwarna fasa. Huruf besar primer, huruf kecil sekunder. */
function jepit(label) {
  const p = String(label).split(/\s*-\s*/);
  if (p.length !== 2) return `<strong>${esc(label)}</strong>`;
  const satu = x => {
    const k = /^[rstn]$/i.test(x) ? x.toLowerCase() : /^body$/i.test(x) ? "badan" : "";
    return `<i class="${k}">${esc(x)}</i>`;
  };
  return `<span class="jepit" role="img" aria-label="${esc(label)}">${satu(p[0])}${satu(p[1])}</span>`;
}

// ------------------------------------------------- penyimpanan di HP (IndexedDB)

const db = (() => {
  let buka;
  const conn = () => buka ||= new Promise((ok, gagal) => {
    const r = indexedDB.open("megger-trafo", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("laporan", { keyPath: "uid" });
      r.result.createObjectStore("foto", { keyPath: "pid" });
      r.result.createObjectStore("kv");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => gagal(r.error);
  });
  const jalan = async (toko, mode, fn) => {
    const c = await conn();
    return new Promise((ok, gagal) => {
      const t = c.transaction(toko, mode);
      const r = fn(t.objectStore(toko));
      t.oncomplete = () => ok(r?.result);
      t.onerror = t.onabort = () => gagal(t.error || new Error("Penyimpanan HP gagal"));
    });
  };
  return {
    ambil: (t, k) => jalan(t, "readonly", s => s.get(k)),
    semua: t => jalan(t, "readonly", s => s.getAll()),
    simpan: (t, v, k) => jalan(t, "readwrite", s => (k === undefined ? s.put(v) : s.put(v, k))),
    hapus: (t, k) => jalan(t, "readwrite", s => s.delete(k))
  };
})();

// --------------------------------------------------------------------- server

async function api(action, isi = {}, batasMs = 60000) {
  const batas = new AbortController();
  const jam = setTimeout(() => batas.abort(), batasMs);
  let teks;
  try {
    // text/plain menghindari preflight, sehingga jawaban server bisa dibaca.
    const r = await fetch(SCRIPT_URL, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, ...isi }), signal: batas.signal
    });
    teks = await r.text();
  } catch (e) {
    throw Object.assign(new Error("Tidak bisa menghubungi server. Periksa sinyal, lalu coba lagi."), { jaringan: true });
  } finally {
    clearTimeout(jam);
  }
  let j;
  try { j = JSON.parse(teks); } catch (e) { throw new Error("Jawaban server tidak terbaca. Periksa deployment Apps Script."); }
  if (!j.ok) throw new Error(j.message || "Server menolak permintaan.");
  return j;
}

// ----------------------------------------------------------------------- foto

const urlFoto = new Map();
let memproses = 0; // foto yang sedang diperkecil

async function perkecil(file, maks = 1280, mutu = 0.72) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, maks / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, gagal) => c.toBlob(b => (b ? ok(b) : gagal(new Error("kosong"))), "image/jpeg", mutu));
  } finally {
    URL.revokeObjectURL(url);
  }
}

const keDataUrl = blob => new Promise((ok, gagal) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => gagal(r.error);
  r.readAsDataURL(blob);
});

/** Membuka kamera/galeri. Harus dipanggil langsung dari ketukan pengguna. */
function mintaFoto(sumber) {
  const inp = $("#pilihFoto");
  inp.value = "";
  inp.multiple = sumber === "galeri";
  if (sumber === "galeri") inp.removeAttribute("capture"); else inp.setAttribute("capture", "environment");
  return new Promise(ok => {
    inp.onchange = async () => {
      const files = [...inp.files];
      const hasil = [];
      memproses++;
      if (files.length) pesan("Memproses foto...");
      for (const f of files) {
        try { hasil.push(await perkecil(f)); } catch (e) { pesan(`Foto ${f.name} tidak bisa dibaca.`, true); }
      }
      memproses--;
      ok(hasil);
    };
    inp.click();
  });
}

/** Mengisi <img data-pid> dari foto yang tersimpan di HP. */
async function isiGambar(el) {
  for (const img of $$("img[data-pid]:not([src])", el)) {
    const pid = img.dataset.pid;
    if (!urlFoto.has(pid)) {
      const f = await db.ambil("foto", pid);
      if (!f?.blob) continue;
      urlFoto.set(pid, URL.createObjectURL(f.blob));
    }
    img.src = urlFoto.get(pid);
  }
}

async function buangFoto(pid) {
  if (urlFoto.has(pid)) URL.revokeObjectURL(urlFoto.get(pid));
  urlFoto.delete(pid);
  await db.hapus("foto", pid);
}

const srcDrive = id => `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=s1200`;
document.addEventListener("error", e => {
  const img = e.target;
  if (img.tagName !== "IMG" || !img.dataset.drive || img.dataset.ulang) return;
  img.dataset.ulang = "1";
  img.src = `https://drive.google.com/thumbnail?id=${encodeURIComponent(img.dataset.drive)}&sz=w1200`;
}, true);

// ------------------------------------------------------------------- keadaan

let master = { items: ITEM_BAWAAN, penyulang: [] };
let lokal = [];          // laporan yang tersimpan di HP ini
let aktif = null;        // laporan yang sedang diisi
let sumberFoto = "kamera";
let hal = "ukur";
let sesi = null;         // { pin, nama, hanyaLihat }
let daftar = null;       // ringkasan laporan dari server
let buka = null;         // { rec, riwayat, foto, kotor }
let kelompokTindak = "perlu";
let saring = { status: "", cari: "", penyulang: "", dari: "", sampai: "", perGardu: false };
let sedangKirim = false;

const laporanBaru = () => ({
  uid: buatId(), state: "draft", diubah: Date.now(),
  kodeGardu: "", tanggal: hariIni(), jamPengukuran: jamIni(), lokasiDesa: "", penyulang: "", petugas: localStorage.getItem("megger_petugas") || "",
  kapasitasKva: "", merk: "", nomorSerial: "", tahunPembuatan: "", teganganUjiVolt: "5000",
  hasilDeteksi: "", catatan: "", alasanTidakLengkap: "", nameplate: [], titik: {}, kronologis: []
});

let jadwalSimpan;
function simpanAktif(segera) {
  if (!aktif) return Promise.resolve();
  aktif.diubah = Date.now();
  clearTimeout(jadwalSimpan);
  const l = aktif;
  const tulis = () => db.simpan("laporan", l).catch(() => pesan("Gagal menyimpan di HP. Memori mungkin penuh.", true));
  if (segera) return tulis();
  jadwalSimpan = setTimeout(tulis, 300);
  return Promise.resolve();
}

// ------------------------------------------------------------------- navigasi

async function pindah(ke) {
  if (!(await bolehTinggalkan())) return;
  if (aktif && ke !== "ukur") await tutupForm();
  hal = ke;
  buka = null;
  gambar();
  scrollTo(0, 0);
  if (ke !== "ukur" && sesi) muatDaftar();
}

async function bolehTinggalkan() {
  if (!buka?.kotor) return true;
  return (await tanya({ judul: "Tinggalkan tanpa menyimpan?", isi: "Perubahan pada laporan ini belum disimpan.", ok: "Tinggalkan", bahaya: true })) !== null;
}

function gambar() {
  $$(".tab button").forEach(b => (b.dataset.hal === hal ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  const isi = $("#isi");
  if (hal === "ukur") isi.innerHTML = aktif ? htmlForm() : htmlLokal();
  else if (!sesi) isi.innerHTML = htmlPin();
  else if (buka) isi.innerHTML = htmlDetail();
  else isi.innerHTML = hal === "tindak" ? htmlTindak() : htmlPantau();

  const adaBilah = hal === "ukur" && !!aktif;
  $("#bilah").hidden = !adaBilah;
  document.body.classList.toggle("ada-bilah", adaBilah);
  if (adaBilah) segarkanForm();
  if (buka) segarkanDetail();
  isiGambar(isi);
}

function tampilJaringan() {
  const el = $("#jaringan");
  el.textContent = navigator.onLine ? "Online" : "Offline";
  el.classList.toggle("putus", !navigator.onLine);
}

// ------------------------------------------------- halaman Ukur: daftar di HP

function htmlLokal() {
  const urut = [...lokal].sort((a, b) => b.diubah - a.diubah);
  const antre = urut.filter(l => l.state === "antre");
  const cap = { draft: ["Belum selesai", "awas"], antre: ["Menunggu dikirim", "info"], terkirim: ["Terkirim", "baik"] };
  return `
    <div class="baris renggang">
      <h2>Laporan di HP ini</h2>
      <button type="button" class="utama" data-aksi="baru">Buat laporan baru</button>
    </div>
    ${antre.length ? `<div class="kabar awas baris renggang"><span>${antre.length} laporan menunggu dikirim. Pengiriman berjalan otomatis saat ada sinyal.</span>
      <button type="button" data-aksi="kirimSemua">Kirim sekarang</button></div>` : ""}
    ${urut.length ? `<ul class="daftar">${urut.map(l => {
      const [t, w] = cap[l.state];
      return `<li><button type="button" class="butir" data-aksi="${l.state === "draft" ? "lanjut" : "lihatLokal"}" data-uid="${l.uid}">
          <span class="baris renggang"><strong>${esc(l.kodeGardu || "Gardu belum diisi")}</strong><span class="cap ${w}">${t}</span></span>
          <span class="baris kecil redup"><span>${esc(l.lokasiDesa || "Lokasi belum diisi")}</span><span>${tgl(l.tanggal)}, ${esc(l.jamPengukuran)}</span></span>
          ${l.state !== "draft" ? `<span class="kecil">${esc(l.idFinal || idLaporan(l))}</span>` : ""}
          <span class="kecil" data-kemajuan="${l.uid}">${l.galat ? esc(l.galat) : ""}</span>
        </button>
        ${l.state === "antre" ? "" : `<div class="aksi baris">
          ${l.state === "terkirim" ? `<button type="button" data-aksi="waLokal" data-uid="${l.uid}">Bagikan ke WhatsApp</button>` : ""}
          <button type="button" class="polos" data-aksi="hapusLokal" data-uid="${l.uid}">Hapus dari HP</button></div>`}
      </li>`;
    }).join("")}</ul>` : `<div class="kosong">Belum ada laporan. Buat laporan baru untuk mulai mengukur.</div>`}`;
}

// --------------------------------------------------- halaman Ukur: form petugas

const isian = (nama, label, nilai, { tipe = "text", bantu = "", lain = "", kelas = "" } = {}) =>
  `<div class="kolom ${kelas}"><label for="f_${nama}">${label}</label>
   <input id="f_${nama}" name="${nama}" type="${tipe}" value="${esc(nilai)}" ${lain}>${bantu ? `<div class="bantu">${bantu}</div>` : ""}</div>`;

const daftarFoto = (pids, tempat) => pids.map(p => `<button type="button" data-aksi="lihatFoto" data-pid="${p}" data-tempat="${esc(tempat)}" aria-label="Lihat foto"><img data-pid="${p}" alt=""></button>`).join("");

function htmlForm() {
  const l = aktif;
  const pyl = [...new Set([...master.penyulang, l.penyulang].filter(Boolean))];
  const kel = new Map();
  master.items.forEach(i => kel.set(i.category, [...(kel.get(i.category) || []), i]));

  return `
  <div class="baris renggang"><button type="button" class="polos" data-aksi="tutupForm">Kembali ke daftar</button><span class="kecil redup">Tersimpan otomatis di HP</span></div>
  <form id="formUkur" novalidate autocomplete="off">
    <section class="lembar"><h2>Gardu dan petugas</h2>
      <div class="kisi">
        ${isian("kodeGardu", "Kode gardu", l.kodeGardu, { lain: 'placeholder="GS 012" autocapitalize="characters"', bantu: "2 huruf dan paling banyak 3 angka" })}
        ${isian("lokasiDesa", "Lokasi (desa)", l.lokasiDesa)}
        <div class="kolom"><label for="f_penyulang">Penyulang</label><select id="f_penyulang" name="penyulang"><option value="">Pilih penyulang</option>
          ${pyl.map(p => `<option ${p === l.penyulang ? "selected" : ""}>${esc(p)}</option>`).join("")}</select></div>
        ${isian("tanggal", "Tanggal", l.tanggal, { tipe: "date" })}
        ${isian("jamPengukuran", "Jam pengukuran", l.jamPengukuran, { tipe: "time" })}
        ${isian("petugas", "Petugas", l.petugas, { lain: 'placeholder="Nama petugas atau regu"' })}
      </div>
      <div id="infoGardu"></div>
      <p class="kecil redup" style="margin-top:12px">ID laporan: <strong id="idLaporan"></strong></p>
    </section>

    <section class="lembar">
      <div class="baris renggang"><h2>Data trafo</h2>
        <div class="dua" role="group" aria-label="Sumber foto"><button type="button" data-aksi="sumber" data-nilai="kamera" aria-pressed="${sumberFoto === "kamera"}">Kamera</button><button type="button" data-aksi="sumber" data-nilai="galeri" aria-pressed="${sumberFoto === "galeri"}">Galeri</button></div></div>
      <div class="kisi">
        ${isian("kapasitasKva", "Kapasitas (kVA)", l.kapasitasKva, { lain: 'inputmode="decimal"' })}
        ${isian("merk", "Merk", l.merk)}
        ${isian("nomorSerial", "Nomor serial", l.nomorSerial)}
        ${isian("tahunPembuatan", "Tahun pembuatan", l.tahunPembuatan, { lain: 'inputmode="numeric" maxlength="4"' })}
      </div>
      <div class="baris" style="margin-top:14px"><button type="button" data-aksi="fotoNameplate">Foto nameplate</button><div class="jejer" id="fotoNameplate">${daftarFoto(l.nameplate, "nameplate")}</div></div>
    </section>

    <section class="lembar"><h2>Hasil megger</h2>
      <div class="kisi"><div class="kolom"><label for="f_teganganUjiVolt">Tegangan uji</label><select id="f_teganganUjiVolt" name="teganganUjiVolt">
        ${["1000", "2500", "5000", "10000"].map(v => `<option value="${v}" ${v === l.teganganUjiVolt ? "selected" : ""}>${v} V</option>`).join("")}</select></div></div>
      <p class="kecil redup" style="margin-top:10px">Pilih satuan sesuai layar alat. Tulis OL bila nilai melewati jangkauan alat.</p>
      ${[...kel].map(([kat, items]) => `<div class="kelompok"><div class="kelompok-kepala"><h3>${esc(kat)}</h3><span class="kecil" data-kelompok="${esc(kat)}"></span></div>
        ${items.map(htmlTitik).join("")}</div>`).join("")}
      <div id="kotakAlasan" class="kabar awas" hidden><div class="kolom"><label for="f_alasanTidakLengkap">Ada titik yang tidak diukur. Tulis alasannya bila memang tidak bisa diukur.</label>
        <textarea id="f_alasanTidakLengkap" name="alasanTidakLengkap">${esc(l.alasanTidakLengkap)}</textarea></div></div>
    </section>

    <section class="lembar"><h2>Kesimpulan</h2>
      <div id="infoRendah"></div>
      <fieldset class="pilih" style="margin-top:14px" aria-label="Hasil deteksi">
        ${["Trafo kontak", "Tidak kontak"].map(v => `<label class="${v === "Trafo kontak" ? "kontak" : ""}"><input type="radio" name="hasilDeteksi" value="${v}" ${l.hasilDeteksi === v ? "checked" : ""}>${v}</label>`).join("")}
      </fieldset>
      <div class="kolom" style="margin-top:14px"><label for="f_catatan">Catatan</label><textarea id="f_catatan" name="catatan" placeholder="Kondisi fisik, minyak, bushing, dan lainnya">${esc(l.catatan)}</textarea></div>
    </section>

    <section class="lembar"><h2>Kronologis</h2><div id="krono">${l.kronologis.map(htmlKrono).join("")}</div>
      <button type="button" data-aksi="tambahKrono" style="margin-top:10px">Tambah kejadian</button></section>
  </form>`;
}

function htmlTitik(i) {
  const t = aktif.titik[i.id] || {};
  const unit = t.u || i.unit;
  return `<div class="titik" data-titik="${esc(i.id)}">${jepit(i.label)}
    <div class="ukur"><input data-nilai aria-label="Nilai ${esc(i.category)} ${esc(i.label)}" inputmode="text" value="${esc(t.v)}">
      <select data-unit aria-label="Satuan ${esc(i.label)}">${[...new Set(["GΩ", "MΩ", unit])].map(u => `<option ${u === unit ? "selected" : ""}>${esc(u)}</option>`).join("")}</select></div>
    <button type="button" class="tombol-foto" data-aksi="fotoTitik">Foto</button>
    <div class="jejer">${daftarFoto(t.foto || [], i.id)}</div></div>`;
}

const htmlKrono = k => `<div class="krono"><input type="time" aria-label="Jam" data-jam value="${esc(k.jam)}"><textarea aria-label="Uraian kejadian" data-uraian rows="1" placeholder="Uraian kejadian">${esc(k.uraian)}</textarea><button type="button" class="polos" data-aksi="hapusKrono">Hapus</button></div>`;
const bacaKrono = el => $$(".krono", el).map(r => ({ jam: $("[data-jam]", r).value, uraian: $("[data-uraian]", r).value.trim() }));
const rapiKrono = k => (k || []).filter(x => x.uraian).sort((a, b) => a.jam.localeCompare(b.jam));

function periksa(l, items) {
  const salah = [];
  const tambah = (nama, teks) => salah.push({ nama, teks });
  if (!kodeGardu(l.kodeGardu).sah) tambah("kodeGardu", "Kode gardu harus 2 huruf dan paling banyak 3 angka, contoh GS 012");
  [["lokasiDesa", "Lokasi desa"], ["penyulang", "Penyulang"], ["tanggal", "Tanggal"], ["jamPengukuran", "Jam pengukuran"], ["petugas", "Petugas"], ["kapasitasKva", "Kapasitas trafo"]]
    .forEach(([k, n]) => { if (!String(l[k]).trim()) tambah(k, `${n} belum diisi`); });

  let terisi = 0;
  const kosong = [];
  items.forEach(i => {
    const t = l.titik[i.id] || {};
    const nama = `${i.category}, ${i.label}`;
    if (!String(t.v ?? "").trim()) {
      if (t.foto?.length) tambah("titik:" + i.id, `${nama}: ada foto tetapi nilainya kosong`);
      else kosong.push(i);
      return;
    }
    if (keGohm(t.v, t.u || i.unit) === null) tambah("titik:" + i.id, `${nama}: nilai "${t.v}" tidak terbaca`);
    else if (i.requirePhoto && !t.foto?.length) tambah("titik:" + i.id, `${nama}: foto belum ada`);
    else terisi++;
  });
  if (kosong.length === items.length) tambah("titik:" + (items[0]?.id || ""), "Belum ada titik yang diukur");
  else if (kosong.length && !l.alasanTidakLengkap.trim()) tambah("titik:" + kosong[0].id, `${kosong.length} titik belum diukur. Lengkapi atau tulis alasannya`);

  if (!l.hasilDeteksi) tambah("hasilDeteksi", "Hasil deteksi belum dipilih");
  const adaRendah = items.some(i => rendah(l.titik[i.id]?.v, l.titik[i.id]?.u || i.unit));
  if (adaRendah && l.hasilDeteksi === "Tidak kontak" && !l.catatan.trim()) tambah("catatan", "Ada nilai rendah tetapi hasilnya Tidak kontak. Jelaskan di catatan");
  return { salah, terisi, kosong };
}

/** Memperbarui penanda, ringkasan, dan bilah tanpa menggambar ulang form. */
function segarkanForm() {
  const l = aktif;
  const items = master.items;
  const { salah, terisi, kosong } = periksa(l, items);
  $("#idLaporan").textContent = idLaporan(l);

  const hitung = {};
  const low = [];
  items.forEach(i => {
    const t = l.titik[i.id] || {};
    const el = $(`[data-titik="${CSS.escape(i.id)}"]`);
    const isLow = rendah(t.v, t.u || i.unit);
    el.classList.toggle("rendah", isLow);
    const n = t.foto?.length || 0;
    const b = $(".tombol-foto", el);
    b.classList.toggle("ada", n > 0);
    b.textContent = n ? `Foto ${n}` : "Foto";
    if (isLow) low.push(`${i.category}, ${i.label}: ${t.v} ${t.u || i.unit}`);
    const h = hitung[i.category] ||= [0, 0];
    h[1]++;
    if (keGohm(t.v, t.u || i.unit) !== null && (n || !i.requirePhoto)) h[0]++;
  });
  $$("[data-kelompok]").forEach(el => { const h = hitung[el.dataset.kelompok]; el.textContent = `${h[0]} dari ${h[1]}`; });
  $("#kotakAlasan").hidden = !kosong.length || kosong.length === items.length;
  $("#infoRendah").innerHTML = low.length
    ? `<div class="kabar gawat"><strong>${low.length} titik di bawah ${BATAS_GOHM} GΩ</strong><br>${low.map(esc).join("<br>")}</div>`
    : terisi ? `<div class="kabar baik">Tidak ada nilai di bawah ${BATAS_GOHM} GΩ pada titik yang sudah diisi.</div>` : "";
  $("#bilah").innerHTML = `<div class="bilah-isi"><span class="kecil"><strong>${terisi} dari ${items.length} titik lengkap</strong><br>${salah.length ? esc(salah[0].teks) : "Siap dikirim"}</span>
    <button type="button" class="utama" data-aksi="kirimForm">Kirim laporan</button></div>`;
}

async function cariGardu() {
  const l = aktif;
  const k = kodeGardu(l.kodeGardu);
  $("#infoGardu").innerHTML = "";
  if (!k.sah || !navigator.onLine) return;
  try {
    const { gardu: g } = await api("getGardu", { kode: k.kode }, 20000);
    if (aktif !== l || kodeGardu(l.kodeGardu).kode !== k.kode || !g) return;
    const diisi = [];
    [["lokasiDesa", "lokasi"], ["penyulang", "penyulang"], ["kapasitasKva", "kapasitas"], ["merk", "merk"], ["nomorSerial", "nomor serial"], ["tahunPembuatan", "tahun"]].forEach(([f, n]) => {
      const el = $(`#f_${f}`);
      if (l[f] || !g[f]) return;
      if (f === "penyulang" && ![...el.options].some(o => o.value === g[f])) return;
      l[f] = el.value = g[f];
      diisi.push(n);
    });
    $("#infoGardu").innerHTML = `<div class="kabar">Gardu ini sudah diukur ${esc(g.jumlah)} kali. Terakhir ${tgl(g.terakhir)}, hasilnya ${esc(g.hasil || "tidak tercatat")}.
      ${diisi.length ? `Diisi dari laporan itu: ${diisi.join(", ")}. Cocokkan dengan nameplate.` : ""}</div>`;
    simpanAktif();
    segarkanForm();
  } catch (e) { /* bantuan opsional: form tetap bisa diisi manual */ }
}

async function bukaForm(l) {
  aktif = l;
  if (!lokal.includes(l)) lokal.push(l);
  await simpanAktif(true);
  await db.simpan("kv", l.uid, "aktif"); // Android bisa menutup halaman saat kamera dibuka
  gambar();
  scrollTo(0, 0);
}

async function tutupForm() {
  const l = aktif;
  const kosong = l.state === "draft" && !l.kodeGardu && !l.lokasiDesa && !l.kapasitasKva && !l.nameplate.length && !Object.keys(l.titik).length && !l.catatan && !l.kronologis.length;
  await simpanAktif(true);
  aktif = null;
  await db.hapus("kv", "aktif");
  if (kosong) await hapusLokal(l);
}

async function hapusLokal(l) {
  lokal = lokal.filter(x => x !== l);
  await db.hapus("laporan", l.uid);
  for (const pid of semuaPid(l)) await buangFoto(pid);
}

const semuaPid = l => [...l.nameplate, ...Object.values(l.titik).flatMap(t => t.foto || [])];

// ----------------------------------------------------------------- pengiriman

async function kirimSatu(l) {
  const items = l.items;
  const lapor = t => { const el = $(`[data-kemajuan="${l.uid}"]`); if (el) el.textContent = t; };
  const id = idLaporan(l);
  const tugas = [
    ...l.nameplate.map(pid => [pid, "Nameplate"]),
    ...items.flatMap(i => (l.titik[i.id]?.foto || []).map(pid => [pid, `${i.category} ${i.label}`]))
  ];
  const fileId = {};
  let selesai = 0;
  const unggah = async ([pid, label]) => {
    const f = await db.ambil("foto", pid);
    if (!f) return;
    if (!f.fileId) {
      f.fileId = (await api("uploadPhoto", { reportId: id, pid, label, dataUrl: await keDataUrl(f.blob) }, 120000)).fileId;
      await db.simpan("foto", f); // bila terputus, foto yang sudah naik tidak diulang
    }
    fileId[pid] = f.fileId;
    lapor(`Mengunggah foto ${++selesai} dari ${tugas.length}`);
  };
  lapor(`Mengunggah foto 0 dari ${tugas.length}`);
  if (tugas.length) await unggah(tugas[0]); // foto pertama membuat folder, sisanya bersamaan
  const sisa = tugas.slice(1);
  await Promise.all([0, 1, 2].map(async () => { while (sisa.length) await unggah(sisa.shift()); }));

  lapor("Menyimpan laporan");
  const foto = pids => (pids || []).filter(p => fileId[p]).map(p => ({ fileId: fileId[p] }));
  const kirim = {
    uid: l.uid, id, kodeGardu: kodeGardu(l.kodeGardu).kode,
    fotoNameplate: foto(l.nameplate),
    meggerResults: items.map(i => ({ id: i.id, category: i.category, label: i.label, unit: l.titik[i.id]?.u || i.unit, value: String(l.titik[i.id]?.v ?? "").trim(), photos: foto(l.titik[i.id]?.foto) })),
    kronologis: rapiKrono(l.kronologis)
  };
  ["tanggal", "jamPengukuran", "lokasiDesa", "penyulang", "petugas", "kapasitasKva", "merk", "nomorSerial", "tahunPembuatan", "teganganUjiVolt", "hasilDeteksi", "catatan", "alasanTidakLengkap"]
    .forEach(k => { kirim[k] = String(l[k] ?? "").trim(); });
  const j = await api("saveMeasurement", { payload: kirim }, 90000);

  // Baru dianggap terkirim setelah server menjawab bahwa data tersimpan.
  const pids = semuaPid(l);
  Object.assign(l, { state: "terkirim", idFinal: j.id, galat: "", diubah: Date.now(), rekaman: { ...kirim, id: j.id, fotoNameplate: [], meggerResults: kirim.meggerResults.map(m => ({ ...m, photos: [] })) }, nameplate: [], titik: {} });
  await db.simpan("laporan", l);
  for (const p of pids) await buangFoto(p);
}

async function kirimAntrean(manual) {
  if (sedangKirim) return manual && pesan("Pengiriman sedang berjalan.");
  if (!navigator.onLine) return manual && pesan("HP sedang offline. Laporan akan dikirim saat ada sinyal.");
  sedangKirim = true;
  try {
    for (const l of lokal.filter(x => x.state === "antre")) {
      try {
        await kirimSatu(l);
        pesan(`Laporan ${l.idFinal} terkirim.`);
      } catch (e) {
        l.galat = `Belum terkirim. ${e.message}`;
        await db.simpan("laporan", l);
        if (manual) pesan(l.galat, true);
        if (e.jaringan) break;
      }
    }
    const lama = lokal.filter(l => l.state === "terkirim").sort((a, b) => b.diubah - a.diubah).slice(30);
    for (const l of lama) await hapusLokal(l);
  } finally {
    sedangKirim = false;
    if (hal === "ukur" && !aktif) gambar();
  }
}

// -------------------------------------------------------- PIN dan data server

function htmlPin() {
  return `<section class="lembar" style="max-width:440px;margin-inline:auto"><h2>Masukkan PIN</h2>
    <p class="redup">Halaman ini untuk Team Leader dan manajemen. PIN diatur di sheet PIN.</p>
    <form id="formPin" style="margin-top:14px"><div class="kolom"><label for="pin">PIN</label><input id="pin" type="password" inputmode="numeric" autocomplete="off" required></div>
    <div id="pinSalah"></div><button class="utama" style="margin-top:14px;width:100%">Buka</button></form></section>`;
}

async function muatDaftar() {
  try {
    daftar = (await api("listReports", { pin: sesi.pin })).laporan;
  } catch (e) {
    pesan(e.message, true);
    if (/PIN salah/.test(e.message)) keluar();
    daftar ||= [];
  }
  if (hal !== "ukur" && !buka) gambar();
}

function keluar() {
  sesi = null; daftar = null; buka = null;
  sessionStorage.removeItem("megger_sesi");
  gambar();
}

const capStatus = s => `<span class="cap ${WARNA_ST[s] || ""}">${esc(s)}</span>`;
const umur = r => Math.max(0, Math.round((new Date(hariIni()) - new Date(r.tanggal)) / 864e5)) || 0;
const TERBUKA = [ST.BELUM, ST.DITOLAK, ST.DIAJUKAN, ST.DISETUJUI, ST.PROSES];

const kepalaSesi = judul => `<div class="baris renggang"><h2>${judul}</h2><div class="baris"><button type="button" data-aksi="muatUlang">Muat ulang</button><button type="button" class="polos" data-aksi="keluar">Kunci</button></div></div>
  <p class="kecil redup">Masuk sebagai ${esc(sesi.nama)}${sesi.hanyaLihat ? " (hanya melihat)" : ""}</p>`;

const htmlBaris = r => `<li><button type="button" class="butir" data-aksi="bukaLaporan" data-id="${esc(r.id)}">
  <span class="baris renggang"><strong>${esc(r.kodeGardu || "-")}</strong>${capStatus(r.status)}</span>
  <span class="baris"><span>${esc(r.lokasiDesa || "-")}</span><span class="redup">Penyulang ${esc(r.penyulang || "-")}</span><span class="redup">${strip(r.kapasitasKva)} kVA</span></span>
  <span class="baris kecil redup"><span>${esc(r.hasilDeteksi)}</span><span>${tgl(r.tanggal)}</span>${r.jenis ? `<span>${esc(r.jenis)}</span>` : ""}
  ${TERBUKA.includes(r.status) && umur(r) > 0 ? `<span>${umur(r)} hari sejak diukur</span>` : ""}</span></button></li>`;

const htmlDaftar = (list, kosong) => daftar === null ? `<div class="kosong">Memuat laporan dari spreadsheet...</div>`
  : list.length ? `<ul class="daftar">${list.map(htmlBaris).join("")}</ul>` : `<div class="kosong">${kosong}</div>`;

// ------------------------------------------------------ halaman Tindak lanjut

const KELOMPOK = {
  perlu: ["Perlu ditangani", [ST.BELUM, ST.DITOLAK], "Tidak ada trafo kontak yang menunggu tindakan."],
  diajukan: ["Menunggu persetujuan", [ST.DIAJUKAN], "Tidak ada pengajuan yang menunggu persetujuan."],
  kerja: ["Dikerjakan", [ST.DISETUJUI, ST.PROSES], "Tidak ada pekerjaan yang berjalan."],
  selesai: ["Selesai", [ST.SELESAI], "Belum ada tindak lanjut yang selesai."]
};

function htmlTindak() {
  const d = daftar || [];
  const [, st, kosong] = KELOMPOK[kelompokTindak];
  const list = d.filter(r => st.includes(r.status));
  if (kelompokTindak !== "selesai") list.reverse(); // yang paling lama menunggu di atas
  return `${kepalaSesi("Tindak lanjut")}
    <div class="saring" role="group" aria-label="Kelompok pekerjaan">${Object.entries(KELOMPOK).map(([k, [n, s]]) =>
      `<button type="button" data-aksi="kelompok" data-nilai="${k}" aria-pressed="${k === kelompokTindak}">${n}<b>${d.filter(r => s.includes(r.status)).length}</b></button>`).join("")}</div>
    ${htmlDaftar(list, kosong)}`;
}

// --------------------------------------------------------- halaman Monitoring

function hasilSaring(abaikanStatus) {
  const q = saring.cari.toLowerCase();
  return (daftar || []).filter(r =>
    (abaikanStatus || (saring.status ? r.status === saring.status : r.status !== ST.BATAL)) &&
    (!saring.penyulang || r.penyulang === saring.penyulang) &&
    (!saring.dari || r.tanggal >= saring.dari) && (!saring.sampai || r.tanggal <= saring.sampai) &&
    (!q || [r.id, r.kodeGardu, r.lokasiDesa, r.petugas, r.merk, r.nomorSerial, r.jenis].join(" ").toLowerCase().includes(q)));
}

function htmlPantau() {
  const pyl = [...new Set((daftar || []).map(r => r.penyulang).filter(Boolean))].sort();
  return `${kepalaSesi("Monitoring")}
    <div id="hitung"></div>
    <section class="lembar"><div class="kisi">
      <div class="kolom"><label for="s_cari">Cari</label><input id="s_cari" type="search" data-saring="cari" value="${esc(saring.cari)}" placeholder="Gardu, desa, petugas, nomor seri"></div>
      <div class="kolom"><label for="s_pyl">Penyulang</label><select id="s_pyl" data-saring="penyulang"><option value="">Semua</option>${pyl.map(p => `<option ${p === saring.penyulang ? "selected" : ""}>${esc(p)}</option>`).join("")}</select></div>
      <div class="kolom"><label for="s_dari">Dari tanggal</label><input id="s_dari" type="date" data-saring="dari" value="${saring.dari}"></div>
      <div class="kolom"><label for="s_sampai">Sampai tanggal</label><input id="s_sampai" type="date" data-saring="sampai" value="${saring.sampai}"></div>
    </div><div class="baris renggang" style="margin-top:14px">
      <div class="dua" role="group" aria-label="Tampilan"><button type="button" data-aksi="perGardu" data-nilai="" aria-pressed="${!saring.perGardu}">Per laporan</button><button type="button" data-aksi="perGardu" data-nilai="1" aria-pressed="${saring.perGardu}">Per gardu</button></div>
      <button type="button" data-aksi="unduh">Unduh untuk Excel</button></div></section>
    <div id="hasilPantau">${htmlHasilPantau()}</div>`;
}

function htmlHasilPantau() {
  const semua = hasilSaring(true);
  const list = hasilSaring();
  const angka = `<div class="saring" role="group" aria-label="Status"><button type="button" data-aksi="status" data-nilai="" aria-pressed="${!saring.status}">Semua<b>${semua.filter(r => r.status !== ST.BATAL).length}</b></button>
    ${Object.values(ST).map(s => [s, semua.filter(r => r.status === s).length]).filter(([s, n]) => n || s === saring.status)
      .map(([s, n]) => `<button type="button" data-aksi="status" data-nilai="${s}" aria-pressed="${s === saring.status}">${s}<b>${n}</b></button>`).join("")}</div>`;
  if (!saring.perGardu || daftar === null) return angka + htmlDaftar(list, "Tidak ada laporan yang cocok dengan saringan ini.");

  const g = new Map();
  list.forEach(r => g.set(r.kodeGardu, [...(g.get(r.kodeGardu) || []), r])); // daftar sudah urut dari terbaru
  return angka + (g.size ? `<ul class="daftar">${[...g].sort((a, b) => a[0].localeCompare(b[0])).map(([kode, rs]) => `<li><button type="button" class="butir" data-aksi="bukaLaporan" data-id="${esc(rs[0].id)}">
    <span class="baris renggang"><strong>${esc(kode || "-")}</strong>${capStatus(rs[0].status)}</span>
    <span class="baris"><span>${esc(rs[0].lokasiDesa)}</span><span class="redup">${rs.length} kali diukur, ${rs.filter(r => r.hasilDeteksi === "Trafo kontak").length} kali kontak</span></span>
    <span class="kecil redup">Terakhir ${tgl(rs[0].tanggal)}, ${esc(rs[0].hasilDeteksi)}</span></button></li>`).join("")}</ul>` : `<div class="kosong">Tidak ada gardu yang cocok dengan saringan ini.</div>`);
}

function unduhCsv() {
  const kol = [["ID Laporan", "id"], ["Kode Gardu", "kodeGardu"], ["Lokasi", "lokasiDesa"], ["Penyulang", "penyulang"], ["Tanggal", "tanggal"], ["Jam", "jamPengukuran"], ["Petugas", "petugas"], ["kVA", "kapasitasKva"], ["Merk", "merk"], ["No Serial", "nomorSerial"], ["Hasil", "hasilDeteksi"], ["Status", "status"], ["Penanganan", "jenis"]];
  const sel = v => `"${String(v ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const csv = "\ufeff" + [kol.map(k => sel(k[0])), ...hasilSaring().map(r => kol.map(k => sel(r[k[1]])))].map(b => b.join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `Megger_Gunungsitoli_${hariIni()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ------------------------------------------------------------- detail laporan

async function bukaLaporan(id) {
  if (!(await bolehTinggalkan())) return;
  $("#isi").innerHTML = `<div class="kosong">Memuat laporan ${esc(id)}...</div>`;
  const dariHal = hal;
  try {
    const j = await api("getReport", { pin: sesi.pin, id });
    if (hal !== dariHal) return;
    pasangDetail(j);
  } catch (e) {
    buka = null;
    pesan(e.message, true);
  }
  gambar();
  scrollTo(0, 0);
}

function pasangDetail(j) {
  buka = { rec: j.rec, riwayat: j.riwayat, kotor: false, foto: (j.rec.tindakLanjut.fotoSetelahPasang || []).filter(p => p.fileId).map(p => ({ fileId: p.fileId })) };
}

function kelompokFoto(rec) {
  const pakai = new Set();
  const ambil = (d, nama, ket = "") => (d || []).filter(p => p.fileId).map(p => { pakai.add(p.fileId); return { id: p.fileId, nama, ket }; });
  const hasil = [["Nameplate", ambil(rec.fotoNameplate, "Nameplate")]];
  (rec.meggerResults || []).forEach(m => {
    const f = ambil(m.photos, m.label, m.value ? nilaiTeks(m) : "-");
    const g = hasil.find(h => h[0] === m.category);
    if (g) g[1].push(...f); else hasil.push([m.category, f]);
  });
  hasil.push(["Setelah dipasang", ambil(rec.tindakLanjut.fotoSetelahPasang, "Setelah dipasang")]);
  // Laporan lama hanya menyimpan tautan; tampilkan yang belum ikut di atas.
  hasil.push(["Foto lain", (rec.photoDriveLinks || []).map(b => { const m = String(b).match(/^(.*?):\s*https.*\/d\/([\w-]+)/); return m && !pakai.has(m[2]) ? { id: m[2], nama: m[1], ket: "" } : null; }).filter(Boolean)]);
  return hasil.filter(h => h[1].length);
}

const fotoDrive = f => `<button type="button" data-aksi="lihatDrive" data-id="${esc(f.id)}" data-nama="${esc(f.nama)} ${esc(f.ket)}" aria-label="Lihat foto ${esc(f.nama)}"><img src="${srcDrive(f.id)}" data-drive="${esc(f.id)}" referrerpolicy="no-referrer" loading="lazy" alt=""></button>`;

function htmlJalur() {
  const { rec, riwayat } = buka;
  const s = rec.tindakLanjut.status;
  if ([ST.TIDAK_PERLU, ST.BATAL].includes(s)) return "";
  const posisi = { [ST.BELUM]: 0, [ST.DITOLAK]: 1, [ST.DIAJUKAN]: 1, [ST.DISETUJUI]: 2, [ST.PROSES]: 3, [ST.SELESAI]: 4 }[s];
  let langkah = ["Diukur", s === ST.DITOLAK ? "Ditolak" : "Diajukan", "Disetujui", "Dikerjakan", "Selesai"].map((n, i) => [n, i]);
  // Perbaikan yang langsung dikerjakan tidak melewati pengajuan.
  if (posisi >= 3 && !riwayat.some(r => r.id === rec.id && r.sesudah === ST.DISETUJUI)) langkah = langkah.filter(([, i]) => i !== 1 && i !== 2);
  return `<ol class="jalur">${langkah.map(([n, i]) => `<li class="${i <= posisi ? "lewat" : ""} ${i === posisi ? "kini" : ""}" ${i === posisi ? 'aria-current="step"' : ""}>${n}</li>`).join("")}</ol>`;
}

function htmlDetail() {
  const { rec, riwayat } = buka;
  const tl = rec.tindakLanjut;
  const lain = (daftar || []).filter(r => r.kodeGardu === rec.kodeGardu && r.id !== rec.id);
  const kat = new Map();
  (rec.meggerResults || []).forEach(m => kat.set(m.category, [...(kat.get(m.category) || []), m]));
  const d = (n, v) => `<div><dt>${n}</dt><dd>${v}</dd></div>`;
  return `
  <button type="button" class="polos" data-aksi="kembali">Kembali ke daftar</button>
  <section class="lembar">
    <div class="baris renggang"><h2>Gardu ${esc(rec.kodeGardu)}</h2>${capStatus(tl.status)}</div>
    ${htmlJalur()}
    <dl class="data" style="margin-top:14px">
      ${d("Hasil deteksi", strip(rec.hasilDeteksi))}${d("Lokasi", strip(rec.lokasiDesa))}${d("Penyulang", strip(rec.penyulang))}
      ${d("Tanggal ukur", `${tgl(rec.tanggal)}, ${strip(rec.jamPengukuran)}`)}${d("Petugas", strip(rec.petugas))}${d("Trafo", `${strip(rec.kapasitasKva)} kVA ${esc(rec.merk)}`)}
      ${d("Nomor serial", strip(rec.nomorSerial))}${d("Tahun", strip(rec.tahunPembuatan))}${d("Tegangan uji", `${strip(rec.teganganUjiVolt)} V`)}${d("ID laporan", esc(rec.id))}
    </dl>
    ${rec.catatan ? `<p style="margin-top:12px"><strong>Catatan:</strong> ${esc(rec.catatan)}</p>` : ""}
    ${rec.alasanTidakLengkap ? `<p style="margin-top:6px"><strong>Titik tidak diukur:</strong> ${esc(rec.alasanTidakLengkap)}</p>` : ""}
    <div class="baris" style="margin-top:16px">
      <button type="button" data-aksi="cetakLaporan">Cetak laporan ukur (PDF)</button>
      ${[GANTI, RELOKASI].includes(tl.jenis) ? `<button type="button" data-aksi="cetakSurat">Cetak surat permohonan (PDF)</button>` : ""}
      <button type="button" data-aksi="waDetail">Bagikan ke WhatsApp</button>
    </div>
  </section>

  <section class="lembar"><h2>Hasil megger</h2>
    ${kat.size ? [...kat].map(([k, ms]) => `<h3 style="margin-top:14px">${esc(k)}</h3><div class="nilai">${ms.map(m => `<div>${jepit(m.label)}<strong class="${rendah(m.value, m.unit) ? "rendah" : ""}">${m.value ? esc(nilaiTeks(m)) : "Tidak diukur"}</strong></div>`).join("")}</div>`).join("") : `<p class="redup">Rincian titik ukur tidak tersimpan pada laporan lama ini.</p>`}
    ${kelompokFoto(rec).map(([n, f]) => `<h3 style="margin:16px 0 6px">Foto ${esc(n)}</h3><div class="jejer">${f.map(fotoDrive).join("")}</div>`).join("")}
  </section>

  ${sesi.hanyaLihat ? htmlTlBaca(rec) : htmlTlForm(rec)}

  <section class="lembar"><h2>Riwayat gardu ${esc(rec.kodeGardu)}</h2>
    ${riwayat.length ? `<ol class="log">${riwayat.map(r => `<li><strong>${esc(r.kegiatan)}</strong> ${r.sebelum !== r.sesudah && r.sebelum ? `<span class="kecil redup">dari ${esc(r.sebelum)} menjadi ${esc(r.sesudah)}</span>` : ""}
      <div class="kecil redup">${tgl(r.waktu)}, ${esc(r.waktu.slice(11, 16))} oleh ${esc(r.oleh || "-")}${r.id !== rec.id ? `, laporan ${esc(r.id)}` : ""}</div>
      ${[r.jenis, r.keterangan].filter(Boolean).map(x => `<div>${esc(x)}</div>`).join("")}</li>`).join("")}</ol>` : `<p class="redup">Belum ada tindakan yang tercatat.</p>`}
    ${lain.length ? `<h3 style="margin-top:12px">Pengukuran lain di gardu ini</h3><ul class="daftar" style="margin-top:8px">${lain.map(htmlBaris).join("")}</ul>` : ""}
  </section>`;
}

function htmlTlBaca(rec) {
  const b = barisTindak(rec);
  return `<section class="lembar"><h2>Tindak lanjut</h2>${b.length ? `<dl class="data">${b.map(([n, v]) => `<div><dt>${n}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : `<p class="redup">Belum ada data tindak lanjut.</p>`}</section>`;
}

const TOMBOL = {
  [ST.BELUM]: [["ajukan", "Ajukan", "utama"], ["kerjakan", "Langsung kerjakan"], ["batalkan", "Batalkan laporan", "bahaya"]],
  [ST.TIDAK_PERLU]: [["ajukan", "Ajukan"], ["kerjakan", "Langsung kerjakan"], ["batalkan", "Batalkan laporan", "bahaya"]],
  [ST.DITOLAK]: [["ajukan", "Ajukan ulang", "utama"]],
  [ST.DIAJUKAN]: [["setujui", "Setujui", "utama"], ["tolak", "Tolak", "bahaya"]],
  [ST.DISETUJUI]: [["kerjakan", "Mulai kerjakan", "utama"]],
  [ST.PROSES]: [["selesai", "Selesaikan", "utama"]],
  [ST.SELESAI]: [["bukaKembali", "Buka kembali"]],
  [ST.BATAL]: [["bukaKembali", "Buka kembali"]]
};

function htmlTlForm(rec) {
  const tl = rec.tindakLanjut;
  const b = tl.bebanSebelumnya || {};
  const ttd = rec.ttd || {};
  const angka = { lain: 'inputmode="decimal"' };
  return `<form id="formTl" novalidate autocomplete="off"><section class="lembar"><h2>Tindak lanjut</h2>
    <div class="kolom"><label for="f_jenis">Jenis penanganan</label><select id="f_jenis" name="jenis"><option value="">Pilih penanganan</option>
      ${[[GANTI, "Minta trafo pengganti"], [PERBAIKAN, "Perbaikan (pengetatan baut, penambahan minyak)"], [RELOKASI, "Relokasi trafo dari gardu lain"]].map(([v, t]) => `<option value="${esc(v)}" ${v === tl.jenis ? "selected" : ""}>${t}</option>`).join("")}</select></div>

    <div data-jenis="${GANTI}"><h3 style="margin:18px 0 10px">Trafo yang diminta</h3><div class="kisi">
      ${isian("baruKapasitas", "Kapasitas diminta (kVA)", tl.baruKapasitas || rec.kapasitasKva, angka)}
      ${isian("baruNoSurat", "Nomor surat permohonan", tl.baruNoSurat)}
      <div class="kolom penuh"><label for="f_baruCatatan">Alasan penggantian</label><textarea id="f_baruCatatan" name="baruCatatan">${esc(tl.baruCatatan)}</textarea></div></div></div>
    <div data-jenis="${GANTI}" data-pasang><h3 style="margin:18px 0 10px">Trafo yang terpasang</h3><div class="kisi">
      ${isian("baruMerk", "Merk", tl.baruMerk)}${isian("baruSerial", "Nomor serial", tl.baruSerial)}${isian("baruTahun", "Tahun pembuatan", tl.baruTahun, { lain: 'inputmode="numeric" maxlength="4"' })}</div></div>
    <div data-jenis="${PERBAIKAN}"><h3 style="margin:18px 0 10px">Perbaikan</h3><div class="kisi">
      ${isian("pengetatanBaut", "Pengetatan baut", tl.pengetatanBaut)}${isian("tambahMinyakLiter", "Penambahan minyak (liter)", tl.tambahMinyakLiter, angka)}${isian("catatanPerbaikan", "Hasil perbaikan", tl.catatanPerbaikan)}</div></div>
    <div data-jenis="${RELOKASI}"><h3 style="margin:18px 0 10px">Trafo relokasi</h3><div class="kisi">
      ${isian("asalGarduRelokasi", "Diambil dari gardu", tl.asalGarduRelokasi)}${isian("spekTrafoRelokasi", "Merk, nomor seri, kapasitas", tl.spekTrafoRelokasi)}${isian("alasanManajemen", "Alasan relokasi", tl.alasanManajemen)}</div></div>

    <h3 style="margin:22px 0 10px">Beban sebelumnya</h3><div class="kisi" id="beban">
      ${isian("b_arusR", "Arus R (A)", b.arusR, angka)}${isian("b_arusS", "Arus S (A)", b.arusS, angka)}${isian("b_arusT", "Arus T (A)", b.arusT, angka)}${isian("b_arusN", "Arus N (A)", b.arusN, angka)}
      ${isian("b_teganganRef", "Tegangan antar fasa (V)", b.teganganRef || "400", angka)}${isian("b_kapasitasRef", "Kapasitas acuan (kVA)", b.kapasitasRef || rec.kapasitasKva, angka)}
      ${isian("b_keteranganWaktu", "Waktu pengukuran beban", b.keteranganWaktu, { kelas: "penuh" })}</div><div id="hasilBeban"></div>

    <h3 style="margin:22px 0 10px">Foto setelah dipasang atau diperbaiki</h3>
    <div class="baris"><button type="button" data-aksi="fotoPasang" data-sumber="kamera">Ambil foto</button><button type="button" data-aksi="fotoPasang" data-sumber="galeri">Pilih dari galeri</button></div>
    <div class="jejer" id="fotoPasang" style="margin-top:10px"></div>

    <h3 style="margin:22px 0 0">Kronologis</h3><div id="krono">${(rec.kronologis || []).map(htmlKrono).join("")}</div>
    <button type="button" data-aksi="tambahKrono" style="margin-top:10px">Tambah kejadian</button>

    <h3 style="margin:22px 0 10px">Penandatangan</h3><div class="kisi">
      ${isian("t_pelaksana", "Petugas", ttd.pelaksana || rec.petugas)}${isian("t_pemeriksa", "Team Leader", ttd.pemeriksa || localStorage.getItem("megger_tl") || "")}${isian("t_mengetahui", "Manager ULP", ttd.mengetahui || localStorage.getItem("megger_manager") || "")}</div>

    <div class="kolom" style="margin-top:22px"><label for="keterangan">Keterangan untuk riwayat</label><input id="keterangan" name="keterangan" placeholder="Contoh: disetujui Asman Jaringan lewat telepon"></div>
    <div id="galatTl" role="alert"></div>
    <div class="baris" style="margin-top:16px">${TOMBOL[tl.status].map(([a, t, k = ""]) => `<button type="button" class="${k}" data-aksi="tl" data-nilai="${a}">${t}</button>`).join("")}
      <button type="button" data-aksi="tl" data-nilai="simpan">Simpan saja</button></div>
  </section></form>`;
}

function hitungBeban(b) {
  const n = k => parseFloat(String(b[k] ?? "").replace(",", "."));
  const [r, s, t, v, c] = ["arusR", "arusS", "arusT", "teganganRef", "kapasitasRef"].map(n);
  if ([r, s, t, v].some(isNaN)) return null; // satu fasa saja akan memberi hasil yang keliru
  const kva = (v * (r + s + t)) / Math.sqrt(3) / 1000;
  const persen = c > 0 ? (kva / c) * 100 : NaN;
  return { kva: kva.toFixed(1), persen: isNaN(persen) ? "" : persen.toFixed(1), statusPembebanan: isNaN(persen) ? "" : persen < 30 ? "Underload" : persen <= 80 ? "Normal" : "Overload" };
}

function bacaTl() {
  const v = n => $(`#f_${n}`)?.value.trim() ?? "";
  const beban = Object.fromEntries(["arusR", "arusS", "arusT", "arusN", "teganganRef", "kapasitasRef", "keteranganWaktu"].map(k => [k, v("b_" + k)]));
  Object.assign(beban, hitungBeban(beban) || { kva: "", persen: "", statusPembebanan: "" });
  const tl = { bebanSebelumnya: beban, baruKodeGardu: buka.rec.kodeGardu };
  ["jenis", "baruKapasitas", "baruNoSurat", "baruCatatan", "baruMerk", "baruSerial", "baruTahun", "pengetatanBaut", "tambahMinyakLiter", "catatanPerbaikan", "asalGarduRelokasi", "spekTrafoRelokasi", "alasanManajemen"].forEach(k => { tl[k] = v(k); });
  return { tl, ttd: { pelaksana: v("t_pelaksana"), pemeriksa: v("t_pemeriksa"), mengetahui: v("t_mengetahui") } };
}

function segarkanDetail() {
  if (!$("#formTl")) return;
  const { tl } = bacaTl();
  const st = buka.rec.tindakLanjut.status;
  $$("[data-jenis]").forEach(el => {
    el.hidden = el.dataset.jenis !== tl.jenis || (el.hasAttribute("data-pasang") && ![ST.DISETUJUI, ST.PROSES, ST.SELESAI].includes(st));
  });
  // Trafo pengganti harus lewat pengajuan.
  const langsung = $('[data-aksi="tl"][data-nilai="kerjakan"]');
  if (langsung && st !== ST.DISETUJUI) langsung.hidden = tl.jenis === GANTI;
  const b = tl.bebanSebelumnya;
  $("#hasilBeban").innerHTML = !b.kva ? `<p class="kecil redup" style="margin-top:8px">Isi arus R, S, dan T untuk menghitung persen beban.</p>`
    : `<div class="kabar ${{ Overload: "gawat", Underload: "awas", Normal: "baik" }[b.statusPembebanan] || ""}">Beban ${b.kva} kVA${b.persen ? `, ${b.persen}% dari kapasitas (${b.statusPembebanan})` : ""}</div>`;
  gambarFotoPasang();
}

function gambarFotoPasang() {
  $("#fotoPasang").innerHTML = buka.foto.map((f, i) => `<button type="button" data-aksi="lihatPasang" data-i="${i}" aria-label="Lihat foto ${i + 1}"><img alt="" ${f.fileId ? `src="${srcDrive(f.fileId)}" data-drive="${esc(f.fileId)}" referrerpolicy="no-referrer"` : `src="${f.url}"`}></button>`).join("");
}

async function simpanTl(aksi, tombol) {
  if (memproses) return pesan("Foto masih diproses. Tunggu sebentar lalu simpan lagi.");
  const { tl, ttd } = bacaTl();
  let keterangan = $("#keterangan").value.trim();
  const salah = t => { $("#galatTl").innerHTML = `<div class="kabar gawat">${esc(t)}</div>`; };
  $("#galatTl").innerHTML = "";

  const perlu = { tolak: ["Tolak pengajuan?", "Tolak", "Alasan penolakan"], batalkan: ["Batalkan laporan?", "Batalkan laporan", "Alasan, misalnya salah input"], bukaKembali: ["Buka kembali laporan?", "Buka kembali", "Alasan dibuka kembali"] }[aksi];
  if (perlu && !keterangan) {
    keterangan = await tanya({ judul: perlu[0], ok: perlu[1], keterangan: perlu[2], wajib: true, bahaya: aksi !== "bukaKembali" });
    if (!keterangan) return;
  }

  const semuaTombol = $$('#formTl [data-aksi="tl"]');
  const teksAsli = tombol.textContent;
  semuaTombol.forEach(b => { b.disabled = true; });
  tombol.textContent = "Menyimpan...";
  const sasaran = buka;
  const kronologis = rapiKrono(bacaKrono($("#formTl")));
  try {
    for (const f of sasaran.foto) {
      if (!f.fileId) f.fileId = (await api("uploadPhoto", { reportId: sasaran.rec.id, pid: f.pid, label: "Setelah pasang", dataUrl: await keDataUrl(f.blob) }, 120000)).fileId;
    }
    const j = await api("saveFollowUp", {
      pin: sesi.pin, id: sasaran.rec.id, aksi, keterangan, versi: sasaran.rec.tindakLanjut.updatedAt || "",
      tindakLanjut: { ...tl, fotoSetelahPasang: sasaran.foto.map(f => ({ fileId: f.fileId })) }, ttd, kronologis
    }, 90000);
    if (ttd.pemeriksa) localStorage.setItem("megger_tl", ttd.pemeriksa);
    if (ttd.mengetahui) localStorage.setItem("megger_manager", ttd.mengetahui);
    const r = (daftar || []).find(x => x.id === j.rec.id);
    if (r) Object.assign(r, { status: j.rec.tindakLanjut.status, jenis: j.rec.tindakLanjut.jenis });
    pesan(aksi === "simpan" ? "Tindak lanjut tersimpan." : `Tersimpan. Status sekarang: ${j.rec.tindakLanjut.status}.`);
    if (buka !== sasaran) return;
    pasangDetail(j);
    gambar();
    scrollTo(0, 0);
  } catch (e) {
    if (buka !== sasaran) return pesan(e.message, true);
    salah(e.message);
    semuaTombol.forEach(b => { b.disabled = false; });
    tombol.textContent = teksAsli;
  }
}

// ------------------------------------------------- dokumen cetak dan WhatsApp

function barisTindak(rec) {
  const tl = rec.tindakLanjut || {};
  const b = tl.bebanSebelumnya || {};
  const h = [];
  if (tl.jenis) h.push(["Jenis penanganan", tl.jenis]);
  if (tl.jenis === GANTI) h.push(["Kapasitas diminta", tl.baruKapasitas ? `${tl.baruKapasitas} kVA` : ""], ["Nomor surat", tl.baruNoSurat], ["Alasan penggantian", tl.baruCatatan], ["Trafo terpasang", [tl.baruMerk, tl.baruSerial, tl.baruTahun].filter(Boolean).join(", ")]);
  if (tl.jenis === PERBAIKAN) h.push(["Pengetatan baut", tl.pengetatanBaut], ["Penambahan minyak", tl.tambahMinyakLiter ? `${tl.tambahMinyakLiter} liter` : ""], ["Hasil perbaikan", tl.catatanPerbaikan]);
  if (tl.jenis === RELOKASI) h.push(["Diambil dari gardu", tl.asalGarduRelokasi], ["Trafo relokasi", tl.spekTrafoRelokasi], ["Alasan relokasi", tl.alasanManajemen]);
  if (b.kva) h.push(["Beban sebelumnya", `${b.kva} kVA${b.persen ? ` (${b.persen}%, ${b.statusPembebanan})` : ""}${b.keteranganWaktu ? `, ${b.keteranganWaktu}` : ""}`]);
  return h.filter(x => x[1]);
}

const KOP = `<div class="kop"><img src="logo-header.png" alt=""><div>PT PLN (Persero) UID Sumatera Utara<br>UP3 Nias<b>ULP Gunungsitoli</b></div></div>`;
const tandaTangan = (jabatan, nama) => `<div>${jabatan}<div class="ruang"></div><strong>${nama ? `<u>${esc(nama)}</u>` : "( ................................ )"}</strong></div>`;

function dokLaporan(rec) {
  const ttd = rec.ttd || {};
  const br = (a, b, c, d) => `<tr><th>${a}</th><td>${b}</td><th>${c}</th><td>${d}</td></tr>`;
  return `${KOP}<h2>Laporan Hasil Pengukuran Megger Trafo Distribusi</h2>
    <table>${br("ID laporan", esc(rec.id), "Tanggal, jam", `${tgl(rec.tanggal, true)}, ${strip(rec.jamPengukuran)}`)}
      ${br("Kode gardu", strip(rec.kodeGardu), "Lokasi", strip(rec.lokasiDesa))}${br("Penyulang", strip(rec.penyulang), "Petugas", strip(rec.petugas))}
      ${br("Kapasitas", `${strip(rec.kapasitasKva)} kVA`, "Merk", strip(rec.merk))}${br("Nomor serial", strip(rec.nomorSerial), "Tahun", strip(rec.tahunPembuatan))}
      ${br("Tegangan uji", `${strip(rec.teganganUjiVolt)} V`, "Hasil deteksi", `<strong>${strip(rec.hasilDeteksi)}</strong>`)}
      <tr><th>Catatan</th><td colspan="3">${strip([rec.catatan, rec.alasanTidakLengkap && "Titik tidak diukur: " + rec.alasanTidakLengkap].filter(Boolean).join(". "))}</td></tr></table>
    <h3>Hasil megger</h3><table><thead><tr><th>Kategori</th><th>Titik ukur</th><th>Nilai</th><th>Keterangan</th></tr></thead><tbody>
      ${(rec.meggerResults || []).map(m => `<tr><td>${esc(m.category)}</td><td>${esc(m.label)}</td><td>${m.value ? esc(nilaiTeks(m)) : "-"}</td><td>${!m.value ? "Tidak diukur" : rendah(m.value, m.unit) ? `<strong>Di bawah ${BATAS_GOHM} GΩ</strong>` : ""}</td></tr>`).join("")}</tbody></table>
    ${barisTindak(rec).length ? `<h3>Tindak lanjut (status: ${esc(rec.tindakLanjut.status)})</h3><table>${barisTindak(rec).map(([a, b]) => `<tr><th style="width:32%">${a}</th><td>${esc(b)}</td></tr>`).join("")}</table>` : ""}
    ${rapiKrono(rec.kronologis).length ? `<h3>Kronologis</h3><table>${rapiKrono(rec.kronologis).map(k => `<tr><td style="width:14%">${strip(k.jam)}</td><td>${esc(k.uraian)}</td></tr>`).join("")}</table>` : ""}
    <div class="ttd">${tandaTangan("Petugas", ttd.pelaksana || rec.petugas)}${tandaTangan("Team Leader", ttd.pemeriksa)}${tandaTangan("Manager ULP Gunungsitoli", ttd.mengetahui)}</div>
    ${kelompokFoto(rec).length ? `<div class="lampiran"><h2>Lampiran foto</h2>${kelompokFoto(rec).map(([n, f]) => `<h3>${esc(n)}</h3><div class="foto">${f.map(x => `<figure><img src="${srcDrive(x.id)}" data-drive="${esc(x.id)}" referrerpolicy="no-referrer" alt=""><figcaption>${esc(x.nama)}${x.ket ? `: ${esc(x.ket)}` : ""}</figcaption></figure>`).join("")}</div>`).join("")}</div>` : ""}`;
}

function dokSurat(rec) {
  const tl = rec.tindakLanjut;
  const b = tl.bebanSebelumnya || {};
  const ganti = tl.jenis === GANTI;
  const perihal = ganti ? "Permohonan trafo pengganti" : "Permohonan relokasi trafo";
  const low = (rec.meggerResults || []).filter(m => rendah(m.value, m.unit));
  const lepas = (a, v) => `<tr><td style="width:34%">${a}</td><td>: ${v}</td></tr>`;
  return `${KOP}
    <table class="lepas"><tr><td style="width:16%">Nomor</td><td>: ${tl.baruNoSurat ? esc(tl.baruNoSurat) : "................................"}</td><td style="text-align:right">Gunungsitoli, ${tgl(hariIni(), true)}</td></tr>
      <tr><td>Lampiran</td><td colspan="2">: Laporan hasil pengukuran megger</td></tr><tr><td>Perihal</td><td colspan="2">: <strong>${perihal} gardu ${esc(rec.kodeGardu)}</strong></td></tr></table>
    <p style="margin:16px 0">Kepada Yth.<br><strong>Asman Jaringan UP3 Nias</strong><br>di tempat</p>
    <p>Dengan hormat,</p>
    <p>Berdasarkan pengukuran tahanan isolasi (megger) pada ${tgl(rec.tanggal, true)}, trafo distribusi pada gardu ${esc(rec.kodeGardu)} dinyatakan <strong>${esc(String(rec.hasilDeteksi).toLowerCase())}</strong>. Data trafo tersebut:</p>
    <table class="lepas">${lepas("Lokasi", strip(rec.lokasiDesa))}${lepas("Penyulang", strip(rec.penyulang))}${lepas("Kapasitas", `${strip(rec.kapasitasKva)} kVA`)}${lepas("Merk, nomor serial, tahun", `${strip(rec.merk)}, ${strip(rec.nomorSerial)}, ${strip(rec.tahunPembuatan)}`)}
      ${low.length ? lepas(`Titik di bawah ${BATAS_GOHM} GΩ`, low.map(m => `${esc(m.category)} ${esc(m.label)} (${esc(m.value)} ${esc(m.unit)})`).join("; ")) : ""}
      ${b.kva ? lepas("Beban sebelumnya", `${esc(b.kva)} kVA${b.persen ? ` (${esc(b.persen)}%, ${esc(b.statusPembebanan)})` : ""}`) : ""}</table>
    ${ganti ? `<p>Sehubungan dengan hal tersebut, kami mohon dapat diberikan <strong>1 (satu) unit trafo distribusi ${esc(tl.baruKapasitas || rec.kapasitasKva)} kVA</strong> sebagai pengganti.</p>${tl.baruCatatan ? `<p>Alasan penggantian: ${esc(tl.baruCatatan)}</p>` : ""}`
      : `<p>Sehubungan dengan hal tersebut, kami mohon persetujuan relokasi trafo dari ${esc(tl.asalGarduRelokasi || "................")}${tl.spekTrafoRelokasi ? ` (${esc(tl.spekTrafoRelokasi)})` : ""} ke gardu ${esc(rec.kodeGardu)}.</p>${tl.alasanManajemen ? `<p>Alasan relokasi: ${esc(tl.alasanManajemen)}</p>` : ""}`}
    <p>Demikian permohonan ini kami sampaikan. Atas perhatian dan persetujuannya kami ucapkan terima kasih.</p>
    <div class="ttd satu">${tandaTangan("Manager ULP Gunungsitoli", rec.ttd?.mengetahui)}</div>
    <div class="lampiran">${dokLaporan(rec)}</div>`;
}

async function cetak(jenis) {
  if (buka.kotor) return pesan("Ada perubahan yang belum disimpan. Simpan dulu sebelum mencetak.", true);
  const rec = buka.rec;
  const c = $("#cetak");
  c.innerHTML = jenis === "surat" ? dokSurat(rec) : dokLaporan(rec);
  pesan("Menyiapkan dokumen dan foto...");
  const imgs = $$("img", c);
  await Promise.race([
    Promise.all(imgs.map(i => i.decode().catch(() => new Promise(r => setTimeout(r, 2500))))),
    new Promise(r => setTimeout(r, 20000))
  ]);
  const gagal = imgs.filter(i => !i.naturalWidth).length;
  if (gagal) pesan(`${gagal} foto belum termuat dan mungkin kosong di hasil cetak.`, true);
  const judul = document.title;
  document.title = `${jenis === "surat" ? "Surat_Permohonan" : "Laporan"}_${rec.id}`; // jadi nama file PDF
  addEventListener("afterprint", () => { document.title = judul; }, { once: true });
  print();
}

function teksWa(rec) {
  const tl = rec.tindakLanjut;
  return [
    "*Laporan megger trafo ULP Gunungsitoli*", `ID: ${rec.id}`,
    `Gardu: *${rec.kodeGardu}*, ${rec.lokasiDesa || "-"}`, `Penyulang: ${rec.penyulang || "-"}`, `Waktu ukur: ${tgl(rec.tanggal)} ${rec.jamPengukuran || ""}`, `Petugas: ${rec.petugas || "-"}`,
    `Trafo: ${rec.kapasitasKva || "-"} kVA, ${rec.merk || "-"}, SN ${rec.nomorSerial || "-"}`, `Hasil: *${rec.hasilDeteksi}*`, "", `*Hasil megger (${rec.teganganUjiVolt || "-"} V)*`,
    ...(rec.meggerResults || []).map(m => `${m.category}, ${m.label}: ${m.value ? nilaiTeks(m) : "tidak diukur"}${rendah(m.value, m.unit) ? " (rendah)" : ""}`),
    ...(rec.catatan ? ["", `Catatan: ${rec.catatan}`] : []),
    ...(tl ? ["", `Status: *${tl.status}*`, ...barisTindak(rec).map(([a, b]) => `${a}: ${b}`)] : [])
  ].join("\n");
}
const bagikanWa = rec => window.open(`https://wa.me/?text=${encodeURIComponent(teksWa(rec))}`, "_blank", "noopener");

// ------------------------------------------------------------------ kejadian

function tampilFoto(src, judul, saatHapus) {
  const d = $("#dialog");
  d.innerHTML = `<h2 style="margin-bottom:12px">${esc(judul)}</h2><img src="${esc(src)}" referrerpolicy="no-referrer" alt="">
    <div class="baris">${saatHapus ? `<button type="button" class="bahaya">Hapus foto</button>` : ""}<button type="button" class="utama">Tutup</button></div>`;
  $(".utama", d).onclick = () => d.close();
  if (saatHapus) $(".bahaya", d).onclick = () => { d.close(); saatHapus(); };
  d.showModal();
}

async function tambahFotoAktif(l, blobs, simpanKe) {
  for (const blob of blobs) {
    const pid = buatId();
    try {
      await db.simpan("foto", { pid, blob });
    } catch (e) {
      return pesan("Foto gagal disimpan. Kosongkan memori HP lalu ulangi.", true);
    }
    simpanKe().push(pid);
  }
  await db.simpan("laporan", l);
}

const cariLokal = b => lokal.find(l => l.uid === b.dataset.uid);

const AKSI = {
  baru: () => bukaForm(laporanBaru()),
  lanjut: b => bukaForm(cariLokal(b)),
  lihatLokal(b) {
    const l = cariLokal(b);
    if (l.state === "antre") return kirimAntrean(true);
    pesan(`Laporan ${l.idFinal} sudah tersimpan di spreadsheet.`);
  },
  kirimSemua: () => kirimAntrean(true),
  waLokal: b => bagikanWa(cariLokal(b).rekaman),
  async hapusLokal(b) {
    const l = cariLokal(b);
    const isi = l.state === "terkirim" ? "Laporan di spreadsheet tidak ikut terhapus." : "Laporan ini belum dikirim. Isian dan fotonya akan hilang.";
    if ((await tanya({ judul: `Hapus laporan ${l.kodeGardu || "ini"} dari HP?`, isi, ok: "Hapus", bahaya: true })) === null) return;
    await hapusLokal(l);
    gambar();
  },
  async tutupForm() { await tutupForm(); gambar(); },
  sumber(b) { sumberFoto = b.dataset.nilai; $$('[data-aksi="sumber"]').forEach(x => x.setAttribute("aria-pressed", x === b)); },
  async fotoNameplate() {
    const l = aktif; // foto tetap masuk ke laporan ini walaupun pengguna sudah pindah halaman
    const foto = await mintaFoto(sumberFoto);
    if (!foto.length) return;
    await tambahFotoAktif(l, foto, () => l.nameplate);
    if (aktif !== l) return;
    const el = $("#fotoNameplate");
    el.innerHTML = daftarFoto(aktif.nameplate, "nameplate");
    isiGambar(el);
  },
  async fotoTitik(b) {
    const el = b.closest("[data-titik]");
    const id = el.dataset.titik;
    const l = aktif;
    const foto = await mintaFoto(sumberFoto);
    if (!foto.length) return;
    await tambahFotoAktif(l, foto, () => ((l.titik[id] ||= {}).foto ||= []));
    if (aktif !== l) return;
    $(".jejer", el).innerHTML = daftarFoto(aktif.titik[id].foto, id);
    isiGambar(el);
    segarkanForm();
    $("[data-nilai]", el).focus();
  },
  lihatFoto(b) {
    const { pid, tempat } = b.dataset;
    tampilFoto(urlFoto.get(pid) || "", tempat === "nameplate" ? "Nameplate" : master.items.find(i => i.id === tempat)?.label || "Foto", async () => {
      const arr = tempat === "nameplate" ? aktif.nameplate : aktif.titik[tempat].foto;
      arr.splice(arr.indexOf(pid), 1);
      b.remove();
      await simpanAktif(true);
      await buangFoto(pid);
      segarkanForm();
    });
  },
  tambahKrono() {
    $("#krono").insertAdjacentHTML("beforeend", htmlKrono({ jam: jamIni(), uraian: "" }));
    $("#krono .krono:last-child textarea").focus();
  },
  hapusKrono(b) {
    b.closest(".krono").remove();
    if (aktif) { aktif.kronologis = bacaKrono($("#krono")); simpanAktif(); } else if (buka) buka.kotor = true;
  },
  async kirimForm() {
    if (memproses) return pesan("Foto masih diproses. Tunggu sebentar lalu kirim lagi.");
    aktif.kodeGardu = kodeGardu(aktif.kodeGardu).kode;
    const { salah } = periksa(aktif, master.items);
    $$("[aria-invalid]").forEach(e => e.removeAttribute("aria-invalid"));
    if (salah.length) {
      let pertama;
      salah.forEach(s => {
        const el = s.nama.startsWith("titik:") ? $(`[data-titik="${CSS.escape(s.nama.slice(6))}"] [data-nilai]`) : $(`[name="${s.nama}"]`);
        el?.setAttribute("aria-invalid", "true");
        pertama ||= el;
      });
      pertama?.scrollIntoView({ block: "center" });
      pertama?.focus({ preventScroll: true });
      return pesan(`${salah[0].teks}.${salah.length > 1 ? ` Ada ${salah.length - 1} isian lain yang perlu dilengkapi.` : ""}`, true);
    }
    localStorage.setItem("megger_petugas", aktif.petugas);
    Object.assign(aktif, { state: "antre", items: master.items, galat: "" });
    await tutupForm();
    gambar();
    scrollTo(0, 0);
    kirimAntrean(true);
  },
  muatUlang() { daftar = null; gambar(); muatDaftar(); },
  async keluar() { if (await bolehTinggalkan()) keluar(); },
  kelompok(b) { kelompokTindak = b.dataset.nilai; gambar(); },
  status(b) { saring.status = b.dataset.nilai; $("#hasilPantau").innerHTML = htmlHasilPantau(); },
  perGardu(b) { saring.perGardu = !!b.dataset.nilai; gambar(); },
  unduh: unduhCsv,
  bukaLaporan: b => bukaLaporan(b.dataset.id),
  async kembali() { if (!(await bolehTinggalkan())) return; buka = null; gambar(); scrollTo(0, 0); muatDaftar(); },
  lihatDrive: b => tampilFoto(srcDrive(b.dataset.id), b.dataset.nama),
  async fotoPasang(b) {
    const foto = await mintaFoto(b.dataset.sumber);
    if (!buka || !foto.length) return;
    foto.forEach(blob => buka.foto.push({ pid: buatId(), blob, url: URL.createObjectURL(blob) }));
    buka.kotor = true;
    gambarFotoPasang();
  },
  lihatPasang(b) {
    const i = +b.dataset.i;
    const f = buka.foto[i];
    tampilFoto(f.fileId ? srcDrive(f.fileId) : f.url, "Setelah dipasang", () => { buka.foto.splice(i, 1); buka.kotor = true; gambarFotoPasang(); });
  },
  tl: b => simpanTl(b.dataset.nilai, b),
  cetakLaporan: () => cetak("laporan"),
  cetakSurat: () => cetak("surat"),
  waDetail: () => bagikanWa(buka.rec)
};

document.addEventListener("click", e => {
  const t = e.target.closest("[data-hal]");
  if (t) return pindah(t.dataset.hal);
  const b = e.target.closest("[data-aksi]");
  if (b) Promise.resolve(AKSI[b.dataset.aksi](b)).catch(err => pesan(err.message, true));
});

$("#isi").addEventListener("input", e => {
  const el = e.target;
  if (el.dataset.saring) {
    saring[el.dataset.saring] = el.value;
    $("#hasilPantau").innerHTML = htmlHasilPantau();
    return;
  }
  if (el.closest("#formTl")) { buka.kotor = true; return segarkanDetail(); }
  if (!aktif || !el.closest("#formUkur")) return;
  el.removeAttribute("aria-invalid");
  const titik = el.closest("[data-titik]");
  if (titik) {
    const id = titik.dataset.titik;
    Object.assign(aktif.titik[id] ||= {}, { v: $("[data-nilai]", titik).value, u: $("[data-unit]", titik).value });
  } else if (el.closest("#krono")) aktif.kronologis = bacaKrono($("#krono"));
  else if (el.name) aktif[el.name] = el.value;
  simpanAktif();
  segarkanForm();
});

$("#isi").addEventListener("change", e => {
  if (e.target.name !== "kodeGardu" || !aktif) return;
  aktif.kodeGardu = e.target.value = kodeGardu(e.target.value).kode;
  segarkanForm();
  cariGardu();
});

$("#isi").addEventListener("submit", async e => {
  e.preventDefault();
  if (e.target.id !== "formPin") return;
  const pin = $("#pin").value.trim();
  const b = $("button", e.target);
  b.disabled = true;
  b.textContent = "Memeriksa...";
  try {
    const j = await api("verifyPin", { pin });
    sesi = { pin, nama: j.nama, hanyaLihat: j.hanyaLihat };
    sessionStorage.setItem("megger_sesi", JSON.stringify(sesi));
    if (hal === "ukur") return;
    gambar();
    muatDaftar();
  } catch (err) {
    $("#pinSalah") && ($("#pinSalah").innerHTML = `<div class="kabar gawat" role="alert">${esc(err.message)}</div>`);
    b.disabled = false;
    b.textContent = "Buka";
  }
});

addEventListener("online", () => { tampilJaringan(); kirimAntrean(); });
addEventListener("offline", tampilJaringan);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") simpanAktif(true);
  else kirimAntrean();
});
addEventListener("beforeunload", e => { if (buka?.kotor) e.preventDefault(); });

// ---------------------------------------------------------------------- mulai

/** Memindahkan draft dan antrean aplikasi versi lama (localStorage) supaya tidak hilang. */
async function pindahkanDataLama() {
  const baca = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const antre = (baca("ulp_gst_v9_offline_queue") || []).map(x => x?.payload).filter(Boolean);
  const draft = baca("ulp_gst_v9_input_draft");
  if (draft?.kodeGardu && !antre.some(p => p.id === draft.id)) antre.push(draft);
  for (const p of antre) {
    const l = laporanBaru();
    Object.keys(l).forEach(k => { if (typeof p[k] === "string" && !["uid", "state"].includes(k)) l[k] = p[k]; });
    l.kronologis = p.kronologis || [];
    const simpanFoto = async daftarLama => {
      const pids = [];
      for (const f of daftarLama || []) {
        if (!f?.dataUrl) continue;
        const pid = buatId();
        await db.simpan("foto", { pid, blob: await (await fetch(f.dataUrl)).blob() });
        pids.push(pid);
      }
      return pids;
    };
    l.nameplate = await simpanFoto(p.fotoNameplate);
    for (const m of p.meggerResults || []) {
      const foto = await simpanFoto(m.photos);
      if (m.value || foto.length) l.titik[m.id] = { v: m.value || "", u: m.unit, foto };
    }
    await db.simpan("laporan", l);
  }
  ["ulp_gst_v9_offline_queue", "ulp_gst_v9_input_draft", "ulp_gst_v9_checklist", "ulp_gst_v9_penyulang"].forEach(k => localStorage.removeItem(k));
}

async function mulai() {
  tampilJaringan();
  try { sesi = JSON.parse(sessionStorage.getItem("megger_sesi")); } catch (e) { sesi = null; }
  try {
    await pindahkanDataLama();
    master = (await db.ambil("kv", "master")) || master;
    lokal = await db.semua("laporan");
    const uid = await db.ambil("kv", "aktif");
    aktif = lokal.find(l => l.uid === uid && l.state === "draft") || null;
    navigator.storage?.persist?.();
  } catch (e) {
    pesan("Penyimpanan HP tidak bisa dibuka. Jangan memakai mode penyamaran.", true);
  }
  gambar();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  kirimAntrean();
  try {
    const j = await api("getMasterData");
    if (!j.items.length) return;
    const berubah = JSON.stringify([master.items, master.penyulang]) !== JSON.stringify([j.items, j.penyulang]);
    const baru = { items: j.items, penyulang: j.penyulang };
    await db.simpan("kv", baru, "master");
    const s = aktif && $("#isi").contains(document.activeElement) && $("#f_penyulang");
    if (!s) {
      master = baru;
      if (berubah && aktif) gambar();
    } else {
      // Petugas sedang mengetik: cukup lengkapi pilihan penyulang. Titik ukur baru berlaku saat aplikasi dibuka lagi.
      master = { items: master.items, penyulang: j.penyulang };
      j.penyulang.filter(p => ![...s.options].some(o => o.value === p)).forEach(p => s.add(new Option(p, p)));
    }
  } catch (e) { /* offline: memakai daftar terakhir yang tersimpan */ }
}

mulai();
