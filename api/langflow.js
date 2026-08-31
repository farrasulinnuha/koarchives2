/*
 * /api/langflow — jembatan aman antara KoArchives dan flow Langflow.
 *
 * Browser tidak pernah menerima LANGFLOW_API_KEY. Endpoint ini tetap memakai
 * sesi, izin AI per akun, dan kuota harian yang sama dengan endpoint lama.
 *
 * Environment variables:
 *   LANGFLOW_URL          contoh: https://langflow.example.com
 *   LANGFLOW_FLOW_ID      UUID atau endpoint name; bawaan koarchives-ai
 *   LANGFLOW_API_KEY      API key Langflow (umumnya wajib sejak Langflow 1.5)
 *   BATAS_AI_HARIAN       bawaan 30
 *   KV_REST_API_URL / KV_REST_API_TOKEN (atau nama UPSTASH_*)
 *
 * OCR gambar/PDF dan pengambilan tautan bisa diteruskan ke api/claude.js jika
 * salah satu kunci provider lama masih terpasang. Set
 * LANGFLOW_LEGACY_FALLBACK=false untuk mematikannya.
 */

var crypto = require("node:crypto");

var BATAS_HARIAN = parseInt(process.env.BATAS_AI_HARIAN || "30", 10) || 30;
var MAKS_MASUKAN = 60000;
var URL_KV = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
var TOKEN_KV = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";

var TUGAS_ENTRI = ["outline", "kuis", "kuisDari", "bahasSoal"];
var SEMUA_TUGAS = TUGAS_ENTRI.concat(["rapikan", "klarifikasi", "ocr"]);

function konfigurasi() {
  var mentah = String(process.env.LANGFLOW_URL || process.env.LANGFLOW_SERVER_URL || "").trim();
  var flowId = String(process.env.LANGFLOW_FLOW_ID || "koarchives-ai").trim();
  if (!mentah || !flowId) return { hidup: false, catatan: "LANGFLOW_URL atau LANGFLOW_FLOW_ID belum diatur." };

  var url;
  try { url = new URL(mentah); }
  catch (e) { return { hidup: false, catatan: "LANGFLOW_URL bukan URL yang sah." }; }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { hidup: false, catatan: "LANGFLOW_URL harus memakai http atau https." };
  }

  return {
    hidup: true,
    dasar: url.toString().replace(/\/+$/, ""),
    flowId: flowId,
    apiKey: String(process.env.LANGFLOW_API_KEY || "")
  };
}

function adaProviderLama() {
  return !!(
    process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY || process.env.OPENAI_API_KEY || process.env.CHATGPT_API_KEY
  );
}

function bolehFallbackLama() {
  return String(process.env.LANGFLOW_LEGACY_FALLBACK || "true").toLowerCase() !== "false";
}

function jalankanLama(req, res) {
  var modulLama = require("./claude.js");
  return (modulLama.legacy || modulLama)(req, res);
}

async function redis(perintah) {
  var r = await fetch(URL_KV, {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN_KV, "Content-Type": "application/json" },
    body: JSON.stringify(perintah)
  });
  if (!r.ok) throw new Error("KV menjawab " + r.status);
  var j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

function daftarAkun() {
  try {
    var j = JSON.parse(process.env.AKUN_VERIFIKASI || "{}");
    return j && typeof j === "object" ? j : {};
  } catch (e) {
    return {};
  }
}

function normalAkun(nilai) {
  if (typeof nilai === "string") return { h: nilai, ai: false };
  if (nilai && typeof nilai === "object") {
    return { h: String(nilai.h || ""), ai: nilai.ai === true };
  }
  return null;
}

function samaAman(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var beda = 0;
  for (var i = 0; i < a.length; i++) beda |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return beda === 0;
}

async function akunDariToken(token) {
  if (!URL_KV || !TOKEN_KV || !token || typeof token !== "string" || token.length !== 64) return null;
  var pengguna = await redis(["GET", "sesi:" + token]);
  if (!pengguna) return null;
  var mentah = await redis(["GET", "akun:" + pengguna]);
  if (!mentah) return null;
  var akun;
  try { akun = JSON.parse(mentah); } catch (e) { return null; }
  if (!akun || akun.aktif === false) return null;
  if (akun.exp && akun.exp < new Date().toISOString().slice(0, 10)) return null;
  return akun;
}

