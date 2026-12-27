"use strict";

// Alamat Web App Google Apps Script (Terapkan > Kelola deployment).
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwnJQCZXX8HxwYkMBlBKTA3ZOAisWftA641Om_DEvS0Jc_kzslLuYElhMFhriGteqeB/exec";

// Batas penilaian megger dalam GΩ. Minimum memakai kaidah umum 1 MΩ per kV:
// sisi primer 20 kV = 20 MΩ, sisi sekunder 0,4 kV dibulatkan menjadi 1 MΩ.
// Di atas minimum tetapi di bawah "waspada" ditandai kuning.
const BATAS = { waspada: 1, primer: 0.02, sekunder: 0.001, belitan: 0.001 };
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

// Foto dokumentasi gardu. nilai: true berarti ada isian hasil ukur pentanahan (Ω).
const DOKUMENTASI = [
  { id: "keseluruhan", label: "Gardu keseluruhan" },
  { id: "tampakAtas", label: "Tampak atas" },
  { id: "dalamLVC", label: "Dalam LVC" },
  { id: "groundingTrafo", label: "Grounding body trafo", nilai: true },
  { id: "groundingLA", label: "Grounding LA", nilai: true },
  { id: "groundingNetral", label: "Grounding netral sekunder", nilai: true, opsional: true },
  { id: "groundingLVC", label: "Grounding LVC (PHB-TR)", nilai: true }
];
const TEMUAN = { id: "temuan", label: "Temuan fisik trafo" };

const FASA = ["R", "S", "T"];
/** Kondisi per fasa di lapangan. Disimpan datar: fcoR, fcoS, ..., fuseT. */
const KONDISI = [
  { awal: "fco", nama: "Kondisi FCO", pilihan: ["Normal", "Fuse link putus", "Rusak", "Diblok", "Tidak ada"] },
  { awal: "la", nama: "Kondisi LA", pilihan: ["Normal", "Pecah", "Rusak", "Dilepas", "Tidak ada"] },
  { awal: "fuse", nama: "Rating fuse link (A)" }
];
const KUNCI_KONDISI = KONDISI.flatMap(k => FASA.map(f => k.awal + f));
const JABATAN_TL = "Team Leader Teknik Layanan Pelanggan ULP Gunungsitoli";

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
  return parseFloat(m[1]) * (s[0] === "<" ? 0.999 : 1) * ({ "TΩ": 1000, "GΩ": 1, "MΩ": 1e-3, "KΩ": 1e-6 }[String(unit).toUpperCase()] ?? 1);
}

/** Kelompok titik: PB, PP, PS, SB, atau SS. */
function golongan(m) {
  const id = String(m.id || "").match(/^(PB|PP|PS|SB|SS)_/);
  if (id) return id[1];
  const [a, b] = String(m.category || "").toLowerCase().match(/primer|sekunder|body/g) || [];
  const h = { primer: "P", sekunder: "S", body: "B" };
  return { PB: "PB", BP: "PB", PP: "PP", PS: "PS", SP: "PS", SB: "SB", BS: "SB", SS: "SS" }[h[a] + h[b]] || "PB";
}

/**
 * "buruk" (di bawah minimum), "waspada", "belitan", atau "" bila tidak ada catatan.
 * Primer-primer dan sekunder-sekunder tersambung lewat belitan, jadi nilai mendekati nol
 * di sana normal. Yang perlu diperiksa justru nilai tinggi, karena belitan bisa putus.
 */
function nilaiUkur(m, v = m.value, u = m.unit) {
  const g = keGohm(v, u);
  if (g === null) return "";
  const k = golongan(m);
  if (k === "PP" || k === "SS") return g > BATAS.belitan ? "belitan" : "";
  if (g < (k === "SB" ? BATAS.sekunder : BATAS.primer)) return "buruk";
  return g < BATAS.waspada ? "waspada" : "";
}
const teksBatas = m => (golongan(m) === "SB" ? "1 MΩ" : "20 MΩ");
const ketUkur = m => ({ buruk: `Di bawah batas ${teksBatas(m)}`, waspada: "Rendah, di bawah 1 GΩ", belitan: "Periksa belitan, bisa putus" }[nilaiUkur(m)] || "");
const titikBuruk = rec => (rec.meggerResults || []).filter(m => nilaiUkur(m) === "buruk");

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

const TARGET_FOTO = 160 * 1024; // byte; angka alat dan nameplate masih terbaca

/** Memperkecil foto kamera (biasanya beberapa MB) sampai sekitar TARGET_FOTO. */
async function perkecil(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    let hasil;
    for (const [maks, mutu] of [[1280, 0.75], [1280, 0.62], [1280, 0.5], [1024, 0.5]]) {
      const k = Math.min(1, maks / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * k);
      if (c.width !== w || !hasil) {
        c.width = w;
        c.height = Math.round(img.naturalHeight * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      }
      hasil = await new Promise((ok, gagal) => c.toBlob(b => (b ? ok(b) : gagal(new Error("kosong"))), "image/jpeg", mutu));
      if (hasil.size <= TARGET_FOTO) break;
    }
    return hasil;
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
      if (hasil.length) {
        const jumlah = a => a.reduce((n, x) => n + x.size, 0);
        const ukuran = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
        if (jumlah(hasil) < jumlah(files)) pesan(`Foto diperkecil dari ${ukuran(jumlah(files))} menjadi ${ukuran(jumlah(hasil))}.`);
      }
      ok(hasil);
    };
    inp.click();
  });
}

// ------------------------------------------------- isian otomatis dari foto
//
// l.tunggu    antrean foto yang belum dibaca: [{ pid, id }], id = "nameplate" atau id titik
// t.baca      hasil baca satu titik: { pid, v, u, periksa, ket } atau { pid, gagal }
// l.otomatis  isian data trafo yang bukan ketikan petugas: { merk: { v, dari, pid } }
// Nilai yang diketik petugas tidak pernah ditimpa.

const DATA_TRAFO = { merk: "merk", nomorSerial: "nomor serial", kapasitasKva: "kapasitas", tahunPembuatan: "tahun" };
const bisaBaca = () => master.bacaFoto !== false;
const dariFoto = t => !!t?.baca && !t.baca.gagal && t.v === t.baca.v && t.u === t.baca.u;
const perluCocok = t => dariFoto(t) && t.baca.periksa;
const bolehIsiTitik = t => !String(t?.v ?? "").trim() || perluCocok(t);
let pembaca = 0;
const sedangDibaca = new Set();

function antreBaca(l, id, pids) {
  if (!bisaBaca() || !pids.length) return;
  l.tunggu = [...(l.tunggu || []), ...pids.map(pid => ({ pid, id }))];
  bacaAntrean();
}

/** Membaca foto laporan yang sedang dibuka, dua sekaligus. Tanpa sinyal, foto tetap di antrean. */
async function bacaAntrean() {
  if (!bisaBaca() || !navigator.onLine || pembaca >= 2) return;
  const l = aktif;
  const tugas = l?.tunggu?.find(x => !sedangDibaca.has(x.pid));
  if (!tugas) return;
  pembaca++;
  sedangDibaca.add(tugas.pid);
  bacaAntrean();
  let lanjut = true;
  try {
    lanjut = await bacaSatu(l, tugas);
  } catch (e) {
    lanjut = false;
  } finally {
    pembaca--;
    sedangDibaca.delete(tugas.pid);
  }
  if (aktif === l) segarkanForm();
  if (lanjut) bacaAntrean(); else setTimeout(bacaAntrean, 15000);
}

async function bacaSatu(l, tugas) {
  const { pid, id } = tugas;
  const np = id === "nameplate";
  const masihAda = () => l.state === "draft" && (np ? l.nameplate : l.titik[id]?.foto || []).includes(pid);
  const selesai = async () => {
    l.tunggu = l.tunggu.filter(x => x.pid !== pid);
    if (lokal.includes(l)) await db.simpan("laporan", l);
    return true;
  };
  if (!masihAda() || (!np && !bolehIsiTitik(l.titik[id]))) return selesai();
  const f = await db.ambil("foto", pid);
  if (!f) return selesai();

  let h;
  try {
    h = await api("readPhoto", { jenis: np ? "nameplate" : "megger", dataUrl: await keDataUrl(f.blob) }, 90000);
  } catch (e) {
    if (e.jaringan) return false; // dicoba lagi saat ada sinyal atau laporan dibuka
    // Paket gratis membatasi jumlah foto per menit. Tunggu, lalu coba lagi beberapa kali.
    if (/sibuk/.test(e.message) && (tugas.coba = (tugas.coba || 0) + 1) < 6) return false;
    h = { terbaca: false, keterangan: e.message };
  }
  if (!masihAda()) return selesai();
  if (np) pasangNameplate(l, pid, h); else pasangTitik(l, id, pid, h);
  return selesai();
}

function pasangTitik(l, id, pid, h) {
  const t = l.titik[id];
  if (!bolehIsiTitik(t)) return; // petugas sudah mengisi selama foto dibaca
  if (!h.terbaca) {
    if (!String(t.v ?? "").trim()) t.baca = { pid, gagal: h.keterangan || "Angka tidak terlihat jelas." };
    return;
  }
  t.v = h.nilai;
  t.u = h.satuan || t.u || master.items.find(i => i.id === id)?.unit || "GΩ";
  // Jarum analog mudah salah baca karena skalanya tidak linear, jadi selalu dicocokkan petugas.
  t.baca = { pid, v: t.v, u: t.u, periksa: h.analog || !h.yakin, ket: h.analog ? `Jarum analog. ${h.keterangan}` : h.yakin ? "" : h.keterangan };
  const el = aktif === l && $(`[data-titik="${CSS.escape(id)}"]`);
  if (!el) return;
  $("[data-nilai]", el).value = t.v;
  const s = $("[data-unit]", el);
  if (![...s.options].some(o => o.value === t.u)) s.add(new Option(t.u, t.u));
  s.value = t.u;
}

function pasangNameplate(l, pid, h) {
  const diisi = [];
  const beda = [];
  l.otomatis ||= {};
  if (h.terbaca) Object.entries(DATA_TRAFO).forEach(([k, nama]) => {
    if (!h[k]) return;
    const a = l.otomatis[k];
    const riwayat = a?.dari === "riwayat" && a.v === l[k]; // nameplate lebih baru daripada laporan lama
    if (String(l[k]).trim() && !riwayat) {
      if (String(l[k]).trim().toLowerCase() !== h[k].toLowerCase()) beda.push(`${nama} ${h[k]}`);
      return;
    }
    l[k] = h[k];
    l.otomatis[k] = { v: h[k], dari: "foto", pid };
    diisi.push(nama);
    const el = aktif === l && $(`#f_${k}`);
    if (el) el.value = h[k];
  });
  l.infoNameplate = !h.terbaca ? { awas: true, teks: `Nameplate tidak terbaca. ${h.keterangan || ""} Isi manual.` }
    : { awas: !h.yakin || beda.length > 0, teks: [
      diisi.length ? `Terisi dari foto: ${diisi.join(", ")}. Cocokkan dengan nameplate.` : "",
      beda.length ? `Di foto terbaca berbeda dari isian: ${beda.join(", ")}.` : "",
      h.yakin ? "" : h.keterangan
    ].filter(Boolean).join(" ") || "Isian sudah sama dengan foto nameplate." };
}

