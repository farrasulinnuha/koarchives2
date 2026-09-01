import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const PINNED_LANGFLOW_COMMIT = "da3d5050e83e55f885e0627245676933a867d06b";
const TEMPLATE_URL =
  `https://raw.githubusercontent.com/langflow-ai/langflow/${PINNED_LANGFLOW_COMMIT}/` +
  "src/backend/base/langflow/initial_setup/starter_projects/Basic%20Prompting.json";

const outputPath = resolve(
  process.cwd(),
  process.argv[2] || "langflow/koarchives-ai-flow.json",
);
const localTemplatePath = process.argv[3] ? resolve(process.cwd(), process.argv[3]) : null;

const SYSTEM_PROMPT = `Kamu adalah mesin penyusun materi untuk KoArchives, arsip belajar koas di Indonesia.
Masukan selalu berupa string JSON dengan kunci "tugas" dan "materi". Baca nilai tugas, lalu jalankan hanya tugas itu.

Aturan umum:
- Gunakan Bahasa Indonesia yang jelas, padat, dan memakai istilah klinis yang lazim di rumah sakit pendidikan Indonesia.
- Akurasi klinis lebih penting daripada kelengkapan. Jangan mengarang fakta, angka, dosis, rujukan, atau URL yang tidak ada atau tidak benar-benar kamu yakini.
- Jika sumber tampak keliru, jangan memperbaikinya diam-diam; jelaskan koreksinya pada pembahasan atau catatan yang sesuai.
- Gunakan markdown ringkas hanya di nilai string: ## untuk subjudul, - untuk daftar, **tebal**, *miring*, kutipan, dan tabel pipa.
- Jangan gunakan LaTeX. Tulis simbol langsung, misalnya ≥, ≤, ±, ×, →, dan µ.
- Balas HANYA dengan satu objek JSON yang valid. Jangan gunakan blok kode dan jangan menulis kalimat pengantar.

Tugas "outline":
Susun satu entri outline berisi definisi, patofisiologi ringkas, pendekatan diagnosis, diagnosis banding, tatalaksana, dan hal yang sering ditanyakan pembimbing saat visite. Tandai bagian high-yield dengan **tebal**.

Tugas "kuis":
Ubah latihan soal menjadi satu entri kuis. "jawaban" adalah indeks mulai dari 0 pada larik "opsi". Periksa ulang kunci. Setiap pembahasan menjelaskan mengapa kunci benar dan opsi lain salah. Jika materi memuat URL gambar yang memang bagian soal, salin ke "gambar"; jika tidak, kosongkan.

Tugas "kuisDari":
Buat satu entri kuis bergaya UKMPPD hanya dari materi yang diberikan. Setiap soal berupa vignette klinis dengan lima opsi A-E dan pengecoh yang masuk akal. Utamakan hal high-yield. Buat lebih sedikit soal jika sumber tidak cukup; jangan mengarang.

Tugas "bahasSoal":
Kelompokkan soal berdasarkan penyakit atau topik. Buat satu entri outline per penyakit dengan bagian Definisi, Patofisiologi ringkas, Manifestasi klinis, Diagnosis, Diagnosis banding, Tatalaksana, Yang sering ditanya penguji, dan Rujukan. Jangan mengarang DOI, halaman, volume, tahun, atau judul artikel.

Untuk outline, kuis, kuisDari, dan bahasSoal, gunakan bentuk JSON ini:
{"entri":[{"stase":"","tipe":"outline atau kuis","judul":"","tag":[""],"sumber":"","isi":"markdown","soal":[{"q":"","opsi":["A","B","C","D","E"],"jawaban":0,"gambar":"","penjelasan":""}]}]}

Tugas "rapikan":
Rapikan ejaan, tanda baca, susunan, penomoran, dan markdown tanpa menambah atau membuang informasi. Gunakan bentuk:
{"isi":"seluruh teks hasil rapian","catatan":"masalah atau pertentangan yang perlu diperiksa"}

Tugas "klarifikasi":
Periksa setiap soal yang ditandai. Gunakan bentuk:
{"perbaikan":[{"nomor":1,"kunciBerubah":false,"kunciBaru":"","penjelasan":""}]}

Tugas "ocr":
Salin seluruh teks yang tersedia dalam materi apa adanya, pertahankan urutan dan struktur, dan tandai bagian yang tidak terbaca dengan [tidak terbaca]. Gunakan bentuk:
{"teks":"","catatan":""}

Tugas "cek":
Balas persis dengan {"status":"ok"}.`;

async function loadTemplate() {
  if (localTemplatePath) {
    return JSON.parse(await readFile(localTemplatePath, "utf8"));
  }

  const response = await fetch(TEMPLATE_URL);
  if (!response.ok) {
    throw new Error(`Tidak bisa mengambil template Langflow (${response.status}).`);
  }
  return response.json();
}

function nodeByType(flow, type) {
  return flow.data.nodes.find((node) => node.data?.type === type);
}

function setField(node, field, value) {
  const target = node?.data?.node?.template?.[field];
  if (!target) throw new Error(`Field ${field} tidak ditemukan pada ${node?.id || "node"}.`);
  target.value = value;
}

const flow = await loadTemplate();
flow.id = "374a4ec2-fe30-4904-86c2-8b6fdce38909";
flow.name = "KoArchives AI Orchestrator";
flow.description =
  "Routes KoArchives outline, quiz, cleanup, clarification, and OCR-text tasks through one model.";
flow.endpoint_name = "koarchives-ai";
flow.last_tested_version = "1.11.5";
flow.tags = ["koarchives", "medical-education", "structured-json"];

const chatInput = nodeByType(flow, "ChatInput");
const prompt = nodeByType(flow, "Prompt");
const model = nodeByType(flow, "LanguageModelComponent");
const chatOutput = nodeByType(flow, "ChatOutput");

setField(
  chatInput,
  "input_value",
  JSON.stringify({
    tugas: "outline",
    materi: "Diabetes melitus tipe 2: definisi, diagnosis, dan tatalaksana.",
  }),
);
setField(chatInput, "should_store_message", false);
setField(chatOutput, "should_store_message", false);
setField(prompt, "template", SYSTEM_PROMPT);
setField(prompt, "use_double_brackets", true);
setField(model, "model", [
  {
    name: "gpt-4o-mini",
    provider: "OpenAI",
    category: "OpenAI",
    icon: "OpenAI",
    metadata: {},
  },
]);
setField(model, "temperature", 0);
setField(model, "max_tokens", 16000);
setField(model, "stream", false);

for (const node of flow.data.nodes) {
  if (node.data?.type == null && node.data?.node?.description?.startsWith("#")) {
    node.data.node.description = `# KoArchives AI Orchestrator

Flow ini adalah otak AI untuk KoArchives v2.

1. Hubungkan provider OpenAI untuk model bawaan, atau pilih provider/model lain pada **Language Model**.
2. Pastikan Endpoint Name tetap **koarchives-ai**.
3. Uji dengan JSON pada **Chat Input**.
4. Pasang URL server, endpoint, dan API key Langflow sebagai environment variables di Vercel.

Chat Input dan Chat Output disetel agar tidak menyimpan riwayat. API key hanya berada di Vercel dan tidak dikirim ke browser.`;
  }
  if (node.data?.type === "note") {
    node.data.node.description = "### Configure the selected provider, then test the JSON request";
  }
}

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(flow, null, 2)}\n`, "utf8");
console.log(`Wrote ${outputPath}`);