async function autentikasi(b) {
  var token = String(b.token || "").slice(0, 80);
  var pengguna = String(b.akun || "").slice(0, 64).toLowerCase();
  var verifikasi = String(b.verifikasi || "").slice(0, 80);

  if (token && URL_KV && TOKEN_KV) {
    var sesi = await akunDariToken(token);
    if (!sesi) return { ok: false, status: 401, galat: "Sesi tidak berlaku, masuk lagi." };
    return {
      ok: true,
      pengguna: String(sesi.pengguna || pengguna || "akun"),
      bolehAi: sesi.ai === true,
      akun: sesi
    };
  }

  if (!pengguna || !verifikasi) {
    return { ok: false, status: 401, galat: "Masuk dulu sebelum memakai AI." };
  }
  var info = normalAkun(daftarAkun()[pengguna]);
  if (!info || !samaAman(verifikasi, info.h)) {
    return { ok: false, status: 401, galat: "Akun tidak dikenali." };
  }
  return { ok: true, pengguna: pengguna, bolehAi: info.ai, akun: info };
}

function hariIni() {
  return new Date().toISOString().slice(0, 10);
}

async function ambilKuota(pengguna) {
  if (!URL_KV || !TOKEN_KV) return { ok: true, tanpaKuota: true };
  var kunci = "ai:" + pengguna + ":" + hariIni();
  var pakai = await redis(["INCR", kunci]);
  if (pakai === 1) await redis(["EXPIRE", kunci, 172800]);
  if (pakai > BATAS_HARIAN) return { ok: false, pakai: pakai, batas: BATAS_HARIAN };
  return { ok: true, pakai: pakai, batas: BATAS_HARIAN };
}

function ambilTeksLangflow(jawaban) {
  var pertama = jawaban && jawaban.outputs && jawaban.outputs[0];
  var keluaran = pertama && pertama.outputs && pertama.outputs[0];
  var pesan = keluaran && keluaran.results && keluaran.results.message;

  if (pesan && pesan.data && typeof pesan.data.text === "string") return pesan.data.text;
  if (pesan && typeof pesan.text === "string") return pesan.text;

  var bentukLama = keluaran && keluaran.outputs && keluaran.outputs.message;
  if (bentukLama && typeof bentukLama.message === "string") return bentukLama.message;
  if (bentukLama && bentukLama.message && typeof bentukLama.message.text === "string") {
    return bentukLama.message.text;
  }
  return "";
}

function parseJsonModel(teks) {
  if (teks && typeof teks === "object") return teks;
  var s = String(teks || "").replace(/^\uFEFF/, "").trim();
  var pagar = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (pagar) s = pagar[1].trim();

  try { return JSON.parse(s); }
  catch (e) {
    var awal = s.indexOf("{");
    var akhir = s.lastIndexOf("}");
    if (awal !== -1 && akhir > awal) return JSON.parse(s.slice(awal, akhir + 1));
    throw e;
  }
}

function stringAman(x) { return typeof x === "string" ? x : ""; }