/** Foto dihapus: nilai yang berasal dari foto itu ikut dikosongkan, ketikan petugas tidak. */
function lepasBacaan(l, id, pid) {
  l.tunggu = (l.tunggu || []).filter(x => x.pid !== pid);
  if (id === "nameplate") {
    Object.entries(l.otomatis || {}).forEach(([k, a]) => {
      if (a.pid !== pid) return;
      if (l[k] === a.v) { l[k] = ""; if ($(`#f_${k}`)) $(`#f_${k}`).value = ""; }
      delete l.otomatis[k];
    });
    l.infoNameplate = null;
    return;
  }
  const t = l.titik[id];
  if (t?.baca?.pid !== pid) return;
  if (dariFoto(t)) {
    const el = $(`[data-titik="${CSS.escape(id)}"]`);
    t.v = $("[data-nilai]", el).value = "";
    t.u = $("[data-unit]", el).value = master.items.find(i => i.id === id)?.unit || "GΩ"; // satuan hasil baca ikut dibuang
  }
  delete t.baca;
}

const teksTunggu = pid => (navigator.onLine || sedangDibaca.has(pid) ? "Membaca foto..." : "Foto dibaca saat ada sinyal, atau isi manual.");

function htmlBaca(l, id) {
  const t = l.titik[id] || {};
  const tunggu = l.tunggu?.find(x => x.id === id);
  if (tunggu && bolehIsiTitik(t)) return `<span class="redup">${teksTunggu(tunggu.pid)}</span>`;
  if (t.baca?.gagal) return String(t.v ?? "").trim() ? "" : `<span class="cap awas">Isi manual</span> ${esc(t.baca.gagal)}`;
  if (!dariFoto(t)) return "";
  if (!t.baca.periksa) return `<span class="redup">Terisi dari foto. Ubah bila kurang tepat.</span>`;
  return `<span><span class="cap awas">Cocokkan</span> ${esc(t.baca.ket)} Ubah bila kurang tepat.</span><button type="button" data-aksi="cocok">Sudah cocok</button>`;
}

function htmlInfoNameplate(l) {
  const tunggu = l.tunggu?.find(x => x.id === "nameplate");
  if (tunggu) return `<p class="kecil redup" style="margin-top:10px">${teksTunggu(tunggu.pid)}</p>`;
  const i = l.infoNameplate;
  return i ? `<div class="kabar ${i.awas ? "awas" : "baik"}">${esc(i.teks)}</div>` : "";
}

/** Mengganti isi hanya bila berubah, supaya tombol yang sedang disentuh tidak hilang. */
function isiBila(el, html) {
  if (el._html === html) return;
  el._html = html;
  el.innerHTML = html;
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
let tujuan = decodeURIComponent((location.hash.match(/^#laporan=(.+)$/) || [])[1] || ""); // laporan yang dibuka dari tautan
const tautanLaporan = id => `${location.href.split("#")[0]}#laporan=${encodeURIComponent(id)}`;

const laporanBaru = () => ({
  uid: buatId(), state: "draft", diubah: Date.now(),
  kodeGardu: "", tanggal: hariIni(), jamPengukuran: jamIni(), lokasiDesa: "", penyulang: "", petugas: localStorage.getItem("megger_petugas") || "",
  kapasitasKva: "", merk: "", nomorSerial: "", tahunPembuatan: "", teganganUjiVolt: "5000",
  hasilDeteksi: "", catatan: "", alasanTidakLengkap: "", nameplate: [], titik: {}, kronologis: [], tunggu: [], otomatis: {}, infoNameplate: null, dok: {}, temuanFisik: "",
  tanggalGangguan: "", jamGangguan: "", phasa: "", tanggalPasang: "", petugasPengecekan: "", petugasLain: "",
  ...Object.fromEntries(KUNCI_KONDISI.map(k => [k, ""]))
});
/** Draft dari versi sebelumnya belum memiliki semua isian. */
const lengkapi = l => { Object.entries(laporanBaru()).forEach(([k, v]) => { if (l[k] === undefined && k !== "uid") l[k] = v; }); return l; };

/** Isian dokumentasi satu bagian: { foto: [pid], v: nilai }. Draft lama belum memilikinya. */
const dokumen = (l, id) => ((l.dok ||= {})[id] ||= { foto: [], v: "" });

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
          ${l.state === "terkirim" ? `<button type="button" data-aksi="waLokal" data-uid="${l.uid}">Kabari TL lewat WhatsApp</button>` : ""}
          <button type="button" class="polos" data-aksi="hapusLokal" data-uid="${l.uid}">Hapus dari HP</button></div>`}
      </li>`;
    }).join("")}</ul>` : `<div class="kosong">Belum ada laporan. Buat laporan baru untuk mulai mengukur.</div>`}`;
}

// --------------------------------------------------- halaman Ukur: form petugas

const isian = (nama, label, nilai, { tipe = "text", bantu = "", lain = "", kelas = "" } = {}) =>
  `<div class="kolom ${kelas}"><label for="f_${nama}">${label}</label>
   <input id="f_${nama}" name="${nama}" type="${tipe}" value="${esc(nilai)}" ${lain}>${bantu ? `<div class="bantu">${bantu}</div>` : ""}</div>`;

const pilihan = (nama, label, nilai, opsi, kosong = "Pilih") =>
  `<div class="kolom"><label for="f_${nama}">${label}</label><select id="f_${nama}" name="${nama}"><option value="">${kosong}</option>
   ${[...new Set([...opsi.map(o => (Array.isArray(o) ? o[0] : o)), nilai].filter(Boolean))].map(v => `<option value="${esc(v)}" ${v === nilai ? "selected" : ""}>${esc(opsi.find(o => Array.isArray(o) && o[0] === v)?.[1] ?? v)}</option>`).join("")}</select></div>`;
const PHASA = [["3", "3 phasa"], ["1", "1 phasa"]];

/** Isian FCO, LA, dan fuse link per fasa. Dipakai form petugas dan perbaikan oleh TL (awalan "k_"). */
const htmlKondisi = (d, awalan = "") => KONDISI.map(k => `<div class="kondisi" data-kondisi="${k.awal}">
  <div class="baris renggang"><h3>${k.nama}</h3>${k.pilihan ? `<button type="button" class="polos" data-aksi="semuaNormal">Semua normal</button>` : ""}</div>
  <div class="tiga">${FASA.map(f => {
    const n = k.awal + f;
    return k.pilihan ? pilihan(awalan + n, `Phasa ${f}`, d[n], k.pilihan) : isian(awalan + n, `Phasa ${f}`, d[n], { lain: 'inputmode="decimal"' });
  }).join("")}</div></div>`).join("");

const daftarNama = `list="daftarPetugas" data-nama autocomplete="off"`;

const daftarFoto = (pids, tempat) => pids.map(p => `<button type="button" data-aksi="lihatFoto" data-pid="${p}" data-tempat="${esc(tempat)}" aria-label="Lihat foto"><img data-pid="${p}" alt=""></button>`).join("");

function htmlForm() {
  const l = aktif;
  const pyl = [...new Set([...master.penyulang, l.penyulang].filter(Boolean))];
  const kel = new Map();
  master.items.forEach(i => kel.set(i.category, [...(kel.get(i.category) || []), i]));

  return `
  <div class="baris renggang"><button type="button" class="polos" data-aksi="tutupForm">Kembali ke daftar</button><span class="kecil redup">Tersimpan otomatis di HP</span></div>
  <form id="formUkur" novalidate autocomplete="off">
    <section class="lembar"><h2>Gardu, waktu, dan petugas</h2>
      <div class="kisi">
        ${isian("kodeGardu", "Kode gardu", l.kodeGardu, { lain: 'placeholder="GS 012" autocapitalize="characters"', bantu: "2 huruf dan paling banyak 3 angka" })}
        ${isian("lokasiDesa", "Lokasi (desa)", l.lokasiDesa)}
        <div class="kolom"><label for="f_penyulang">Penyulang</label><select id="f_penyulang" name="penyulang"><option value="">Pilih penyulang</option>
          ${pyl.map(p => `<option ${p === l.penyulang ? "selected" : ""}>${esc(p)}</option>`).join("")}</select></div>
        ${isian("tanggalGangguan", "Tanggal gangguan", l.tanggalGangguan, { tipe: "date" })}
        ${isian("jamGangguan", "Jam gangguan", l.jamGangguan, { tipe: "time" })}
        ${isian("tanggal", "Tanggal pengukuran", l.tanggal, { tipe: "date" })}
        ${isian("jamPengukuran", "Jam pengukuran", l.jamPengukuran, { tipe: "time" })}
        ${isian("petugas", "Petugas pengukuran", l.petugas, { lain: `${daftarNama} placeholder="Pisahkan nama dengan koma"` })}
        ${isian("petugasPengecekan", "Petugas pengecekan trafo", l.petugasPengecekan, { lain: `${daftarNama} placeholder="Boleh kosong"` })}
        ${isian("petugasLain", "Petugas pekerjaan lain", l.petugasLain, { lain: 'placeholder="Contoh: Pelepasan LA: nama"' })}
      </div>
      <datalist id="daftarPetugas"></datalist>
      <div id="infoGardu"></div>
      <p class="kecil redup" style="margin-top:12px">ID laporan: <strong id="idLaporan"></strong></p>
    </section>

    <section class="lembar">
      <div class="baris renggang"><h2>Data dan kondisi fisik trafo</h2>
        <div class="dua" role="group" aria-label="Sumber foto"><button type="button" data-aksi="sumber" data-nilai="kamera" aria-pressed="${sumberFoto === "kamera"}">Kamera</button><button type="button" data-aksi="sumber" data-nilai="galeri" aria-pressed="${sumberFoto === "galeri"}">Galeri</button></div></div>
      <div class="kisi">
        ${pilihan("phasa", "Phasa", l.phasa, PHASA, "Pilih phasa")}
        ${isian("kapasitasKva", "Kapasitas (kVA)", l.kapasitasKva, { lain: 'inputmode="decimal"' })}
        ${isian("merk", "Merk", l.merk)}
        ${isian("nomorSerial", "Nomor serial", l.nomorSerial)}
        ${isian("tahunPembuatan", "Tahun pembuatan", l.tahunPembuatan, { lain: 'inputmode="numeric" maxlength="4"' })}
        ${isian("tanggalPasang", "Tanggal pasang", l.tanggalPasang, { tipe: "date", bantu: "Boleh kosong" })}
      </div>
      <div class="baris" style="margin-top:14px"><button type="button" data-aksi="fotoNameplate">Foto nameplate</button><div class="jejer" id="fotoNameplate">${daftarFoto(l.nameplate, "nameplate")}</div></div>
      <div id="infoNameplate" aria-live="polite"></div>
      <div class="kolom" style="margin-top:18px"><label for="f_temuanFisik">Temuan kondisi fisik</label>
        <textarea id="f_temuanFisik" name="temuanFisik" placeholder="Contoh: minyak rembes di bushing, bushing retak, bodi berkarat. Kosongkan bila tidak ada">${esc(l.temuanFisik)}</textarea></div>
      <div class="baris" data-dok="${TEMUAN.id}" style="margin-top:10px"><button type="button" class="tombol-foto" data-aksi="fotoDok" data-teks="Foto temuan">Foto temuan</button><div class="jejer">${daftarFoto(dokumen(l, TEMUAN.id).foto, "dok:" + TEMUAN.id)}</div></div>
    </section>

    <section class="lembar"><h2>FCO, LA, dan fuse link saat gangguan</h2>
      <p class="kecil redup">Pilih "Tidak ada" untuk phasa yang tidak terpasang. Rating fuse link boleh kosong.</p>
      ${htmlKondisi(l)}</section>

    <section class="lembar"><div class="baris renggang"><h2>Dokumentasi gardu</h2><span class="kecil" id="hitungDok"></span></div>
      <p class="kecil redup">Isi nilai pentanahan bila diukur.</p>
      ${DOKUMENTASI.map(d => `<div class="titik dok" data-dok="${d.id}"><strong>${d.label}</strong>
        ${d.nilai ? `<label class="ohm"><input data-nilai-dok aria-label="Nilai ${d.label} dalam ohm" inputmode="decimal" value="${esc(dokumen(l, d.id).v)}"><span>Ω</span></label>` : "<span></span>"}
        <button type="button" class="tombol-foto" data-aksi="fotoDok" data-teks="Foto">Foto</button>
        <div class="jejer">${daftarFoto(dokumen(l, d.id).foto, "dok:" + d.id)}</div></div>`).join("")}
    </section>

    <section class="lembar"><h2>Hasil megger</h2>
      <div class="kisi"><div class="kolom"><label for="f_teganganUjiVolt">Tegangan uji</label><select id="f_teganganUjiVolt" name="teganganUjiVolt">
        ${["1000", "2500", "5000", "10000"].map(v => `<option value="${v}" ${v === l.teganganUjiVolt ? "selected" : ""}>${v} V</option>`).join("")}</select></div></div>
      <p class="kecil redup" style="margin-top:10px">Pilih satuan sesuai layar alat. Tulis OL bila nilai melewati jangkauan alat. Antar phasa di sisi yang sama (R - S, r - n) normalnya mendekati 0 karena tersambung lewat belitan.${bisaBaca() ? " Nilai terisi otomatis setelah layar atau jarum alat difoto dari depan." : ""}</p>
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
      <div class="kolom" style="margin-top:14px"><label for="f_catatan">Catatan</label><textarea id="f_catatan" name="catatan" placeholder="Keterangan lain tentang pengukuran">${esc(l.catatan)}</textarea></div>
    </section>

    <section class="lembar"><h2>Kronologis</h2>
      <p class="kecil redup">Urutan kejadian dari laporan pertama sampai gangguan trafo ditemukan. Urutannya dirapikan otomatis.</p>
      <div id="krono">${l.kronologis.map(htmlKrono).join("")}</div>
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
    <div class="baca kecil" aria-live="polite"></div>
    <div class="jejer">${daftarFoto(t.foto || [], i.id)}</div></div>`;
}

