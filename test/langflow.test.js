var test = require("node:test");
var assert = require("node:assert/strict");
var langflowHandler = require("../api/langflow.js");
var helper = langflowHandler._test;

function responsVercel() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader: function (nama, nilai) { this.headers[nama] = nilai; },
    status: function (kode) { this.statusCode = kode; return this; },
    json: function (isi) { this.body = isi; return this; }
  };
}

test("mengambil teks dari respons Langflow modern", function () {
  var respons = {
    outputs: [{ outputs: [{ results: { message: { data: { text: '{"status":"ok"}' } } } }] }]
  };
  assert.equal(helper.ambilTeksLangflow(respons), '{"status":"ok"}');
});

test("mengambil teks dari respons Langflow ringkas", function () {
  var respons = {
    outputs: [{ outputs: [{ results: { message: { text: '{"status":"ok"}' } } }] }]
  };
  assert.equal(helper.ambilTeksLangflow(respons), '{"status":"ok"}');
});

test("membaca JSON walau model menambahkan pagar markdown", function () {
  assert.deepEqual(
    helper.parseJsonModel('```json\n{"isi":"rapi","catatan":""}\n```'),
    { isi: "rapi", catatan: "" }
  );
});

test("menormalkan entri outline ke skema KoArchives", function () {
  var hasil = helper.validasiHasil("outline", {
    entri: [{ judul: "Syok", isi: "## Definisi", tag: ["gawat darurat"], soal: [] }]
  });
  assert.deepEqual(hasil.entri[0], {
    stase: "",
    tipe: "outline",
    judul: "Syok",
    tag: ["gawat darurat"],
    sumber: "",
    isi: "## Definisi",
    soal: []
  });
});

test("menolak indeks jawaban di luar pilihan", function () {
  assert.throws(function () {
    helper.validasiHasil("kuis", {
      entri: [{
        judul: "Kuis",
        tipe: "kuis",
        soal: [{ q: "Diagnosis?", opsi: ["A", "B"], jawaban: 3, penjelasan: "" }]
      }]
    });
  }, /indeks jawaban/);
});

test("proxy meneruskan tugas teks dan mengembalikan skema lama", async function () {
  var fetchAsli = global.fetch;
  var envAsli = {
    LANGFLOW_URL: process.env.LANGFLOW_URL,
    LANGFLOW_FLOW_ID: process.env.LANGFLOW_FLOW_ID,
    LANGFLOW_API_KEY: process.env.LANGFLOW_API_KEY,
    AKUN_VERIFIKASI: process.env.AKUN_VERIFIKASI
  };
  process.env.LANGFLOW_URL = "https://langflow.example.test";
  process.env.LANGFLOW_FLOW_ID = "koarchives-ai";
  process.env.LANGFLOW_API_KEY = "test-key";
  process.env.AKUN_VERIFIKASI = JSON.stringify({ demo: { h: "hash", ai: true } });

  var permintaanLangflow;
  global.fetch = async function (url, options) {
    permintaanLangflow = { url: url, options: options };
    return new Response(JSON.stringify({
      outputs: [{ outputs: [{ results: { message: { text: JSON.stringify({
        entri: [{ judul: "Syok", tipe: "outline", isi: "## Definisi", soal: [] }]
      }) } } }] }]
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  try {
    var res = responsVercel();
    await langflowHandler({
      method: "POST",
      body: { akun: "demo", verifikasi: "hash", tugas: "outline", materi: "Materi syok" }
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.penyedia, "Langflow");
    assert.equal(res.body.hasil.entri[0].judul, "Syok");
    assert.match(permintaanLangflow.url, /\/api\/v1\/run\/koarchives-ai\?stream=false$/);
    assert.equal(permintaanLangflow.options.headers["x-api-key"], "test-key");
    var badan = JSON.parse(permintaanLangflow.options.body);
    assert.deepEqual(JSON.parse(badan.input_value), { tugas: "outline", materi: "Materi syok" });
  } finally {
    global.fetch = fetchAsli;
    Object.keys(envAsli).forEach(function (nama) {
      if (envAsli[nama] === undefined) delete process.env[nama];
      else process.env[nama] = envAsli[nama];
    });
  }
});