function validasiHasil(tugas, hasil) {
  if (!hasil || typeof hasil !== "object" || Array.isArray(hasil)) {
    throw new Error("Flow tidak mengembalikan objek JSON.");
  }

  if (TUGAS_ENTRI.indexOf(tugas) !== -1) {
    if (!Array.isArray(hasil.entri)) throw new Error('JSON Langflow tidak memiliki larik "entri".');
    hasil.entri = hasil.entri.map(function (mentah) {
      var e = mentah && typeof mentah === "object" ? mentah : {};
      var tipeBawaan = (tugas === "kuis" || tugas === "kuisDari") ? "kuis" : "outline";
      if (!stringAman(e.judul).trim()) throw new Error("Ada entri tanpa judul.");
      var soal = Array.isArray(e.soal) ? e.soal.map(function (s) {
        s = s && typeof s === "object" ? s : {};
        var opsi = Array.isArray(s.opsi) ? s.opsi.map(String) : [];
        var jawaban = Number(s.jawaban);
        if (!Number.isInteger(jawaban) || jawaban < 0 || jawaban >= opsi.length) {
          throw new Error("Ada indeks jawaban kuis yang tidak sah.");
        }
        return {
          q: stringAman(s.q), opsi: opsi, jawaban: jawaban,
          gambar: stringAman(s.gambar), penjelasan: stringAman(s.penjelasan)
        };
      }) : [];
      return {
        stase: stringAman(e.stase),
        tipe: ["materi", "outline", "kuis", "catatan", "biko"].indexOf(e.tipe) !== -1 ? e.tipe : tipeBawaan,
        judul: e.judul.trim(),
        tag: Array.isArray(e.tag) ? e.tag.map(String).filter(Boolean) : [],
        sumber: stringAman(e.sumber),
        isi: stringAman(e.isi),
        soal: soal
      };
    });
    return hasil;
  }

  if (tugas === "rapikan") {
    if (typeof hasil.isi !== "string") throw new Error('JSON Langflow tidak memiliki teks "isi".');
    return { isi: hasil.isi, catatan: stringAman(hasil.catatan) };
  }
  if (tugas === "klarifikasi") {
    if (!Array.isArray(hasil.perbaikan)) throw new Error('JSON Langflow tidak memiliki larik "perbaikan".');
    return hasil;
  }
  if (tugas === "ocr") {
    if (typeof hasil.teks !== "string") throw new Error('JSON Langflow tidak memiliki teks "teks".');
    return { teks: hasil.teks, catatan: stringAman(hasil.catatan) };
  }
  return hasil;
}

async function panggilLangflow(config, input, sessionId) {
  var controller = new AbortController();
  var batas = setTimeout(function () { controller.abort(); }, 55000);
  var headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (config.apiKey) headers["x-api-key"] = config.apiKey;

  try {
    var r = await fetch(
      config.dasar + "/api/v1/run/" + encodeURIComponent(config.flowId) + "?stream=false",
      {
        method: "POST",
        headers: headers,
        signal: controller.signal,
        body: JSON.stringify({
          input_value: JSON.stringify(input),
          input_type: "chat",
          output_type: "chat",
          session_id: sessionId
        })
      }
    );
    var teks = await r.text();
    var j;
    try { j = JSON.parse(teks); } catch (e) { j = null; }
    if (!r.ok) {
      var detail = j && (j.detail || j.message || j.error);
      throw new Error("Langflow menjawab " + r.status + (detail ? ": " + String(detail).slice(0, 240) : "."));
    }
    if (!j) throw new Error("Langflow tidak mengembalikan JSON.");
    return j;
  } finally {
    clearTimeout(batas);
  }
}

async function laporanCek(b, config) {
  var lap = {
    versi: (process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 7) || "(tidak diketahui)",
    penyedia: "Langflow",
    model: "diatur di dalam flow",
    urutanCoba: config.flowId,
    kunciApi: config.apiKey ? "terpasang" : "TIDAK ADA (LANGFLOW_API_KEY)",
    penyimpanan: (URL_KV && TOKEN_KV) ? "terpasang" : "TIDAK ADA (KV_REST_API_URL)",
    sesi: "belum diperiksa",
    izinAi: "belum diperiksa",
    panggilanUji: "belum diperiksa"
  };
  var auth;
  try { auth = await autentikasi(b); }
  catch (e) {
    lap.sesi = "GAGAL menghubungi penyimpanan: " + String(e.message || e);
    return lap;
  }
  if (!auth.ok) {
    lap.sesi = auth.galat;
    return lap;
  }
  lap.sesi = "sah, akun " + auth.pengguna;
  lap.izinAi = auth.bolehAi ? "ya" : "TIDAK — nyalakan di Atur > Akun";
  if (!auth.bolehAi) return lap;

  try {
    var j = await panggilLangflow(
      config,
      { tugas: "cek", materi: "Balas sesuai instruksi pemeriksaan." },
      "koarchives-check-" + crypto.randomUUID()
    );
    var hasil = parseJsonModel(ambilTeksLangflow(j));
    lap.panggilanUji = hasil && hasil.status === "ok" ? "BERHASIL" : "GAGAL: format cek tidak sesuai";
  } catch (e) {
    lap.panggilanUji = "GAGAL: " + String(e.message || e).slice(0, 240);
  }
  return lap;
}