const htmlKrono = k => `<div class="krono"><input type="date" aria-label="Tanggal" data-tgl value="${esc(k.tanggal)}"><input type="time" aria-label="Jam" data-jam value="${esc(k.jam)}"><textarea aria-label="Uraian kejadian" data-uraian rows="1" placeholder="Uraian kejadian">${esc(k.uraian)}</textarea><button type="button" class="polos" data-aksi="hapusKrono">Hapus</button></div>`;
const bacaKrono = el => $$(".krono", el).map(r => ({ tanggal: $("[data-tgl]", r).value, jam: $("[data-jam]", r).value, uraian: $("[data-uraian]", r).value.trim() }));
const waktuKrono = k => `${k.tanggal || ""} ${k.jam || ""}`;
/** Urut tanggal lalu jam. Laporan lama tanpa tanggal tetap urut jam. */
const rapiKrono = k => (k || []).filter(x => x.uraian).sort((a, b) => waktuKrono(a).localeCompare(waktuKrono(b)));
/** [[tanggal, [kejadian]]] supaya tanggal cukup ditulis sekali. */
function kronoPerHari(k) {
  const h = [];
  rapiKrono(k).forEach(x => { const t = x.tanggal || ""; if (h.at(-1)?.[0] === t) h.at(-1)[1].push(x); else h.push([t, [x]]); });
  return h;
}

function periksa(l, items) {
  const salah = [];
  const tambah = (nama, teks) => salah.push({ nama, teks });
  if (!kodeGardu(l.kodeGardu).sah) tambah("kodeGardu", "Kode gardu harus 2 huruf dan paling banyak 3 angka, contoh GS 012");
  [["lokasiDesa", "Lokasi desa"], ["penyulang", "Penyulang"], ["tanggalGangguan", "Tanggal gangguan"], ["jamGangguan", "Jam gangguan"], ["tanggal", "Tanggal pengukuran"], ["jamPengukuran", "Jam pengukuran"],
    ["petugas", "Petugas pengukuran"], ["phasa", "Phasa trafo"], ["kapasitasKva", "Kapasitas trafo"], ...KONDISI.filter(k => k.pilihan).flatMap(k => FASA.map(f => [k.awal + f, `${k.nama} phasa ${f}`]))]
    .forEach(([k, n]) => { if (!String(l[k] ?? "").trim()) tambah(k, `${n} belum diisi`); });
  if (l.tanggalGangguan && l.jamGangguan && l.tanggal && l.jamPengukuran && `${l.tanggalGangguan} ${l.jamGangguan}` > `${l.tanggal} ${l.jamPengukuran}`) tambah("tanggalGangguan", "Waktu gangguan lebih baru daripada waktu pengukuran");

  let terisi = 0;
  const kosong = [];
  items.forEach(i => {
    const t = l.titik[i.id] || {};
    const nama = `${i.category}, ${i.label}`;
    if (!String(t.v ?? "").trim()) {
      if (t.foto?.length) tambah("titik:" + i.id, l.tunggu?.some(x => x.id === i.id) ? `${nama}: foto belum selesai dibaca. Tunggu atau isi manual` : `${nama}: ada foto tetapi nilainya kosong`);
      else kosong.push(i);
      return;
    }
    if (keGohm(t.v, t.u || i.unit) === null) tambah("titik:" + i.id, `${nama}: nilai "${t.v}" tidak terbaca`);
    else if (i.requirePhoto && !t.foto?.length) tambah("titik:" + i.id, `${nama}: foto belum ada`);
    else if (perluCocok(t)) tambah("titik:" + i.id, `${nama}: cocokkan nilai dari foto, lalu tekan Sudah cocok`);
    else terisi++;
  });
  if (kosong.length === items.length) tambah("titik:" + (items[0]?.id || ""), "Belum ada titik yang diukur");
  else if (kosong.length && !l.alasanTidakLengkap.trim()) tambah("titik:" + kosong[0].id, `${kosong.length} titik belum diukur. Lengkapi atau tulis alasannya`);

  DOKUMENTASI.filter(d => d.nilai).forEach(d => {
    const v = String(l.dok?.[d.id]?.v ?? "").trim();
    if (v && !/^[<>]?\s*\d+([.,]\d+)?$/.test(v)) tambah("dok:" + d.id, `${d.label}: nilai "${v}" tidak terbaca`);
  });
  if (l.dok?.[TEMUAN.id]?.foto.length && !String(l.temuanFisik || "").trim()) tambah("temuanFisik", "Ada foto temuan. Tulis temuannya");

  if (!l.hasilDeteksi) tambah("hasilDeteksi", "Hasil deteksi belum dipilih");
  const adaRendah = items.some(i => ["buruk", "waspada"].includes(nilaiUkur(i, l.titik[i.id]?.v, l.titik[i.id]?.u || i.unit)));
  if (adaRendah && l.hasilDeteksi === "Tidak kontak" && !l.catatan.trim()) tambah("catatan", "Ada nilai rendah tetapi hasilnya Tidak kontak. Jelaskan di catatan");
  return { salah, terisi, kosong };
}

const FOTO_DOK = DOKUMENTASI.filter(d => !d.opsional);
const dokKurang = l => FOTO_DOK.filter(d => !l.dok?.[d.id]?.foto.length);

/** Memperbarui penanda, ringkasan, dan bilah tanpa menggambar ulang form. */
function segarkanForm() {
  const l = aktif;
  const items = master.items;
  const { salah, terisi, kosong } = periksa(l, items);
  $("#idLaporan").textContent = idLaporan(l);

  const hitung = {};
  const catat = { buruk: [], waspada: [], belitan: [] };
  items.forEach(i => {
    const t = l.titik[i.id] || {};
    const el = $(`[data-titik="${CSS.escape(i.id)}"]`);
    const mutu = nilaiUkur(i, t.v, t.u || i.unit);
    el.classList.toggle("rendah", mutu === "buruk");
    el.classList.toggle("waspada", mutu === "waspada" || mutu === "belitan");
    const n = t.foto?.length || 0;
    const b = $(".tombol-foto", el);
    b.classList.toggle("ada", n > 0);
    b.textContent = n ? `Foto ${n}` : "Foto";
    isiBila($(".baca", el), htmlBaca(l, i.id));
    if (mutu) catat[mutu].push(`${i.category}, ${i.label}: ${t.v} ${t.u || i.unit}`);
    const h = hitung[i.category] ||= [0, 0];
    h[1]++;
    if (keGohm(t.v, t.u || i.unit) !== null && (n || !i.requirePhoto) && !perluCocok(t)) h[0]++;
  });
  isiBila($("#infoNameplate"), htmlInfoNameplate(l));
  $$("[data-dok]").forEach(el => {
    const n = dokumen(l, el.dataset.dok).foto.length;
    const b = $(".tombol-foto", el);
    b.classList.toggle("ada", n > 0);
    b.textContent = b.dataset.teks + (n ? ` ${n}` : "");
  });
  $("#hitungDok").textContent = `${FOTO_DOK.length - dokKurang(l).length} dari ${FOTO_DOK.length} foto`;
  $$("[data-kelompok]").forEach(el => { const h = hitung[el.dataset.kelompok]; el.textContent = `${h[0]} dari ${h[1]}`; });
  $("#kotakAlasan").hidden = !kosong.length || kosong.length === items.length;
  const kotak = (d, w, j) => (d.length ? `<div class="kabar ${w}"><strong>${j}</strong><br>${d.map(esc).join("<br>")}</div>` : "");
  $("#infoRendah").innerHTML = kotak(catat.buruk, "gawat", `${catat.buruk.length} titik di bawah batas minimum isolasi`)
    + kotak(catat.waspada, "awas", `${catat.waspada.length} titik rendah, di bawah 1 GΩ`)
    + kotak(catat.belitan, "awas", "Nilai antar phasa tinggi, belitan mungkin putus")
    || (terisi ? `<div class="kabar baik">Tidak ada catatan pada titik yang sudah diisi.</div>` : "");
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
    [["lokasiDesa", "lokasi"], ["penyulang", "penyulang"], ["kapasitasKva", "kapasitas"], ["merk", "merk"], ["nomorSerial", "nomor serial"], ["tahunPembuatan", "tahun"], ["phasa", "phasa"], ["tanggalPasang", "tanggal pasang"]].forEach(([f, n]) => {
      const el = $(`#f_${f}`);
      if (l[f] || !g[f]) return;
      if (f === "penyulang" && ![...el.options].some(o => o.value === g[f])) return;
      l[f] = el.value = String(g[f]);
      if (DATA_TRAFO[f]) (l.otomatis ||= {})[f] = { v: l[f], dari: "riwayat" };
      diisi.push(n);
    });
    const asal = [g.jumlah && "laporan terakhir", g.dariInspeksi && "Data Gardu"].filter(Boolean).join(" dan ");
    $("#infoGardu").innerHTML = `<div class="kabar">${g.jumlah ? `Gardu ini sudah diukur ${esc(g.jumlah)} kali. Terakhir ${tgl(g.terakhir)}, hasilnya ${esc(g.hasil || "tidak tercatat")}.` : "Gardu ini belum pernah dilaporkan."}
      ${diisi.length ? `Diisi dari ${asal}: ${diisi.join(", ")}. Cocokkan dengan nameplate dan lokasi.` : ""}</div>`;
    simpanAktif();
    segarkanForm();
  } catch (e) { /* bantuan opsional: form tetap bisa diisi manual */ }
}

async function bukaForm(l) {
  aktif = lengkapi(l);
  if (!lokal.includes(l)) lokal.push(l);
  await simpanAktif(true);
  await db.simpan("kv", l.uid, "aktif"); // Android bisa menutup halaman saat kamera dibuka
  gambar();
  scrollTo(0, 0);
  bacaAntrean();
}