async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ galat: "Metode tidak didukung." });
  }

  var b = req.body || {};
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  var config = konfigurasi();

  if (!config.hidup) {
    if (bolehFallbackLama() && adaProviderLama()) return jalankanLama(req, res);
    return res.status(200).json({ mati: true, catatan: config.catatan });
  }

  // Dipakai cekLangflow() di browser: cukup memastikan proxy terkonfigurasi.
  if (!Object.keys(b).length) return res.status(200).json({ mati: false, penyedia: "Langflow" });

  var tugas = String(b.tugas || "").slice(0, 20);
  if (tugas === "cek") return res.status(200).json({ laporan: await laporanCek(b, config) });
  if (SEMUA_TUGAS.indexOf(tugas) === -1) {
    return res.status(400).json({ galat: "Permintaan tidak lengkap." });
  }

  var adaLampiran = Array.isArray(b.lampiran) && b.lampiran.length > 0;
  var adaTautan = !!String(b.tautan || "").trim();
  if ((adaLampiran || adaTautan) && bolehFallbackLama() && adaProviderLama()) {
    return jalankanLama(req, res);
  }
  if (adaLampiran || adaTautan) {
    return res.status(415).json({
      galat: "Flow Langflow ini menerima teks. Untuk gambar, PDF, atau tautan, pasang provider lama sebagai fallback atau tempel hasil ekstraksi teksnya."
    });
  }

  var materi = String(b.materi || "");
  if (!materi.trim()) return res.status(400).json({ galat: "Materinya masih kosong." });
  if (materi.length > MAKS_MASUKAN) {
    return res.status(400).json({
      galat: "Materi terlalu panjang (batas " + Math.round(MAKS_MASUKAN / 1000) + " ribu karakter). Potong jadi beberapa bagian."
    });
  }

  var auth;
  try { auth = await autentikasi(b); }
  catch (e) { return res.status(502).json({ galat: "Penyimpanan tidak bisa dihubungi." }); }
  if (!auth.ok) return res.status(auth.status).json({ galat: auth.galat });
  if (!auth.bolehAi) {
    return res.status(403).json({ galat: "Akun ini belum diberi izin memakai AI. Pemilik bisa menyalakannya lewat Atur → Akun." });
  }

  try {
    var kuota = await ambilKuota(auth.pengguna);
    if (!kuota.ok) {
      return res.status(429).json({ galat: "Kuota harian habis (" + kuota.batas + " permintaan). Coba lagi besok." });
    }

    var jawaban = await panggilLangflow(
      config,
      { tugas: tugas, materi: materi },
      "koarchives-" + auth.pengguna.replace(/[^a-z0-9_-]/gi, "-") + "-" + crypto.randomUUID()
    );
    var teks = ambilTeksLangflow(jawaban);
    if (!teks) return res.status(502).json({ galat: "Jawaban Langflow tidak berisi pesan teks." });
    var hasil = validasiHasil(tugas, parseJsonModel(teks));

    return res.status(200).json({
      hasil: hasil,
      penyedia: "Langflow",
      model: "flow:" + config.flowId,
      pakai: kuota.pakai,
      batas: kuota.tanpaKuota ? null : kuota.batas
    });
  } catch (e) {
    var pesan = e && e.name === "AbortError"
      ? "Langflow melewati batas waktu 55 detik."
      : String((e && e.message) || e);
    return res.status(502).json({ galat: pesan });
  }
}

module.exports = handler;
module.exports._test = {
  ambilTeksLangflow: ambilTeksLangflow,
  parseJsonModel: parseJsonModel,
  validasiHasil: validasiHasil,
  konfigurasi: konfigurasi
};