async function tutupForm() {
  const l = aktif;
  const kosong = l.state === "draft" && !l.kodeGardu && !l.lokasiDesa && !l.kapasitasKva && !l.nameplate.length && !Object.keys(l.titik).length && !l.catatan && !l.kronologis.length && !l.temuanFisik && !l.tanggalGangguan && !KUNCI_KONDISI.some(k => l[k]) && !Object.values(l.dok || {}).some(d => d.v || d.foto.length);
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

const semuaPid = l => [...l.nameplate, ...Object.values(l.dok || {}).flatMap(d => d.foto), ...Object.values(l.titik).flatMap(t => t.foto || [])];

// ----------------------------------------------------------------- pengiriman

async function kirimSatu(l) {
  const items = l.items;
  const lapor = t => { const el = $(`[data-kemajuan="${l.uid}"]`); if (el) el.textContent = t; };
  const id = idLaporan(l);
  const tugas = [
    ...l.nameplate.map(pid => [pid, "Nameplate"]),
    ...[TEMUAN, ...DOKUMENTASI].flatMap(d => (l.dok?.[d.id]?.foto || []).map(pid => [pid, d.label])),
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
    dokumentasi: [TEMUAN, ...DOKUMENTASI].map(d => ({ id: d.id, label: d.label, nilai: String(l.dok?.[d.id]?.v ?? "").trim(), photos: foto(l.dok?.[d.id]?.foto) }))
      .filter(d => d.nilai || d.photos.length),
    meggerResults: items.map(i => ({ id: i.id, category: i.category, label: i.label, unit: l.titik[i.id]?.u || i.unit, value: String(l.titik[i.id]?.v ?? "").trim(), dariFoto: dariFoto(l.titik[i.id]), photos: foto(l.titik[i.id]?.foto) })),
    kronologis: rapiKrono(l.kronologis)
  };
  ["tanggal", "jamPengukuran", "lokasiDesa", "penyulang", "petugas", "kapasitasKva", "merk", "nomorSerial", "tahunPembuatan", "teganganUjiVolt", "hasilDeteksi", "catatan", "alasanTidakLengkap", "temuanFisik",
    "tanggalGangguan", "jamGangguan", "phasa", "tanggalPasang", "petugasPengecekan", "petugasLain", ...KUNCI_KONDISI]
    .forEach(k => { kirim[k] = String(l[k] ?? "").trim(); });
  const j = await api("saveMeasurement", { payload: kirim }, 90000);

  // Baru dianggap terkirim setelah server menjawab bahwa data tersimpan.
  const pids = semuaPid(l);
  Object.assign(l, { state: "terkirim", idFinal: j.id, galat: "", diubah: Date.now(), rekaman: { ...kirim, id: j.id, fotoNameplate: [], dokumentasi: kirim.dokumentasi.map(d => ({ ...d, photos: [] })), meggerResults: kirim.meggerResults.map(m => ({ ...m, photos: [] })) }, nameplate: [], titik: {}, tunggu: [], dok: {} });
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
  if (tujuan && sesi && hal !== "ukur") {
    const id = tujuan;
    tujuan = "";
    history.replaceState(null, "", location.pathname + location.search);
    return bukaLaporan(id);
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
  const dok = rec.dokumentasi || [];
  hasil.push([TEMUAN.label, dok.filter(d => d.id === TEMUAN.id).flatMap(d => ambil(d.photos, d.label))]);
  hasil.push(["Dokumentasi gardu", dok.filter(d => d.id !== TEMUAN.id).flatMap(d => ambil(d.photos, d.label, d.nilai ? `${d.nilai} Ω` : ""))]);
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

/** Nilai pentanahan yang diisi: [["Grounding trafo", "2,5 Ω"], ...] */
const pentanahan = rec => (rec.dokumentasi || []).filter(d => d.nilai).map(d => [d.label, `${d.nilai} Ω`]);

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
      ${d("Gangguan", waktuGangguan(rec))}${d("Tanggal ukur", `${tgl(rec.tanggal)}, ${strip(rec.jamPengukuran)}`)}${timPetugas(rec).map(([n, v]) => d(n, esc(v))).join("")}
      ${d("Trafo", `${phasaKva(rec)} ${esc(rec.merk)}`)}${d("Tanggal pasang", tgl(rec.tanggalPasang))}
      ${d("Nomor serial", strip(rec.nomorSerial))}${d("Tahun", strip(rec.tahunPembuatan))}${d("Tegangan uji", `${strip(rec.teganganUjiVolt)} V`)}${d("ID laporan", esc(rec.id))}
      ${KONDISI.filter(k => teksKondisi(rec, k)).map(k => d(k.nama, esc(teksKondisi(rec, k)))).join("")}
      ${pentanahan(rec).map(([n, v]) => d(n, esc(v))).join("")}
    </dl>
    ${rec.temuanFisik ? `<p style="margin-top:12px"><strong>Temuan fisik trafo:</strong> ${esc(rec.temuanFisik)}</p>` : ""}
    ${rec.catatan ? `<p style="margin-top:12px"><strong>Catatan:</strong> ${esc(rec.catatan)}</p>` : ""}
    ${rec.alasanTidakLengkap ? `<p style="margin-top:6px"><strong>Titik tidak diukur:</strong> ${esc(rec.alasanTidakLengkap)}</p>` : ""}
    <div class="baris" style="margin-top:16px">
      <button type="button" data-aksi="cetakLaporan">Cetak laporan gangguan (PDF)</button>
      ${[GANTI, RELOKASI].includes(tl.jenis) ? `<button type="button" data-aksi="cetakSurat">Cetak surat permohonan (PDF)</button>` : ""}
      <button type="button" data-aksi="waDetail">Bagikan ke WhatsApp</button>
    </div>
  </section>

  <section class="lembar"><h2>Hasil megger</h2>
    ${kat.size ? [...kat].map(([k, ms]) => `<h3 style="margin-top:14px">${esc(k)}</h3><div class="nilai">${ms.map(m => `<div>${jepit(m.label)}<span class="kanan"><strong class="${nilaiUkur(m) === "buruk" ? "rendah" : ""}">${m.value ? esc(nilaiTeks(m)) : "Tidak diukur"}</strong>${ketUkur(m) ? `<span class="kecil">${ketUkur(m)}</span>` : ""}${m.dariFoto ? `<span class="kecil redup">dibaca dari foto</span>` : ""}</span></div>`).join("")}</div>`).join("") : `<p class="redup">Rincian titik ukur tidak tersimpan pada laporan lama ini.</p>`}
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
  const b = [...barisTindak(rec), ...barisBeban(rec)];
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

const ISIAN_KOREKSI = ["kodeGardu", "lokasiDesa", "penyulang", "tanggalGangguan", "jamGangguan", "tanggal", "jamPengukuran", "petugas", "petugasPengecekan", "petugasLain", "phasa", "kapasitasKva", "merk",
  "nomorSerial", "tahunPembuatan", "tanggalPasang", "teganganUjiVolt", "hasilDeteksi", ...KUNCI_KONDISI, "temuanFisik", "catatan", "alasanTidakLengkap"];

/** Isian petugas yang bisa diperbaiki TL sebelum laporan diteruskan. */
function htmlKoreksi(rec) {
  const i = (k, label, o) => isian("k_" + k, label, rec[k], o);
  const teks = (k, label) => `<div class="kolom penuh"><label for="f_k_${k}">${label}</label><textarea id="f_k_${k}" name="k_${k}">${esc(rec[k])}</textarea></div>`;
  return `<section class="lembar"><details id="koreksi"><summary><h2>Perbaiki isian petugas</h2></summary>
    <p class="kecil redup" style="margin-top:8px">Buka bila ada isian yang salah. Setiap perubahan tercatat di riwayat, termasuk nilai sebelumnya.</p>
    <div class="kisi" style="margin-top:14px">
      ${i("kodeGardu", "Kode gardu")}${i("lokasiDesa", "Lokasi (desa)")}${pilihan("k_penyulang", "Penyulang", rec.penyulang, master.penyulang)}
      ${i("tanggalGangguan", "Tanggal gangguan", { tipe: "date" })}${i("jamGangguan", "Jam gangguan", { tipe: "time" })}
      ${i("tanggal", "Tanggal pengukuran", { tipe: "date" })}${i("jamPengukuran", "Jam pengukuran", { tipe: "time" })}
      ${i("petugas", "Petugas pengukuran", { lain: daftarNama })}${i("petugasPengecekan", "Petugas pengecekan trafo", { lain: daftarNama })}${i("petugasLain", "Petugas pekerjaan lain")}
      ${pilihan("k_phasa", "Phasa", rec.phasa, PHASA)}${i("kapasitasKva", "Kapasitas (kVA)", { lain: 'inputmode="decimal"' })}${i("merk", "Merk")}${i("nomorSerial", "Nomor serial")}
      ${i("tahunPembuatan", "Tahun pembuatan", { lain: 'inputmode="numeric" maxlength="4"' })}${i("tanggalPasang", "Tanggal pasang", { tipe: "date" })}
      ${i("teganganUjiVolt", "Tegangan uji (V)", { lain: 'inputmode="numeric"' })}${pilihan("k_hasilDeteksi", "Hasil deteksi", rec.hasilDeteksi, ["Trafo kontak", "Tidak kontak"])}
    </div>
    ${htmlKondisi(rec, "k_")}
    <h3 style="margin:18px 0 10px">Nilai grounding (Ω)</h3><div class="kisi">${DOKUMENTASI.filter(d => d.nilai).map(d =>
      isian("kg_" + d.id, d.label, (rec.dokumentasi || []).find(x => x.id === d.id)?.nilai, { lain: 'inputmode="decimal"' })).join("")}</div>
    <h3 style="margin:18px 0 10px">Nilai megger</h3><div class="kisi">${(rec.meggerResults || []).map(m => `<div class="kolom"><span class="nama">${esc(m.category)}, ${esc(m.label)}</span>
      <div class="ukur" data-km="${esc(m.id)}"><input aria-label="Nilai ${esc(m.category)} ${esc(m.label)}" value="${esc(m.value)}"><select aria-label="Satuan ${esc(m.label)}">${[...new Set(["GΩ", "MΩ", m.unit || "GΩ"])].map(u => `<option ${u === (m.unit || "GΩ") ? "selected" : ""}>${esc(u)}</option>`).join("")}</select></div></div>`).join("")}</div>
    <div class="kisi" style="margin-top:18px">${teks("temuanFisik", "Temuan kondisi fisik")}${teks("catatan", "Catatan")}${teks("alasanTidakLengkap", "Alasan titik tidak diukur")}</div>
  </details></section>`;
}

/** Hanya isian yang berubah yang dikirim. */
function bacaKoreksi(rec) {
  const isi = {};
  ISIAN_KOREKSI.forEach(k => {
    const v = $(`#f_k_${k}`).value.trim();
    if (v !== String(rec[k] ?? "").trim()) isi[k] = v;
  });
  if (isi.kodeGardu !== undefined) {
    const g = kodeGardu(isi.kodeGardu);
    if (!g.sah) throw new Error("Kode gardu harus 2 huruf dan paling banyak 3 angka, contoh GS 012.");
    isi.kodeGardu = g.kode;
  }
  const grounding = DOKUMENTASI.filter(d => d.nilai).map(d => ({ id: d.id, label: d.label, nilai: $(`#f_kg_${d.id}`).value.trim() }))
    .filter(g => g.nilai !== String((rec.dokumentasi || []).find(x => x.id === g.id)?.nilai ?? ""));
  const megger = (rec.meggerResults || []).map(m => {
    const el = $(`[data-km="${CSS.escape(m.id)}"]`);
    return { id: m.id, nama: `${m.category}, ${m.label}`, value: $("input", el).value.trim(), unit: $("select", el).value, ubah: $("input", el).value.trim() !== String(m.value ?? "") || $("select", el).value !== (m.unit || "GΩ") };
  }).filter(m => m.ubah);
  const salah = megger.find(m => m.value && keGohm(m.value, m.unit) === null);
  if (salah) throw new Error(`${salah.nama}: nilai "${salah.value}" tidak terbaca.`);
  return Object.keys(isi).length || grounding.length || megger.length ? { isi, grounding, megger: megger.map(({ id, value, unit }) => ({ id, value, unit })) } : null;
}

/** Satu jurusan PHB-TR: arus beban dan rating NT fuse. */
const KOL_JURUSAN = [["R", "Arus R (A)"], ["S", "Arus S (A)"], ["T", "Arus T (A)"], ["N", "Arus N (A)"], ["ntR", "NT fuse R (A)"], ["ntS", "NT fuse S (A)"], ["ntT", "NT fuse T (A)"]];
const htmlJurusan = (j = {}) => `<div class="jurusan"><div class="baris renggang"><input data-j="nama" aria-label="Nama jurusan" value="${esc(j.nama)}" placeholder="Nama jurusan, contoh A"><button type="button" class="polos" data-aksi="hapusJurusan">Hapus</button></div>
  <div class="empat">${KOL_JURUSAN.map(([k, n]) => `<label class="kecil">${n}<input data-j="${k}" inputmode="decimal" value="${esc(j[k])}"></label>`).join("")}</div></div>`;
const bacaJurusan = () => $$("#jurusan .jurusan").map(el => Object.fromEntries($$("[data-j]", el).map(i => [i.dataset.j, i.value.trim()])))
  .filter(j => KOL_JURUSAN.some(([k]) => j[k])).map((j, i) => ({ ...j, nama: j.nama || String(i + 1) }));

// ---- beban dari web Data Gardu

const namaInspeksi = u => `${u.waktu}, ${u.tanggal ? tgl(u.tanggal) : u.teksTanggal || "tanpa tanggal"}`;

async function ambilBeban(b) {
  const sasaran = buka;
  const kode = kodeGardu($("#f_k_kodeGardu").value).kode;
  b.disabled = true;
  b.textContent = "Mengambil...";
  try {
    const d = await api("getBeban", { pin: sesi.pin, kode });
    if (buka !== sasaran) return;
    if (!d.ukur.length) throw new Error(`Data Gardu belum memiliki hasil ukur beban untuk ${kode}.`);
    sasaran.inspeksi = d;
    // Pilih yang terbaru, tetapi jangan yang diukur setelah gangguan.
    const batas = $("#f_k_tanggalGangguan").value || $("#f_k_tanggal").value;
    const sah = d.ukur.filter(u => u.tanggal && (!batas || u.tanggal <= batas)).sort((x, y) => y.tanggal.localeCompare(x.tanggal));
    if (sah.length) pasangBeban(d.ukur.indexOf(sah[0])); else infoBeban(-1);
  } catch (e) {
    if (buka === sasaran) $("#infoBeban").innerHTML = `<div class="kabar awas">${esc(e.message)}</div>`;
  } finally {
    b.disabled = false;
    b.textContent = "Ambil dari Data Gardu";
  }
}

function pasangBeban(i) {
  const u = buka.inspeksi.ukur[i];
  const lama = bacaJurusan(); // rating NT fuse yang sudah diketik dipertahankan
  const isi = (k, v) => { $(`#f_b_${k}`).value = v; };
  $("#jurusan").innerHTML = (u.jurusan.length ? u.jurusan : [{}]).map(j => {
    const { ntR, ntS, ntT } = lama.find(x => x.nama.toLowerCase() === String(j.nama).toLowerCase()) || {};
    return htmlJurusan({ ntR, ntS, ntT, ...j });
  }).join("");
  // Total di Data Gardu adalah jumlah jurusan, jadi hanya dipakai bila rinciannya tidak ada.
  ["R", "S", "T", "N"].forEach(f => isi("arus" + f, u.jurusan.length ? "" : u.total[f]));
  isi("tanggalUkur", u.tanggal);
  isi("keteranganWaktu", u.tanggal ? u.waktu : `${u.waktu} ${u.teksTanggal}`.trim());
  if (u.tegangan) isi("teganganRef", u.tegangan);
  buka.kotor = true;
  infoBeban(i);
  segarkanDetail();
}

function infoBeban(dipakai) {
  const { ukur, kapasitasKva } = buka.inspeksi;
  const kva = $("#f_k_kapasitasKva").value;
  const beda = kapasitasKva && kva && angka(kapasitasKva) !== angka(kva);
  $("#infoBeban").innerHTML = `<div class="kabar ${dipakai < 0 ? "awas" : ""}">${dipakai < 0 ? "Tidak ada inspeksi yang jelas tanggalnya sebelum gangguan. Pilih sendiri bila sesuai." : `Diisi dari inspeksi ${esc(namaInspeksi(ukur[dipakai]))}.`}
    <div class="baris" style="margin-top:8px">${ukur.map((u, i) => (i === dipakai ? "" : `<button type="button" data-aksi="pakaiBeban" data-i="${i}">Pakai ${esc(namaInspeksi(u))}</button>`)).join("")}</div></div>
    ${beda ? `<div class="kabar awas">Kapasitas berbeda: laporan ini ${esc(kva)} kVA, Data Gardu ${esc(kapasitasKva)} kVA. Cocokkan dengan foto nameplate.</div>` : ""}`;
}

function htmlTlForm(rec) {
  const tl = rec.tindakLanjut;
  const b = tl.bebanSebelumnya || {};
  const ttd = rec.ttd || {};
  const angka = { lain: 'inputmode="decimal"' };
  return `<form id="formTl" novalidate autocomplete="off"><datalist id="daftarPetugas"></datalist>${htmlKoreksi(rec)}<section class="lembar"><h2>Tindak lanjut</h2>
    <div class="kolom"><label for="f_jenis">Jenis penanganan</label><select id="f_jenis" name="jenis"><option value="">Pilih penanganan</option>
      ${[[GANTI, "Minta trafo pengganti"], [PERBAIKAN, "Perbaikan (pengetatan baut, penambahan minyak)"], [RELOKASI, "Relokasi trafo dari gardu lain"]].map(([v, t]) => `<option value="${esc(v)}" ${v === tl.jenis ? "selected" : ""}>${t}</option>`).join("")}</select></div>

    <div data-jenis="${GANTI}"><h3 style="margin:18px 0 10px">Trafo yang diminta</h3><div class="kisi">
      ${isian("baruKapasitas", "Kapasitas diminta (kVA)", tl.baruKapasitas || rec.kapasitasKva, angka)}
      <div class="kolom penuh"><label for="f_baruCatatan">Alasan penggantian</label><textarea id="f_baruCatatan" name="baruCatatan">${esc(tl.baruCatatan)}</textarea></div></div></div>
    <div data-jenis="${GANTI}" data-pasang><h3 style="margin:18px 0 10px">Trafo yang terpasang</h3><div class="kisi">
      ${isian("baruMerk", "Merk", tl.baruMerk)}${isian("baruSerial", "Nomor serial", tl.baruSerial)}${isian("baruTahun", "Tahun pembuatan", tl.baruTahun, { lain: 'inputmode="numeric" maxlength="4"' })}${isian("baruTanggalPasang", "Tanggal pasang", tl.baruTanggalPasang, { tipe: "date" })}</div></div>
    <div data-jenis="${PERBAIKAN}"><h3 style="margin:18px 0 10px">Perbaikan</h3><div class="kisi">
      ${isian("pengetatanBaut", "Pengetatan baut", tl.pengetatanBaut)}${isian("tambahMinyakLiter", "Penambahan minyak (liter)", tl.tambahMinyakLiter, angka)}${isian("catatanPerbaikan", "Hasil perbaikan", tl.catatanPerbaikan)}</div></div>
    <div data-jenis="${RELOKASI}"><h3 style="margin:18px 0 10px">Trafo relokasi</h3><div class="kisi">
      ${isian("asalGarduRelokasi", "Diambil dari gardu", tl.asalGarduRelokasi)}${isian("spekTrafoRelokasi", "Merk, nomor seri, kapasitas", tl.spekTrafoRelokasi)}${isian("alasanManajemen", "Alasan relokasi", tl.alasanManajemen)}</div></div>

    <div data-jenis="${GANTI}|${RELOKASI}"><h3 style="margin:18px 0 10px">Surat permohonan</h3><div class="kisi">
      ${isian("baruNoSurat", "Nomor surat", tl.baruNoSurat)}${isian("tanggalSurat", "Tanggal surat", tl.tanggalSurat, { tipe: "date", bantu: "Bila kosong, diisi tanggal saat diajukan" })}</div></div>

    <h3 style="margin:22px 0 4px">Beban sebelum kontak</h3>
    <p class="kecil redup">Dari hasil inspeksi terakhir sebelum gangguan. Rating NT fuse tetap diisi manual.</p>
    <div class="baris" style="margin-top:10px"><button type="button" data-aksi="ambilBeban">Ambil dari Data Gardu</button></div><div id="infoBeban" aria-live="polite"></div>
    <div class="kisi" style="margin-top:10px">${isian("b_tanggalUkur", "Tanggal ukur beban", b.tanggalUkur, { tipe: "date" })}${isian("b_keteranganWaktu", "Keterangan waktu", b.keteranganWaktu, { lain: 'placeholder="Contoh: 19.30, beban puncak"' })}</div>
    <h3 style="margin:16px 0 4px">Per jurusan</h3><div id="jurusan">${(b.jurusan?.length ? b.jurusan : [{}]).map(htmlJurusan).join("")}</div>
    <button type="button" data-aksi="tambahJurusan" style="margin-top:10px">Tambah jurusan</button>
    <h3 style="margin:18px 0 4px">Incoming</h3><p class="kecil redup">Boleh kosong. Persentase lalu dihitung dari jumlah semua jurusan.</p><div class="kisi" id="beban" style="margin-top:10px">
      ${isian("b_arusR", "Arus R (A)", b.arusR, angka)}${isian("b_arusS", "Arus S (A)", b.arusS, angka)}${isian("b_arusT", "Arus T (A)", b.arusT, angka)}${isian("b_arusN", "Arus N (A)", b.arusN, angka)}
      ${isian("b_teganganRef", "Tegangan antar fasa (V)", b.teganganRef || "400", angka)}${isian("b_kapasitasRef", "Kapasitas acuan (kVA)", b.kapasitasRef || rec.kapasitasKva, angka)}
      </div><div id="hasilBeban"></div>

    <h3 style="margin:22px 0 10px">Foto setelah dipasang atau diperbaiki</h3>
    <div class="baris"><button type="button" data-aksi="fotoPasang" data-sumber="kamera">Ambil foto</button><button type="button" data-aksi="fotoPasang" data-sumber="galeri">Pilih dari galeri</button></div>
    <div class="jejer" id="fotoPasang" style="margin-top:10px"></div>

    <h3 style="margin:22px 0 0">Kronologis</h3><div id="krono">${(rec.kronologis || []).map(htmlKrono).join("")}</div>
    <button type="button" data-aksi="tambahKrono" style="margin-top:10px">Tambah kejadian</button>

    <h3 style="margin:22px 0 10px">Penandatangan</h3><div class="kisi">
      ${isian("t_pelaksana", "Petugas", ttd.pelaksana || rec.petugas)}${isian("t_pemeriksa", "Team Leader Teknik", ttd.pemeriksa || localStorage.getItem("megger_tl") || "", { bantu: "Menandatangani laporan dan surat" })}${isian("t_mengetahui", "Manager ULP", ttd.mengetahui || "", { bantu: "Boleh kosong. Hanya tampil di laporan bila diisi" })}</div>

    <div class="kolom" style="margin-top:22px"><label for="keterangan">Keterangan untuk riwayat</label><input id="keterangan" name="keterangan" placeholder="Contoh: disetujui Asman Jaringan lewat telepon"></div>
    <div id="galatTl" role="alert"></div>
    <div class="baris" style="margin-top:16px">${TOMBOL[tl.status].map(([a, t, k = ""]) => `<button type="button" class="${k}" data-aksi="tl" data-nilai="${a}">${t}</button>`).join("")}
      <button type="button" data-aksi="tl" data-nilai="simpan">Simpan saja</button></div>
  </section></form>`;
}

const angka = v => parseFloat(String(v ?? "").replace(",", "."));

/** Arus R, S, T yang dipakai menghitung: incoming bila lengkap, selain itu jumlah semua jurusan. */
function arusHitung(b, phasa) {
  const tiga = o => FASA.map(f => angka(o(f)));
  // Pada trafo 3 phasa, satu phasa yang kosong membuat hasilnya keliru.
  const sah = a => (phasa === "1" ? a.some(x => !isNaN(x)) : a.every(x => !isNaN(x)));
  const inc = tiga(f => b["arus" + f]);
  if (sah(inc)) return { arus: inc.map(x => x || 0), dasar: "incoming" };
  const j = (b.jurusan || []).filter(x => [...FASA, "N"].some(f => x[f])).map(x => tiga(f => x[f]));
  if (!j.length || !j.every(sah)) return null;
  return { arus: FASA.map((_, i) => j.reduce((n, a) => n + (a[i] || 0), 0)), dasar: "jumlah jurusan" };
}

function hitungBeban(b, phasa) {
  const h = arusHitung(b, phasa);
  const v = angka(b.teganganRef);
  const c = angka(b.kapasitasRef);
  if (!h || isNaN(v)) return null;
  const kva = (v * h.arus.reduce((x, y) => x + y, 0)) / Math.sqrt(3) / 1000;
  const persen = c > 0 ? (kva / c) * 100 : NaN;
  return { dasar: h.dasar, kva: kva.toFixed(1), persen: isNaN(persen) ? "" : persen.toFixed(1), statusPembebanan: isNaN(persen) ? "" : persen < 30 ? "Underload" : persen <= 80 ? "Normal" : "Overload" };
}

function bacaTl() {
  const v = n => $(`#f_${n}`)?.value.trim() ?? "";
  const beban = Object.fromEntries(["arusR", "arusS", "arusT", "arusN", "teganganRef", "kapasitasRef", "keteranganWaktu", "tanggalUkur"].map(k => [k, v("b_" + k)]));
  beban.jurusan = bacaJurusan();
  Object.assign(beban, hitungBeban(beban, v("k_phasa")) || { kva: "", persen: "", statusPembebanan: "", dasar: "" });
  const tl = { bebanSebelumnya: beban, baruKodeGardu: buka.rec.kodeGardu };
  ["jenis", "baruKapasitas", "baruNoSurat", "baruCatatan", "baruMerk", "baruSerial", "baruTahun", "pengetatanBaut", "tambahMinyakLiter", "catatanPerbaikan", "asalGarduRelokasi", "spekTrafoRelokasi", "alasanManajemen", "baruTanggalPasang", "tanggalSurat"].forEach(k => { tl[k] = v(k); });
  return { tl, ttd: { pelaksana: v("t_pelaksana"), pemeriksa: v("t_pemeriksa"), mengetahui: v("t_mengetahui") } };
}

function segarkanDetail() {
  if (!$("#formTl")) return;
  const { tl } = bacaTl();
  const st = buka.rec.tindakLanjut.status;
  $$("[data-jenis]").forEach(el => {
    el.hidden = !el.dataset.jenis.split("|").includes(tl.jenis) || (el.hasAttribute("data-pasang") && ![ST.DISETUJUI, ST.PROSES, ST.SELESAI].includes(st));
  });
  // Trafo pengganti harus lewat pengajuan.
  const langsung = $('[data-aksi="tl"][data-nilai="kerjakan"]');
  if (langsung && st !== ST.DISETUJUI) langsung.hidden = tl.jenis === GANTI;
  const b = tl.bebanSebelumnya;
  $("#hasilBeban").innerHTML = !b.kva ? `<p class="kecil redup" style="margin-top:8px">Isi arus R, S, dan T di setiap jurusan, atau di incoming, untuk menghitung persen beban.</p>`
    : `<div class="kabar ${{ Overload: "gawat", Underload: "awas", Normal: "baik" }[b.statusPembebanan] || ""}">Beban ${koma(b.kva)} kVA${b.persen ? `, ${koma(b.persen)}% dari kapasitas (${b.statusPembebanan})` : ""}. Dihitung dari ${b.dasar}.</div>`;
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
  let koreksi;
  try { koreksi = bacaKoreksi(buka.rec); } catch (e) { return salah(e.message); }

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
      tindakLanjut: { ...tl, fotoSetelahPasang: sasaran.foto.map(f => ({ fileId: f.fileId })) }, ttd, kronologis, koreksi
    }, 90000);
    if (ttd.pemeriksa) localStorage.setItem("megger_tl", ttd.pemeriksa);

    const r = (daftar || []).find(x => x.id === j.rec.id);
    if (r) {
      Object.keys(r).forEach(k => { if (typeof j.rec[k] === "string") r[k] = j.rec[k]; });
      Object.assign(r, { status: j.rec.tindakLanjut.status, jenis: j.rec.tindakLanjut.jenis });
    }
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

const phasaKva = rec => `${rec.phasa ? `${esc(rec.phasa)} phasa, ` : ""}${strip(rec.kapasitasKva)} kVA`;
const waktuGangguan = rec => (rec.tanggalGangguan ? `${tgl(rec.tanggalGangguan)}${rec.jamGangguan ? `, ${esc(rec.jamGangguan)}` : ""}` : "-");
const timPetugas = rec => [["Petugas pengukuran", rec.petugas], ["Petugas pengecekan", rec.petugasPengecekan], ["Pekerjaan lain", rec.petugasLain]].filter(x => x[1]);
const teksKondisi = (rec, k) => FASA.filter(f => rec[k.awal + f]).map(f => `${f}: ${rec[k.awal + f]}${k.pilihan ? "" : " A"}`).join(", ");

const adaIncoming = b => ["arusR", "arusS", "arusT", "arusN"].some(k => String(b?.[k] ?? "").trim());
const adaBeban = b => adaIncoming(b) || !!b?.jurusan?.length;
const waktuBeban = b => [b.tanggalUkur && tgl(b.tanggalUkur), b.keteranganWaktu].filter(Boolean).join(", ");
const arusJurusan = j => [...FASA, "N"].filter(f => j[f]).map(f => `${f} ${j[f]} A`).join(", ");
const ntJurusan = j => FASA.filter(f => j["nt" + f]).map(f => `${f} ${j["nt" + f]} A`).join(", ");
const koma = v => String(v ?? "").replace(".", ",");
const hasilBeban = b => (b.kva ? `${koma(b.kva)} kVA${b.persen ? ` (${koma(b.persen)}%, ${b.statusPembebanan})` : ""}` : "");
const arusBeban = b => ["R", "S", "T", "N"].filter(f => String(b[`arus${f}`] ?? "").trim()).map(f => `${f} ${b[`arus${f}`]} A`).join(", ");

function barisBeban(rec) {
  const b = rec.tindakLanjut?.bebanSebelumnya || {};
  if (!adaBeban(b)) return [];
  return [["Waktu ukur beban", waktuBeban(b)], ...(b.jurusan || []).flatMap(j => [[`Beban jurusan ${j.nama}`, arusJurusan(j)], [`NT fuse jurusan ${j.nama}`, ntJurusan(j)]]),
    ["Beban incoming", arusBeban(b)], ["Beban terhitung", hasilBeban(b)]].filter(x => x[1]);
}

/** Tabel beban untuk laporan cetak: nilai ukur lebih dulu, lalu hasil hitungnya. */
function tabelBeban(rec) {
  const b = rec.tindakLanjut?.bebanSebelumnya || {};
  if (!adaBeban(b)) return "";
  const baris = (n, o, nt) => `<tr><td>${esc(n)}</td>${["R", "S", "T", "N"].map(f => `<td>${strip(o(f))}</td>`).join("")}${FASA.map(f => `<td>${nt ? strip(nt(f)) : "-"}</td>`).join("")}</tr>`;
  return `<div class="utuh"><h3>Beban sebelum kontak</h3>
    <table><thead><tr><th rowspan="2">Jurusan</th><th colspan="4">Arus (A)</th><th colspan="3">Rating NT fuse (A)</th></tr><tr>${["R", "S", "T", "N", "R", "S", "T"].map(f => `<th>${f}</th>`).join("")}</tr></thead>
      <tbody>${(b.jurusan || []).map(j => baris(j.nama, f => j[f], f => j["nt" + f])).join("")}${adaIncoming(b) ? baris("Incoming", f => b["arus" + f]) : ""}</tbody></table>
    <table><tr><th style="width:32%">Waktu pengukuran</th><td>${strip(waktuBeban(b))}</td></tr>
      <tr><th>Beban terhitung</th><td>${b.kva ? `${esc(koma(b.kva))} kVA${b.persen ? `, ${esc(koma(b.persen))}% dari ${esc(b.kapasitasRef)} kVA (${esc(b.statusPembebanan)})` : ""}${b.dasar ? `, dihitung dari ${esc(b.dasar)} pada ${esc(b.teganganRef)} V` : ""}` : "-"}</td></tr></table></div>`;
}

function barisTindak(rec) {
  const tl = rec.tindakLanjut || {};
  const h = [];
  if (tl.jenis) h.push(["Jenis penanganan", tl.jenis]);
  if (tl.jenis === GANTI) h.push(["Kapasitas diminta", tl.baruKapasitas ? `${tl.baruKapasitas} kVA` : ""], ["Alasan penggantian", tl.baruCatatan], ["Trafo terpasang", [tl.baruMerk, tl.baruSerial, tl.baruTahun].filter(Boolean).join(", ")], ["Tanggal pasang", tl.baruTanggalPasang && tgl(tl.baruTanggalPasang)]);
  if (tl.jenis === PERBAIKAN) h.push(["Pengetatan baut", tl.pengetatanBaut], ["Penambahan minyak", tl.tambahMinyakLiter ? `${tl.tambahMinyakLiter} liter` : ""], ["Hasil perbaikan", tl.catatanPerbaikan]);
  if (tl.jenis === RELOKASI) h.push(["Diambil dari gardu", tl.asalGarduRelokasi], ["Trafo relokasi", tl.spekTrafoRelokasi], ["Alasan relokasi", tl.alasanManajemen]);
  if ([GANTI, RELOKASI].includes(tl.jenis)) h.push(["Nomor surat", tl.baruNoSurat]);
  return h.filter(x => x[1]);
}

const KOP = `<div class="kop"><img src="logo-header.png" alt=""><div>PT PLN (Persero) UID Sumatera Utara<br>UP3 Nias<b>ULP Gunungsitoli</b></div></div>`;
const tandaTangan = (jabatan, nama) => `<div>${jabatan}<div class="ruang"></div><strong>${nama ? `<u>${esc(nama)}</u>` : "( ................................ )"}</strong></div>`;

/** Satu kalimat hasil megger untuk kesimpulan dan surat. Rinciannya ada di tabel. */
function ringkasMegger(rec) {
  const ukur = (rec.meggerResults || []).filter(m => m.value);
  if (!ukur.length) return "";
  const buruk = titikBuruk(rec);
  if (!buruk.length) return `Dari ${ukur.length} titik yang diukur, tidak ada nilai di bawah batas minimum isolasi.`;
  const kel = [...new Set(buruk.map(m => m.category))].join(", ");
  return `Dari ${ukur.length} titik yang diukur, ${buruk.length} titik berada di bawah batas minimum isolasi (${kel}).`;
}

function dokLaporan(rec) {
  const ttd = rec.ttd || {};
  const br = (a, b, c, d) => `<tr><th>${a}</th><td>${b}</td><th>${c}</th><td>${d}</td></tr>`;
  const lebar = (a, b) => `<tr><th>${a}</th><td colspan="3">${b}</td></tr>`;
  const kontak = rec.hasilDeteksi === "Trafo kontak";
  const kondisi = KONDISI.filter(k => teksKondisi(rec, k));
  return `${KOP}<h2>Laporan ${rec.tanggalGangguan || kontak ? "Gangguan" : "Pengukuran"} Trafo Distribusi<br>Gardu ${esc(rec.kodeGardu)}</h2>
    <div class="simpul"><strong>Kesimpulan: ${strip(rec.hasilDeteksi)}</strong><br>${esc(ringkasMegger(rec))}${rec.tindakLanjut?.jenis ? ` Penanganan: ${esc(rec.tindakLanjut.jenis)}.` : ""}</div>
    <h3>Data gardu dan trafo</h3>
    <table>${br("ID laporan", esc(rec.id), "Waktu lapor", rec.timestamp ? `${tgl(hariIni(new Date(rec.timestamp)))}, ${jamIni(new Date(rec.timestamp))}` : "-")}
      ${br("Waktu gangguan", waktuGangguan(rec), "Waktu pengukuran", `${tgl(rec.tanggal)}, ${strip(rec.jamPengukuran)}`)}
      ${br("Kode gardu", strip(rec.kodeGardu), "Lokasi", strip(rec.lokasiDesa))}${br("Penyulang", strip(rec.penyulang), "Phasa, kapasitas", phasaKva(rec))}
      ${br("Merk", strip(rec.merk), "Nomor serial", strip(rec.nomorSerial))}${br("Tahun pembuatan", strip(rec.tahunPembuatan), "Tanggal pasang", tgl(rec.tanggalPasang))}
      ${timPetugas(rec).map(([n, v]) => lebar(n, esc(v))).join("")}</table>
    ${rapiKrono(rec.kronologis).length ? `<h3>Kronologis</h3><table>${kronoPerHari(rec.kronologis).map(([t, k]) => `${t ? `<tr><th colspan="2">${tgl(t, true)}</th></tr>` : ""}${k.map(x => `<tr><td style="width:12%">${strip(x.jam)}</td><td>${esc(x.uraian)}</td></tr>`).join("")}`).join("")}</table>` : ""}
    ${kondisi.length || pentanahan(rec).length || rec.temuanFisik || rec.catatan ? `<div class="utuh"><h3>Kondisi di lapangan</h3>
      ${kondisi.length ? `<table><thead><tr><th style="width:32%">Peralatan</th>${FASA.map(f => `<th>Phasa ${f}</th>`).join("")}</tr></thead><tbody>${kondisi.map(k => `<tr><td>${k.nama}</td>${FASA.map(f => `<td>${strip(rec[k.awal + f])}</td>`).join("")}</tr>`).join("")}</tbody></table>` : ""}
      <table>${pentanahan(rec).map(([n, v]) => `<tr><th style="width:32%">${esc(n)}</th><td>${esc(v)}</td></tr>`).join("")}
        ${rec.temuanFisik ? `<tr><th style="width:32%">Temuan fisik trafo</th><td>${esc(rec.temuanFisik)}</td></tr>` : ""}${rec.catatan ? `<tr><th style="width:32%">Catatan</th><td>${esc(rec.catatan)}</td></tr>` : ""}</table></div>` : ""}
    <h3>Hasil megger (tegangan uji ${strip(rec.teganganUjiVolt)} V)</h3><table><thead><tr><th>Kategori</th><th>Titik ukur</th><th>Nilai</th><th>Keterangan</th></tr></thead><tbody>
      ${(rec.meggerResults || []).map(m => `<tr><td>${esc(m.category)}</td><td>${esc(m.label)}</td><td>${m.value ? esc(nilaiTeks(m)) : "-"}</td><td>${!m.value ? "Tidak diukur" : nilaiUkur(m) === "buruk" ? `<strong>${ketUkur(m)}</strong>` : ketUkur(m)}</td></tr>`).join("")}</tbody></table>
    ${rec.alasanTidakLengkap ? `<p>Titik tidak diukur: ${esc(rec.alasanTidakLengkap)}</p>` : ""}
    <p class="kaki">Batas minimum memakai kaidah umum 1 MΩ per kV: 20 MΩ untuk sisi primer 20 kV dan 1 MΩ untuk sekunder ke body. Primer-primer dan sekunder-sekunder tersambung lewat belitan, sehingga nilai mendekati nol di sana normal.</p>
    ${tabelBeban(rec)}
    ${barisTindak(rec).length ? `<div class="utuh"><h3>Tindak lanjut (status: ${esc(rec.tindakLanjut.status)})</h3><table>${barisTindak(rec).map(([a, b]) => `<tr><th style="width:32%">${a}</th><td>${esc(b)}</td></tr>`).join("")}</table></div>` : ""}
    <div class="ttd">${tandaTangan("Petugas", ttd.pelaksana || rec.petugas)}${tandaTangan(JABATAN_TL, ttd.pemeriksa)}${ttd.mengetahui ? tandaTangan("Manager ULP Gunungsitoli", ttd.mengetahui) : ""}</div>
    ${kelompokFoto(rec).length ? `<div class="lampiran"><h2>Lampiran foto</h2>${kelompokFoto(rec).map(([n, f]) => `<h3>${esc(n)}</h3><div class="foto">${f.map(x => `<figure><img src="${srcDrive(x.id)}" data-drive="${esc(x.id)}" referrerpolicy="no-referrer" alt=""><figcaption>${esc(x.nama)}${x.ket ? `: ${esc(x.ket)}` : ""}</figcaption></figure>`).join("")}</div>`).join("")}</div>` : ""}`;
}

/** Surat satu halaman dari Team Leader ke Asman Jarkon. Laporan dicetak terpisah sebagai lampirannya. */
function dokSurat(rec) {
  const tl = rec.tindakLanjut;
  const ganti = tl.jenis === GANTI;
  const perihal = ganti ? "Permohonan trafo pengganti" : "Permohonan relokasi trafo";
  const b = tl.bebanSebelumnya || {};
  const titik = "................................";
  const lepas = (a, v) => (v ? `<tr><td style="width:32%">${a}</td><td>: ${v}</td></tr>` : "");
  const alasan = ganti ? tl.baruCatatan : tl.alasanManajemen;
  return `${KOP}
    <table class="lepas"><tr><td style="width:14%">Nomor</td><td>: ${tl.baruNoSurat ? esc(tl.baruNoSurat) : titik}</td><td style="text-align:right">Gunungsitoli, ${tl.tanggalSurat ? tgl(tl.tanggalSurat, true) : titik}</td></tr>
      <tr><td>Lampiran</td><td colspan="2">: Laporan Gangguan Trafo Distribusi ${esc(rec.id)}</td></tr><tr><td>Perihal</td><td colspan="2">: <strong>${perihal} gardu ${esc(rec.kodeGardu)}</strong></td></tr></table>
    <p style="margin:16px 0">Kepada Yth.<br><strong>Asman Jarkon UP3 Nias</strong><br>di tempat</p>
    <p>Dengan hormat,</p>
    <p>${rec.tanggalGangguan ? `Sehubungan dengan gangguan trafo distribusi pada gardu ${esc(rec.kodeGardu)} tanggal ${tgl(rec.tanggalGangguan, true)}, telah dilakukan` : "Telah dilakukan"} pengukuran tahanan isolasi pada ${tgl(rec.tanggal, true)} dengan hasil <strong>${esc(String(rec.hasilDeteksi).toLowerCase())}</strong>. ${esc(ringkasMegger(rec))}</p>
    <p>Data trafo tersebut:</p>
    <table class="lepas">${lepas("Lokasi", strip(rec.lokasiDesa))}${lepas("Penyulang", strip(rec.penyulang))}${lepas("Phasa, kapasitas", phasaKva(rec))}${lepas("Merk, nomor serial, tahun", `${strip(rec.merk)}, ${strip(rec.nomorSerial)}, ${strip(rec.tahunPembuatan)}`)}
      ${lepas("Beban sebelum gangguan", esc([hasilBeban(b), waktuBeban(b) && b.kva && `diukur ${waktuBeban(b)}`].filter(Boolean).join(", ")))}${lepas("Temuan fisik", esc(rec.temuanFisik))}</table>
    ${ganti ? `<p>Untuk memulihkan pasokan listrik pelanggan di gardu tersebut, kami mohon dapat diberikan <strong>1 (satu) unit trafo distribusi ${esc(tl.baruKapasitas || rec.kapasitasKva)} kVA</strong> sebagai pengganti.</p>`
      : `<p>Untuk memulihkan pasokan listrik pelanggan di gardu tersebut, kami mohon persetujuan relokasi trafo dari gardu ${esc(tl.asalGarduRelokasi || titik)}${tl.spekTrafoRelokasi ? ` (${esc(tl.spekTrafoRelokasi)})` : ""} ke gardu ${esc(rec.kodeGardu)}.</p>`}
    ${alasan ? `<p>Pertimbangan: ${esc(alasan)}</p>` : ""}
    <p>Rincian hasil pengukuran, kronologis, dan foto ada pada laporan terlampir. Atas perhatian dan persetujuannya kami ucapkan terima kasih.</p>
    <div class="ttd satu">${tandaTangan("Team Leader Teknik Layanan Pelanggan<br>ULP Gunungsitoli", rec.ttd?.pemeriksa)}</div>`;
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

/** Teks untuk grup, mengikuti susunan laporan yang biasa dipakai ULP. */
function teksWa(rec) {
  const tl = rec.tindakLanjut || {};
  const b = tl.bebanSebelumnya || {};
  const isi = v => String(v ?? "").trim() || "-";
  const lapor = rec.timestamp ? new Date(rec.timestamp) : null;
  const h = ["Kepada Yth. Asman Jarkon UP3 Nias, dengan ini disampaikan gangguan trafo distribusi ULP Gunungsitoli.", "",
    "*LAPORAN DATA TRAFO BERMASALAH*",
    `Pelapor: ${isi(rec.ttd?.pemeriksa)}`, "Jabatan: TL Teknik", ...(lapor ? [`Waktu lapor: ${tgl(hariIni(lapor))}, ${jamIni(lapor)} WIB`] : []),
    `Kode gardu: *${isi(rec.kodeGardu)}*`, `Lokasi: ${isi(rec.lokasiDesa)}`, `Penyulang: ${isi(rec.penyulang)}`,
    `Phasa/kVA: ${isi(rec.phasa)}/${isi(rec.kapasitasKva)} kVA`, `Merk: ${isi(rec.merk)}`, `No. seri: ${isi(rec.nomorSerial)}`,
    `Tgl pasang: ${tgl(rec.tanggalPasang)}`, `Waktu gangguan: ${rec.tanggalGangguan ? `${tgl(rec.tanggalGangguan)}, ${isi(rec.jamGangguan)} WIB` : "-"}`,
    `Kesimpulan: *${isi(rec.hasilDeteksi)}*`, "",
    `*HASIL MEGGER* (${isi(rec.teganganUjiVolt)} V, ${tgl(rec.tanggal)} ${rec.jamPengukuran || ""})`];
  let kat;
  (rec.meggerResults || []).forEach(m => {
    if (m.category !== kat) h.push(`_${kat = m.category}_`);
    h.push(`${m.label}: ${m.value ? nilaiTeks(m) : "tidak diukur"}${ketUkur(m) ? ` (${ketUkur(m).toLowerCase().replace(/mω/g, "MΩ").replace(/gω/g, "GΩ")})` : ""}`);
  });
  if (rec.alasanTidakLengkap) h.push(`Titik tidak diukur: ${rec.alasanTidakLengkap}`);
  if (adaBeban(b)) h.push("", `*BEBAN SEBELUM KONTAK*${waktuBeban(b) ? ` (${waktuBeban(b)})` : ""}`,
    ...(b.jurusan || []).flatMap(j => [arusJurusan(j) && `Jurusan ${j.nama}: ${arusJurusan(j)}`, ntJurusan(j) && `NT fuse ${j.nama}: ${ntJurusan(j)}`]).filter(Boolean),
    ...(adaIncoming(b) ? [`Incoming: ${arusBeban(b)}`] : []), ...(b.kva ? [`Beban: ${hasilBeban(b)}`] : []));
  const lapangan = [...KONDISI.map(k => [k.nama, teksKondisi(rec, k)]), ...pentanahan(rec), ["Temuan fisik trafo", rec.temuanFisik], ["Catatan", rec.catatan]].filter(x => x[1]);
  if (lapangan.length) h.push("", "*KONDISI SAAT GANGGUAN*", ...lapangan.map(([n, v]) => `${n}: ${v}`));
  if (rapiKrono(rec.kronologis).length) h.push("", "*KRONOLOGIS*",
    ...kronoPerHari(rec.kronologis).flatMap(([t, k]) => [...(t ? [`_${tgl(t)}_`] : []), ...k.map(x => `- ${x.jam ? x.jam + " " : ""}${x.uraian}`)]));
  if (timPetugas(rec).length) h.push("", "*PETUGAS*", ...timPetugas(rec).map(([n, v]) => `${n}: ${v}`));
  if (tl.jenis) h.push("", "*TINDAK LANJUT*", `Status: ${tl.status}`, ...barisTindak(rec).map(([n, v]) => `${n}: ${v}`));
  return h.join("\n");
}

/** Pesan pendek dari petugas ke TL. Isi lengkapnya diperiksa TL di aplikasi. */
const teksKabar = rec => [`Laporan trafo gardu *${rec.kodeGardu}* (${rec.lokasiDesa || "-"}) sudah dikirim ke aplikasi.`, `Hasil: *${rec.hasilDeteksi}*`, `Petugas: ${rec.petugas}`, "",
  "Mohon diperiksa sebelum diteruskan:", tautanLaporan(rec.id)].join("\n");

async function kirimWa(teks) {
  const isi = encodeURIComponent(teks);
  // Tautan wa.me terpotong bila terlalu panjang; menu berbagi HP tidak punya batas itu.
  if (isi.length > 6000 && navigator.share) {
    try { return await navigator.share({ text: teks }); } catch (e) { if (e.name === "AbortError") return; }
  }
  window.open(`https://wa.me/?text=${isi}`, "_blank", "noopener");
}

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
  const pids = [];
  for (const blob of blobs) {
    const pid = buatId();
    try {
      await db.simpan("foto", { pid, blob });
    } catch (e) {
      pesan("Foto gagal disimpan. Kosongkan memori HP lalu ulangi.", true);
      break;
    }
    simpanKe().push(pid);
    pids.push(pid);
  }
  await db.simpan("laporan", l);
  return pids;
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
  waLokal: b => kirimWa(teksKabar(cariLokal(b).rekaman)),
  semuaNormal(b) {
    $$("select", b.closest("[data-kondisi]")).forEach(s => {
      s.value = "Normal";
      s.dispatchEvent(new Event("input", { bubbles: true }));
    });
  },
  ambilBeban,
  pakaiBeban: b => pasangBeban(+b.dataset.i),
  tambahJurusan() { $("#jurusan").insertAdjacentHTML("beforeend", htmlJurusan()); $("#jurusan .jurusan:last-child input").focus(); },
  hapusJurusan(b) { b.closest(".jurusan").remove(); buka.kotor = true; segarkanDetail(); },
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
    antreBaca(l, "nameplate", await tambahFotoAktif(l, foto, () => l.nameplate));
    if (aktif !== l) return;
    const el = $("#fotoNameplate");
    el.innerHTML = daftarFoto(aktif.nameplate, "nameplate");
    isiGambar(el);
    segarkanForm();
  },
  async fotoDok(b) {
    const el = b.closest("[data-dok]");
    const id = el.dataset.dok;
    const l = aktif;
    const foto = await mintaFoto(sumberFoto);
    if (!foto.length) return;
    await tambahFotoAktif(l, foto, () => dokumen(l, id).foto);
    if (aktif !== l) return;
    const jejer = $(`[data-dok="${id}"] .jejer`);
    jejer.innerHTML = daftarFoto(dokumen(l, id).foto, "dok:" + id);
    isiGambar(jejer);
    segarkanForm();
  },
  cocok(b) {
    const id = b.closest("[data-titik]").dataset.titik;
    Object.assign(aktif.titik[id].baca, { periksa: false, ket: "" });
    simpanAktif(true);
    segarkanForm();
  },
  async fotoTitik(b) {
    const el = b.closest("[data-titik]");
    const id = el.dataset.titik;
    const l = aktif;
    const foto = await mintaFoto(sumberFoto);
    if (!foto.length) return;
    const pids = await tambahFotoAktif(l, foto, () => ((l.titik[id] ||= {}).foto ||= []));
    if (bolehIsiTitik(l.titik[id])) antreBaca(l, id, pids);
    if (aktif !== l) return;
    $(".jejer", el).innerHTML = daftarFoto(aktif.titik[id].foto, id);
    isiGambar(el);
    segarkanForm();
    if (!bisaBaca()) $("[data-nilai]", el).focus();
  },
  lihatFoto(b) {
    const { pid, tempat } = b.dataset;
    const dok = tempat.startsWith("dok:") && tempat.slice(4);
    tampilFoto(urlFoto.get(pid) || "", dok ? [TEMUAN, ...DOKUMENTASI].find(d => d.id === dok).label : tempat === "nameplate" ? "Nameplate" : master.items.find(i => i.id === tempat)?.label || "Foto", async () => {
      const arr = dok ? dokumen(aktif, dok).foto : tempat === "nameplate" ? aktif.nameplate : aktif.titik[tempat].foto;
      arr.splice(arr.indexOf(pid), 1);
      lepasBacaan(aktif, tempat, pid);
      b.remove();
      await simpanAktif(true);
      await buangFoto(pid);
      segarkanForm();
    });
  },
  tambahKrono() {
    // Tanggal mengikuti kejadian terakhir, karena biasanya masih di hari yang sama.
    const t = bacaKrono($("#krono")).at(-1)?.tanggal || aktif?.tanggalGangguan || buka?.rec.tanggalGangguan || hariIni();
    $("#krono").insertAdjacentHTML("beforeend", htmlKrono({ tanggal: t, jam: "", uraian: "" }));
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
        const el = s.nama.startsWith("titik:") ? $(`[data-titik="${CSS.escape(s.nama.slice(6))}"] [data-nilai]`) : s.nama.startsWith("dok:") ? $(`[data-dok="${s.nama.slice(4)}"] [data-nilai-dok]`) : $(`[name="${s.nama}"]`);
        el?.setAttribute("aria-invalid", "true");
        pertama ||= el;
      });
      pertama?.scrollIntoView({ block: "center" });
      pertama?.focus({ preventScroll: true });
      return pesan(`${salah[0].teks}.${salah.length > 1 ? ` Ada ${salah.length - 1} isian lain yang perlu dilengkapi.` : ""}`, true);
    }
    const kurang = dokKurang(aktif);
    if (kurang.length && (await tanya({ judul: "Dokumentasi belum lengkap", isi: `Belum ada foto: ${kurang.map(d => d.label.replace(/^[A-Z](?=[a-z])/, h => h.toLowerCase())).join(", ")}.`, ok: "Kirim tanpa foto itu" })) === null) return;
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
  waDetail() {
    if (buka.kotor) return pesan("Ada perubahan yang belum disimpan. Simpan dulu sebelum membagikan.", true);
    kirimWa(teksWa(buka.rec));
  }
};

/** Saran nama petugas. Nama kedua dan seterusnya disambung setelah koma. */
document.addEventListener("focusin", e => { if (e.target.hasAttribute?.("data-nama")) saranNama(e.target); });
function saranNama(el) {
  const awal = el.value.includes(",") ? el.value.replace(/,[^,]*$/, ", ") : "";
  const list = $("#daftarPetugas");
  if (list) list.innerHTML = (master.petugas || []).filter(n => !awal.includes(n)).map(n => `<option value="${esc(awal + n)}"></option>`).join("");
}

document.addEventListener("click", e => {
  const t = e.target.closest("[data-hal]");
  if (t) return pindah(t.dataset.hal);
  const b = e.target.closest("[data-aksi]");
  if (b) Promise.resolve(AKSI[b.dataset.aksi](b)).catch(err => pesan(err.message, true));
});

$("#isi").addEventListener("input", e => {
  const el = e.target;
  if (el.hasAttribute("data-nama")) saranNama(el);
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
  } else if (el.hasAttribute("data-nilai-dok")) dokumen(aktif, el.closest("[data-dok]").dataset.dok).v = el.value;
  else if (el.closest("#krono")) aktif.kronologis = bacaKrono($("#krono"));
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

addEventListener("online", () => { tampilJaringan(); kirimAntrean(); if (aktif) segarkanForm(); bacaAntrean(); });
addEventListener("offline", () => { tampilJaringan(); if (aktif) segarkanForm(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") simpanAktif(true);
  else { kirimAntrean(); bacaAntrean(); }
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
    if (aktif) lengkapi(aktif);
    if (tujuan) { aktif = null; hal = "tindak"; } // draft tetap ada di daftar laporan HP
    navigator.storage?.persist?.();
  } catch (e) {
    pesan("Penyimpanan HP tidak bisa dibuka. Jangan memakai mode penyamaran.", true);
  }
  gambar();
  if (tujuan && sesi) muatDaftar();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  kirimAntrean();
  try {
    const j = await api("getMasterData");
    if (!j.items.length) return;
    const berubah = JSON.stringify([master.items, master.penyulang, bisaBaca()]) !== JSON.stringify([j.items, j.penyulang, j.bacaFoto === true]);
    const baru = { items: j.items, penyulang: j.penyulang, petugas: j.petugas || [], bacaFoto: j.bacaFoto === true };
    await db.simpan("kv", baru, "master");
    const s = aktif && $("#isi").contains(document.activeElement) && $("#f_penyulang");
    if (!s) {
      master = baru;
      if (berubah && aktif) gambar();
    } else {
      // Petugas sedang mengetik: cukup lengkapi pilihan penyulang. Titik ukur baru berlaku saat aplikasi dibuka lagi.
      master = { items: master.items, penyulang: j.penyulang, petugas: baru.petugas, bacaFoto: baru.bacaFoto };
      j.penyulang.filter(p => ![...s.options].some(o => o.value === p)).forEach(p => s.add(new Option(p, p)));
    }
    if (aktif && !bisaBaca() && aktif.tunggu?.length) { aktif.tunggu = []; simpanAktif(); segarkanForm(); }
    bacaAntrean();
  } catch (e) { /* offline: memakai daftar terakhir yang tersimpan */ }
}

mulai();
