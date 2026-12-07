import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { LoginPage } from "./AuthPages";
import { UserProfile } from "./UserProfile";
import { createClient } from "@supabase/supabase-js";


// Konfigurasi proyek EduEnglish. Jangan simpan key nyata di source code.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "";
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "";
const ADMIN_EMAIL = "tes@tes.com";
const supabase = SUPABASE_URL && SUPABASE_ANON_KEY ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
// ─── CONFIGURATION ──────────────────────────────────────────────────────────
// Isi melalui .env lokal atau environment variable platform deployment.
// VITE_ variables dibaca browser, jadi key Google wajib dibatasi API dan domain-nya.
const GOOGLE_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY || "";
const SHEETS_ID = import.meta.env.VITE_SHEETS_ID || "";
// Sheet names — harus sama persis dengan nama tab di Sheets
const SHEET_ARTICLES = "articles";
const SHEET_VOCAB = "vocab_quiz"; // for standalone vocab quiz
const SHEET_RD_VOCAB = "vocab"; // for reading module
const SHEET_RD_QUIZ = "quiz_article"; // for reading module
const SHEETS_CACHE_KEY = "edus_sheets_cache_v1"; // localStorage cache for reading data
const FALLBACK_ARTICLE_IMAGE = "https://images.unsplash.com/photo-1456513080510-7bf3a84b82f8?auto=format&fit=crop&w=1080&q=80";
const ARTICLE_TOPICS = ["Politics", "Economics", "Lifestyle", "Nature", "Earth", "Environment"];

function normalizeArticleTopic(value) {
  const topic = String(value || "").toLowerCase();
  if (/climate|environment|pollution|emission|sustainab|conservation|renewable|ecosystem/.test(topic)) return "Environment";
  if (/nature|wildlife|animal|forest|ocean|marine|biodiversity/.test(topic)) return "Nature";
  if (/earth|space|planet|geolog|earthquake|volcano|fossil|paleontolog|satellite|astronom/.test(topic)) return "Earth";
  if (/politic|government|election|parliament|policy|war|conflict|diplom|law/.test(topic)) return "Politics";
  if (/econom|business|finance|market|bank|trade|money|labor|insurance|pension/.test(topic)) return "Economics";
  return "Lifestyle";
}

function handleArticleImageFallback(event) {
  const image = event.currentTarget;
  if (image.dataset.fallbackApplied === "true") {
    image.style.display = "none";
    return;
  }
  image.dataset.fallbackApplied = "true";
  image.src = FALLBACK_ARTICLE_IMAGE;
}
// ─────────────────────────────────────────────────────────────────────────────

// ═══════════════════════════════════════
// GOOGLE SHEETS FETCHER
// ═══════════════════════════════════════
async function fetchSheet(sheetName) {
  if (!GOOGLE_API_KEY || !SHEETS_ID) return null;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${encodeURIComponent(sheetName)}?valueRenderOption=FORMATTED_VALUE&key=${GOOGLE_API_KEY}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  if (!data.values || data.values.length < 2) return null;
  const headers = data.values[0].map(h => h.trim().toLowerCase().replace(/\s+/g, "_"));
  return data.values.slice(1).filter(row => row.some(cell => cell && cell.trim())).map(row => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (row[i] || "").trim(); });
    return obj;
  });
}

// Google Sheet remains the editorial source. Supabase is the published, fast
// read model used by visitors after the sheet has been synchronized.
async function fetchReadingFromSupabase(client) {
  if (!client) return null;
  const [articlesResult, vocabResult, quizResult] = await Promise.all([
    client.from("articles").select("*").order("published_on", { ascending: false }),
    client.from("article_vocabulary").select("*"),
    client.from("article_quizzes").select("*")
  ]);
  if (articlesResult.error || vocabResult.error || quizResult.error) {
    throw articlesResult.error || vocabResult.error || quizResult.error;
  }
  if (!articlesResult.data?.length) return null;
  return {
    articles: articlesResult.data.map(a => ({
      id: a.id, title: a.title, topics: normalizeArticleTopic(a.topics), level: a.level,
      word_count: a.word_count, writers: a.writers, source: a.source,
      date: a.published_on, body: a.body_eng, body_idn: a.body_idn,
      image: a.image_url || FALLBACK_ARTICLE_IMAGE
    })),
    vocab: (vocabResult.data || []).map(v => ({
      aid: v.article_id, vid: v.id, word: v.word, translation: v.translation || "",
      pos: v.pos || "noun", context: v.context || ""
    })),
    quiz: (quizResult.data || []).map(q => ({
      qid: q.id, aid: q.article_id, question: q.question,
      options: Array.isArray(q.options) ? q.options : [], answer: q.answer || "",
      explanation: q.explanation || ""
    }))
  };
}

// Parse articles sheet into app data structures
// Parse "articles" sheet
// Columns: A_Code, Word_Count, Title, Topics, Body_eng, body_idn, url_image, level, Writers, Source, Date
function parseArticlesSheet(rows) {
  if (!rows || !rows.length) return { articles: [], vocab: [], quiz: [] };
  // Legacy A–D / 1–4 levels are normalised to the current three-level model.
  const levelMap = {"A":"1","B":"2","C":"3","D":"3","1":"1","2":"2","3":"3","4":"3"};
  const articles = rows
    .filter(r => (r.a_code || r.id) && (r.title || r.Title))
    .map(r => ({
      id: r.a_code || r.id || "",
      title: r.title || r.Title || "",
      topics: normalizeArticleTopic(r.topics || r.Topics),
      level: levelMap[String(r.level || r.Level || "2")] || "2",
      word_count: r.word_count || r.Word_Count || null,
      writers: r.writers || r.Writers || null,
      source: r.source || r.Source || null,
      date: r.date || r.Date || null,
      body: (r.body_eng || r.body || r.Body_eng || r.Body || "").replace(/\\n/g, "\n").trim(),
      body_idn: (r.body_idn || r.Body_idn || "").replace(/\\n/g, "\n").trim(),
      image: r.url_image || r.image_url || r.image || FALLBACK_ARTICLE_IMAGE
    }));
  return { articles, vocab: [], quiz: [] };
}

// Parse "vocab" sheet
// Columns: V_Code, Vocab, Translation
function parseVocabSheetNew(rows) {
  if (!rows || !rows.length) return [];
  return rows.filter(r => r.v_code || r.vocab || r.Vocab).map(r => {
    const vid = r.v_code || r.V_Code || "";
    const aid = vid.split("_V")[0] || "";
    return {
      aid, vid,
      word: r.vocab || r.Vocab || "",
      translation: r.translation || r.Translation || "",
      pos: r.pos || r.category || "noun",
      context: r.context || r.Context || ""
    };
  });
}

// Parse "quiz_article" sheet
// Columns: Q_code, A_code, Questions, Options 1-4, Right Answer, Explanation
function parseQuizSheetNew(rows) {
  if (!rows || !rows.length) return [];
  return rows.filter(r => r.q_code || r.questions || r.Questions).map(r => ({
    qid: r.q_code || r.Q_code || "",
    aid: r.a_code || r.A_code || "",
    question: r.questions || r.Questions || "",
    options: [
      r["options_1"] || r["options 1"] || "",
      r["options_2"] || r["options 2"] || "",
      r["options_3"] || r["options 3"] || "",
      r["options_4"] || r["options 4"] || ""
    ].filter(Boolean),
    answer: r.right_answer || r["right answer"] || r.answer || "",
    explanation: r.explanation || r.Explanation || ""
  }));
}

// Parse vocab_quiz sheet (standalone vocab quiz, separate from reading)
function parseVocabSheet(rows) {
  if (!rows || !rows.length) return [];
  return rows.filter(r => r.word_en || r.word).map(r => ({
    word: r.word_en || r.word || "",
    meaning: r.translation_id || r.translation || r.meaning || "",
    category: r.category || "Noun"
  }));
}

// ═══════════════════════════════════════
// EXCEL/CSV PARSER (for admin upload)
// ═══════════════════════════════════════
async function parseExcelFile(file) {
  // Dynamically import SheetJS
  const XLSX = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs");
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheets = {};
  for (const name of wb.SheetNames) {
    sheets[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: "" });
  }
  return sheets;
}

async function parseCsvFile(file) {
  const text = await file.text();
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map(h => h.trim().replace(/^"|"$/g, ""));
  return lines.slice(1).map(line => {
    // Simple CSV parse (handles quoted fields)
    const vals = [];
    let cur = "", inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; }
      else if (ch === ',' && !inQ) { vals.push(cur.trim()); cur = ""; }
      else { cur += ch; }
    }
    vals.push(cur.trim());
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (vals[i] || "").replace(/^"|"$/g, ""); });
    return obj;
  });
}

// Write rows to Google Sheets (append)
async function appendToSheet(sheetName, headers, rows) {
  if (!GOOGLE_API_KEY || !SHEETS_ID) throw new Error("API Key atau Sheet ID belum diisi.");
  const values = [headers, ...rows.map(r => headers.map(h => r[h] || ""))];
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEETS_ID}/values/${encodeURIComponent(sheetName)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS&key=${GOOGLE_API_KEY}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ values })
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Sheets API error ${res.status}`);
  }
  return await res.json();
}

// ═══════════════════════════════════════
// DATA
// ═══════════════════════════════════════
const DB_EN = [{"word": "govern", "meaning": "memerintah", "category": "Verb"}, {"word": "vowel", "meaning": "huruf vokal", "category": "Noun"}, {"word": "noun", "meaning": "kata benda", "category": "Noun"}, {"word": "pattern", "meaning": "pola", "category": "Noun"}, {"word": "figure", "meaning": "angka", "category": "Noun"}, {"word": "certain", "meaning": "pasti", "category": "Adjective"}, {"word": "science", "meaning": "ilmu pengetahuan", "category": "Noun"}, {"word": "machine", "meaning": "mesin", "category": "Noun"}, {"word": "example", "meaning": "contoh", "category": "Noun"}, {"word": "serve", "meaning": "melayani", "category": "Verb"}, {"word": "appear", "meaning": "muncul", "category": "Verb"}, {"word": "toward", "meaning": "menuju", "category": "Preposition"}, {"word": "several", "meaning": "beberapa", "category": "Adjective"}, {"word": "base", "meaning": "dasar", "category": "Noun"}, {"word": "mark", "meaning": "tanda", "category": "Noun"}, {"word": "rule", "meaning": "aturan", "category": "Noun"}, {"word": "notice", "meaning": "pemberitahuan", "category": "Noun"}, {"word": "power", "meaning": "kekuatan", "category": "Noun"}, {"word": "center", "meaning": "pusat", "category": "Noun"}, {"word": "contain", "meaning": "mengandung", "category": "Verb"}, {"word": "usual", "meaning": "biasa", "category": "Adjective"}, {"word": "develop", "meaning": "mengembangkan", "category": "Verb"}, {"word": "direct", "meaning": "langsung", "category": "Verb"}, {"word": "measure", "meaning": "mengukur", "category": "Verb"}, {"word": "produce", "meaning": "menghasilkan", "category": "Verb"}, {"word": "product", "meaning": "produk", "category": "Noun"}, {"word": "multiply", "meaning": "mengalikan", "category": "Noun"}, {"word": "numeral", "meaning": "angka", "category": "Noun"}, {"word": "complete", "meaning": "lengkap", "category": "Noun"}, {"word": "force", "meaning": "kekuatan", "category": "Noun"}, {"word": "surface", "meaning": "permukaan", "category": "Noun"}, {"word": "record", "meaning": "catatan", "category": "Noun"}, {"word": "possible", "meaning": "mungkin", "category": "Adjective"}, {"word": "wonder", "meaning": "keajaiban", "category": "Noun"}, {"word": "equate", "meaning": "menyamakan", "category": "Verb"}, {"word": "interest", "meaning": "minat", "category": "Noun"}, {"word": "reach", "meaning": "mencapai", "category": "Verb"}, {"word": "distant", "meaning": "jauh", "category": "Noun"}, {"word": "consider", "meaning": "mempertimbangkan", "category": "Noun"}, {"word": "century", "meaning": "abad", "category": "Noun"}, {"word": "language", "meaning": "bahasa", "category": "Noun"}, {"word": "among", "meaning": "di antara", "category": "Noun"}, {"word": "though", "meaning": "meskipun", "category": "Conjunction"}, {"word": "decide", "meaning": "memutuskan", "category": "Verb"}, {"word": "problem", "meaning": "masalah", "category": "Noun"}, {"word": "probable", "meaning": "kemungkinan", "category": "Noun"}, {"word": "section", "meaning": "bagian", "category": "Noun"}, {"word": "forest", "meaning": "hutan", "category": "Noun"}, {"word": "surprise", "meaning": "kejutan", "category": "Noun"}, {"word": "exercise", "meaning": "latihan", "category": "Noun"}, {"word": "field", "meaning": "bidang", "category": "Noun"}, {"word": "rest", "meaning": "istirahat", "category": "Noun"}, {"word": "correct", "meaning": "benar", "category": "Adjective"}, {"word": "able", "meaning": "mampu", "category": "Adjective"}, {"word": "beauty", "meaning": "keindahan", "category": "Noun"}, {"word": "enough", "meaning": "cukup", "category": "Noun"}, {"word": "plain", "meaning": "polos", "category": "Adjective"}, {"word": "stood", "meaning": "berdiri", "category": "Verb"}, {"word": "front", "meaning": "depan", "category": "Noun"}, {"word": "ready", "meaning": "siap", "category": "Noun"}, {"word": "quick", "meaning": "cepat", "category": "Noun"}, {"word": "ocean", "meaning": "lautan", "category": "Noun"}, {"word": "warm", "meaning": "hangat", "category": "Noun"}, {"word": "minute", "meaning": "menit", "category": "Noun"}, {"word": "strong", "meaning": "kuat", "category": "Noun"}, {"word": "behind", "meaning": "di belakang", "category": "Noun"}, {"word": "clear", "meaning": "jelas", "category": "Noun"}, {"word": "fact", "meaning": "fakta", "category": "Noun"}, {"word": "street", "meaning": "jalan", "category": "Noun"}, {"word": "short", "meaning": "pendek", "category": "Noun"}, {"word": "nothing", "meaning": "tidak ada", "category": "Verb"}, {"word": "course", "meaning": "kursus", "category": "Noun"}, {"word": "wind", "meaning": "angin", "category": "Noun"}, {"word": "happen", "meaning": "terjadi", "category": "Noun"}, {"word": "ship", "meaning": "kapal", "category": "Noun"}, {"word": "deep", "meaning": "dalam", "category": "Noun"}, {"word": "island", "meaning": "pulau", "category": "Noun"}, {"word": "busy", "meaning": "sibuk", "category": "Noun"}, {"word": "laugh", "meaning": "tertawa", "category": "Noun"}, {"word": "leave", "meaning": "meninggalkan", "category": "Noun"}, {"word": "half", "meaning": "setengah", "category": "Noun"}, {"word": "full", "meaning": "penuh", "category": "Noun"}, {"word": "soil", "meaning": "tanah", "category": "Noun"}, {"word": "engine", "meaning": "mesin", "category": "Noun"}, {"word": "vary", "meaning": "bervariasi", "category": "Verb"}, {"word": "value", "meaning": "nilai", "category": "Noun"}, {"word": "settle", "meaning": "menetap", "category": "Verb"}, {"word": "weight", "meaning": "berat", "category": "Noun"}, {"word": "general", "meaning": "umum", "category": "Adjective"}, {"word": "excite", "meaning": "menggembirakan", "category": "Noun"}, {"word": "sense", "meaning": "indera", "category": "Noun"}, {"word": "include", "meaning": "termasuk", "category": "Verb"}, {"word": "divide", "meaning": "membagi", "category": "Verb"}, {"word": "perhaps", "meaning": "mungkin", "category": "Adverb"}, {"word": "reason", "meaning": "alasan", "category": "Noun"}, {"word": "represent", "meaning": "mewakili", "category": "Verb"}, {"word": "observe", "meaning": "mengamati", "category": "Verb"}, {"word": "region", "meaning": "wilayah", "category": "Noun"}, {"word": "nation", "meaning": "negara", "category": "Noun"}, {"word": "person", "meaning": "orang", "category": "Noun"}, {"word": "always", "meaning": "selalu", "category": "Noun"}, {"word": "money", "meaning": "uang", "category": "Noun"}, {"word": "against", "meaning": "melawan", "category": "Preposition"}, {"word": "mountain", "meaning": "gunung", "category": "Noun"}, {"word": "war", "meaning": "perang", "category": "Noun"}, {"word": "begin", "meaning": "memulai", "category": "Noun"}, {"word": "lay", "meaning": "meletakkan", "category": "Noun"}, {"word": "both", "meaning": "keduanya", "category": "Noun"}, {"word": "often", "meaning": "sering", "category": "Noun"}, {"word": "letter", "meaning": "surat", "category": "Noun"}, {"word": "carry", "meaning": "membawa", "category": "Verb"}, {"word": "voice", "meaning": "suara", "category": "Noun"}, {"word": "lead", "meaning": "memimpin", "category": "Noun"}, {"word": "idea", "meaning": "gagasan", "category": "Noun"}, {"word": "press", "meaning": "menekan", "category": "Verb"}, {"word": "close", "meaning": "dekat", "category": "Noun"}, {"word": "real", "meaning": "nyata", "category": "Adjective"}, {"word": "under", "meaning": "di bawah", "category": "Noun"}, {"word": "north", "meaning": "utara", "category": "Noun"}, {"word": "state", "meaning": "keadaan", "category": "Verb"}, {"word": "between", "meaning": "antara", "category": "Noun"}, {"word": "thought", "meaning": "pikiran", "category": "Noun"}, {"word": "cover", "meaning": "menutupi", "category": "Noun"}, {"word": "plant", "meaning": "tanaman", "category": "Noun"}, {"word": "over", "meaning": "di atas", "category": "Noun"}, {"word": "been", "meaning": "telah", "category": "Noun"}, {"word": "take", "meaning": "mengambil", "category": "Noun"}, {"word": "made", "meaning": "membuat", "category": "Noun"}, {"word": "might", "meaning": "mungkin", "category": "Noun"}, {"word": "saw", "meaning": "melihat", "category": "Noun"}, {"word": "few", "meaning": "beberapa", "category": "Noun"}, {"word": "ease", "meaning": "memudahkan", "category": "Noun"}, {"word": "pull", "meaning": "menarik", "category": "Verb"}, {"word": "pair", "meaning": "pasangan", "category": "Noun"}, {"word": "else", "meaning": "lain", "category": "Adverb"}, {"word": "felt", "meaning": "merasa", "category": "Verb"}, {"word": "farm", "meaning": "pertanian", "category": "Noun"}, {"word": "grow", "meaning": "tumbuh", "category": "Noun"}, {"word": "tree", "meaning": "pohon", "category": "Noun"}, {"word": "hear", "meaning": "mendengar", "category": "Noun"}, {"word": "took", "meaning": "mengambil", "category": "Noun"}, {"word": "seem", "meaning": "tampak", "category": "Noun"}, {"word": "give", "meaning": "memberi", "category": "Adjective"}, {"word": "little", "meaning": "sedikit", "category": "Noun"}, {"word": "while", "meaning": "sementara", "category": "Noun"}, {"word": "far", "meaning": "jauh", "category": "Noun"}, {"word": "got", "meaning": "mendapatkan", "category": "Noun"}, {"word": "fall", "meaning": "jatuh", "category": "Noun"}, {"word": "experiment", "meaning": "eksperimen", "category": "Noun"}, {"word": "trade", "meaning": "perdagangan", "category": "Noun"}, {"word": "receive", "meaning": "menerima", "category": "Verb"}, {"word": "exact", "meaning": "tepat", "category": "Adjective"}, {"word": "weather", "meaning": "cuaca", "category": "Noun"}, {"word": "million", "meaning": "juta", "category": "Number"}, {"word": "scale", "meaning": "skala", "category": "Noun"}, {"word": "length", "meaning": "panjang", "category": "Noun"}, {"word": "temperature", "meaning": "suhu", "category": "Noun"}, {"word": "fraction", "meaning": "pecahan", "category": "Noun"}, {"word": "prove", "meaning": "membuktikan", "category": "Verb"}, {"word": "single", "meaning": "tunggal", "category": "Adjective"}, {"word": "mount", "meaning": "gunung", "category": "Noun"}, {"word": "iron", "meaning": "besi", "category": "Noun"}, {"word": "crease", "meaning": "lipatan", "category": "Noun"}, {"word": "silent", "meaning": "diam", "category": "Adjective"}, {"word": "probably", "meaning": "mungkin", "category": "Adverb"}, {"word": "straight", "meaning": "lurus", "category": "Adjective"}, {"word": "quiet", "meaning": "tenang", "category": "Adjective"}, {"word": "bottom", "meaning": "bawah", "category": "Noun"}, {"word": "edge", "meaning": "tepi", "category": "Noun"}, {"word": "except", "meaning": "kecuali", "category": "Preposition"}, {"word": "written", "meaning": "tertulis", "category": "Adjective"}, {"word": "present", "meaning": "hadir", "category": "Adjective"}, {"word": "coast", "meaning": "pantai", "category": "Noun"}, {"word": "heavy", "meaning": "berat", "category": "Adjective"}, {"word": "size", "meaning": "ukuran", "category": "Noun"}, {"word": "lie", "meaning": "berbohong", "category": "Verb"}, {"word": "case", "meaning": "kasus", "category": "Noun"}, {"word": "pick", "meaning": "memilih", "category": "Verb"}, {"word": "sudden", "meaning": "tiba-tiba", "category": "Adjective"}, {"word": "count", "meaning": "menghitung", "category": "Verb"}, {"word": "loud", "meaning": "keras", "category": "Adjective"}, {"word": "hunt", "meaning": "berburu", "category": "Verb"}, {"word": "ride", "meaning": "naik", "category": "Verb"}, {"word": "pay", "meaning": "membayar", "category": "Verb"}, {"word": "dress", "meaning": "gaun", "category": "Noun"}, {"word": "tiny", "meaning": "kecil", "category": "Adjective"}, {"word": "climb", "meaning": "memanjat", "category": "Verb"}, {"word": "lone", "meaning": "sendirian", "category": "Adjective"}, {"word": "poor", "meaning": "miskin", "category": "Adjective"}, {"word": "catch", "meaning": "menangkap", "category": "Verb"}, {"word": "flat", "meaning": "datar", "category": "Adjective"}, {"word": "joy", "meaning": "kegembiraan", "category": "Noun"}, {"word": "skin", "meaning": "kulit", "category": "Noun"}, {"word": "wild", "meaning": "liar", "category": "Adjective"}, {"word": "hole", "meaning": "lubang", "category": "Noun"}, {"word": "kept", "meaning": "menyimpan", "category": "Verb"}, {"word": "office", "meaning": "kantor", "category": "Noun"}, {"word": "sign", "meaning": "tanda", "category": "Noun"}, {"word": "least", "meaning": "paling sedikit", "category": "Adverb"}, {"word": "trouble", "meaning": "masalah", "category": "Noun"}, {"word": "bright", "meaning": "terang", "category": "Adjective"}, {"word": "shout", "meaning": "berteriak", "category": "Verb"}, {"word": "seed", "meaning": "benih", "category": "Noun"}, {"word": "indicate", "meaning": "menunjukkan", "category": "Verb"}, {"word": "require", "meaning": "memerlukan", "category": "Verb"}, {"word": "separate", "meaning": "terpisah", "category": "Adjective"}, {"word": "locate", "meaning": "menempatkan", "category": "Verb"}, {"word": "select", "meaning": "memilih", "category": "Verb"}, {"word": "provide", "meaning": "menyediakan", "category": "Verb"}, {"word": "supply", "meaning": "memasok", "category": "Verb"}, {"word": "collect", "meaning": "mengumpulkan", "category": "Verb"}, {"word": "gather", "meaning": "mengumpulkan", "category": "Noun"}, {"word": "prepare", "meaning": "mempersiapkan", "category": "Verb"}, {"word": "protect", "meaning": "melindungi", "category": "Verb"}, {"word": "expect", "meaning": "mengharapkan", "category": "Verb"}, {"word": "suggest", "meaning": "menyarankan", "category": "Verb"}, {"word": "describe", "meaning": "menggambarkan", "category": "Verb"}, {"word": "imagine", "meaning": "membayangkan", "category": "Verb"}, {"word": "stretch", "meaning": "meregangkan", "category": "Noun"}, {"word": "flow", "meaning": "mengalir", "category": "Verb"}, {"word": "equal", "meaning": "sama", "category": "Adjective"}, {"word": "throw", "meaning": "melempar", "category": "Noun"}, {"word": "wear", "meaning": "memakai", "category": "Verb"}, {"word": "share", "meaning": "berbagi", "category": "Noun"}, {"word": "form", "meaning": "membentuk", "category": "Noun"}, {"word": "improve", "meaning": "meningkatkan", "category": "Verb"}, {"word": "increase", "meaning": "meningkatkan", "category": "Noun"}, {"word": "experience", "meaning": "pengalaman", "category": "Noun"}, {"word": "continent", "meaning": "benua", "category": "Noun"}, {"word": "capital", "meaning": "ibu kota", "category": "Noun"}, {"word": "chance", "meaning": "kesempatan", "category": "Noun"}, {"word": "bear", "meaning": "beruang", "category": "Noun"}, {"word": "hope", "meaning": "berharap", "category": "Noun"}, {"word": "break", "meaning": "istirahat", "category": "Verb"}, {"word": "strange", "meaning": "aneh", "category": "Adjective"}, {"word": "rise", "meaning": "naik", "category": "Noun"}, {"word": "gone", "meaning": "pergi hilang", "category": "Noun"}, {"word": "blow", "meaning": "meniup", "category": "Verb"}, {"word": "root", "meaning": "akar", "category": "Noun"}, {"word": "mix", "meaning": "mencampur", "category": "Noun"}, {"word": "raise", "meaning": "meningkatkan", "category": "Verb"}, {"word": "solve", "meaning": "menyelesaikan", "category": "Noun"}, {"word": "write", "meaning": "menulis", "category": "Noun"}, {"word": "whether", "meaning": "apakah", "category": "Conjunction"}, {"word": "lost", "meaning": "tersesat", "category": "Noun"}, {"word": "push", "meaning": "mendorong", "category": "Noun"}, {"word": "shall", "meaning": "akan", "category": "Verb"}, {"word": "sent", "meaning": "dikirim", "category": "Noun"}, {"word": "held", "meaning": "diadakan", "category": "Noun"}, {"word": "choose", "meaning": "memilih", "category": "Noun"}, {"word": "cook", "meaning": "memasak", "category": "Noun"}, {"word": "fair", "meaning": "wajar", "category": "Adjective"}, {"word": "either", "meaning": "salah satu", "category": "Noun"}, {"word": "safe", "meaning": "aman", "category": "Adjective"}, {"word": "noise", "meaning": "bising", "category": "Noun"}, {"word": "shine", "meaning": "bersinar", "category": "Noun"}, {"word": "whose", "meaning": "milik siapa", "category": "Noun"}, {"word": "caught", "meaning": "menangkap", "category": "Verb"}, {"word": "repeat", "meaning": "mengulangi", "category": "Verb"}, {"word": "spoke", "meaning": "berbicara", "category": "Noun"}, {"word": "anger", "meaning": "kemarahan", "category": "Noun"}, {"word": "match", "meaning": "cocok", "category": "Noun"}, {"word": "wont", "meaning": "tidak akan", "category": "Noun"}, {"word": "afraid", "meaning": "takut", "category": "Adjective"}, {"word": "huge", "meaning": "sangat besar", "category": "Adjective"}, {"word": "danger", "meaning": "bahaya", "category": "Noun"}, {"word": "thick", "meaning": "tebal", "category": "Adjective"}, {"word": "forward", "meaning": "ke depan", "category": "Noun"}, {"word": "similar", "meaning": "mirip", "category": "Adjective"}, {"word": "guess", "meaning": "menebak", "category": "Verb"}, {"word": "necessary", "meaning": "perlu", "category": "Adjective"}, {"word": "sharp", "meaning": "tajam", "category": "Noun"}, {"word": "bought", "meaning": "membeli", "category": "Verb"}, {"word": "led", "meaning": "memimpin", "category": "Verb"}, {"word": "pitch", "meaning": "nada", "category": "Noun"}, {"word": "neighbor", "meaning": "tetangga", "category": "Noun"}, {"word": "rather", "meaning": "lebih", "category": "Adverb"}, {"word": "crowd", "meaning": "kerumunan", "category": "Noun"}, {"word": "rope", "meaning": "tali", "category": "Noun"}, {"word": "corn", "meaning": "jagung", "category": "Noun"}, {"word": "slip", "meaning": "terpeleset", "category": "Verb"}, {"word": "compare", "meaning": "membandingkan", "category": "Verb"}, {"word": "dream", "meaning": "mimpi", "category": "Noun"}, {"word": "string", "meaning": "benang", "category": "Verb"}, {"word": "depend", "meaning": "bergantung", "category": "Verb"}, {"word": "feed", "meaning": "memberi makan", "category": "Noun"}, {"word": "meat", "meaning": "daging", "category": "Noun"}, {"word": "rub", "meaning": "menggosok", "category": "Noun"}, {"word": "famous", "meaning": "terkenal", "category": "Adjective"}, {"word": "smell", "meaning": "mencium bau", "category": "Noun"}, {"word": "nor", "meaning": "maupun", "category": "Conjunction"}, {"word": "fear", "meaning": "takut", "category": "Noun"}, {"word": "sight", "meaning": "penglihatan", "category": "Noun"}, {"word": "thin", "meaning": "tipis", "category": "Adjective"}, {"word": "arrive", "meaning": "tiba", "category": "Verb"}, {"word": "track", "meaning": "jalur", "category": "Noun"}, {"word": "hurry", "meaning": "buru-buru", "category": "Noun"}, {"word": "mine", "meaning": "milikku", "category": "Noun"}, {"word": "tie", "meaning": "mengikat", "category": "Verb"}, {"word": "favor", "meaning": "bantuan", "category": "Noun"}, {"word": "major", "meaning": "utama", "category": "Adjective"}, {"word": "spend", "meaning": "menghabiskan", "category": "Noun"}, {"word": "glad", "meaning": "senang", "category": "Noun"}, {"word": "allow", "meaning": "mengizinkan", "category": "Noun"}, {"word": "charge", "meaning": "biaya", "category": "Noun"}, {"word": "suit", "meaning": "jas", "category": "Noun"}, {"word": "current", "meaning": "saat ini", "category": "Adjective"}, {"word": "lift", "meaning": "mengangkat", "category": "Noun"}, {"word": "offer", "meaning": "menawarkan", "category": "Noun"}, {"word": "chick", "meaning": "anak ayam", "category": "Noun"}, {"word": "enemy", "meaning": "musuh", "category": "Noun"}, {"word": "particular", "meaning": "khusus", "category": "Adjective"}, {"word": "occur", "meaning": "terjadi", "category": "Noun"}, {"word": "opposite", "meaning": "kebalikan", "category": "Noun"}, {"word": "spread", "meaning": "menyebar", "category": "Verb"}, {"word": "arrange", "meaning": "mengatur", "category": "Verb"}, {"word": "invent", "meaning": "menemukan", "category": "Verb"}, {"word": "meant", "meaning": "berarti", "category": "Verb"}, {"word": "born", "meaning": "lahir", "category": "Verb"}, {"word": "determine", "meaning": "menentukan", "category": "Verb"}];
const DB_ID = [{"word": "memerintah", "meaning": "govern"}, {"word": "huruf vokal", "meaning": "vowel"}, {"word": "kata benda", "meaning": "noun"}, {"word": "pola", "meaning": "pattern"}, {"word": "angka", "meaning": "figure"}, {"word": "pasti", "meaning": "certain"}, {"word": "ilmu pengetahuan", "meaning": "science"}, {"word": "mesin", "meaning": "machine"}, {"word": "contoh", "meaning": "example"}, {"word": "melayani", "meaning": "serve"}, {"word": "muncul", "meaning": "appear"}, {"word": "menuju", "meaning": "toward"}, {"word": "beberapa", "meaning": "several"}, {"word": "dasar", "meaning": "base"}, {"word": "tanda", "meaning": "mark"}, {"word": "aturan", "meaning": "rule"}, {"word": "pemberitahuan", "meaning": "notice"}, {"word": "kekuatan", "meaning": "power"}, {"word": "pusat", "meaning": "center"}, {"word": "mengandung", "meaning": "contain"}, {"word": "biasa", "meaning": "usual"}, {"word": "mengembangkan", "meaning": "develop"}, {"word": "langsung", "meaning": "direct"}, {"word": "mengukur", "meaning": "measure"}, {"word": "menghasilkan", "meaning": "produce"}, {"word": "produk", "meaning": "product"}, {"word": "mengalikan", "meaning": "multiply"}, {"word": "lengkap", "meaning": "complete"}, {"word": "permukaan", "meaning": "surface"}, {"word": "catatan", "meaning": "record"}, {"word": "mungkin", "meaning": "possible"}, {"word": "keajaiban", "meaning": "wonder"}, {"word": "menyamakan", "meaning": "equate"}, {"word": "minat", "meaning": "interest"}, {"word": "mencapai", "meaning": "reach"}, {"word": "jauh", "meaning": "distant"}, {"word": "mempertimbangkan", "meaning": "consider"}, {"word": "abad", "meaning": "century"}, {"word": "bahasa", "meaning": "language"}, {"word": "di antara", "meaning": "among"}, {"word": "meskipun", "meaning": "though"}, {"word": "memutuskan", "meaning": "decide"}, {"word": "masalah", "meaning": "problem"}, {"word": "kemungkinan", "meaning": "probable"}, {"word": "bagian", "meaning": "section"}, {"word": "hutan", "meaning": "forest"}, {"word": "kejutan", "meaning": "surprise"}, {"word": "latihan", "meaning": "exercise"}, {"word": "bidang", "meaning": "field"}, {"word": "istirahat", "meaning": "rest"}, {"word": "benar", "meaning": "correct"}, {"word": "mampu", "meaning": "able"}, {"word": "keindahan", "meaning": "beauty"}, {"word": "cukup", "meaning": "enough"}, {"word": "polos", "meaning": "plain"}, {"word": "berdiri", "meaning": "stood"}, {"word": "depan", "meaning": "front"}, {"word": "siap", "meaning": "ready"}, {"word": "cepat", "meaning": "quick"}, {"word": "lautan", "meaning": "ocean"}, {"word": "hangat", "meaning": "warm"}, {"word": "menit", "meaning": "minute"}, {"word": "kuat", "meaning": "strong"}, {"word": "di belakang", "meaning": "behind"}, {"word": "jelas", "meaning": "clear"}, {"word": "fakta", "meaning": "fact"}, {"word": "jalan", "meaning": "street"}, {"word": "pendek", "meaning": "short"}, {"word": "tidak ada", "meaning": "nothing"}, {"word": "kursus", "meaning": "course"}, {"word": "angin", "meaning": "wind"}, {"word": "terjadi", "meaning": "happen"}, {"word": "kapal", "meaning": "ship"}, {"word": "dalam", "meaning": "deep"}, {"word": "pulau", "meaning": "island"}, {"word": "sibuk", "meaning": "busy"}, {"word": "tertawa", "meaning": "laugh"}, {"word": "meninggalkan", "meaning": "leave"}, {"word": "setengah", "meaning": "half"}, {"word": "penuh", "meaning": "full"}, {"word": "tanah", "meaning": "soil"}, {"word": "mesin", "meaning": "engine"}, {"word": "bervariasi", "meaning": "vary"}, {"word": "nilai", "meaning": "value"}, {"word": "menetap", "meaning": "settle"}, {"word": "berat", "meaning": "weight"}, {"word": "umum", "meaning": "general"}, {"word": "menggembirakan", "meaning": "excite"}, {"word": "indera", "meaning": "sense"}, {"word": "termasuk", "meaning": "include"}, {"word": "membagi", "meaning": "divide"}, {"word": "alasan", "meaning": "reason"}, {"word": "mewakili", "meaning": "represent"}, {"word": "mengamati", "meaning": "observe"}, {"word": "wilayah", "meaning": "region"}, {"word": "negara", "meaning": "nation"}, {"word": "orang", "meaning": "person"}, {"word": "selalu", "meaning": "always"}, {"word": "uang", "meaning": "money"}, {"word": "melawan", "meaning": "against"}, {"word": "gunung", "meaning": "mountain"}, {"word": "perang", "meaning": "war"}, {"word": "memulai", "meaning": "begin"}, {"word": "meletakkan", "meaning": "lay"}, {"word": "keduanya", "meaning": "both"}, {"word": "sering", "meaning": "often"}, {"word": "surat", "meaning": "letter"}, {"word": "membawa", "meaning": "carry"}, {"word": "suara", "meaning": "voice"}, {"word": "memimpin", "meaning": "lead"}, {"word": "gagasan", "meaning": "idea"}, {"word": "menekan", "meaning": "press"}, {"word": "dekat", "meaning": "close"}, {"word": "nyata", "meaning": "real"}, {"word": "di bawah", "meaning": "under"}, {"word": "utara", "meaning": "north"}, {"word": "keadaan", "meaning": "state"}, {"word": "antara", "meaning": "between"}, {"word": "pikiran", "meaning": "thought"}, {"word": "menutupi", "meaning": "cover"}, {"word": "tanaman", "meaning": "plant"}, {"word": "di atas", "meaning": "over"}, {"word": "telah", "meaning": "been"}, {"word": "mengambil", "meaning": "take"}, {"word": "membuat", "meaning": "made"}, {"word": "melihat", "meaning": "saw"}, {"word": "memudahkan", "meaning": "ease"}, {"word": "menarik", "meaning": "pull"}, {"word": "pasangan", "meaning": "pair"}, {"word": "lain", "meaning": "else"}, {"word": "merasa", "meaning": "felt"}, {"word": "pertanian", "meaning": "farm"}, {"word": "tumbuh", "meaning": "grow"}, {"word": "pohon", "meaning": "tree"}, {"word": "mendengar", "meaning": "hear"}, {"word": "tampak", "meaning": "seem"}, {"word": "memberi", "meaning": "give"}, {"word": "sedikit", "meaning": "little"}, {"word": "sementara", "meaning": "while"}, {"word": "mendapatkan", "meaning": "got"}, {"word": "jatuh", "meaning": "fall"}, {"word": "eksperimen", "meaning": "experiment"}, {"word": "perdagangan", "meaning": "trade"}, {"word": "menerima", "meaning": "receive"}, {"word": "tepat", "meaning": "exact"}, {"word": "cuaca", "meaning": "weather"}, {"word": "juta", "meaning": "million"}, {"word": "skala", "meaning": "scale"}, {"word": "panjang", "meaning": "length"}, {"word": "suhu", "meaning": "temperature"}, {"word": "pecahan", "meaning": "fraction"}, {"word": "membuktikan", "meaning": "prove"}, {"word": "tunggal", "meaning": "single"}, {"word": "besi", "meaning": "iron"}, {"word": "lipatan", "meaning": "crease"}, {"word": "diam", "meaning": "silent"}, {"word": "lurus", "meaning": "straight"}, {"word": "tenang", "meaning": "quiet"}, {"word": "bawah", "meaning": "bottom"}, {"word": "tepi", "meaning": "edge"}, {"word": "kecuali", "meaning": "except"}, {"word": "tertulis", "meaning": "written"}, {"word": "hadir", "meaning": "present"}, {"word": "pantai", "meaning": "coast"}, {"word": "berat", "meaning": "heavy"}, {"word": "ukuran", "meaning": "size"}, {"word": "berbohong", "meaning": "lie"}, {"word": "kasus", "meaning": "case"}, {"word": "memilih", "meaning": "pick"}, {"word": "tiba-tiba", "meaning": "sudden"}, {"word": "menghitung", "meaning": "count"}, {"word": "keras", "meaning": "loud"}, {"word": "berburu", "meaning": "hunt"}, {"word": "naik", "meaning": "ride"}, {"word": "membayar", "meaning": "pay"}, {"word": "gaun", "meaning": "dress"}, {"word": "kecil", "meaning": "tiny"}, {"word": "memanjat", "meaning": "climb"}, {"word": "sendirian", "meaning": "lone"}, {"word": "miskin", "meaning": "poor"}, {"word": "menangkap", "meaning": "catch"}, {"word": "datar", "meaning": "flat"}, {"word": "kegembiraan", "meaning": "joy"}, {"word": "kulit", "meaning": "skin"}, {"word": "liar", "meaning": "wild"}, {"word": "lubang", "meaning": "hole"}, {"word": "menyimpan", "meaning": "kept"}, {"word": "kantor", "meaning": "office"}, {"word": "tanda", "meaning": "sign"}, {"word": "paling sedikit", "meaning": "least"}, {"word": "masalah", "meaning": "trouble"}, {"word": "terang", "meaning": "bright"}, {"word": "berteriak", "meaning": "shout"}, {"word": "benih", "meaning": "seed"}, {"word": "menunjukkan", "meaning": "indicate"}, {"word": "memerlukan", "meaning": "require"}, {"word": "terpisah", "meaning": "separate"}, {"word": "menempatkan", "meaning": "locate"}, {"word": "menyediakan", "meaning": "provide"}, {"word": "memasok", "meaning": "supply"}, {"word": "mengumpulkan", "meaning": "collect"}, {"word": "mempersiapkan", "meaning": "prepare"}, {"word": "melindungi", "meaning": "protect"}, {"word": "mengharapkan", "meaning": "expect"}, {"word": "menyarankan", "meaning": "suggest"}, {"word": "menggambarkan", "meaning": "describe"}, {"word": "membayangkan", "meaning": "imagine"}, {"word": "meregangkan", "meaning": "stretch"}, {"word": "mengalir", "meaning": "flow"}, {"word": "sama", "meaning": "equal"}, {"word": "melempar", "meaning": "throw"}, {"word": "memakai", "meaning": "wear"}, {"word": "berbagi", "meaning": "share"}, {"word": "membentuk", "meaning": "form"}, {"word": "meningkatkan", "meaning": "improve"}, {"word": "pengalaman", "meaning": "experience"}, {"word": "benua", "meaning": "continent"}, {"word": "ibu kota", "meaning": "capital"}, {"word": "kesempatan", "meaning": "chance"}, {"word": "beruang", "meaning": "bear"}, {"word": "berharap", "meaning": "hope"}, {"word": "aneh", "meaning": "strange"}, {"word": "meniup", "meaning": "blow"}, {"word": "akar", "meaning": "root"}, {"word": "mencampur", "meaning": "mix"}, {"word": "menyelesaikan", "meaning": "solve"}, {"word": "menulis", "meaning": "write"}, {"word": "apakah", "meaning": "whether"}, {"word": "tersesat", "meaning": "lost"}, {"word": "mendorong", "meaning": "push"}, {"word": "akan", "meaning": "shall"}, {"word": "dikirim", "meaning": "sent"}, {"word": "diadakan", "meaning": "held"}, {"word": "memasak", "meaning": "cook"}, {"word": "wajar", "meaning": "fair"}, {"word": "salah satu", "meaning": "either"}, {"word": "aman", "meaning": "safe"}, {"word": "bising", "meaning": "noise"}, {"word": "bersinar", "meaning": "shine"}, {"word": "milik siapa", "meaning": "whose"}, {"word": "mengulangi", "meaning": "repeat"}, {"word": "berbicara", "meaning": "spoke"}, {"word": "kemarahan", "meaning": "anger"}, {"word": "cocok", "meaning": "match"}, {"word": "tidak akan", "meaning": "wont"}, {"word": "takut", "meaning": "afraid"}, {"word": "sangat besar", "meaning": "huge"}, {"word": "bahaya", "meaning": "danger"}, {"word": "tebal", "meaning": "thick"}, {"word": "ke depan", "meaning": "forward"}, {"word": "mirip", "meaning": "similar"}, {"word": "menebak", "meaning": "guess"}, {"word": "perlu", "meaning": "necessary"}, {"word": "tajam", "meaning": "sharp"}, {"word": "membeli", "meaning": "bought"}, {"word": "nada", "meaning": "pitch"}, {"word": "tetangga", "meaning": "neighbor"}, {"word": "lebih", "meaning": "rather"}, {"word": "kerumunan", "meaning": "crowd"}, {"word": "tali", "meaning": "rope"}, {"word": "jagung", "meaning": "corn"}, {"word": "terpeleset", "meaning": "slip"}, {"word": "membandingkan", "meaning": "compare"}, {"word": "mimpi", "meaning": "dream"}, {"word": "benang", "meaning": "string"}, {"word": "bergantung", "meaning": "depend"}, {"word": "memberi makan", "meaning": "feed"}, {"word": "daging", "meaning": "meat"}, {"word": "menggosok", "meaning": "rub"}, {"word": "terkenal", "meaning": "famous"}, {"word": "mencium bau", "meaning": "smell"}, {"word": "maupun", "meaning": "nor"}, {"word": "penglihatan", "meaning": "sight"}, {"word": "tipis", "meaning": "thin"}, {"word": "tiba", "meaning": "arrive"}, {"word": "jalur", "meaning": "track"}, {"word": "buru-buru", "meaning": "hurry"}, {"word": "milikku", "meaning": "mine"}, {"word": "mengikat", "meaning": "tie"}, {"word": "bantuan", "meaning": "favor"}, {"word": "utama", "meaning": "major"}, {"word": "menghabiskan", "meaning": "spend"}, {"word": "senang", "meaning": "glad"}, {"word": "mengizinkan", "meaning": "allow"}, {"word": "biaya", "meaning": "charge"}, {"word": "jas", "meaning": "suit"}, {"word": "saat ini", "meaning": "current"}, {"word": "mengangkat", "meaning": "lift"}, {"word": "menawarkan", "meaning": "offer"}, {"word": "anak ayam", "meaning": "chick"}, {"word": "musuh", "meaning": "enemy"}, {"word": "khusus", "meaning": "particular"}, {"word": "kebalikan", "meaning": "opposite"}, {"word": "menyebar", "meaning": "spread"}, {"word": "mengatur", "meaning": "arrange"}, {"word": "menemukan", "meaning": "invent"}, {"word": "berarti", "meaning": "meant"}, {"word": "lahir", "meaning": "born"}, {"word": "menentukan", "meaning": "determine"}];
const INIT_ARTICLES = [];
const INIT_AV = [];
const INIT_QUIZ = [];
const DB_AWL = [{"en":"analyse","id":"menganalisis","category":"Verb"},{"en":"approach","id":"pendekatan","category":"Noun"},{"en":"assess","id":"menilai","category":"Verb"},{"en":"assume","id":"mengasumsikan","category":"Verb"},{"en":"authority","id":"otoritas","category":"Noun"},{"en":"available","id":"tersedia","category":"Adjective"},{"en":"benefit","id":"manfaat","category":"Noun"},{"en":"concept","id":"konsep","category":"Noun"},{"en":"consist","id":"terdiri","category":"Verb"},{"en":"constitute","id":"membentuk","category":"Verb"},{"en":"contract","id":"kontrak","category":"Noun"},{"en":"create","id":"menciptakan","category":"Verb"},{"en":"define","id":"mendefinisikan","category":"Verb"},{"en":"derive","id":"mendapatkan","category":"Verb"},{"en":"distribute","id":"mendistribusikan","category":"Verb"},{"en":"environment","id":"lingkungan","category":"Noun"},{"en":"establish","id":"mendirikan","category":"Verb"},{"en":"estimate","id":"memperkirakan","category":"Verb"},{"en":"evident","id":"jelas","category":"Adjective"},{"en":"finance","id":"keuangan","category":"Noun"},{"en":"formula","id":"rumus","category":"Noun"},{"en":"identify","id":"mengidentifikasi","category":"Verb"},{"en":"income","id":"pendapatan","category":"Noun"},{"en":"indicate","id":"menunjukkan","category":"Verb"},{"en":"interpret","id":"menafsirkan","category":"Verb"},{"en":"involve","id":"melibatkan","category":"Verb"},{"en":"issue","id":"isu","category":"Noun"},{"en":"labour","id":"tenaga kerja","category":"Noun"},{"en":"legislate","id":"membuat undang-undang","category":"Verb"},{"en":"major","id":"utama","category":"Adjective"},{"en":"occur","id":"terjadi","category":"Verb"},{"en":"policy","id":"kebijakan","category":"Noun"},{"en":"principle","id":"prinsip","category":"Noun"},{"en":"proceed","id":"melanjutkan","category":"Verb"},{"en":"require","id":"memerlukan","category":"Verb"},{"en":"research","id":"penelitian","category":"Noun"},{"en":"respond","id":"merespon","category":"Verb"},{"en":"role","id":"peran","category":"Noun"},{"en":"section","id":"bagian","category":"Noun"},{"en":"similar","id":"mirip","category":"Adjective"},{"en":"source","id":"sumber","category":"Noun"},{"en":"vary","id":"bervariasi","category":"Verb"},{"en":"achieve","id":"mencapai","category":"Verb"},{"en":"acquire","id":"memperoleh","category":"Verb"},{"en":"administrate","id":"mengadministrasikan","category":"Verb"},{"en":"affect","id":"mempengaruhi","category":"Verb"},{"en":"appropriate","id":"sesuai","category":"Adjective"},{"en":"assist","id":"membantu","category":"Verb"},{"en":"chapter","id":"bab","category":"Noun"},{"en":"compute","id":"menghitung","category":"Verb"},{"en":"conclude","id":"menyimpulkan","category":"Verb"},{"en":"conduct","id":"melakukan","category":"Verb"},{"en":"consequent","id":"konsekuen","category":"Adjective"},{"en":"construct","id":"membangun","category":"Verb"},{"en":"consume","id":"mengkonsumsi","category":"Verb"},{"en":"culture","id":"budaya","category":"Noun"},{"en":"distinct","id":"berbeda","category":"Adjective"},{"en":"element","id":"elemen","category":"Noun"},{"en":"equate","id":"menyamakan","category":"Verb"},{"en":"evaluate","id":"mengevaluasi","category":"Verb"},{"en":"final","id":"akhir","category":"Adjective"},{"en":"impact","id":"dampak","category":"Noun"},{"en":"institute","id":"institut","category":"Noun"},{"en":"invest","id":"berinvestasi","category":"Verb"},{"en":"journal","id":"jurnal","category":"Noun"},{"en":"maintain","id":"mempertahankan","category":"Verb"},{"en":"obtain","id":"mendapatkan","category":"Verb"},{"en":"participate","id":"berpartisipasi","category":"Verb"},{"en":"perceive","id":"mempersepsikan","category":"Verb"},{"en":"previous","id":"sebelumnya","category":"Adjective"},{"en":"primary","id":"utama","category":"Adjective"},{"en":"purchase","id":"pembelian","category":"Noun"},{"en":"range","id":"rentang","category":"Noun"},{"en":"region","id":"wilayah","category":"Noun"},{"en":"regulate","id":"mengatur","category":"Verb"},{"en":"reside","id":"bertempat tinggal","category":"Verb"},{"en":"resource","id":"sumber daya","category":"Noun"},{"en":"restrict","id":"membatasi","category":"Verb"},{"en":"secure","id":"mengamankan","category":"Verb"},{"en":"seek","id":"mencari","category":"Verb"},{"en":"select","id":"memilih","category":"Verb"},{"en":"site","id":"lokasi","category":"Noun"},{"en":"circumstance","id":"keadaan","category":"Noun"},{"en":"compensate","id":"mengganti rugi","category":"Verb"},{"en":"consent","id":"persetujuan","category":"Noun"},{"en":"considerable","id":"cukup besar","category":"Adjective"},{"en":"constant","id":"konstan","category":"Adjective"},{"en":"constrain","id":"membatasi","category":"Verb"},{"en":"contribute","id":"berkontribusi","category":"Verb"},{"en":"coordinate","id":"mengoordinasikan","category":"Verb"},{"en":"core","id":"inti","category":"Noun"},{"en":"corporate","id":"perusahaan","category":"Adjective"},{"en":"correspond","id":"berkorespondensi","category":"Verb"},{"en":"deduce","id":"menyimpulkan","category":"Verb"},{"en":"demonstrate","id":"mendemonstrasikan","category":"Verb"},{"en":"dominate","id":"mendominasi","category":"Verb"},{"en":"emphasis","id":"penekanan","category":"Noun"},{"en":"ensure","id":"memastikan","category":"Verb"},{"en":"exclude","id":"mengecualikan","category":"Verb"},{"en":"framework","id":"kerangka kerja","category":"Noun"},{"en":"fund","id":"dana","category":"Noun"},{"en":"illustrate","id":"mengilustrasikan","category":"Verb"},{"en":"immigrate","id":"berimigrasi","category":"Verb"},{"en":"imply","id":"menyiratkan","category":"Verb"},{"en":"initial","id":"awal","category":"Adjective"},{"en":"instance","id":"contoh","category":"Noun"},{"en":"interact","id":"berinteraksi","category":"Verb"},{"en":"justify","id":"membenarkan","category":"Verb"},{"en":"layer","id":"lapisan","category":"Noun"},{"en":"link","id":"tautan","category":"Noun"},{"en":"locate","id":"menemukan lokasi","category":"Verb"},{"en":"maximise","id":"memaksimalkan","category":"Verb"},{"en":"minor","id":"kecil","category":"Adjective"},{"en":"negate","id":"meniadakan","category":"Verb"},{"en":"outcome","id":"hasil","category":"Noun"},{"en":"partner","id":"mitra","category":"Noun"},{"en":"philosophy","id":"filsafat","category":"Noun"},{"en":"physical","id":"fisik","category":"Adjective"},{"en":"publish","id":"menerbitkan","category":"Verb"},{"en":"react","id":"bereaksi","category":"Verb"},{"en":"register","id":"mendaftar","category":"Verb"},{"en":"rely","id":"bergantung","category":"Verb"},{"en":"remove","id":"menghapus","category":"Verb"},{"en":"scheme","id":"skema","category":"Noun"},{"en":"sequence","id":"urutan","category":"Noun"},{"en":"shift","id":"pergeseran","category":"Noun"},{"en":"specify","id":"menentukan","category":"Verb"},{"en":"sufficient","id":"cukup","category":"Adjective"},{"en":"task","id":"tugas","category":"Noun"},{"en":"adequate","id":"memadai","category":"Adjective"},{"en":"annual","id":"tahunan","category":"Adjective"},{"en":"apparent","id":"tampak","category":"Adjective"},{"en":"approximate","id":"kira-kira","category":"Adjective"},{"en":"attitude","id":"sikap","category":"Noun"},{"en":"civil","id":"sipil","category":"Adjective"},{"en":"commit","id":"melakukan","category":"Verb"},{"en":"communicate","id":"berkomunikasi","category":"Verb"},{"en":"concentrate","id":"berkonsentrasi","category":"Verb"},{"en":"confer","id":"memberikan","category":"Verb"},{"en":"contrast","id":"kontras","category":"Noun"},{"en":"cycle","id":"siklus","category":"Noun"},{"en":"despite","id":"meskipun","category":"Preposition"},{"en":"emerge","id":"muncul","category":"Verb"},{"en":"error","id":"kesalahan","category":"Noun"},{"en":"goal","id":"tujuan","category":"Noun"},{"en":"grant","id":"hibah","category":"Noun"},{"en":"hence","id":"karena itu","category":"Adverb"},{"en":"hypothesis","id":"hipotesis","category":"Noun"},{"en":"implement","id":"menerapkan","category":"Verb"},{"en":"implicate","id":"melibatkan","category":"Verb"},{"en":"impose","id":"memaksakan","category":"Verb"},{"en":"integrate","id":"mengintegrasikan","category":"Verb"},{"en":"investigate","id":"menyelidiki","category":"Verb"},{"en":"job","id":"pekerjaan","category":"Noun"},{"en":"mechanism","id":"mekanisme","category":"Noun"},{"en":"obvious","id":"jelas","category":"Adjective"},{"en":"occupy","id":"menempati","category":"Verb"},{"en":"option","id":"pilihan","category":"Noun"},{"en":"output","id":"keluaran","category":"Noun"},{"en":"overall","id":"keseluruhan","category":"Adjective"},{"en":"parallel","id":"paralel","category":"Adjective"},{"en":"phase","id":"fase","category":"Noun"},{"en":"predict","id":"memprediksi","category":"Verb"},{"en":"principal","id":"kepala sekolah","category":"Noun"},{"en":"prior","id":"sebelumnya","category":"Adjective"},{"en":"promote","id":"mempromosikan","category":"Verb"},{"en":"regime","id":"rezim","category":"Noun"},{"en":"resolve","id":"menyelesaikan","category":"Verb"},{"en":"retain","id":"mempertahankan","category":"Verb"},{"en":"series","id":"seri","category":"Noun"},{"en":"statistic","id":"statistik","category":"Noun"},{"en":"status","id":"status","category":"Noun"},{"en":"stress","id":"stres","category":"Noun"},{"en":"subsequent","id":"berikutnya","category":"Adjective"},{"en":"sum","id":"jumlah","category":"Noun"},{"en":"summary","id":"ringkasan","category":"Noun"},{"en":"undertake","id":"melakukan","category":"Verb"},{"en":"adjust","id":"menyesuaikan","category":"Verb"},{"en":"alter","id":"mengubah","category":"Verb"},{"en":"amend","id":"mengamandemen","category":"Verb"},{"en":"aware","id":"sadar","category":"Adjective"},{"en":"challenge","id":"tantangan","category":"Noun"},{"en":"clause","id":"klausul","category":"Noun"},{"en":"compound","id":"senyawa","category":"Noun"},{"en":"consult","id":"berkonsultasi","category":"Verb"},{"en":"decline","id":"menurun","category":"Verb"},{"en":"discrete","id":"diskrit","category":"Adjective"},{"en":"enable","id":"memungkinkan","category":"Verb"},{"en":"enforce","id":"menegakkan","category":"Verb"},{"en":"entity","id":"entitas","category":"Noun"},{"en":"equivalent","id":"ekuivalen","category":"Adjective"},{"en":"evolve","id":"berevolusi","category":"Verb"},{"en":"expand","id":"memperluas","category":"Verb"},{"en":"expose","id":"mengekspos","category":"Verb"},{"en":"generate","id":"menghasilkan","category":"Verb"},{"en":"generation","id":"generasi","category":"Noun"},{"en":"image","id":"citra","category":"Noun"},{"en":"modify","id":"memodifikasi","category":"Verb"},{"en":"network","id":"jaringan","category":"Noun"},{"en":"notion","id":"gagasan","category":"Noun"},{"en":"orient","id":"berorientasi","category":"Verb"},{"en":"precise","id":"presisi","category":"Adjective"},{"en":"prime","id":"prima","category":"Adjective"},{"en":"pursue","id":"mengejar","category":"Verb"},{"en":"reject","id":"menolak","category":"Verb"},{"en":"revenue","id":"pendapatan","category":"Noun"},{"en":"style","id":"gaya","category":"Noun"},{"en":"substitute","id":"pengganti","category":"Noun"},{"en":"sustain","id":"mempertahankan","category":"Verb"},{"en":"welfare","id":"kesejahteraan","category":"Noun"},{"en":"whereas","id":"sedangkan","category":"Conjunction"},{"en":"acknowledge","id":"mengakui","category":"Verb"},{"en":"allocate","id":"mengalokasikan","category":"Verb"},{"en":"assign","id":"menugaskan","category":"Verb"},{"en":"attach","id":"melampirkan","category":"Verb"},{"en":"author","id":"penulis","category":"Noun"},{"en":"bond","id":"obligasi","category":"Noun"},{"en":"brief","id":"singkat","category":"Adjective"},{"en":"cite","id":"mengutip","category":"Verb"},{"en":"cooperate","id":"bekerja sama","category":"Verb"},{"en":"display","id":"menampilkan","category":"Verb"},{"en":"diverse","id":"beragam","category":"Adjective"},{"en":"enhance","id":"meningkatkan","category":"Verb"},{"en":"estate","id":"perkebunan","category":"Noun"},{"en":"exceed","id":"melebihi","category":"Verb"},{"en":"expert","id":"ahli","category":"Noun"},{"en":"fee","id":"biaya","category":"Noun"},{"en":"furthermore","id":"selain itu","category":"Adverb"},{"en":"ignorant","id":"bodoh","category":"Adjective"},{"en":"inhibit","id":"menghambat","category":"Verb"},{"en":"initiate","id":"memulai","category":"Verb"},{"en":"lecture","id":"kuliah","category":"Noun"},{"en":"migrate","id":"bermigrasi","category":"Verb"},{"en":"ministry","id":"kementerian","category":"Noun"},{"en":"nevertheless","id":"namun","category":"Adverb"},{"en":"overseas","id":"luar negeri","category":"Adjective"},{"en":"precede","id":"mendahului","category":"Verb"},{"en":"presume","id":"menganggap","category":"Verb"},{"en":"recover","id":"pulih","category":"Verb"},{"en":"reveal","id":"mengungkapkan","category":"Verb"},{"en":"trace","id":"jejak","category":"Noun"},{"en":"underlie","id":"mendasari","category":"Verb"},{"en":"utilise","id":"memanfaatkan","category":"Verb"},{"en":"adapt","id":"beradaptasi","category":"Verb"},{"en":"adult","id":"dewasa","category":"Noun"},{"en":"advocate","id":"memperjuangkan","category":"Noun"},{"en":"aid","id":"bantuan","category":"Noun"},{"en":"channel","id":"saluran","category":"Noun"},{"en":"chemical","id":"kimia","category":"Noun"},{"en":"comprise","id":"terdiri dari","category":"Verb"},{"en":"contrary","id":"sebaliknya","category":"Adjective"},{"en":"convert","id":"mengonversi","category":"Verb"},{"en":"couple","id":"pasangan","category":"Noun"},{"en":"definite","id":"pasti/jelas","category":"Adjective"},{"en":"deny","id":"menyangkal","category":"Verb"},{"en":"differentiate","id":"membedakan","category":"Verb"},{"en":"dispose","id":"membuang","category":"Verb"},{"en":"eliminate","id":"mengeliminasi","category":"Verb"},{"en":"equip","id":"melengkapi","category":"Verb"},{"en":"extract","id":"mengekstrak","category":"Verb"},{"en":"file","id":"berkas","category":"Noun"},{"en":"finite","id":"terbatas","category":"Adjective"},{"en":"grade","id":"nilai","category":"Noun"},{"en":"infer","id":"menyimpulkan","category":"Verb"},{"en":"insert","id":"menyisipkan","category":"Verb"},{"en":"prohibit","id":"melarang","category":"Verb"},{"en":"quote","id":"kutipan","category":"Noun"},{"en":"release","id":"melepaskan","category":"Verb"},{"en":"reverse","id":"membalikkan","category":"Verb"},{"en":"sole","id":"tunggal","category":"Adjective"},{"en":"somewhat","id":"agak","category":"Adverb"},{"en":"submit","id":"menyerahkan","category":"Verb"},{"en":"successor","id":"penerus","category":"Noun"},{"en":"survive","id":"bertahan","category":"Verb"},{"en":"ultimate","id":"penghabisan","category":"Adjective"},{"en":"visible","id":"terlihat","category":"Adjective"},{"en":"voluntary","id":"sukarela","category":"Adjective"},{"en":"abandon","id":"meninggalkan","category":"Verb"},{"en":"accompany","id":"menemani","category":"Verb"},{"en":"append","id":"menambahkan","category":"Verb"},{"en":"appreciate","id":"menghargai","category":"Verb"},{"en":"automate","id":"mengotomatisasi","category":"Verb"},{"en":"chart","id":"bagan","category":"Noun"},{"en":"complement","id":"melengkapi","category":"Verb"},{"en":"conform","id":"mematuhi","category":"Verb"},{"en":"contradict","id":"bertentangan dengan","category":"Verb"},{"en":"currency","id":"mata uang","category":"Noun"},{"en":"denote","id":"menandakan","category":"Verb"},{"en":"deviate","id":"menyimpang","category":"Verb"},{"en":"displace","id":"menggusur","category":"Verb"},{"en":"eventual","id":"akhirnya","category":"Adjective"},{"en":"guideline","id":"pedoman","category":"Noun"},{"en":"highlight","id":"menyoroti","category":"Verb"},{"en":"induce","id":"menginduksi","category":"Verb"},{"en":"inevitable","id":"tak bisa dihindari","category":"Adjective"},{"en":"inspect","id":"memeriksa","category":"Verb"},{"en":"minimise","id":"meminimalkan","category":"Verb"},{"en":"offset","id":"mengimbangi","category":"Verb"},{"en":"practitioner","id":"praktisi","category":"Noun"},{"en":"predominant","id":"utama","category":"Adjective"},{"en":"reinforce","id":"memperkuat","category":"Verb"},{"en":"restore","id":"memulihkan","category":"Verb"},{"en":"tense","id":"tegang","category":"Adjective"},{"en":"terminate","id":"mengakhiri","category":"Verb"},{"en":"thereby","id":"dengan demikian","category":"Adverb"},{"en":"uniform","id":"seragam","category":"Noun"},{"en":"vehicle","id":"kendaraan","category":"Noun"},{"en":"widespread","id":"meluas","category":"Adjective"},{"en":"assure","id":"meyakinkan","category":"Verb"},{"en":"attain","id":"mencapai","category":"Verb"},{"en":"behalf","id":"nama (atas nama)","category":"Noun"},{"en":"bulk","id":"massal","category":"Noun"},{"en":"cease","id":"berhenti","category":"Verb"},{"en":"coincide","id":"bertepatan","category":"Verb"},{"en":"commence","id":"memulai","category":"Verb"},{"en":"compatible","id":"cocok","category":"Adjective"},{"en":"concurrent","id":"bersamaan","category":"Adjective"},{"en":"confine","id":"membatasi","category":"Verb"},{"en":"converse","id":"bercakap-cakap","category":"Verb"},{"en":"device","id":"perangkat","category":"Noun"},{"en":"devote","id":"mencurahkan","category":"Verb"},{"en":"diminish","id":"mengurangi","category":"Verb"},{"en":"erode","id":"mengikis","category":"Verb"},{"en":"found","id":"mendirikan","category":"Verb"},{"en":"inherent","id":"melekat","category":"Adjective"},{"en":"insight","id":"wawasan","category":"Noun"},{"en":"intermediate","id":"menengah","category":"Adjective"},{"en":"mature","id":"dewasa","category":"Adjective"},{"en":"mediate","id":"menjadi perantara","category":"Verb"},{"en":"overlap","id":"tumpang tindih","category":"Verb"},{"en":"preliminary","id":"pendahuluan","category":"Adjective"},{"en":"refine","id":"memurnikan","category":"Verb"},{"en":"relax","id":"bersantai","category":"Verb"},{"en":"restrain","id":"menahan","category":"Verb"},{"en":"rigid","id":"kaku","category":"Adjective"},{"en":"sphere","id":"lapisan","category":"Noun"},{"en":"subordinate","id":"bawahan","category":"Noun"},{"en":"suspend","id":"menangguhkan","category":"Verb"},{"en":"temporary","id":"sementara","category":"Adjective"},{"en":"trigger","id":"memicu","category":"Verb"},{"en":"unify","id":"menyatukan","category":"Verb"},{"en":"violate","id":"melanggar","category":"Verb"},{"en":"vision","id":"penglihatan","category":"Noun"},{"en":"adjacent","id":"berdekatan","category":"Adjective"},{"en":"albeit","id":"meskipun","category":"Conjunction"},{"en":"assemble","id":"merakit","category":"Verb"},{"en":"collapse","id":"runtuh","category":"Verb"},{"en":"conceive","id":"mengkonsepsi","category":"Verb"},{"en":"convince","id":"meyakinkan","category":"Verb"},{"en":"depress","id":"menekan","category":"Verb"},{"en":"encounter","id":"bertemu","category":"Verb"},{"en":"enormous","id":"sangat besar","category":"Adjective"},{"en":"forthcoming","id":"mendatang","category":"Adjective"},{"en":"incline","id":"cenderung","category":"Verb"},{"en":"invoke","id":"memohon","category":"Verb"},{"en":"levy","id":"memungut","category":"Verb"},{"en":"likewise","id":"demikian juga","category":"Adverb"},{"en":"nonetheless","id":"namun","category":"Adverb"},{"en":"notwithstanding","id":"meskipun","category":"Preposition"},{"en":"odd","id":"aneh","category":"Adjective"},{"en":"ongoing","id":"berkelanjutan","category":"Adjective"},{"en":"persist","id":"bertahan","category":"Verb"},{"en":"pose","id":"mengajukan","category":"Verb"},{"en":"reluctance","id":"keengganan","category":"Noun"},{"en":"so-called","id":"apa yang disebut","category":"Adjective"},{"en":"straightforward","id":"langsung","category":"Adjective"},{"en":"undergo","id":"mengalami","category":"Verb"},{"en":"whereby","id":"dimana","category":"Conjunction"}];
// International/cognate words whose Indonesian gloss is only a direct loanword.
// They are kept in DB_AWL for traceability, but excluded from the AWL quiz pool
// because they do not provide enough translation practice for Indonesian learners.
const AWL_DIRECT_COGNATES = new Set([
  "analyse", "assume", "authority", "concept", "contract", "define", "distribute",
  "identify", "issue", "principle", "respond", "vary", "administrate", "consequent",
  "consume", "element", "evaluate", "institute", "invest", "journal", "participate",
  "perceive", "constant", "contribute", "coordinate", "correspond", "demonstrate",
  "dominate", "illustrate", "immigrate", "interact", "maximise", "physical", "react",
  "register", "scheme", "sequence", "civil", "communicate", "concentrate", "contrast",
  "cycle", "hypothesis", "implement", "integrate", "mechanism", "option", "output",
  "parallel", "phase", "predict", "promote", "regime", "series", "statistic", "status",
  "stress", "amend", "clause", "compound", "consult", "discrete", "entity", "equivalent",
  "evolve", "expose", "generation", "modify", "network", "orient", "precise", "prime",
  "style", "substitute", "allocate", "attach", "author", "bond", "cite", "cooperate",
  "display", "diverse", "enhance", "estate", "expert", "fee", "initiate", "lecture",
  "migrate", "ministry", "presume", "trace", "utilise", "adapt", "advocate", "channel",
  "chemical", "comprise", "convert", "eliminate", "extract", "file", "finite", "grade",
  "insert", "quote", "release", "reverse", "sole", "submit", "successor", "ultimate",
  "visible", "voluntary", "accompany", "append", "automate", "chart", "complement",
  "conform", "contradict", "currency", "denote", "deviate", "eventual", "guideline",
  "highlight", "induce", "minimise", "offset", "practitioner", "predominant", "reinforce",
  "restore", "tense", "terminate", "uniform", "vehicle", "compatible", "concurrent",
  "device", "inherent", "insight", "intermediate", "mediate", "overlap", "preliminary",
  "rigid", "sphere", "subordinate", "suspend", "temporary", "trigger", "unify", "violate",
  "vision", "adjacent", "assemble", "conceive", "convince", "enormous", "persist", "pose",
  "reluctance"
]);
const DB_AWL_QUIZ = DB_AWL.filter(({en}) => !AWL_DIRECT_COGNATES.has(en));

const RD_CATS = [{id:"all",label:"Semua"},{id:"Saintek",label:"Saintek"},{id:"Soshum",label:"Soshum"},{id:"Lifestyle",label:"Lifestyle"},{id:"Economic",label:"Economic"},{id:"News",label:"News"},{id:"Education",label:"Education"},{id:"Literature",label:"Literature"}];

const C = {
  navy:"#1a2744",navyMid:"#243358",navyDark:"#141e36",
  sage:"#5d8a6e",sageLight:"#7aab8a",sagePale:"#e8f3ec",
  cream:"#f9f7f2",
  textDark:"#1a2744",textMid:"#4a5568",textLight:"#718096",
  correct:"#2f855a",correctBg:"#c6f6d5",wrong:"#c53030",wrongBg:"#fed7d7",
  border:"#e2e8f0",gold:"#c9a84c",goldLight:"#e8c87a",
};

function shuffle(a){const b=[...a];for(let i=b.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[b[i],b[j]]=[b[j],b[i]];}return b;}

// ═══════════════════════════════════════
// VOCAB MODULE (unchanged logic)
// ═══════════════════════════════════════
const VCATS=['All','Verb','Noun','Adjective'];

function VocabModule({ supabase, currentUser }){
  const [dbEn,setDbEn]=useState(DB_EN);
  const [dbId,setDbId]=useState(DB_ID);
  const [pkg,setPkg]=useState("common"); // "common" | "awl" | "personal"
  const [personal,setPersonal]=useState([]);
  const [scr,setScr]=useState("home"); // home | config | quiz | result | vocablist
  const [mode,setMode]=useState("en");
  const [selCats,setSelCats]=useState(new Set(["All"]));
  const [packN,setPackN]=useState(50);
  const [timeMin,setTimeMin]=useState(5);
  const [items,setItems]=useState([]);
  const [idx,setIdx]=useState(0);
  const [score,setScore]=useState(0);
  const [wrongs,setWrongs]=useState([]);
  const [ans,setAns]=useState(null);
  const [secLeft,setSecLeft]=useState(0);
  const [totalSec,setTotalSec]=useState(0);
  const [startT,setStartT]=useState(0);
  const [timedOut,setTimedOut]=useState(false);
  const [listCat,setListCat]=useState("All");
  const [listSearch,setListSearch]=useState("");
  const tmr=useRef(null);

  // AWL data converted to vocab format
  const awlEn = useMemo(()=>DB_AWL_QUIZ.map(w=>({word:w.en,meaning:w.id,category:w.category})),[]);
  const awlId = useMemo(()=>DB_AWL_QUIZ.map(w=>({word:w.id,meaning:w.en,category:w.category})),[]);
  const personalEn = useMemo(()=>personal.map(w=>({word:w.word,meaning:w.translation,category:w.pos||"Other"})),[personal]);
  const personalId = useMemo(()=>personal.map(w=>({word:w.translation,meaning:w.word,category:w.pos||"Other"})),[personal]);

  // Active DB based on package
  const activeEn = pkg==="awl" ? awlEn : pkg==="personal" ? personalEn : dbEn;
  const activeId  = pkg==="awl" ? awlId : pkg==="personal" ? personalId : dbId;

  useEffect(()=>{
    let active=true;
    if(!supabase||!currentUser){setPersonal([]);return;}
    supabase.from("user_saved_vocabulary").select("id,word,translation,pos,context,created_at").eq("user_id",currentUser.id).order("created_at",{ascending:false}).then(({data,error})=>{
      if(active&&!error)setPersonal(data||[]);
    });
    return()=>{active=false;};
  },[supabase,currentUser]);

  const saveVocabScore = async () => {
  if (!supabase || !currentUser) {
    return;
  }
  
  try {
    const { error } = await supabase.from("vocab_scores").insert({
      user_id: currentUser.id,
      score: score,
      total: items.length,
      quiz_type: pkg,
      category: selCats.has("All") ? "All" : Array.from(selCats)[0],
      mode: mode,
      completed_at: new Date().toISOString()
    });
    if (error) throw error;
  } catch (err) {
    console.error("Error saving vocab score:", err);
  }
};

  // Fetch vocab from Google Sheets on mount
  useEffect(()=>{
    if(!GOOGLE_API_KEY||!SHEETS_ID)return;
    fetchSheet(SHEET_VOCAB).then(rows=>{
      if(!rows||!rows.length)return;
      const parsed=parseVocabSheet(rows);
      if(parsed.length>0){
        setDbEn(parsed);
        setDbId(parsed.map(w=>({word:w.meaning,meaning:w.word})));
      }
    }).catch(()=>{});
  },[]);

  // Listen for vocab uploads from admin
  useEffect(()=>{
    const handler=()=>{
      if(window.__vocabUpdate){
        setDbEn(prev=>[...prev,...window.__vocabUpdate]);
        setDbId(prev=>[...prev,...window.__vocabUpdate.map(w=>({word:w.meaning,meaning:w.word}))]);
        window.__vocabUpdate=null;
      }
    };
    window.addEventListener("vocabUpdate",handler);
    return()=>window.removeEventListener("vocabUpdate",handler);
  },[]);

  const catCounts=useMemo(()=>({All:activeEn.length,Verb:activeEn.filter(w=>w.category==='Verb').length,Noun:activeEn.filter(w=>w.category==='Noun').length,Adjective:activeEn.filter(w=>w.category==='Adjective').length}),[activeEn]);

  const getPool=useCallback(m=>{
    const db=m==='en'?activeEn:activeId;
    if(selCats.has('All'))return[...db];
    if(m==='en')return db.filter(w=>selCats.has(w.category));
    return db.filter(w=>{const r=activeEn.find(e=>e.word.toLowerCase()===w.meaning.toLowerCase());return r&&selCats.has(r.category);});
  },[selCats,activeEn,activeId]);

  const poolSize=useMemo(()=>getPool(mode).length,[getPool,mode]);

  function getDist(item,pool,m){
    if(m==='en'){const sc=pool.filter(w=>w.category===item.category&&w.word!==item.word&&w.meaning!==item.meaning);const fb=pool.filter(w=>w.word!==item.word&&w.meaning!==item.meaning);const s=sc.length>=3?sc:fb;return shuffle(s).slice(0,3).map(w=>w.meaning);}
    else{const correct=item.meaning.toLowerCase();const ref=activeEn.find(w=>w.word.toLowerCase()===correct);const cat=ref?ref.category:null;const cw=cat?new Set(activeEn.filter(w=>w.category===cat).map(w=>w.word)):null;const sc=pool.filter(w=>w.word!==item.word&&w.meaning.toLowerCase()!==correct&&(!cw||cw.has(w.meaning)));const fb=pool.filter(w=>w.word!==item.word&&w.meaning.toLowerCase()!==correct);const s=sc.length>=3?sc:fb;return shuffle(s).slice(0,3).map(w=>w.meaning);}
  }

  function startQuiz(retryItems){
    clearInterval(tmr.current);
    const pool=retryItems||getPool(mode);
    const n=retryItems?pool.length:Math.min(packN,pool.length);
    const q=shuffle(pool).slice(0,n);
    setItems(q);setIdx(0);setScore(0);setWrongs([]);setAns(null);
    const t=timeMin*60;setTotalSec(t);setSecLeft(t);setStartT(Date.now());setTimedOut(false);setScr("quiz");
  }

  useEffect(()=>{
    if(scr!=="quiz")return;
    tmr.current=setInterval(()=>{setSecLeft(p=>{if(p<=1){clearInterval(tmr.current);setTimedOut(true);setScr("result");return 0;}return p-1;});},1000);
    return()=>clearInterval(tmr.current);
  },[scr,startT]);

  function handleAns(txt,ok,item){
    if(ans)return;setAns({selected:txt,correct:ok});
    if(ok){setScore(s=>s+1);setTimeout(nextQ,400);}
    else{setWrongs(w=>[...w,{item,userAns:txt}]);setTimeout(nextQ,1500);}
  }
  function nextQ(){setAns(null);if(idx+1>=items.length){clearInterval(tmr.current);setScr("result");}else{setIdx(i=>i+1);}}

  const cur=items[idx];
  const curPool=scr==="quiz"?getPool(mode):[];
  const opts=useMemo(()=>{
    if(!cur||scr!=="quiz")return[];
    const d=getDist(cur,curPool,mode);
    return shuffle([{text:cur.meaning,correct:true},{text:d[0]||'—',correct:false},{text:d[1]||'—',correct:false},{text:d[2]||'—',correct:false}]);
  },[cur,scr]);

  const curCat=useMemo(()=>{
    if(!cur)return'—';
    if(mode==='en')return cur.category||'—';
    const r=activeEn.find(w=>w.word.toLowerCase()===cur.meaning.toLowerCase());
    return r?r.category:'—';
  },[cur,mode]);

  const resPct=items.length>0?Math.round((score/items.length)*100):0;
  const elapsed=Math.round((Date.now()-startT)/1000);
  const resMsg=resPct>=100?'🎉 Sempurna!':resPct>=80?'🔥 Hebat!':resPct>=60?'👍 Cukup baik!':'💪 Terus semangat!';

  const toggleCat=cat=>{setSelCats(p=>{const n=new Set(p);if(cat==='All'){n.clear();n.add('All');}else{n.delete('All');n.has(cat)?n.delete(cat):n.add(cat);if(n.size===0)n.add('All');}return n;});};

  const cardS={background:'#fff',borderRadius:14,padding:'22px 24px',boxShadow:'0 4px 20px rgba(26,39,68,0.09)',marginBottom:14};
  const lblS={fontWeight:700,fontSize:'0.74rem',textTransform:'uppercase',letterSpacing:'0.09em',color:C.textLight,marginBottom:13};

  if(scr==="home"){
    const pkgs=[
      {id:"common",icon:"📖",title:"Common Words",desc:"322 kata umum bahasa Inggris yang sering muncul di bacaan sehari-hari dan ujian.",count:dbEn.length,badge:""},
      {id:"awl",icon:"🎓",title:"Academic Word List",desc:"373 kosakata akademik penting (AWL) yang sering muncul di teks ilmiah dan ujian.",count:awlEn.length,badge:"AWL"},
      {id:"personal",icon:"⭐",title:"My Saved Vocabulary",desc:currentUser?"Kata yang kamu simpan dari artikel untuk dipelajari lagi.":"Masuk untuk menyimpan kata dari artikel.",count:personalEn.length,badge:"PERSONAL"},
    ];
    return(<div style={{background:C.cream,minHeight:'100vh'}}>
      <div style={{background:C.navy,padding:'40px 28px 72px',textAlign:'center',position:'relative',overflow:'hidden'}}>
        <div style={{position:'absolute',top:-70,right:-70,width:300,height:300,borderRadius:'50%',background:'rgba(93,138,110,0.13)'}}/>
        <h1 style={{fontFamily:"'DM Serif Display',serif",color:'#fff',fontSize:'2rem',lineHeight:1.25,maxWidth:500,margin:'0 auto 10px',position:'relative',zIndex:1}}>Latihan Vocab</h1>
        <p style={{color:'rgba(255,255,255,0.65)',fontSize:'0.88rem',lineHeight:1.65,maxWidth:420,margin:'0 auto',position:'relative',zIndex:1}}>Pilih paket vocab, lalu latihan quiz atau lihat seluruh daftar kata.</p>
      </div>

      {/* Package selector */}
      <div style={{maxWidth:700,margin:'-36px auto 0',padding:'0 22px',position:'relative',zIndex:2}}>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:14,marginBottom:20}}>
          {pkgs.map(p=>(
            <div key={p.id} onClick={()=>{if(p.id!=="personal"||currentUser)setPkg(p.id);}} style={{background:'#fff',borderRadius:16,padding:'22px 20px',boxShadow:'0 6px 28px rgba(26,39,68,0.12)',cursor:p.id==="personal"&&!currentUser?'not-allowed':'pointer',opacity:(p.id==="personal"&&!currentUser)?0.5:1,border:`2px solid ${pkg===p.id?"#F39C12":C.border}`,transition:'all .18s',position:'relative'}}
              onMouseEnter={e=>e.currentTarget.style.borderColor="#F39C12"}
              onMouseLeave={e=>e.currentTarget.style.borderColor=pkg===p.id?"#F39C12":C.border}>
              {pkg===p.id&&<div style={{position:'absolute',top:12,right:12,width:20,height:20,borderRadius:'50%',background:"#F39C12",display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,color:'#fff'}}>✓</div>}
              <div style={{fontSize:26,marginBottom:10}}>{p.icon}</div>
              <div style={{fontWeight:700,fontSize:'0.9rem',marginBottom:4,color:C.navy}}>{p.title}</div>
              <div style={{fontSize:'0.72rem',color:C.textLight,marginBottom:10,lineHeight:1.5}}>{p.desc}</div>
              <div style={{fontSize:'0.7rem',fontWeight:700,color:C.sage}}>{p.count} kata</div>
            </div>
          ))}
        </div>

        {/* Action buttons */}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:32}}>
          {[{icon:'🔤',title:'Quiz EN → ID',desc:'Tebak arti Bahasa Indonesia',m:'en'},{icon:'🇮🇩',title:'Quiz ID → EN',desc:'Tebak kata Bahasa Inggris',m:'id'}].map(c=>(
            <div key={c.m} onClick={()=>{setMode(c.m);setScr("config");}} style={{background:'#fff',borderRadius:14,padding:'18px 18px',boxShadow:'0 4px 18px rgba(26,39,68,0.10)',cursor:'pointer',transition:'all .18s',border:'2px solid transparent'}}
              onMouseEnter={e=>{e.currentTarget.style.borderColor='#F39C12';e.currentTarget.style.transform='translateY(-2px)';}}
              onMouseLeave={e=>{e.currentTarget.style.borderColor='transparent';e.currentTarget.style.transform='none';}}>
              <div style={{fontSize:22,marginBottom:8}}>{c.icon}</div>
              <div style={{fontWeight:700,fontSize:'0.85rem',marginBottom:3,color:C.navy}}>{c.title}</div>
              <div style={{fontSize:'0.73rem',color:C.textLight}}>{c.desc}</div>
              <div style={{marginTop:10,fontSize:'0.72rem',fontWeight:700,color:'#F39C12'}}>Mulai →</div>
            </div>
          ))}
        </div>

        {/* Lihat Semua Vocab */}
        <button onClick={()=>setScr("vocablist")} style={{width:'100%',padding:'14px',background:'#fff',border:`2px solid ${C.border}`,borderRadius:14,display:'flex',alignItems:'center',gap:14,cursor:'pointer',transition:'all .18s',marginBottom:40}}
          onMouseEnter={e=>{e.currentTarget.style.borderColor="#1E2A47";}}
          onMouseLeave={e=>{e.currentTarget.style.borderColor=C.border;}}>
          <div style={{width:42,height:42,borderRadius:10,background:"#FEF3CD",display:'flex',alignItems:'center',justifyContent:'center',fontSize:20,flexShrink:0}}>📋</div>
          <div style={{textAlign:'left'}}>
            <div style={{fontWeight:700,fontSize:'0.88rem',color:"#1E2A47"}}>Lihat Daftar Vocab Lengkap</div>
            <div style={{fontSize:'0.73rem',color:C.textLight,marginTop:2}}>Common Words ({dbEn.length}) + Academic Word List ({awlEn.length}) · total {dbEn.length + awlEn.length} kata</div>
          </div>
          <span style={{marginLeft:'auto',color:"#F39C12",fontSize:'1.2rem',fontWeight:700}}>›</span>
        </button>
      </div>
    </div>);
  }

  if(scr==="vocablist"){
    const listDb = pkg==="awl" ? awlEn : pkg==="personal" ? personalEn : dbEn;
    const cats = ["All","Verb","Noun","Adjective","Adverb","Preposition","Conjunction"];
    const filtered = listDb.filter(w=>{
      const matchCat = listCat==="All" || w.category===listCat;
      const matchSearch = !listSearch || w.word.toLowerCase().includes(listSearch.toLowerCase()) || w.meaning.toLowerCase().includes(listSearch.toLowerCase());
      return matchCat && matchSearch;
    });
    const catClr={Verb:"#2d6a4f",Noun:"#1E2A47",Adjective:"#7c3aed",Adverb:"#c2410c",Preposition:"#0369a1",Conjunction:"#9d174d"};
    const catCount = (cat)=> cat==="All"?listDb.length:listDb.filter(w=>w.category===cat).length;

    return(<div style={{background:C.cream,minHeight:'100vh'}}>
      {/* Sticky Header */}
      <div style={{background:"#1E2A47",padding:'20px 22px',position:'sticky',top:48,zIndex:100,boxShadow:'0 2px 12px rgba(0,0,0,0.2)'}}>
        <div style={{maxWidth:900,margin:'0 auto'}}>
          <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:14}}>
            <button onClick={()=>setScr("home")} style={{background:'rgba(255,255,255,0.1)',border:'none',color:'rgba(255,255,255,0.8)',fontSize:'0.78rem',fontWeight:600,cursor:'pointer',fontFamily:"'DM Sans',sans-serif",padding:'6px 12px',borderRadius:7,display:'flex',alignItems:'center',gap:5}}>← Kembali</button>
            <div style={{fontFamily:"'DM Serif Display',serif",color:'#fff',fontSize:'1.1rem'}}>Daftar Vocab</div>
            <div style={{marginLeft:'auto',fontSize:'0.75rem',color:'rgba(255,255,255,0.5)'}}>{filtered.length} kata</div>
          </div>

          {/* Package switcher */}
          <div style={{display:'flex',gap:8,marginBottom:12}}>
            {[{id:"common",label:"📖 Common Words",count:dbEn.length},{id:"awl",label:"🎓 Academic Word List",count:awlEn.length},{id:"personal",label:"⭐ My Saved",count:personalEn.length}].map(p=>(
              <button key={p.id} onClick={()=>setPkg(p.id)} style={{background:pkg===p.id?"#F39C12":"rgba(255,255,255,0.1)",border:'none',color:'#fff',padding:'7px 16px',borderRadius:8,fontSize:'0.78rem',fontWeight:pkg===p.id?700:500,cursor:'pointer',transition:'all .15s',display:'flex',alignItems:'center',gap:6}}>
                {p.label} <span style={{background:'rgba(255,255,255,0.2)',padding:'1px 7px',borderRadius:10,fontSize:'0.68rem'}}>{p.count}</span>
              </button>
            ))}
          </div>

          {/* Search + category filter */}
          <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
            <input value={listSearch} onChange={e=>setListSearch(e.target.value)} placeholder="🔍 Cari kata..." style={{padding:'7px 13px',borderRadius:8,border:'none',fontSize:'0.82rem',width:180,outline:'none',fontFamily:"'DM Sans',sans-serif",flexShrink:0}}/>
            <div style={{display:'flex',gap:5,overflowX:'auto',scrollbarWidth:'none',flex:1}}>
              {cats.map(c=>(
                <button key={c} onClick={()=>setListCat(c)} style={{background:listCat===c?'#F39C12':'rgba(255,255,255,0.1)',border:'none',color:'#fff',padding:'5px 12px',borderRadius:20,fontSize:'0.7rem',fontWeight:600,cursor:'pointer',whiteSpace:'nowrap',transition:'all .15s',flexShrink:0}}>
                  {c==="All"?"Semua":c} <span style={{opacity:0.7}}>({catCount(c)})</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Stats bar */}
      <div style={{background:'#fff',borderBottom:'1px solid #eee'}}>
        <div style={{maxWidth:900,margin:'0 auto',padding:'12px 22px',display:'flex',gap:20,overflowX:'auto'}}>
          {[["Verb","#2d6a4f"],["Noun","#1E2A47"],["Adjective","#7c3aed"],["Adverb","#c2410c"],["Preposition","#0369a1"],["Conjunction","#9d174d"]].map(([cat,clr])=>(
            <div key={cat} style={{flexShrink:0,textAlign:'center',cursor:'pointer'}} onClick={()=>setListCat(cat)}>
              <div style={{fontSize:'0.95rem',fontWeight:700,color:clr}}>{catCount(cat)}</div>
              <div style={{fontSize:'0.65rem',color:'#9ca3af',fontWeight:600}}>{cat}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Vocab grid */}
      <div style={{maxWidth:900,margin:'0 auto',padding:'20px 22px 60px'}}>
        {listSearch&&<div style={{marginBottom:12,fontSize:'0.82rem',color:C.textLight}}>Menampilkan <strong>{filtered.length}</strong> hasil untuk "<strong>{listSearch}</strong>"</div>}
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(180px,1fr))',gap:9}}>
          {filtered.map((w,i)=>(
            <div key={i} style={{background:'#fff',borderRadius:11,padding:'13px 15px',boxShadow:'0 2px 8px rgba(26,39,68,0.07)',borderLeft:`3px solid ${catClr[w.category]||C.sage}`,transition:'box-shadow .15s'}}
              onMouseEnter={e=>e.currentTarget.style.boxShadow='0 4px 16px rgba(26,39,68,0.14)'}
              onMouseLeave={e=>e.currentTarget.style.boxShadow='0 2px 8px rgba(26,39,68,0.07)'}>
              <div style={{fontWeight:700,fontSize:'0.9rem',color:"#1E2A47",marginBottom:4}}>{w.word}</div>
              <div style={{fontSize:'0.78rem',color:C.textLight,marginBottom:8,lineHeight:1.4}}>{w.meaning}</div>
              <span style={{fontSize:'0.63rem',fontWeight:700,color:catClr[w.category]||C.sage,background:(catClr[w.category]||C.sage)+'15',padding:'2px 8px',borderRadius:20}}>{w.category}</span>
            </div>
          ))}
        </div>
        {filtered.length===0&&<div style={{textAlign:'center',padding:'60px 0',color:C.textLight}}>
          <div style={{fontSize:'2rem',marginBottom:12}}>🔍</div>
          <div style={{fontWeight:600}}>Tidak ada kata yang cocok</div>
          <div style={{fontSize:'0.82rem',marginTop:6}}>Coba kata kunci yang berbeda</div>
        </div>}
      </div>
    </div>);
  }

  if(scr==="config"){
    return(<div style={{background:C.cream,minHeight:'100vh'}}>
      <div style={{maxWidth:600,margin:'36px auto',padding:'0 22px'}}>
        <button onClick={()=>setScr("home")} style={{display:'inline-flex',alignItems:'center',gap:6,color:C.textLight,fontSize:'0.8rem',fontWeight:600,cursor:'pointer',marginBottom:20,border:'none',background:'none',fontFamily:"'DM Sans',sans-serif"}}>← Beranda</button>
        <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:4}}>
          <div style={{fontFamily:"'DM Serif Display',serif",fontSize:'1.5rem'}}>Vocab Quiz {mode==='en'?'EN → ID':'ID → EN'}</div>
        </div>
        <div style={{display:'inline-flex',alignItems:'center',gap:6,background:C.sagePale,borderRadius:20,padding:'4px 12px',marginBottom:14}}>
          <span style={{fontSize:'0.7rem',fontWeight:700,color:C.sage}}>{pkg==="awl"?"🎓 Academic Word List":pkg==="personal"?"⭐ My Saved Vocabulary":"📖 Common Words"} · {activeEn.length} kata</span>
        </div>
        <div style={{color:C.textLight,fontSize:'0.84rem',marginBottom:22}}>{mode==='en'?'Lihat kata Bahasa Inggris, pilih artinya yang tepat.':'Lihat kata Bahasa Indonesia, pilih padanan Bahasa Inggrisnya.'}</div>
        <div style={cardS}><div style={lblS}>Filter Kategori</div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:9}}>
            {VCATS.map(cat=>(<div key={cat} onClick={()=>toggleCat(cat)} style={{display:'flex',alignItems:'center',gap:9,padding:'11px 13px',border:`2px solid ${selCats.has(cat)?C.sage:C.border}`,borderRadius:10,cursor:'pointer',transition:'all .16s',userSelect:'none',background:selCats.has(cat)?C.sagePale:'transparent'}}>
              <div style={{width:17,height:17,borderRadius:4,border:`2px solid ${selCats.has(cat)?C.sage:C.border}`,background:selCats.has(cat)?C.sage:'transparent',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff',fontSize:10}}>{selCats.has(cat)?'✓':''}</div>
              <span style={{fontWeight:500,fontSize:'0.85rem'}}>{cat==='All'?'All Words':cat}</span>
              <span style={{marginLeft:'auto',fontSize:'0.7rem',color:C.textLight}}>{catCounts[cat]||0}</span>
            </div>))}
          </div>
        </div>
        <div style={cardS}><div style={lblS}>Jumlah Soal</div>
          <div style={{display:'grid',gridTemplateColumns:'repeat(5,1fr)',gap:9}}>
            {[20,30,50,70,100].map(n=>(<button key={n} onClick={()=>setPackN(n)} style={{padding:'13px 6px',border:`2px solid ${packN===n?C.navy:C.border}`,borderRadius:10,background:packN===n?C.navy:'#fff',cursor:'pointer',textAlign:'center',fontFamily:"'DM Sans',sans-serif",color:packN===n?'#fff':C.textDark}}>
              <span style={{fontFamily:"'DM Serif Display',serif",fontSize:'1.4rem',display:'block'}}>{n}</span>
              <span style={{fontSize:'0.61rem',textTransform:'uppercase',letterSpacing:'0.05em',opacity:0.6}}>soal</span>
            </button>))}
          </div>
        </div>
        <div style={cardS}><div style={lblS}>Pilih Durasi</div>
          <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:9}}>
            {[3,5,7,9].map(t=>(<button key={t} onClick={()=>setTimeMin(t)} style={{padding:'13px 6px',border:`2px solid ${timeMin===t?C.sage:C.border}`,borderRadius:10,background:timeMin===t?C.sage:'#fff',cursor:'pointer',textAlign:'center',fontFamily:"'DM Sans',sans-serif",color:timeMin===t?'#fff':C.textDark}}>
              <span style={{fontFamily:"'DM Serif Display',serif",fontSize:'1.4rem',display:'block'}}>{t}</span>
              <span style={{fontSize:'0.61rem',textTransform:'uppercase',letterSpacing:'0.05em',opacity:0.7}}>menit</span>
            </button>))}
          </div>
        </div>
        <button onClick={()=>startQuiz()} disabled={poolSize<4} style={{width:'100%',padding:15,background:poolSize<4?'#ccc':C.sage,color:'#fff',border:'none',borderRadius:12,fontFamily:"'DM Sans',sans-serif",fontSize:'0.93rem',fontWeight:700,cursor:poolSize<4?'not-allowed':'pointer'}}>Mulai Kuis →</button>
      </div>
    </div>);
  }

  if(scr==="quiz"&&cur){
    const tPct=totalSec>0?(secLeft/totalSec)*100:0;
    const pPct=items.length>0?(idx/items.length)*100:0;
    const m=Math.floor(secLeft/60),ss=secLeft%60;
    return(<div style={{background:C.cream,minHeight:'100vh'}}>
      <div style={{maxWidth:560,margin:'0 auto',padding:'24px 22px'}}>
        <div style={{marginBottom:20}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:7}}>
            <span style={{fontSize:'0.72rem',fontWeight:700,color:C.textLight,textTransform:'uppercase',letterSpacing:'0.07em'}}>Waktu</span>
            <span style={{fontFamily:"'DM Serif Display',serif",fontSize:'1.05rem',color:secLeft<=30?C.wrong:C.navy}}>{m}:{String(ss).padStart(2,'0')}</span>
          </div>
          <div style={{height:5,background:C.border,borderRadius:99,overflow:'hidden'}}><div style={{height:'100%',width:tPct+'%',background:secLeft<=30?'linear-gradient(90deg,#e53e3e,#fc8181)':`linear-gradient(90deg,${C.sage},${C.sageLight})`,borderRadius:99,transition:'width 1s linear'}}/></div>
        </div>
        <div style={{marginBottom:18}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:6}}>
            <span style={{fontSize:'0.7rem',fontWeight:700,color:C.textLight,textTransform:'uppercase',letterSpacing:'0.07em'}}>Progress</span>
            <span style={{fontFamily:"'DM Serif Display',serif",fontSize:'0.98rem',color:C.navy}}>{idx+1}/{items.length}</span>
          </div>
          <div style={{height:4,background:C.border,borderRadius:99,overflow:'hidden'}}><div style={{height:'100%',width:pPct+'%',background:C.navyMid,borderRadius:99,transition:'width .3s ease'}}/></div>
        </div>
        <div style={{background:C.navy,borderRadius:18,padding:'30px 28px',marginBottom:13,boxShadow:'0 10px 40px rgba(26,39,68,0.15)',position:'relative',overflow:'hidden'}}>
          <div style={{position:'absolute',top:-50,right:-50,width:180,height:180,borderRadius:'50%',background:'rgba(255,255,255,0.04)'}}/>
          <div style={{display:'inline-block',background:'rgba(93,138,110,0.28)',color:C.sageLight,fontSize:'0.65rem',fontWeight:700,padding:'4px 11px',borderRadius:20,textTransform:'uppercase',letterSpacing:'0.09em',marginBottom:14,position:'relative',zIndex:1}}>{curCat}</div>
          <div style={{color:'rgba(255,255,255,0.48)',fontSize:'0.77rem',marginBottom:7,position:'relative',zIndex:1}}>{mode==='en'?'Apa arti kata berikut?':'Apa kata Bahasa Inggris dari:'}</div>
          <div style={{fontFamily:"'DM Serif Display',serif",fontSize:'2.4rem',color:'#fff',position:'relative',zIndex:1,lineHeight:1.15}}>{cur.word}</div>
        </div>
        <div style={{display:'grid',gap:9}}>
          {opts.map((o,i)=>{
            let bg='#fff',bdr=`2px solid ${C.border}`,clr=C.textDark,lBg=C.border,lClr=C.textLight;
            if(ans){if(o.correct){bg=C.correctBg;bdr=`2px solid ${C.correct}`;clr=C.correct;lBg=C.correct;lClr='#fff';}
            else if(ans.selected===o.text&&!o.correct){bg=C.wrongBg;bdr=`2px solid ${C.wrong}`;clr=C.wrong;lBg=C.wrong;lClr='#fff';}}
            return(<button key={i} onClick={()=>handleAns(o.text,o.correct,cur)} disabled={!!ans} style={{padding:'14px 16px',background:bg,border:bdr,borderRadius:11,textAlign:'left',cursor:ans?'default':'pointer',fontFamily:"'DM Sans',sans-serif",fontSize:'0.88rem',fontWeight:500,color:clr,transition:'all .14s',display:'flex',alignItems:'center',gap:11,opacity:ans&&!o.correct&&ans.selected!==o.text?0.38:1}}>
              <span style={{width:26,height:26,borderRadius:7,background:lBg,color:lClr,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'0.69rem',fontWeight:700,flexShrink:0}}>{"ABCD"[i]}</span>
              <span>{o.text}</span>
              {ans&&o.correct&&<span style={{marginLeft:'auto'}}>✓</span>}
              {ans&&ans.selected===o.text&&!o.correct&&<span style={{marginLeft:'auto'}}>✗</span>}
            </button>);
          })}
        </div>
      </div>
    </div>);
  }

  if(scr==="result"){
    return(<div style={{background:C.cream,minHeight:'100vh'}}>
      <div style={{maxWidth:620,margin:'28px auto',padding:'0 22px'}}>
        {timedOut&&<div style={{background:C.wrongBg,border:'1px solid #feb2b2',borderRadius:10,padding:'12px 16px',marginBottom:14,color:C.wrong,fontWeight:700,fontSize:'0.84rem',textAlign:'center'}}>⏰ Waktu habis!</div>}
        <div style={{background:C.navy,borderRadius:18,padding:'40px 28px 32px',marginBottom:16,boxShadow:'0 10px 40px rgba(26,39,68,0.15)',textAlign:'center',position:'relative',overflow:'hidden'}}>
          <div style={{position:'absolute',top:-60,right:-60,width:240,height:240,borderRadius:'50%',background:'rgba(93,138,110,0.15)'}}/>
          <div style={{color:'rgba(255,255,255,0.46)',fontSize:'0.72rem',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.11em',marginBottom:10,position:'relative',zIndex:1}}>Hasil Kuis {mode==='en'?'EN → ID':'ID → EN'}</div>
          <div style={{fontFamily:"'DM Serif Display',serif",fontSize:'4rem',color:'#fff',lineHeight:1,position:'relative',zIndex:1}}>{score}<span style={{fontSize:'1.8rem',opacity:0.45}}>/{items.length}</span></div>
          <div style={{marginTop:8,fontSize:'1rem',fontWeight:700,position:'relative',zIndex:1,color:resPct>=70?'#6ee7b7':resPct>=50?'#fcd34d':'#fca5a5'}}>{resPct}%</div>
          <div style={{marginTop:9,color:'rgba(255,255,255,0.55)',fontSize:'0.84rem',position:'relative',zIndex:1}}>{resMsg}</div>
        </div>
        <div style={{background:'#fff',borderRadius:14,padding:20,boxShadow:'0 4px 20px rgba(26,39,68,0.09)',marginBottom:14}}>
          <div style={{fontWeight:700,fontSize:'0.76rem',textTransform:'uppercase',letterSpacing:'0.08em',color:C.wrong,marginBottom:12}}>⚠ Perlu Dipelajari Ulang</div>
          {wrongs.length===0?<div style={{textAlign:'center',padding:18,color:C.correct,fontWeight:700,fontSize:'0.84rem'}}>🎉 Tidak ada yang salah!</div>
          :wrongs.map((w,i)=>(<div key={i} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'8px 0',borderBottom:i<wrongs.length-1?`1px solid ${C.border}`:'none',fontSize:'0.83rem'}}>
            <div><span style={{fontWeight:700,color:C.navy}}>{w.item.word}</span>{' → '}<span style={{color:C.wrong,textDecoration:'line-through',fontSize:'0.75rem'}}>{w.userAns}</span><span style={{color:C.correct,fontWeight:700,marginLeft:5}}>{w.item.meaning}</span></div>
          </div>))}
        </div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:11}}>
          <button onClick={async ()=>{await saveVocabScore();setScr("config");}} style={{padding:13,border:`2px solid ${C.border}`,borderRadius:11,background:'#fff',fontFamily:"'DM Sans',sans-serif",fontSize:'0.85rem',fontWeight:700,color:C.textDark,cursor:'pointer'}}>← Kuis Baru</button>
          {wrongs.length>0&&<button onClick={async ()=>{await saveVocabScore();startQuiz(wrongs.map(w=>w.item));}} style={{padding:13,border:`2px solid ${C.sage}`,borderRadius:11,background:C.sage,fontFamily:"'DM Sans',sans-serif",fontSize:'0.85rem',fontWeight:700,color:'#fff',cursor:'pointer'}}>Ulangi yang Salah</button>}
        </div>
      </div>
    </div>);
    // Setelah quiz selesai, save score

  }
  return null;
}

// ═══════════════════════════════════════
// READING TOOLTIP
// ═══════════════════════════════════════
function VocabTooltip({word,data,position,onClose}){
  const ref=useRef(null);
  const [pos,setPos]=useState(position);
  useEffect(()=>{if(!ref.current)return;const r=ref.current.getBoundingClientRect();let x=position.x;if(r.right>window.innerWidth-12)x=window.innerWidth-r.width-16;if(x<12)x=12;setPos({x,y:position.y});},[position]);
  return(<>
    <div onClick={onClose} style={{position:"fixed",inset:0,zIndex:998}}/>
    <div ref={ref} style={{position:"fixed",left:pos.x,top:pos.y+8,zIndex:999,background:"#1a1a1a",color:"#f5f0eb",borderRadius:10,padding:"18px 22px",maxWidth:360,minWidth:240,boxShadow:"0 16px 48px rgba(0,0,0,0.4)",fontFamily:"'Source Sans 3',sans-serif",animation:"ttIn .2s ease-out"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:8}}>
        <span style={{fontSize:20,fontWeight:700,fontFamily:"'Playfair Display',serif",color:C.goldLight}}>{word}</span>
        <span style={{fontSize:10,fontWeight:700,background:"rgba(232,200,122,0.15)",color:C.goldLight,padding:"2px 8px",borderRadius:4,textTransform:"uppercase",letterSpacing:"0.06em"}}>{data.pos}</span>
      </div>
      <div style={{fontSize:16,fontWeight:600,color:"#fff",paddingBottom:10,borderBottom:"1px solid rgba(255,255,255,0.1)",marginBottom:10}}>{data.translation}</div>
      {data.context&&<div style={{fontSize:13,fontStyle:"italic",color:"rgba(245,240,235,0.65)",lineHeight:1.5}}>"{data.context}"</div>}
      <div style={{position:"absolute",top:-6,left:20,width:12,height:12,background:"#1a1a1a",transform:"rotate(45deg)"}}/>
    </div>
  </>);
}

// ═══════════════════════════════════════
// TRANSLATE PANEL
// ═══════════════════════════════════════
function TranslatePanel({dark:dk,apiKey}){
  const [open,setOpen]=useState(false);
  const [input,setInput]=useState("");
  const [result,setResult]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [history,setHistory]=useState([]);
  const debounceRef=useRef(null);

  // Panel colors
  const panelBg=dk?"#1c1c1c":"#ffffff";
  const panelBorder=dk?"#333":"#e0dcd5";
  const inputBg=dk?"#2a2a2a":"#f9f7f2";
  const inputBorder=dk?"#444":"#d8d3c8";
  const txtMain=dk?"#f0ece4":"#1a1a1a";
  const txtMuted=dk?"rgba(240,236,228,0.4)":"#aaa";
  const histBg=dk?"#252525":"#f5f1ea";
  const histBorder=dk?"#333":"#e8e2d8";

  const doTranslate=useCallback(async(text)=>{
    if(!text.trim())return;
    setLoading(true);setError("");setResult(null);
    try{
      if(!apiKey)throw new Error("Layanan terjemahan belum dikonfigurasi. Silakan hubungi pengelola.");
      // Use Google Translate API v2
      const url=`https://translation.googleapis.com/language/translate/v2?key=${apiKey}`;
      const res=await fetch(url,{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({q:text.trim(),source:"en",target:"id",format:"text"})
      });
      if(!res.ok){if(res.status===403)throw new Error("Layanan terjemahan belum mendapat izin. Silakan hubungi pengelola.");throw new Error("Terjemahan belum tersedia. Silakan coba lagi.");}
      const data=await res.json();
      const translated=data?.data?.translations?.[0]?.translatedText||"";
      setResult(translated);
      setHistory(prev=>{
        const entry={en:text.trim(),id:translated,ts:Date.now()};
        return [entry,...prev.filter(h=>h.en!==text.trim())].slice(0,8);
      });
    }catch(e){
      setError(e.message||"Gagal menghubungi API. Periksa API key.");
    }finally{setLoading(false);}
  },[apiKey]);

  // Auto-translate with debounce as user types
  useEffect(()=>{
    clearTimeout(debounceRef.current);
    if(input.trim().length<1){setResult(null);setError("");return;}
    debounceRef.current=setTimeout(()=>doTranslate(input),700);
    return()=>clearTimeout(debounceRef.current);
  },[input,doTranslate]);

  const clear=()=>{setInput("");setResult(null);setError("");};

  // Floating toggle button
  const toggleBtn=(
    <button onClick={()=>setOpen(o=>!o)} title="Terjemahkan teks" aria-label={open?"Tutup penerjemah":"Buka penerjemah"} aria-expanded={open} style={{
      position:"fixed",bottom:28,right:28,zIndex:600,
      width:52,height:52,borderRadius:"50%",
      background:open?"#c1554d":dk?"#2a2a2a":"#1a1a1a",
      color:"#fff",border:"none",cursor:"pointer",
      fontSize:22,boxShadow:"0 4px 20px rgba(0,0,0,0.25)",
      display:"flex",alignItems:"center",justifyContent:"center",
      transition:"all .2s",
    }}>{open?"✕":"🌐"}</button>
  );

  if(!open)return toggleBtn;

  return(<>
    {toggleBtn}
    <div style={{
      position:"fixed",bottom:90,right:28,zIndex:599,
      width:300,background:panelBg,border:`1px solid ${panelBorder}`,
      borderRadius:14,boxShadow:"0 8px 32px rgba(0,0,0,0.15)",
      fontFamily:"'Source Sans 3',sans-serif",
      animation:"fadeUp .2s ease-out",overflow:"hidden",
    }}>
      {/* Input area */}
      <div style={{padding:"14px 16px 10px"}}>
        <textarea
          value={input}
          onChange={e=>setInput(e.target.value)}
          placeholder="Ketik kata atau kalimat..."
          style={{
            width:"100%",minHeight:64,padding:"8px 10px",
            background:inputBg,
            border:`1.5px solid ${loading?"#c9a84c":error?"#c1554d":result?"#2d6a4f":inputBorder}`,
            borderRadius:8,resize:"none",fontSize:14,
            color:txtMain,fontFamily:"'Source Serif 4',serif",
            outline:"none",lineHeight:1.6,transition:"border .2s",
          }}
          autoFocus
        />
        {input&&(
          <button onClick={clear} style={{
            marginTop:4,fontSize:11,color:txtMuted,background:"none",
            border:"none",cursor:"pointer",padding:0,
          }}>hapus</button>
        )}
      </div>

      {/* Divider */}
      <div style={{height:1,background:panelBorder,margin:"0 16px"}}/>

      {/* Result area */}
      <div style={{padding:"10px 16px 14px",minHeight:52}}>
        {loading&&(
          <div style={{display:"flex",alignItems:"center",gap:7,color:txtMuted,fontSize:13,paddingTop:4}}>
            <span style={{display:"inline-block",width:12,height:12,border:"1.5px solid #c9a84c",borderTopColor:"transparent",borderRadius:"50%",animation:"spin 0.7s linear infinite",flexShrink:0}}/>
            <span style={{letterSpacing:"0.02em"}}>Menerjemahkan...</span>
          </div>
        )}
        {result&&!loading&&(
          <p style={{
            fontSize:15,fontWeight:500,
            color:dk?"#b8f0c8":"#1b4332",
            lineHeight:1.65,margin:0,
            letterSpacing:"0.01em",
          }}>{result}</p>
        )}
        {!result&&!loading&&!error&&(
          <p style={{fontSize:13,color:txtMuted,margin:0,paddingTop:4,fontStyle:"italic"}}>
            Terjemahan muncul di sini
          </p>
        )}
        {error&&!loading&&(
          <p style={{fontSize:12,color:dk?"#fca5a5":"#c1554d",margin:0,lineHeight:1.5}}>
            ⚠ {error}
          </p>
        )}
        {!apiKey&&(
          <p style={{fontSize:11,color:dk?"#fcd34d":"#b45309",margin:0,lineHeight:1.5}}>
            ⚠ API Key belum diset di App.jsx
          </p>
        )}
      </div>

      {/* History */}
      {history.length>0&&(
        <div style={{borderTop:`1px solid ${histBorder}`}}>
          <div style={{maxHeight:160,overflowY:"auto"}}>
            {history.map((h,i)=>(
              <div key={i} onClick={()=>{setInput(h.en);setResult(h.id);}}
                style={{
                  padding:"8px 16px",cursor:"pointer",
                  borderBottom:i<history.length-1?`1px solid ${histBorder}`:"none",
                  transition:"background .1s",
                }}
                onMouseEnter={e=>e.currentTarget.style.background=histBg}
                onMouseLeave={e=>e.currentTarget.style.background="transparent"}
              >
                <div style={{fontSize:12,color:txtMain,marginBottom:2}}>{h.en}</div>
                <div style={{fontSize:11,color:dk?"#6ee7b7":"#2d6a4f"}}>{h.id}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>

    <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
  </>);
}

// ═══════════════════════════════════════
// HIGHLIGHTED TEXT
// ═══════════════════════════════════════
function HighlightedText({content,vocabList,dark:dk}){
  const [tip,setTip]=useState(null);
  const onWord=useCallback((e,word,data)=>{e.stopPropagation();const r=e.target.getBoundingClientRect();setTip({word,data,position:{x:r.left,y:r.bottom}});},[]);

  const renderP=useCallback((text,pi)=>{
    if(!vocabList||!vocabList.length)return text;
    const sorted=[...vocabList].sort((a,b)=>b.word.length-a.word.length);
    const esc=sorted.map(v=>v.word.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
    let pattern;
    try{pattern=new RegExp("\\b("+esc.join("|")+")\\b","gi");}catch(e){return text;}
    const parts=text.split(pattern);
    return parts.map((part,i)=>{
      const match=sorted.find(v=>v.word.toLowerCase()===part.toLowerCase());
      if(match)return(<span key={pi+"-"+i} onClick={e=>onWord(e,match.word,match)} style={{background:"linear-gradient(to bottom, transparent 62%, rgba(232,200,122,0.3) 62%)",cursor:"pointer",borderBottom:"1.5px dashed #c9a84c",paddingBottom:1,borderRadius:2,transition:"all .15s"}} onMouseEnter={e=>{e.target.style.background="rgba(232,200,122,0.25)";e.target.style.borderBottomStyle="solid";}} onMouseLeave={e=>{e.target.style.background="linear-gradient(to bottom, transparent 62%, rgba(232,200,122,0.3) 62%)";e.target.style.borderBottomStyle="dashed";}}>{part}</span>);
      return part;
    });
  },[vocabList,onWord]);

  const tc=dk?"#d4cfc8":"#2a2a2a";
  const dc=dk?"#f0ece4":"#1a1a1a";
  const inlineImage=(paragraph)=>{
    const match=paragraph.trim().match(/^\[IMAGE:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\]$/i);
    if(!match)return null;
    const [,url,caption,credit]=match;
    return url.trim()?{url:url.trim(),caption:caption.trim(),credit:credit.trim()}:null;
  };
  return(
    <div onClick={()=>setTip(null)}>
    {content.split(/\n\n+|\n/).filter(p=>p.trim().length>0).map((p,i)=>{
      const subtitle=p.trim().match(/^\[H2:\s*(.*?)\s*\]$/i);
      if(subtitle)return <h2 key={i} style={{fontFamily:"'DM Serif Display',serif",fontSize:30,lineHeight:1.18,color:dc,margin:"34px 0 16px"}}>{subtitle[1]}</h2>;
      const image=inlineImage(p);
      if(image)return <figure key={i} style={{margin:"26px 0 28px"}}>
        <img src={image.url} alt={image.caption||"Illustration for this article"} onError={handleArticleImageFallback} style={{display:"block",width:"100%",maxHeight:460,objectFit:"cover",borderRadius:10}}/>
        {(image.caption||image.credit)&&<figcaption style={{marginTop:8,fontSize:12,lineHeight:1.5,color:dk?"rgba(240,236,228,.55)":"#777"}}>{image.caption}{image.credit&&<span> · {image.credit}</span>}</figcaption>}
      </figure>;
      return (
        <p key={i} style={{fontSize:18,lineHeight:1.6,marginBottom:18,color:tc,fontFamily:"'Source Serif 4','Georgia',serif",letterSpacing:"0.015em",transition:"color .3s"}}>
          {i===0&&<span style={{float:"left",fontSize:58,lineHeight:"48px",paddingRight:8,paddingTop:6,fontFamily:"'Playfair Display',serif",fontWeight:900,color:dc,transition:"color .3s"}}>{p.charAt(0)}</span>}
          {renderP(i===0?p.slice(1):p,i)}
        </p>
      );
    })}
      {tip&&<VocabTooltip word={tip.word} data={tip.data} position={tip.position} onClose={()=>setTip(null)}/>}
    </div>
  );
}

// ═══════════════════════════════════════
// VOCAB PRACTICE TAB
// ═══════════════════════════════════════
function VocabPracticeTab({vl, dark:dk, C, txtP, bdgBg, bgCard, currentUser, supabase, articleId}){
  const [saved,setSaved]=useState(new Set());
  const [saving,setSaving]=useState("");
  const mutedClr=dk?"rgba(240,236,228,0.45)":"#888";
  const bdr="1px solid "+(dk?"#2a2a2a":"#e8e2d8");

  useEffect(()=>{
    let active=true;
    if(!supabase||!currentUser)return;
    supabase.from("user_saved_vocabulary").select("word").eq("user_id",currentUser.id).then(({data})=>{
      if(active)setSaved(new Set((data||[]).map(v=>v.word.toLowerCase())));
    });
    return()=>{active=false;};
  },[supabase,currentUser]);

  const saveWord=async(v)=>{
    if(!currentUser){alert("Masuk terlebih dahulu untuk menyimpan vocabulary.");return;}
    if(!supabase)return;
    try{
      setSaving(v.vid||v.word);
      const {error}=await supabase.from("user_saved_vocabulary").upsert({user_id:currentUser.id,word:v.word.trim(),translation:v.translation||"",pos:v.pos||null,context:v.context||null,source_article_id:articleId||null},{onConflict:"user_id,word",ignoreDuplicates:true});
      if(error)throw error;
      setSaved(p=>new Set([...p,v.word.toLowerCase()]));
    }catch(error){alert(error.message||"Gagal menyimpan vocabulary.");}
    finally{setSaving("");}
  };

  return <div>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
      <h3 style={{fontFamily:"'Playfair Display',serif",fontSize:24,color:txtP,margin:0}}>Vocabulary List</h3>
      <span style={{fontSize:12,color:mutedClr}}>{saved.size} saved</span>
    </div>
    <div style={{background:dk?"#1e1c18":"#fef9ef",borderRadius:8,padding:"12px 16px",marginBottom:24,fontSize:13,color:dk?"#c9a84c":"#6b5634",borderLeft:"4px solid #c9a84c",lineHeight:1.5}}>
      ⭐ Simpan kata yang ingin kamu pelajari lagi. Kata tersimpan akan muncul di profil dalam <strong>My Saved Vocabulary</strong> dan bisa dipakai untuk quiz pribadi.
    </div>
    <div style={{display:"flex",flexDirection:"column",gap:16}}>{vl.map((v,i)=>{
      const id=v.vid||v.word, isSaved=saved.has(v.word.toLowerCase()), isSaving=saving===id;
      return <div key={id} style={{background:i%2===0?bgCard:(dk?"#222":"#f9f6f0"),border:bdr,borderRadius:10,padding:"18px 22px",borderLeft:isSaved?"4px solid #2d6a4f":"4px solid #c9a84c"}}>
        <div style={{display:"flex",justifyContent:"space-between",gap:16,alignItems:"flex-start"}}><div><div style={{display:"flex",alignItems:"baseline",gap:10}}><span style={{fontFamily:"'Playfair Display',serif",fontSize:20,fontWeight:700,color:txtP}}>{v.word}</span>{v.pos&&<span style={{fontSize:10,fontWeight:700,textTransform:"uppercase",color:"#8b7355",background:bdgBg,padding:"3px 10px",borderRadius:4}}>{v.pos}</span>}</div><div style={{fontSize:15,fontWeight:600,color:C.gold,marginTop:5}}>{v.translation}</div>{v.context&&<div style={{fontSize:13,fontStyle:"italic",color:mutedClr,lineHeight:1.5,marginTop:9}}>“{v.context}”</div>}</div>
        <button type="button" onClick={()=>saveWord(v)} disabled={isSaved||isSaving} style={{padding:"9px 13px",background:isSaved?"#e6f4ea":"#1a2744",color:isSaved?"#1b6b3a":"#fff",border:isSaved?"1px solid #b6dfc0":"none",borderRadius:8,fontWeight:700,fontSize:12,cursor:isSaved?"default":"pointer",whiteSpace:"nowrap"}}>{isSaved?"✓ Saved":isSaving?"Saving...":"☆ Save this vocab"}</button></div>
      </div>;
    })}</div>
  </div>;
}

// ═══════════════════════════════════════
// READING QUIZ
// ═══════════════════════════════════════
function ReadingQuiz({questions,dark:dk,onAnswersChange,onSubmit,onReset}){
  const [ans,setAns]=useState({});
  const [done,setDone]=useState(false);
  // Notify parent when answers change
  useEffect(() => {
    if (onAnswersChange) onAnswersChange(ans);
  }, [ans, onAnswersChange]);
  const sc=useMemo(()=>done?questions.reduce((a,q)=>a+(ans[q.qid]===q.answer?1:0),0):0,[done,ans,questions]);
  const submitQuiz=()=>{
    const score=questions.reduce((a,q)=>a+(ans[q.qid]===q.answer?1:0),0);
    setDone(true);
    if(onSubmit)onSubmit({score,total:questions.length,answers:ans});
  };
  const qBg=dk?"#1a1a1a":"#f5f1ea";const qBdr=dk?"#2a2a2a":"#e0d9cd";const qTxt=dk?"#f0ece4":"#1a1a1a";
  const oBg=dk?"#242424":"#fff";const oBdr=dk?"#333":"#d8d3c8";const oClr=dk?"#d4cfc8":"#333";
  return(
    <div style={{background:qBg,borderRadius:12,padding:"32px 28px",marginTop:48,border:"1px solid "+qBdr,transition:"background .3s"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:24}}>
        <div>
          <h3 style={{fontFamily:"'Playfair Display',serif",fontSize:22,color:qTxt,margin:0}}>Reading Comprehension Quiz</h3>
          <p style={{fontSize:13,color:dk?"rgba(240,236,228,0.4)":"#888",margin:"4px 0 0",fontFamily:"'Source Sans 3',sans-serif"}}>Test your understanding</p>
        </div>
        {done&&<div style={{background:sc===questions.length?"#2d6a4f":sc>=questions.length/2?C.gold:"#c1554d",color:"#fff",borderRadius:8,padding:"8px 16px",fontWeight:700,fontSize:14}}>Score: {sc}/{questions.length}</div>}
      </div>
      {questions.map((q,qi)=>(
        <div key={q.qid} style={{marginBottom:28,paddingBottom:24,borderBottom:qi<questions.length-1?"1px solid "+qBdr:"none"}}>
          <p style={{fontSize:15,fontWeight:600,color:qTxt,marginBottom:14,lineHeight:1.5,fontFamily:"'Source Sans 3',sans-serif"}}><span style={{color:C.gold,marginRight:8}}>Q{qi+1}.</span>{q.question}</p>
          <div style={{display:"flex",flexDirection:"column",gap:8}}>
            {q.options.map((opt,oi)=>{
              const sel=ans[q.qid]===opt;const isA=q.answer===opt;
              let bg=oBg,bdr="1px solid "+oBdr,clr=oClr;
              if(done&&isA){bg="#e6f4ea";bdr="2px solid #2d6a4f";clr="#1b4332";}
              else if(done&&sel&&!isA){bg="#fce8e6";bdr="2px solid #c1554d";clr="#7c2d12";}
              else if(sel){bg=dk?"#2a2000":"#fef9ef";bdr="2px solid "+C.gold;clr=qTxt;}
              return(<button key={oi} onClick={()=>!done&&setAns(p=>({...p,[q.qid]:opt}))} style={{background:bg,border:bdr,color:clr,borderRadius:8,padding:"12px 16px",textAlign:"left",cursor:done?"default":"pointer",fontSize:14,lineHeight:1.45,fontFamily:"'Source Sans 3',sans-serif",transition:"all .15s"}}>
                <span style={{display:"inline-flex",alignItems:"center",justifyContent:"center",width:22,height:22,borderRadius:"50%",border:sel?"2px solid "+C.gold:"1.5px solid #bbb",marginRight:10,fontSize:11,fontWeight:700,background:sel?C.gold:"transparent",color:sel?"#fff":"#999"}}>{"ABCD"[oi]}</span>
                {opt}{done&&isA&&<span style={{float:"right"}}>✓</span>}{done&&sel&&!isA&&<span style={{float:"right"}}>✗</span>}
              </button>);
            })}
          </div>
          {done&&q.explanation&&<div style={{marginTop:12,padding:"11px 14px",borderRadius:8,background:dk?"rgba(201,163,80,.14)":"#f8f3e8",border:"1px solid "+(dk?"rgba(201,163,80,.3)":"#e6d7b6"),color:qTxt,fontSize:13,lineHeight:1.55,fontFamily:"'Source Sans 3',sans-serif"}}><strong>Why?</strong> {q.explanation}</div>}
        </div>
      ))}
      <div style={{display:"flex",gap:12,justifyContent:"flex-end"}}>
        {done&&<button onClick={()=>{setAns({});setDone(false);if(onReset)onReset();}} style={{background:"transparent",border:"1.5px solid "+C.gold,color:"#8b7355",borderRadius:8,padding:"10px 24px",cursor:"pointer",fontWeight:600,fontSize:14}}>Try Again</button>}
        {!done&&<button onClick={submitQuiz} disabled={Object.keys(ans).length<questions.length} style={{background:Object.keys(ans).length<questions.length?"#d0c9bc":"#1a1a1a",color:"#fff",border:"none",borderRadius:8,padding:"12px 32px",cursor:Object.keys(ans).length<questions.length?"not-allowed":"pointer",fontWeight:700,fontSize:14}}>Submit Answers</button>}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════
// ADD ARTICLE WIZARD
// ═══════════════════════════════════════
function preserveEditorialBlocks(originalBody, rewrittenBody){
  const original=(originalBody||"").split(/\n\n+|\n/).map(x=>x.trim()).filter(Boolean);
  const rewritten=(rewrittenBody||"").split(/\n\n+|\n/).map(x=>x.trim()).filter(Boolean);
  const isMarker=text=>/^\[(IMAGE|H2):[\s\S]*\]$/i.test(text);
  const contentCount=original.filter(text=>!isMarker(text)).length;
  const markers=original.map((text,index)=>({text,contentBefore:original.slice(0,index).filter(part=>!isMarker(part)).length})).filter(x=>isMarker(x.text));
  if(!markers.length)return rewrittenBody;
  const clean=rewritten.filter(text=>!markers.some(marker=>marker.text===text));
  const rewrittenContentCount=clean.length;
  let inserted=0;
  markers.forEach(marker=>{
    const ratio=contentCount?marker.contentBefore/contentCount:1;
    const position=Math.max(0,Math.min(clean.length,Math.round(ratio*rewrittenContentCount)+inserted));
    clean.splice(position,0,marker.text);inserted++;
  });
  return clean.join("\n\n");
}

function AddArticleWizard({onCancel,onSave,onSaveSection,existingIds,supabase,initialArticle=null,initialVocab=[],initialQuiz=[]}){
  const [step,setStep]=useState(1);
  const [form,setForm]=useState(initialArticle?{title:initialArticle.title||"",topics:normalizeArticleTopic(initialArticle.topics),level:String(initialArticle.level||"1"),body:initialArticle.body||"",body_idn:initialArticle.body_idn||"",image:initialArticle.image||"",writers:initialArticle.writers||"",source:initialArticle.source||"",published_on:initialArticle.date||new Date().toISOString().slice(0,10)}:{title:"",topics:"Lifestyle",level:"1",body:"",body_idn:"",image:"",writers:"EduEnglish Admin",source:"Admin",published_on:new Date().toISOString().slice(0,10)});
  const [vList,setVList]=useState(initialVocab.length?initialVocab.map(v=>({vid:v.vid,word:v.word,translation:v.translation,pos:v.pos||"Noun",context:v.context||""})):[{word:"",translation:"",pos:"Noun",context:""}]);
  const [qCount,setQCount]=useState(initialQuiz.length||4);
  const [qList,setQList]=useState(initialQuiz.map(q=>({qid:q.qid,question:q.question,options:[...q.options],answer:q.answer,explanation:q.explanation||""})));
  const [adjust,setAdjust]=useState(true);
  const [processing,setProcessing]=useState(false);
  const [savingPart,setSavingPart]=useState("");
  const [newId]=useState(()=>initialArticle?.id || `manual-${crypto.randomUUID()}`);
  const sI={width:"100%",padding:"10px 14px",border:"1.5px solid #d8d3c8",borderRadius:8,fontSize:14,fontFamily:"'Source Sans 3',sans-serif",background:"#fff",outline:"none"};
  const sT={...sI,minHeight:180,resize:"vertical",lineHeight:1.7,fontFamily:"'Source Serif 4',serif"};
  const sS={padding:"10px 14px",border:"1.5px solid #d8d3c8",borderRadius:8,fontSize:14,fontFamily:"'Source Sans 3',sans-serif",background:"#fff",outline:"none",cursor:"pointer"};
  const bP={padding:"11px 28px",background:"#1a1a1a",color:"#fff",border:"none",borderRadius:8,fontWeight:700,fontSize:14,cursor:"pointer",fontFamily:"'Source Sans 3',sans-serif"};
  const bS={...bP,background:"transparent",color:"#888",border:"1.5px solid #d8d3c8"};
  const lS={display:"block",fontSize:12,fontWeight:700,color:"#555",marginBottom:6,textTransform:"uppercase",letterSpacing:"0.06em"};
  const levelGuide={
    "1":{title:"Level 1 — A2–B1",length:"150–250 kata",description:"Pilih 6–10 vocabulary target dari Common Words. Gunakan struktur kalimat sederhana dan satu ide utama.",list:DB_EN},
    "2":{title:"Level 2 — B2",length:"300–500 kata",description:"Gunakan AWL tersaring hanya bila relevan. Jika tidak ada yang cocok, pilih vocabulary berita, collocation, atau istilah topik yang memang dibutuhkan.",list:DB_AWL_QUIZ},
    "3":{title:"Level 3 — C1–C2",length:"550–900 kata",description:"Tidak ada pembatasan pilihan kata. Pertahankan vocabulary berita, akademik, atau domain spesifik yang diperlukan.",list:[]}
  };
  const guide=levelGuide[form.level];
  const maxQuiz=form.level==="1"?3:form.level==="2"?4:5;
  const guideMatches=useMemo(()=>{
    if(!form.body.trim()||form.level==="3")return [];
    const bodyWords=new Set((form.body.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g)||[]));
    return guide.list.filter(v=>bodyWords.has((v.word||v.en).toLowerCase())).slice(0,18).map(v=>({word:v.word||v.en,translation:v.meaning||v.id,category:v.category}));
  },[form.body,form.level,guide.list]);
  const addGuideWord=(item)=>setVList(prev=>{
    if(prev.some(v=>v.word.toLowerCase()===item.word.toLowerCase()))return prev;
    const next={word:item.word,translation:item.translation,pos:item.category||"Noun",context:""};
    return prev.length===1&&!prev[0].word.trim()?[next]:[...prev,next];
  });
  const ok1=form.title.trim()&&form.body.trim();
  const ok2=vList.every(v=>v.word.trim()&&v.translation.trim());
  const initQ=()=>{setQCount(maxQuiz);setQList(Array.from({length:maxQuiz},()=>({question:"",options:["","","",""],answer:"",explanation:""})));setStep(4);};
  const processWithAI=async()=>{if(!supabase||!form.body.trim())return;setProcessing(true);try{const originalBody=form.body;const {data,error}=await supabase.functions.invoke("admin-articles",{body:{operation:"process",adjust,article:{body:originalBody,level:form.level}}});if(error)throw error;setForm(p=>({...p,body:preserveEditorialBlocks(originalBody,data.body_eng),body_idn:data.body_idn||p.body_idn}));setVList(data.vocabulary||[]);setQList(data.quiz||[]);setQCount((data.quiz||[]).length||3);setStep(4);}catch(error){alert(error.message||"AI gagal memproses artikel.");}finally{setProcessing(false);}};
  const uQ=(i,f,v)=>setQList(p=>p.map((q,j)=>j===i?{...q,[f]:v}:q));
  const uQO=(qi,oi,v)=>setQList(p=>p.map((q,j)=>j===qi?{...q,options:q.options.map((o,k)=>k===oi?v:o)}:q));
  const okSave=qList.length>0&&qList.every(q=>q.question.trim()&&q.options.every(o=>o.trim())&&q.answer.trim());
  const appendBlock=(block)=>setForm(p=>({...p,body:`${p.body.trimEnd()}${p.body.trim()?"\n\n":""}${block}\n\n`}));
  const insertImageBlock=()=>{const url=window.prompt("Tempel link gambar:");if(!url?.trim())return;const caption=window.prompt("Caption gambar (opsional):")||"";const credit=window.prompt("Sumber gambar (opsional):")||"";appendBlock(`[IMAGE: ${url.trim()} | ${caption.trim()} | ${credit.trim()}]`);};
  const insertSubtitle=()=>{const text=window.prompt("Tulis subtitle:");if(text?.trim())appendBlock(`[H2: ${text.trim()}]`);};
  const editorBlocks=form.body.split(/\n\n+|\n/).filter(Boolean);
  const buildArticle=()=>({id:newId,title:form.title.trim(),topics:form.topics,level:form.level,body:form.body.trim(),body_idn:form.body_idn.trim()||null,image:form.image.trim()||FALLBACK_ARTICLE_IMAGE,writers:form.writers.trim(),source:form.source.trim(),date:form.published_on,published_on:form.published_on});
  const buildVocab=()=>vList.filter(v=>v.word.trim()).map((v,i)=>({aid:newId,vid:v.vid||newId+"_V"+(i+1),word:v.word.trim(),translation:v.translation.trim(),pos:v.pos,context:v.context.trim()}));
  const buildQuiz=()=>qList.filter(q=>q.question.trim()&&q.answer.trim()).map((q,i)=>({qid:q.qid||newId+"_Q"+(i+1),aid:newId,question:q.question.trim(),options:q.options.map(o=>o.trim()),answer:q.answer.trim(),explanation:(q.explanation||"").trim()}));
  const savePart=async(part)=>{
    if(!initialArticle||!onSaveSection)return;
    try{setSavingPart(part);await onSaveSection({part,art:buildArticle(),vocs:buildVocab(),quizzes:buildQuiz()});}
    catch(error){alert(error.message||"Gagal menyimpan bagian ini.");}
    finally{setSavingPart("");}
  };
  const doSave=()=>{
    onSave(buildArticle(),buildVocab(),buildQuiz());
  };
  const steps=["Article Details","Vocabulary","Quiz Setup","Quiz Questions"];
  return(
    <div style={{maxWidth:720,margin:"0 auto",padding:"32px 24px 80px",animation:"fadeUp .3s ease-out"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:24}}>
        <h2 style={{fontFamily:"'Playfair Display',serif",fontSize:28,color:"#1a1a1a",margin:0}}>{initialArticle?"Edit Article":"Add New Article"}</h2>
        <button onClick={onCancel} style={bS}>Cancel</button>
      </div>
      <div style={{display:"flex",gap:4,marginBottom:28}}>{steps.map((l,i)=>(<div key={i} style={{flex:1,textAlign:"center"}}><div style={{height:4,borderRadius:2,background:i+1<=step?"#1a1a1a":"#e0dcd5",marginBottom:6}}/><span style={{fontSize:10,fontWeight:i+1===step?700:500,color:i+1<=step?"#1a1a1a":"#aaa",textTransform:"uppercase",letterSpacing:"0.06em"}}>{l}</span></div>))}</div>
      {step===1&&<div style={{display:"flex",flexDirection:"column",gap:18}}>
        <div><label style={lS}>Title *</label><input style={sI} value={form.title} onChange={e=>setForm(p=>({...p,title:e.target.value}))} placeholder="Enter article title..."/></div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
          <div><label style={lS}>Category</label><select style={{...sS,width:"100%"}} value={form.topics} onChange={e=>setForm(p=>({...p,topics:e.target.value}))}>{ARTICLE_TOPICS.map(c=><option key={c}>{c}</option>)}</select></div>
          <div><label style={lS}>Level</label><select style={{...sS,width:"100%"}} value={form.level} onChange={e=>setForm(p=>({...p,level:e.target.value}))}>{[["1","Level 1 — A2–B1"],["2","Level 2 — B2"],["3","Level 3 — C1–C2"]].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></div>
        </div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 150px",gap:14}}><div><label style={lS}>Penulis</label><input style={sI} value={form.writers} onChange={e=>setForm(p=>({...p,writers:e.target.value}))}/></div><div><label style={lS}>Sumber</label><input style={sI} value={form.source} onChange={e=>setForm(p=>({...p,source:e.target.value}))}/></div><div><label style={lS}>Tanggal</label><input type="date" style={sI} value={form.published_on} onChange={e=>setForm(p=>({...p,published_on:e.target.value}))}/></div></div>
        <div><label style={lS}>Image URL (optional)</label><input style={sI} value={form.image} onChange={e=>setForm(p=>({...p,image:e.target.value}))} placeholder="https://..."/></div>
        <div><label style={lS}>Body Text *</label><textarea style={sT} value={form.body} onChange={e=>setForm(p=>({...p,body:e.target.value}))} placeholder="Paste full article. Separate paragraphs with blank lines."/><div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,marginTop:7,flexWrap:"wrap"}}><span style={{fontSize:11,color:"#aaa"}}>{form.body.split(/\s+/).filter(Boolean).length} words</span><div style={{display:"flex",gap:7}}><button type="button" onClick={insertSubtitle} style={{padding:"6px 10px",border:"1px solid #d8d3c8",borderRadius:6,background:"#fff",color:"#5d5144",fontSize:12,fontWeight:700,cursor:"pointer"}}>H2 Subtitle</button><button type="button" onClick={insertImageBlock} style={{padding:"6px 10px",border:"1px solid #d8d3c8",borderRadius:6,background:"#fff",color:"#5d5144",fontSize:12,fontWeight:700,cursor:"pointer"}}>🖼 Sisipkan gambar</button></div></div>{editorBlocks.some(x=>/^\[(IMAGE|H2):/i.test(x.trim()))&&<div style={{marginTop:12,padding:14,border:"1px solid #e8e2d8",borderRadius:10,background:"#fdfcf9"}}><div style={{fontSize:11,fontWeight:700,color:"#8b7355",marginBottom:10,letterSpacing:".06em"}}>PRATINJAU BLOK DI BODY</div>{editorBlocks.map((b,i)=>{const h=b.trim().match(/^\[H2:\s*(.*?)\s*\]$/i);const m=b.trim().match(/^\[IMAGE:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\]$/i);if(h)return <h2 key={i} style={{fontFamily:"'DM Serif Display',serif",fontSize:22,margin:"16px 0 8px"}}>{h[1]}</h2>;if(m)return <figure key={i} style={{margin:"14px 0"}}><img src={m[1].trim()} alt={m[2].trim()||"Preview"} onError={handleArticleImageFallback} style={{width:"100%",maxHeight:220,objectFit:"cover",borderRadius:8}}/><figcaption style={{fontSize:11,color:"#777",marginTop:5}}>{m[2]}{m[3]&&` · ${m[3]}`}</figcaption></figure>;return null;})}</div>}</div>
        <div><label style={lS} htmlFor="article-translation">Terjemahan Bahasa Indonesia (opsional)</label><textarea id="article-translation" style={sT} value={form.body_idn} onChange={e=>setForm(p=>({...p,body_idn:e.target.value}))} placeholder="Masukkan terjemahan artikel di sini, atau gunakan Proses dengan AI."/><p style={{fontSize:12,color:"#666",marginTop:6}}>Periksa terjemahan sebelum menerbitkan. Tombol EN/ID muncul jika terjemahan tersedia.</p></div>
        <div style={{background:"#f7f4ed",border:"1px solid #e8e2d8",borderRadius:10,padding:"14px 16px",fontSize:13,color:"#5d5144"}}>
          <strong style={{color:"#1a1a1a"}}>{guide.title}</strong> · target {guide.length}<br/>
          <span>{guide.description}</span>
          {form.level!=="3"&&form.body.trim()&&<div style={{marginTop:8,fontSize:12,color:"#8b7355"}}>Terdeteksi {guideMatches.length} kata dari daftar panduan dalam teks. Pilih yang benar-benar penting sebagai target vocabulary di langkah berikutnya.</div>}
        </div>
        <div style={{display:"flex",justifyContent:"space-between",gap:10,alignItems:"center",flexWrap:"wrap"}}><label style={{fontSize:12,color:"#555",display:"flex",gap:7,alignItems:"center"}}><input type="checkbox" checked={adjust} onChange={e=>setAdjust(e.target.checked)}/> Sesuaikan body ke Level {form.level} dengan AI</label><div style={{display:"flex",gap:10,flexWrap:"wrap",justifyContent:"flex-end"}}><button onClick={onCancel} style={bS}>Cancel</button>{initialArticle&&<button type="button" onClick={()=>savePart("body")} disabled={!ok1||savingPart!==""} style={{...bP,background:"#325f8d",opacity:ok1&&savingPart===""?1:.55}}>💾 {savingPart==="body"?"Saving...":"Save Body & Details"}</button>}<button type="button" onClick={processWithAI} disabled={!ok1||processing} style={{...bP,background:"#2d6a4f",opacity:ok1&&!processing?1:.4}}>{processing?"Memproses AI...":"✨ Proses dengan AI"}</button><button onClick={()=>setStep(2)} disabled={!ok1} style={{...bP,opacity:ok1?1:0.4,cursor:ok1?"pointer":"not-allowed"}}>Manual →</button></div></div>
      </div>}
      {step===2&&<div>
        <p style={{fontSize:14,color:"#666",marginBottom:12}}>{form.level==="1"?"Pilih vocabulary target dari Common Words yang muncul di artikel.":form.level==="2"?"Pilih vocabulary penting dari artikel. AWL tersaring hanya digunakan bila kata tersebut benar-benar relevan.":"Pilih vocabulary penting dari artikel tanpa pembatasan daftar."}</p>
        {guideMatches.length>0&&<div style={{background:"#f7f4ed",border:"1px solid #e8e2d8",borderRadius:10,padding:"12px 14px",marginBottom:18}}><div style={{fontSize:12,fontWeight:700,color:"#6b5634",marginBottom:8}}>{form.level==="2"?"KANDIDAT AWL OPSIONAL — klik bila relevan":"REKOMENDASI DARI TEKS — klik untuk menambahkan"}</div><div style={{display:"flex",flexWrap:"wrap",gap:7}}>{guideMatches.map(item=><button key={item.word} type="button" onClick={()=>addGuideWord(item)} style={{background:"#fff",border:"1px solid #d8d3c8",borderRadius:16,padding:"5px 10px",fontSize:12,color:"#4b4136",cursor:"pointer"}}>{item.word} · {item.translation}</button>)}</div></div>}
        {vList.map((v,i)=>(<div key={i} style={{background:i%2===0?"#fff":"#f9f6f0",border:"1px solid #e8e2d8",borderRadius:10,padding:"16px 18px",marginBottom:10}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}><span style={{fontSize:12,fontWeight:700,color:"#8b7355"}}>Word {i+1}</span>{vList.length>1&&<button onClick={()=>setVList(p=>p.filter((_,j)=>j!==i))} style={{padding:"4px 10px",background:"transparent",color:"#c1554d",border:"1px solid #e8c0bc",borderRadius:6,fontSize:12,cursor:"pointer"}}>Remove</button>}</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 100px",gap:10,marginBottom:8}}>
            <input style={sI} value={v.word} onChange={e=>{const n=[...vList];n[i].word=e.target.value;setVList(n);}} placeholder="English word"/>
            <input style={sI} value={v.translation} onChange={e=>{const n=[...vList];n[i].translation=e.target.value;setVList(n);}} placeholder="Indonesian"/>
            <select style={sS} value={v.pos} onChange={e=>{const n=[...vList];n[i].pos=e.target.value;setVList(n);}}>{["Noun","Verb","Adjective","Adverb","Preposition"].map(p=><option key={p}>{p}</option>)}</select>
          </div>
          <input style={sI} value={v.context} onChange={e=>{const n=[...vList];n[i].context=e.target.value;setVList(n);}} placeholder="Context sentence (optional)"/>
        </div>))}
        <button onClick={()=>setVList(p=>[...p,{word:"",translation:"",pos:"Noun",context:""}])} style={{width:"100%",padding:12,border:"2px dashed #d8d3c8",borderRadius:10,background:"transparent",color:"#8b7355",fontWeight:700,fontSize:13,cursor:"pointer",marginBottom:18}}>+ Add Another Word</button>
        <div style={{display:"flex",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}><button onClick={()=>setStep(1)} style={bS}>← Back</button><div style={{display:"flex",gap:10,flexWrap:"wrap"}}>{initialArticle&&<button type="button" onClick={()=>savePart("vocab")} disabled={!ok2||savingPart!==""} style={{...bP,background:"#325f8d",opacity:ok2&&savingPart===""?1:.55}}>💾 {savingPart==="vocab"?"Saving...":"Save Vocabulary"}</button>}<button onClick={()=>setStep(3)} disabled={!ok2} style={{...bP,opacity:ok2?1:0.4,cursor:ok2?"pointer":"not-allowed"}}>Next: Quiz Setup →</button></div></div>
      </div>}
      {step===3&&<div style={{textAlign:"center",padding:"40px 0"}}>
        <div style={{fontSize:48,marginBottom:16}}>🧠</div>
        <h3 style={{fontFamily:"'Playfair Display',serif",fontSize:24,marginBottom:8}}>Reading Comprehension Quiz</h3>
        <p style={{fontSize:14,color:"#666",marginBottom:28,maxWidth:400,margin:"0 auto 28px"}}>Level {form.level} menggunakan maksimal {maxQuiz} soal.</p>
        <div style={{display:"flex",justifyContent:"center",gap:12,marginBottom:32}}><div style={{width:64,height:64,borderRadius:12,background:"#1a1a1a",color:"#fff",display:"grid",placeItems:"center",fontFamily:"'DM Serif Display',serif",fontSize:24}}>{maxQuiz}</div></div>
        <div style={{display:"flex",justifyContent:"center",gap:10}}><button onClick={()=>setStep(2)} style={bS}>← Back</button><button onClick={initQ} style={bP}>Next: Write Questions →</button></div>
      </div>}
      {step===4&&<div>
        {qList.map((q,qi)=>(<div key={qi} style={{background:"#fff",border:"1px solid #e8e2d8",borderRadius:12,padding:"20px 22px",marginBottom:16}}>
          <div style={{fontSize:13,fontWeight:700,color:C.gold,marginBottom:10}}>Question {qi+1} of {qCount}</div>
          <textarea style={{...sT,minHeight:70,marginBottom:12}} value={q.question} onChange={e=>uQ(qi,"question",e.target.value)} placeholder="Write question..."/>
          <div style={{fontSize:12,fontWeight:700,color:"#555",marginBottom:8,textTransform:"uppercase",letterSpacing:"0.06em"}}>Options (click radio for correct answer)</div>
          {q.options.map((opt,oi)=>(<div key={oi} style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
            <input type="radio" name={"a"+qi} checked={q.answer===opt&&opt.trim()!==""} onChange={()=>uQ(qi,"answer",opt)} style={{accentColor:C.gold,width:18,height:18,cursor:"pointer"}}/>
            <span style={{width:22,height:22,borderRadius:6,background:"#f0ece4",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,fontWeight:700,color:"#8b7355",flexShrink:0}}>{"ABCD"[oi]}</span>
            <input style={{...sI,flex:1}} value={opt} onChange={e=>{uQO(qi,oi,e.target.value);if(q.answer===q.options[oi])uQ(qi,"answer",e.target.value);}} placeholder={`Option ${"ABCD"[oi]}`}/>
          </div>))}
          <div style={{fontSize:12,fontWeight:700,color:"#555",margin:"14px 0 7px",textTransform:"uppercase",letterSpacing:"0.06em"}}>Pembahasan</div><textarea style={{...sT,minHeight:90}} value={q.explanation||""} onChange={e=>uQ(qi,"explanation",e.target.value)} placeholder="Mengapa jawaban benar, bukti dari teks, dan mengapa distractor terkuat salah..."/>
        </div>))}
        <div style={{display:"flex",justifyContent:"space-between",gap:10,marginTop:8,flexWrap:"wrap"}}><button onClick={()=>setStep(1)} style={bS}>← Edit Body</button><div style={{display:"flex",gap:10,flexWrap:"wrap"}}>{initialArticle&&<button type="button" onClick={()=>savePart("quiz")} disabled={!okSave||savingPart!==""} style={{...bP,background:"#325f8d",opacity:okSave&&savingPart===""?1:.55}}>💾 {savingPart==="quiz"?"Saving...":"Save Quiz"}</button>}<button onClick={doSave} disabled={!okSave} style={{...bP,background:okSave?"#2d6a4f":"#ccc",cursor:okSave?"pointer":"not-allowed"}}>✓ {initialArticle?"Save All Sections":"Save Article"}</button></div></div>
      </div>}
    </div>
  );
}

// ═══════════════════════════════════════
// READING MODULE
// ═══════════════════════════════════════
// Reading scroll progress bar
function ReadingProgressBar({ dark }) {
  const [pct, setPct] = useState(0);
  useEffect(() => {
    const onScroll = () => {
      const el = document.documentElement;
      const scrolled = el.scrollTop || document.body.scrollTop;
      const total = el.scrollHeight - el.clientHeight;
      setPct(total > 0 ? Math.min(100, Math.round((scrolled / total) * 100)) : 0);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <div style={{position:"fixed",top:0,left:0,right:0,zIndex:9999,height:3,background:"transparent",pointerEvents:"none"}}>
      <div style={{height:"100%",width:pct+"%",background:"linear-gradient(90deg,#F39C12,#f5b942)",transition:"width .1s linear",borderRadius:"0 2px 2px 0",boxShadow:"0 0 8px rgba(243,156,18,0.6)"}}/>
    </div>
  );
}

// Topik dropdown untuk menu Reading Room
function TopikDropdown({ cat, setCat, dark }) {
  const [open, setOpen] = useState(false);
  const OTHER_TOPICS = ["Lifestyle","Economic","News","Education","Literature"];
  const isActive = OTHER_TOPICS.includes(cat);
  return (
    <div style={{position:"relative"}} onMouseEnter={()=>setOpen(true)} onMouseLeave={()=>setOpen(false)}>
      <button style={{background:"none",border:"none",padding:"14px 18px",color:isActive?(dark?"#fff":"#1a1a1a"):(dark?"rgba(255,255,255,0.5)":"rgba(0,0,0,0.45)"),fontFamily:"'Source Sans 3',sans-serif",fontSize:13,fontWeight:isActive?700:600,cursor:"pointer",borderBottom:isActive?"3px solid #F39C12":"3px solid transparent",transition:"all .15s",display:"flex",alignItems:"center",gap:5,whiteSpace:"nowrap"}}>
        {isActive ? cat : "Topik"}
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{transition:"transform .2s",transform:open?"rotate(180deg)":"none"}}><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      {open&&(
        <div style={{position:"absolute",top:"100%",left:0,background:dark?"#1e2a47":"#fff",borderRadius:10,boxShadow:"0 8px 32px rgba(0,0,0,0.18)",minWidth:160,overflow:"hidden",border:"1px solid "+(dark?"rgba(255,255,255,0.08)":"#e5e7eb"),zIndex:200}}>
          {isActive&&<button onClick={()=>{setCat("all");setOpen(false);}} style={{display:"block",width:"100%",background:"none",border:"none",padding:"10px 16px",color:dark?"rgba(255,255,255,0.5)":"#9ca3af",fontFamily:"'Source Sans 3',sans-serif",fontSize:12,cursor:"pointer",textAlign:"left",borderBottom:"1px solid "+(dark?"rgba(255,255,255,0.06)":"#f3f4f6")}}>← Semua Topik</button>}
          {OTHER_TOPICS.map(t=>(
            <button key={t} onClick={()=>{setCat(t);setOpen(false);}} style={{display:"block",width:"100%",background:cat===t?(dark?"rgba(243,156,18,0.15)":"#FEF3CD"):"none",border:"none",padding:"11px 16px",color:cat===t?"#F39C12":(dark?"rgba(255,255,255,0.8)":"#374151"),fontFamily:"'Source Sans 3',sans-serif",fontSize:13,fontWeight:cat===t?700:500,cursor:"pointer",textAlign:"left",transition:"background .12s"}}
              onMouseEnter={e=>{if(cat!==t)e.currentTarget.style.background=dark?"rgba(255,255,255,0.05)":"#f9fafb";}}
              onMouseLeave={e=>{if(cat!==t)e.currentTarget.style.background="none";}}>
              {t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════
// ARTICLE LIST SKELETON (shown while sheets load & no cache yet)
// ═══════════════════════════════════════
function ArticleSkeleton({ dark }){
  const pulse={background:dark?"#2a2a2a":"#ece7de",borderRadius:6,animation:"skPulse 1.2s ease-in-out infinite"};
  return(
    <div style={{maxWidth:1100,margin:"0 auto",padding:"20px 24px 60px"}}>
      <div style={{display:"grid",gridTemplateColumns:"1.1fr 1fr",gap:36,marginBottom:40,paddingBottom:40,borderBottom:"2px solid "+(dark?"#2a2a2a":"#e0dcd5")}}>
        <div style={{aspectRatio:"4/3",borderRadius:8,...pulse}}/>
        <div>
          <div style={{...pulse,width:90,height:12,marginBottom:14}}/>
          <div style={{...pulse,width:"78%",height:28,marginBottom:14}}/>
          <div style={{...pulse,width:"58%",height:28,marginBottom:18}}/>
          <div style={{...pulse,width:"100%",height:14,marginBottom:9}}/>
          <div style={{...pulse,width:"94%",height:14,marginBottom:9}}/>
          <div style={{...pulse,width:"72%",height:14}}/>
        </div>
      </div>
      {[0,1,2].map(i=>(
        <div key={i} style={{display:"grid",gridTemplateColumns:"230px 1fr",gap:24,marginBottom:28,paddingBottom:28,borderBottom:"1px solid "+(dark?"#2a2a2a":"#e0dcd5")}}>
          <div style={{aspectRatio:"16/10",borderRadius:8,...pulse}}/>
          <div>
            <div style={{...pulse,width:80,height:11,marginBottom:12}}/>
            <div style={{...pulse,width:"64%",height:20,marginBottom:12}}/>
            <div style={{...pulse,width:"100%",height:13,marginBottom:8}}/>
            <div style={{...pulse,width:"88%",height:13}}/>
          </div>
        </div>
      ))}
    </div>
  );
}

// ═══════════════════════════════════════
// PODCAST BUKU — rekomendasi podcast buku bahasa Indonesia
// ═══════════════════════════════════════
const PODCAST_BUKU = [
  { id:"ah", icon:"📚", title:"The Atomic Habits Workbook", author:"James Clear", year:"2025", desc:"Panduan praktis membangun kebiasaan baik dan menghentikan kebiasaan buruk lewat perubahan kecil yang konsisten.", url:"https://www.youtube.com/watch?v=EjsOVI6jhFs&list=PLVkOdA10Gcho" },
  { id:"sc", icon:"💬", title:"Supercommunicators", author:"Charles Duhigg", year:"2024", desc:"Membedah ilmu komunikasi: tiga jenis percakapan dan cara terhubung dengan siapa pun.", url:"https://www.youtube.com/watch?v=Ssp_6hXQrZE&list=PLVkOdA10Gcho&index=2" },
  { id:"lt", icon:"🕊️", title:"The Let Them Theory", author:"Mel Robbins", year:"2024", desc:"Filosofi melepas kendali atas orang lain agar kamu fokus pada yang bisa kamu kendalikan: dirimu sendiri.", url:"https://www.youtube.com/watch?v=U6LDy_WeQoQ&list=PLVkOdA10Gcho&index=3" },
  { id:"ps", icon:"🧩", title:"Problem Solving 101", author:"Ken Watanabe", year:"2007", desc:"Kerangka berpikir sederhana untuk memecahkan masalah dengan jernih, dari yang kecil hingga yang kompleks.", url:"https://www.youtube.com/watch?v=AiML-SkvXz4&list=PLVkOdA10Gcho&index=4" },
  { id:"wn", icon:"🌏", title:"Why Nations Fail", author:"Daron Acemoglu & James Robinson", year:"2012", desc:"Mengapa ada negara maju dan ada yang tertinggal? Kuncinya terletak pada institusi politik dan ekonominya.", url:"https://www.youtube.com/watch?v=I-hYerihcS4&list=PLVkOdA10Gcho&index=5" },
];

function PodcastSlider({ dark, onSeeMore }){
  const ref=useRef(null);
  const scroll=(dir)=>ref.current?.scrollBy({left:dir*220,behavior:"smooth"});
  const cardBg=dark?"#1a1a1a":"#fff";
  const bdrC=dark?"#333":"#eee";
  const txtP=dark?"#f0ece4":"#1a1a1a";
  const txtS=dark?"rgba(240,236,228,0.5)":"#718096";
  const btn=dark?"rgba(255,255,255,0.15)":"#fff";
  return(
    <div style={{position:"relative"}}>
      <div ref={ref} style={{display:"flex",gap:14,overflowX:"auto",scrollbarWidth:"none",WebkitOverflowScrolling:"touch",padding:"2px 2px 10px"}}>
        {PODCAST_BUKU.map(p=>(
          <div key={p.id} onClick={()=>window.open(p.url,"_blank","noopener")} style={{flexShrink:0,width:220,background:"transparent",padding:"14px 18px 18px 0",border:"none",borderTop:"2px solid "+(dark?"#555":"#1a1a1a"),cursor:"pointer",transition:"opacity .18s",display:"flex",flexDirection:"column"}}
            onMouseEnter={e=>{e.currentTarget.style.opacity=".68";}}
            onMouseLeave={e=>{e.currentTarget.style.opacity="1";}}>
            <div style={{fontSize:9,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:"#c65d2e",marginBottom:18}}>Book audio</div>
            <div style={{fontWeight:700,fontSize:"0.85rem",color:txtP,marginBottom:4,lineHeight:1.3}}>{p.title}</div>
            <div style={{fontSize:"0.72rem",color:txtS}}>{p.author} · {p.year}</div>
          </div>
        ))}
        <div onClick={onSeeMore} style={{flexShrink:0,width:180,padding:"14px 0 18px",cursor:"pointer",borderTop:"2px solid #c65d2e",display:"flex",flexDirection:"column",justifyContent:"space-between",gap:8,color:txtP,textAlign:"left"}}>
          <span style={{fontSize:9,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:"#c65d2e"}}>Library</span>
          <span style={{fontSize:"1rem",fontWeight:700}}>Explore all audio →</span>
          <span style={{fontSize:"0.7rem",color:txtS}}>{PODCAST_BUKU.length} podcast buku</span>
        </div>
      </div>
      <button onClick={()=>scroll(-1)} aria-label="Geser kiri" style={{position:"absolute",left:-8,top:"46%",transform:"translateY(-50%)",width:30,height:30,borderRadius:2,background:btn,border:"1px solid "+(dark?"#444":"#d8d3c8"),color:txtP,cursor:"pointer",fontSize:15,display:"flex",alignItems:"center",justifyContent:"center",zIndex:2}}>‹</button>
      <button onClick={()=>scroll(1)} aria-label="Geser kanan" style={{position:"absolute",right:-8,top:"46%",transform:"translateY(-50%)",width:30,height:30,borderRadius:2,background:btn,border:"1px solid "+(dark?"#444":"#d8d3c8"),color:txtP,cursor:"pointer",fontSize:15,display:"flex",alignItems:"center",justifyContent:"center",zIndex:2}}>›</button>
    </div>
  );
}

function PodcastBukuPage({ onBack, dark }){
  const txtP=dark?"#f0ece4":"#1a1a1a";
  const txtS=dark?"rgba(240,236,228,0.55)":"#666";
  const bgCard=dark?"#1a1a1a":"#fff";
  const bdrC=dark?"#333":"#ddd";
  return(
    <div style={{minHeight:"100vh",background:dark?"#0f0f0f":"#faf7f2",fontFamily:"'Source Sans 3',sans-serif"}}>
      <div style={{position:"sticky",top:48,zIndex:100,background:dark?"rgba(15,15,15,0.97)":"rgba(250,247,242,0.95)",backdropFilter:"blur(10px)",borderBottom:"1px solid "+bdrC,padding:"12px 0"}}>
        <div style={{maxWidth:900,margin:"0 auto",padding:"0 24px",display:"flex",alignItems:"center",gap:16}}>
          <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",fontSize:14,fontWeight:600,color:"#8b7355",fontFamily:"'Source Sans 3',sans-serif"}}>← Kembali</button>
          <span style={{fontFamily:"'Playfair Display',serif",fontSize:20,color:txtP}}>🎧 Podcast Buku</span>
        </div>
      </div>
      <div style={{maxWidth:900,margin:"0 auto",padding:"32px 24px 80px"}}>
        <p style={{fontSize:14,color:txtS,lineHeight:1.6,marginBottom:24,fontFamily:"'Source Serif 4',serif"}}>
          Rekomendasi podcast berbahasa Indonesia yang membahas buku, literasi, dan budaya membaca. Cocok menemani kamu belajar dan menambah wawasan.
        </p>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(260px,1fr))",gap:16}}>
          {PODCAST_BUKU.map(p=>(
            <div key={p.id} style={{background:bgCard,borderRadius:14,padding:20,border:"1px solid "+bdrC,display:"flex",flexDirection:"column",boxShadow:dark?"none":"0 2px 12px rgba(26,39,68,0.06)"}}>
              <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:12}}>
                <div style={{width:44,height:44,borderRadius:12,background:"#FEF3CD",display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,flexShrink:0}}>{p.icon}</div>
                <div>
                  <div style={{fontWeight:700,fontSize:15,color:txtP,lineHeight:1.3}}>{p.title}</div>
                  <div style={{fontSize:12,color:C.sage,fontWeight:600,marginTop:2}}>{p.author} · {p.year}</div>
                </div>
              </div>
              <p style={{fontSize:13,color:txtS,lineHeight:1.55,marginBottom:16,flex:1}}>{p.desc}</p>
              <a href={p.url} target="_blank" rel="noopener noreferrer" style={{display:"inline-flex",alignItems:"center",gap:6,alignSelf:"flex-start",padding:"8px 16px",background:"#c4302b",color:"#fff",borderRadius:8,fontSize:12,fontWeight:700,textDecoration:"none",fontFamily:"'Source Sans 3',sans-serif"}}>▶ Tonton di YouTube</a>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function getSourceName(source){
  if(!source)return "Tumbuh Academy";
  try{
    return new URL(source).hostname.replace(/^www\./,"").replace(/^amp\./,"");
  }catch{
    return source;
  }
}

function readingMinutes(wordCount, body=""){
  const words=Number(wordCount)||body.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1,Math.ceil(words/180));
}

function articleIdFromPath(pathname=window.location.pathname){
  const match=pathname.match(/^\/article\/([^/]+)\/?$/);
  if(!match)return null;
  try{return decodeURIComponent(match[1]);}catch{return null;}
}

function articlePath(articleId){
  return `/article/${encodeURIComponent(articleId)}`;
}

function moduleFromPath(pathname=window.location.pathname){
  if(pathname === "/profile" || pathname === "/profile/") return "profile";
  if(pathname === "/vocab" || pathname === "/vocab/") return "vocab";
  if(pathname === "/login" || pathname === "/login/") return "login";
  return "reading";
}

function modulePath(module){
  if(module === "profile") return "/profile";
  if(module === "vocab") return "/vocab";
  if(module === "login") return "/login";
  return "/";
}

function ReadingModule({ supabase, currentUser, isAdmin, initialAdmin=false }){
  console.log("🔵 ReadingModule mounted");
  console.log("supabase:", supabase);
  console.log("currentUser:", currentUser);
  const [articles,setArticles]=useState(INIT_ARTICLES);
  const [artVocab,setArtVocab]=useState(INIT_AV);
  const [rdQuiz,setRdQuiz]=useState(INIT_QUIZ);
  const [cat,setCat]=useState([]);
  const [selArt,setSelArt]=useState(null);
  const [artTab,setArtTab]=useState("read");
  const [dark,setDark]=useState(false);
  const [showAdmin,setShowAdmin]=useState(initialAdmin);
  const [showAdd,setShowAdd]=useState(false);
  const [editingArticle,setEditingArticle]=useState(null);
  const [checked,setChecked]=useState(new Set());
  const [adminSort,setAdminSort]=useState("date-desc");
  const [editing,setEditing]=useState(null);
  const [editVal,setEditVal]=useState("");
  const [sheetsStatus,setSheetsStatus]=useState("idle"); // idle|loading|ok|error
  const [uploadStatus,setUploadStatus]=useState("");
  const [readingAns, setReadingAns] = useState({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [readingResult, setReadingResult] = useState(null);
  const [readingSaveStatus, setReadingSaveStatus] = useState("idle");
  const [readingSaveError, setReadingSaveError] = useState("");
  const [langMode, setLangMode] = useState("en"); // "en"|"id" body language toggle
  useEffect(()=>{setLangMode("en");},[selArt?.id]);
  const [featuredIds, setFeaturedIds] = useState(new Set(["A1","A2","A3"])); // Featured top articles
  const [levelFilter, setLevelFilter] = useState([]);
  const [showPodcast, setShowPodcast] = useState(false); // "Podcast Buku" page
  const [completedIds, setCompletedIds] = useState(new Set()); // article ids whose quiz is already answered

  // Load which articles this user already finished the quiz for, so they can be hidden from the list
  useEffect(() => {
    if (!supabase || !currentUser) { setCompletedIds(new Set()); return; }
    supabase.from("reading_progress").select("article_id").eq("user_id", currentUser.id).gt("quiz_answered", 0)
      .then(({ data, error }) => {
        if (error) { console.error("Error loading reading progress:", error); return; }
        setCompletedIds(new Set((data || []).map(r => r.article_id)));
      });
  }, [supabase, currentUser]);

  const handleArticleClick = (a) => {
    setSelArt(a); setReadingAns({}); setQuizSubmitted(false); setReadingResult(null); setReadingSaveStatus("idle"); setReadingSaveError("");
    window.history.pushState({articleId:a.id}, "", articlePath(a.id));
  };

  const closeArticle = () => {
    setSelArt(null);
    setArtTab("read");
    window.history.pushState({}, "", "/");
  };

  // A reading link is shareable and survives refresh. Wait for the content data
  // before resolving the article ID because the page can start from cache or API.
  useEffect(() => {
    const restoreArticleFromUrl = () => {
      const articleId=articleIdFromPath();
      if(!articleId){setSelArt(null);return;}
      const article=articles.find(a=>a.id===articleId);
      if(article){
        setSelArt(article);
        setReadingAns({}); setQuizSubmitted(false); setReadingResult(null); setReadingSaveStatus("idle"); setReadingSaveError(""); setArtTab("read");
      }
    };
    restoreArticleFromUrl();
    window.addEventListener("popstate",restoreArticleFromUrl);
    return()=>window.removeEventListener("popstate",restoreArticleFromUrl);
  },[articles]);
  // Read the published Supabase copy first. Google Sheets remains the editor and
  // only acts as a compatibility fallback while a deployment is being migrated.
  useEffect(()=>{
    let cancelled=false;

    const saveCache=(articles,vocab,quiz)=>{
      try{
        const prev=JSON.parse(localStorage.getItem(SHEETS_CACHE_KEY)||"{}");
        localStorage.setItem(SHEETS_CACHE_KEY, JSON.stringify({
          articles: articles??prev.articles??[],
          vocab: vocab??prev.vocab??[],
          quiz: quiz??prev.quiz??[]
        }));
      }catch(e){console.error("Cache save error:",e);}
    };

    // 1) Render cached data instantly → zero blank space on repeat visits
    try{
      const raw=localStorage.getItem(SHEETS_CACHE_KEY);
      if(raw){
        const c=JSON.parse(raw);
        if(c&&Array.isArray(c.articles)&&c.articles.length){
          setArticles(c.articles);
          setArtVocab(c.vocab||[]);
          setRdQuiz(c.quiz||[]);
          setSheetsStatus("ok");
        }
      }
    }catch(e){console.error("Cache read error:",e);}

    setSheetsStatus(s=>s==="ok"?"ok":"loading");

    fetchReadingFromSupabase(supabase).then(data=>{
      if(cancelled || !data) return;
      setArticles(data.articles);
      setArtVocab(data.vocab);
      setRdQuiz(data.quiz);
      saveCache(data.articles, data.vocab, data.quiz);
      setSheetsStatus("ok");
      console.log(`✅ Supabase reading data loaded: ${data.articles.length}/${data.vocab.length}/${data.quiz.length}`);
    }).catch(error=>{
      console.warn("Supabase reading data unavailable; trying Google Sheets fallback.", error);
    });

    if(supabase){
      return()=>{cancelled=true;};
    }

    // The fallback preserves service for older deployments while the scheduled
    // Sheet → Supabase sync is being configured.
    if(!GOOGLE_API_KEY||!SHEETS_ID){
      if(!supabase) setSheetsStatus("idle");
      return()=>{cancelled=true;};
    }

    // 2) Articles first — the list appears as soon as this resolves
    fetchSheet(SHEET_ARTICLES).then(artRows=>{
      if(cancelled)return;
      const {articles:a}=parseArticlesSheet(artRows||[]);
      if(a.length>0){setArticles(a);saveCache(a,null,null);setSheetsStatus("ok");}
      else{setSheetsStatus(s=>s==="ok"?"ok":"error");}
      console.log(`✅ Articles loaded: ${a.length}`);
    }).catch(e=>{
      console.error("❌ Articles sheet error:",e);
      if(!cancelled)setSheetsStatus("error");
    });

    // 3) Vocab + quiz in parallel, then finalize cache
    Promise.all([
      fetchSheet(SHEET_RD_VOCAB),
      fetchSheet(SHEET_RD_QUIZ)
    ]).then(([vocabRows,quizRows])=>{
      if(cancelled)return;
      const v=parseVocabSheetNew(vocabRows||[]);
      const q=parseQuizSheetNew(quizRows||[]);
      setArtVocab(v);
      setRdQuiz(q);
      saveCache(null,v,q);
      setSheetsStatus("ok");
      console.log(`✅ Vocab/quiz loaded: ${v.length}/${q.length}`);
    }).catch(e=>{
      console.error("❌ Vocab/quiz sheet error:",e);
      if(!cancelled)setSheetsStatus("error");
    });

    return()=>{cancelled=true;};
  },[supabase]);

  // Admin: upload Excel for articles
  const handleArticleUpload=async(file)=>{
    setUploadStatus("Memproses file...");
    try{
      let rows;
      if(file.name.endsWith(".csv")){
        rows=await parseCsvFile(file);
      }else{
        const sheets=await parseExcelFile(file);
        // Use first sheet
        const firstSheet=Object.values(sheets)[0];
        rows=firstSheet;
      }
      if(!rows||!rows.length){setUploadStatus("❌ File kosong atau format tidak sesuai.");return;}
      // Normalize headers to lowercase
      rows=rows.map(r=>{const o={};Object.keys(r).forEach(k=>{o[k.trim().toLowerCase().replace(/\s+/g,"_")]=String(r[k]||"").trim();});return o;});
      const {articles:a,vocab:v,quiz:q}=parseArticlesSheet(rows);
      if(a.length===0){setUploadStatus("❌ Tidak ada artikel valid ditemukan. Pastikan ada kolom: id, title, body");return;}
      // If Sheets configured, try to append
      if(GOOGLE_API_KEY&&SHEETS_ID){
        setUploadStatus("Mengirim ke Google Sheets...");
        const artHeaders=["id","title","topics","level","body","image_url",
          ...Array.from({length:10},(_,i)=>[`vocab_${i+1}`,`trans_${i+1}`,`pos_${i+1}`,`context_${i+1}`]).flat(),
          ...Array.from({length:5},(_,i)=>[`q${i+1}_question`,`q${i+1}_a`,`q${i+1}_b`,`q${i+1}_c`,`q${i+1}_d`,`q${i+1}_answer`]).flat()
        ];
        try{
          await appendToSheet(SHEET_ARTICLES,artHeaders,rows);
          setUploadStatus(`✅ ${a.length} artikel berhasil dikirim ke Google Sheets!`);
        }catch(e){
          setUploadStatus(`⚠ Tersimpan lokal. Gagal kirim ke Sheets: ${e.message}`);
        }
      }else{
        setUploadStatus(`✅ ${a.length} artikel dimuat (lokal).`);
      }
      // Update local state
      setArticles(prev=>[...prev,...a]);
      setArtVocab(prev=>[...prev,...v]);
      setRdQuiz(prev=>[...prev,...q]);
    }catch(e){
      setUploadStatus(`❌ Error: ${e.message}`);
    }
  };

  const dk=dark;
  const lc={"1":"#2d6a4f","2":"#c9a84c","3":"#c1554d",A:"#2d6a4f",B:"#c9a84c",C:"#c1554d",D:"#c1554d"};
  const ll={"1":"Level 1","2":"Level 2","3":"Level 3",A:"Level 1",B:"Level 2",C:"Level 3",D:"Level 3"};
  const gv=aid=>artVocab.filter(v=>v.aid===aid);
  const gq=aid=>rdQuiz.filter(q=>q.aid===aid);
  const adminArticles=useMemo(()=>[...articles].sort((a,b)=>{
    const topicCompare=String(a.topics||"").localeCompare(String(b.topics||""),"en",{sensitivity:"base"});
    const newestFirst=(a.date?new Date(a.date):new Date(0))-(b.date?new Date(b.date):new Date(0));
    if(adminSort==="date-asc")return newestFirst;
    if(adminSort==="topic-asc")return topicCompare || String(a.title||"").localeCompare(String(b.title||""));
    if(adminSort==="topic-desc")return -topicCompare || String(b.title||"").localeCompare(String(a.title||""));
    return -newestFirst;
  }),[articles,adminSort]);
  const filt=useMemo(()=>{
    let f=cat.length?articles.filter(a=>cat.includes(a.topics)):articles;
    if(levelFilter.length) f=f.filter(a=>levelFilter.includes(String(a.level)));
    // Sort by date descending (newest first)
    f=[...f].sort((a,b)=>{
      const da=a.date?new Date(a.date):new Date(0);
      const db=b.date?new Date(b.date):new Date(0);
      return db-da;
    });
    return f;
  },[articles,cat,levelFilter]);

  const adminWrite=async(body)=>{
    if(!supabase)throw new Error("Supabase belum terhubung.");
    const {error}=await supabase.functions.invoke("admin-articles",{body});
    if(error)throw error;
  };
  const delChecked=async()=>{if(checked.size===0)return;try{await adminWrite({operation:"delete",ids:[...checked]});setArticles(p=>p.filter(a=>!checked.has(a.id)));setArtVocab(p=>p.filter(v=>!checked.has(v.aid)));setRdQuiz(p=>p.filter(q=>!checked.has(q.aid)));setChecked(new Set());}catch(error){alert(error.message||"Gagal menghapus artikel.");}};
  const togCheck=id=>setChecked(p=>{const n=new Set(p);n.has(id)?n.delete(id):n.add(id);return n;});
  const togAll=()=>setChecked(p=>p.size===articles.length?new Set():new Set(articles.map(a=>a.id)));
  const startEdit=(id,f,v)=>{setEditing({id,f});setEditVal(v);};
  const saveEdit=async()=>{if(!editing)return;try{await adminWrite({operation:"patch",article:{id:editing.id},patch:{[editing.f]:editVal}});setArticles(p=>p.map(a=>a.id===editing.id?{...a,[editing.f]:editVal}:a));setEditing(null);setEditVal("");}catch(error){alert(error.message||"Gagal menyimpan perubahan.");}};
  const onAddSave=async(art,vocs,quizzes)=>{try{const article={id:art.id,title:art.title,topics:art.topics,level:String(art.level),body_eng:art.body,body_idn:art.body_idn,image_url:art.image,word_count:art.body.trim().split(/\s+/).filter(Boolean).length,writers:art.writers||"EduEnglish Admin",source:art.source||"Admin",published_on:art.published_on||new Date().toISOString().slice(0,10)};const vocabulary=vocs.map(v=>({id:v.vid,article_id:v.aid,word:v.word,translation:v.translation,pos:v.pos,context:v.context}));const quiz=quizzes.map(q=>({id:q.qid,article_id:q.aid,question:q.question,options:q.options,answer:q.answer,explanation:q.explanation||""}));await adminWrite({operation:editingArticle?"upsert":"create",article,vocabulary,quizzes:quiz});setArticles(p=>p.some(a=>a.id===art.id)?p.map(a=>a.id===art.id?art:a):[...p,art]);setArtVocab(p=>[...p.filter(v=>v.aid!==art.id),...vocs]);setRdQuiz(p=>[...p.filter(q=>q.aid!==art.id),...quizzes]);setEditingArticle(null);setShowAdd(false);}catch(error){alert(error.message||"Gagal menerbitkan artikel.");}};
  const saveArticleSection=async({part,art,vocs,quizzes})=>{
    if(part==="body"){
      const patch={title:art.title,topics:art.topics,level:String(art.level),body_eng:art.body,body_idn:art.body_idn,image_url:art.image,word_count:art.body.trim().split(/\s+/).filter(Boolean).length,writers:art.writers||"EduEnglish Admin",source:art.source||"Admin",published_on:art.published_on||new Date().toISOString().slice(0,10)};
      await adminWrite({operation:"patch",article:{id:art.id},patch});
      setArticles(p=>p.map(a=>a.id===art.id?art:a));
      return;
    }
    if(part==="vocab"){
      const vocabulary=vocs.map(v=>({id:v.vid,article_id:v.aid,word:v.word,translation:v.translation,pos:v.pos,context:v.context}));
      await adminWrite({operation:"replace_vocabulary",article:{id:art.id},vocabulary});
      setArtVocab(p=>[...p.filter(v=>v.aid!==art.id),...vocs]);
      return;
    }
    if(part==="quiz"){
      const quiz=quizzes.map(q=>({id:q.qid,article_id:q.aid,question:q.question,options:q.options,answer:q.answer,explanation:q.explanation||""}));
      await adminWrite({operation:"replace_quizzes",article:{id:art.id},quizzes:quiz});
      setRdQuiz(p=>[...p.filter(q=>q.aid!==art.id),...quizzes]);
    }
  };

  // Theme vars
  const bg=dk?"#0f0f0f":"#faf7f2";
  const bgCard=dk?"#1a1a1a":"#fff";
  const navBg=dk?"rgba(15,15,15,0.97)":"rgba(250,247,242,0.97)";
  const navBtnBg=dk?"#fff":"#1a1a1a";
  const navBtnClr=dk?"#0f0f0f":"#faf7f2";
  const navInact=dk?"rgba(255,255,255,0.45)":"#666";
  const txtP=dk?"#f0ece4":"#1a1a1a";
  const txtS=dk?"rgba(240,236,228,0.55)":"#666";
  const txtM=dk?"rgba(240,236,228,0.35)":"#aaa";
  const bdrC=dk?"#333":"#ddd";
  const bdrS=dk?"#444":"#1a1a1a";
  const bdgBg=dk?"#2a2a2a":"#f0ece4";
  const bdgClr=dk?"#c9a84c":"#8b7355";
  const hintBg=dk?"rgba(201,168,76,0.1)":"#f0ece4";
  const footBg=dk?"#070707":"#1a1a1a";

  // A completed reading is saved even without a quiz. A later quiz submission
  // updates the same row with the score, so every article has one progress row.
  const saveReadingProgress = async ({ article = selArt, result = readingResult, answers = readingAns } = {}) => {
    if (!currentUser) { alert("Masuk terlebih dahulu untuk menyimpan progres membaca."); return false; }
    if (!supabase || !article) return false;
    setReadingSaveStatus("saving");
    setReadingSaveError("");
    try {
      const vocabCount = gv(article.id).length;
      const quizCount = result ? Object.keys(answers || {}).length : 0;
      const quizScore = result?.score || 0;
      const quizTotal = result?.total || 0;

      const progress = {
        user_id: currentUser.id,
        article_id: article.id,
        article_level: String(article.level),
        vocab_completed: vocabCount,
        quiz_answered: quizCount,
        quiz_score: quizScore,
        quiz_total: quizTotal,
        completed_at: new Date().toISOString()
      };

      // Do not rely on a database-specific composite unique constraint for a
      // normal user action. This also makes the original save and a later quiz
      // score update work reliably on existing deployments.
      const { data: existing, error: lookupError } = await supabase
        .from("reading_progress")
        .select("article_id")
        .eq("user_id", currentUser.id)
        .eq("article_id", article.id)
        .limit(1);
      if (lookupError) throw lookupError;

      const { error } = existing?.length
        ? await supabase.from("reading_progress").update(progress).eq("user_id", currentUser.id).eq("article_id", article.id)
        : await supabase.from("reading_progress").insert(progress);

      if (error) throw error;
      if (quizTotal > 0) setCompletedIds(prev => new Set(prev).add(article.id));
      setReadingSaveStatus("saved");
      return true;
    } catch (err) {
      console.error("Error saving reading progress:", err);
      setReadingSaveStatus("error");
      setReadingSaveError(err?.message || "Database menolak penyimpanan progres.");
      return false;
    }
  };
  // ── PODCAST BUKU ──
  if(showPodcast)return(<PodcastBukuPage dark={dk} onBack={()=>setShowPodcast(false)}/>);

  // ── ADD WIZARD ──
  if(showAdd)return(
    <div style={{minHeight:"100vh",background:"#faf7f2",fontFamily:"'Source Sans 3',sans-serif"}}>
      <div style={{position:"sticky",top:48,zIndex:100,background:"rgba(250,247,242,0.95)",backdropFilter:"blur(10px)",borderBottom:"1px solid #e0dcd5",padding:"12px 0"}}>
        <div style={{maxWidth:780,margin:"0 auto",padding:"0 24px"}}><button onClick={()=>{setShowAdd(false);setEditingArticle(null);}} style={{background:"none",border:"none",cursor:"pointer",fontSize:14,fontWeight:600,color:"#8b7355",fontFamily:"'Source Sans 3',sans-serif"}}>← Back to Admin</button></div>
      </div>
      <AddArticleWizard key={editingArticle?.id||"new"} onCancel={()=>{setShowAdd(false);setEditingArticle(null);}} onSave={onAddSave} onSaveSection={saveArticleSection} existingIds={articles.map(a=>a.id)} supabase={supabase} initialArticle={editingArticle} initialVocab={editingArticle?gv(editingArticle.id):[]} initialQuiz={editingArticle?gq(editingArticle.id):[]}/>
    </div>
  );

  // ── ADMIN ──
  if(showAdmin){
    const th={padding:"10px 14px",textAlign:"left",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.08em",color:"#8b7355",borderBottom:"2px solid #1a1a1a",whiteSpace:"nowrap"};
    const td={padding:"10px 14px",fontSize:13,borderBottom:"1px solid #e8e2d8",verticalAlign:"middle"};
    return(
      <div style={{minHeight:"100vh",background:"#faf7f2",fontFamily:"'Source Sans 3',sans-serif"}}>
        <div style={{position:"sticky",top:48,zIndex:100,background:"rgba(250,247,242,0.95)",backdropFilter:"blur(10px)",borderBottom:"1px solid #e0dcd5",padding:"12px 0"}}>
          <div style={{maxWidth:1100,margin:"0 auto",padding:"0 24px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
            <button onClick={()=>setShowAdmin(false)} style={{background:"none",border:"none",cursor:"pointer",fontSize:14,fontWeight:600,color:"#8b7355",fontFamily:"'Source Sans 3',sans-serif"}}>← Back to Reading</button>
            <div style={{display:"flex",gap:10}}>
              {checked.size>0&&<button onClick={delChecked} style={{padding:"8px 18px",background:"#c1554d",color:"#fff",border:"none",borderRadius:8,fontSize:13,fontWeight:700,cursor:"pointer"}}>Delete ({checked.size})</button>}
              <button onClick={()=>{setEditingArticle(null);setShowAdd(true);}} style={{padding:"8px 18px",background:"#1a1a1a",color:"#fff",border:"none",borderRadius:8,fontSize:13,fontWeight:700,cursor:"pointer"}}>+ Add Article</button>
            </div>
          </div>
        </div>
        <div style={{maxWidth:1100,margin:"0 auto",padding:"32px 24px 80px"}}>
          <h2 style={{fontFamily:"'Playfair Display',serif",fontSize:32,color:"#1a1a1a",marginBottom:6}}>Article Manager</h2>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:16,marginBottom:24,flexWrap:"wrap"}}>
            <p style={{fontSize:14,color:"#888",margin:0}}>Click Title or Category to edit inline.</p>
            <label style={{display:"flex",alignItems:"center",gap:8,fontSize:13,fontWeight:600,color:"#5f5549"}}>Sort by
              <select value={adminSort} onChange={e=>setAdminSort(e.target.value)} style={{padding:"8px 10px",border:"1px solid #d8d0c4",borderRadius:7,background:"#fff",color:"#2b2925",fontSize:13,cursor:"pointer"}}>
                <option value="date-desc">Date: newest first</option>
                <option value="date-asc">Date: oldest first</option>
                <option value="topic-asc">Topic: A–Z</option>
                <option value="topic-desc">Topic: Z–A</option>
              </select>
            </label>
          </div>
          <div style={{background:"#fff",borderRadius:12,overflow:"hidden",boxShadow:"0 4px 24px rgba(26,39,68,0.08)",border:"1px solid #e8e2d8"}}>
            <table style={{width:"100%",borderCollapse:"collapse"}}><thead><tr style={{background:"#f9f6f0"}}>
              <th style={{...th,width:40,textAlign:"center"}}><input type="checkbox" checked={checked.size===articles.length&&articles.length>0} onChange={togAll} style={{accentColor:C.gold,width:16,height:16,cursor:"pointer"}}/></th>
              <th style={{...th,width:70}}>Code</th><th style={th}>Title</th><th style={{...th,width:110}}>Category</th><th style={{...th,width:104}}>Published</th><th style={{...th,width:70}}>Level</th><th style={{...th,width:60,textAlign:"center"}}>Vocab</th><th style={{...th,width:50,textAlign:"center"}}>Quiz</th><th style={{...th,width:70,textAlign:"center"}}>Featured</th><th style={{...th,width:70,textAlign:"center"}}>Edit</th>
            </tr></thead><tbody>
              {adminArticles.map((a,i)=>{const isSel=checked.has(a.id);return(
                <tr key={a.id} style={{background:isSel?"#fef9ef":i%2===0?"#fff":"#fdfcf9"}}>
                  <td style={{...td,textAlign:"center"}}><input type="checkbox" checked={isSel} onChange={()=>togCheck(a.id)} style={{accentColor:C.gold,width:16,height:16,cursor:"pointer"}}/></td>
                  <td style={{...td,fontFamily:"'DM Serif Display',serif",fontWeight:700,color:C.gold,fontSize:14}}>{a.id}</td>
                  <td style={td}>{editing?.id===a.id&&editing?.f==="title"?<div style={{display:"flex",gap:6}}><input value={editVal} onChange={e=>setEditVal(e.target.value)} autoFocus onKeyDown={e=>e.key==="Enter"&&saveEdit()} style={{flex:1,padding:"6px 10px",border:"1.5px solid "+C.gold,borderRadius:6,fontSize:13,outline:"none"}}/><button onClick={saveEdit} style={{padding:"4px 10px",background:"#2d6a4f",color:"#fff",border:"none",borderRadius:6,fontSize:11,cursor:"pointer"}}>Save</button><button onClick={()=>setEditing(null)} style={{padding:"4px 8px",background:"#eee",border:"none",borderRadius:6,fontSize:11,cursor:"pointer"}}>✕</button></div>:<span onClick={()=>startEdit(a.id,"title",a.title)} style={{cursor:"pointer",fontWeight:600,fontSize:13,borderBottom:"1px dashed #ccc",paddingBottom:1}} title="Click to edit">{a.title}</span>}</td>
                  <td style={td}>{editing?.id===a.id&&editing?.f==="topics"?<div style={{display:"flex",gap:6}}><select value={editVal} onChange={e=>setEditVal(e.target.value)} autoFocus style={{padding:"6px 10px",border:"1.5px solid "+C.gold,borderRadius:6,fontSize:13,outline:"none",cursor:"pointer"}}>{ARTICLE_TOPICS.map(cc=><option key={cc}>{cc}</option>)}</select><button onClick={saveEdit} style={{padding:"4px 10px",background:"#2d6a4f",color:"#fff",border:"none",borderRadius:6,fontSize:11,cursor:"pointer"}}>Save</button><button onClick={()=>setEditing(null)} style={{padding:"4px 8px",background:"#eee",border:"none",borderRadius:6,fontSize:11,cursor:"pointer"}}>✕</button></div>:<span onClick={()=>startEdit(a.id,"topics",a.topics)} style={{cursor:"pointer",fontSize:12,fontWeight:600,color:"#8b7355",background:"#f0ece4",padding:"3px 10px",borderRadius:4,display:"inline-block"}} title="Click to edit">{a.topics}</span>}</td>
                  <td style={{...td,color:"#6e675d",whiteSpace:"nowrap"}}>{a.date?String(a.date).slice(0,10):"—"}</td>
                  <td style={td}><span style={{fontSize:11,fontWeight:700,color:lc[a.level]||"#888",background:(lc[a.level]||"#888")+"18",padding:"3px 10px",borderRadius:4}}>Level {a.level}</span></td>
                  <td style={{...td,textAlign:"center",fontWeight:600,fontSize:13}}>{gv(a.id).length}</td>
                  <td style={{...td,textAlign:"center",fontWeight:600,fontSize:13}}>{gq(a.id).length}</td>
                  <td style={{...td,textAlign:"center"}}><button onClick={()=>setFeaturedIds(p=>{const n=new Set(p);n.has(a.id)?n.delete(a.id):n.size<3?n.add(a.id):null;return n;})} style={{padding:"4px 12px",background:featuredIds.has(a.id)?"#c9a84c":"#eee",color:featuredIds.has(a.id)?"#fff":"#999",border:"none",borderRadius:6,fontSize:11,fontWeight:700,cursor:"pointer"}}>{featuredIds.has(a.id)?"⭐ Yes":"No"}</button></td>
                  <td style={{...td,textAlign:"center"}}><button onClick={()=>{setEditingArticle(a);setShowAdd(true);}} style={{padding:"6px 12px",background:"#1a1a1a",color:"#fff",border:0,borderRadius:6,fontSize:11,fontWeight:700,cursor:"pointer"}}>Edit</button></td>
                </tr>);})}
            </tbody></table>
            {articles.length===0&&<div style={{textAlign:"center",padding:"40px 20px",color:"#aaa"}}><div style={{fontSize:32,marginBottom:10}}>📭</div>No articles yet.</div>}
          </div>

          {/* SHEETS STATUS */}
          <div style={{marginTop:20,padding:"14px 18px",background:sheetsStatus==="ok"?"#e6f4ea":sheetsStatus==="error"?"#fce8e6":"#f5f1ea",borderRadius:10,border:"1px solid "+(sheetsStatus==="ok"?"#a5d6a7":sheetsStatus==="error"?"#e8c0bc":"#e0d9cd")}}>
            <div style={{fontSize:12,fontWeight:700,color:sheetsStatus==="ok"?"#2d6a4f":sheetsStatus==="error"?"#c1554d":"#8b7355",marginBottom:4}}>
              {sheetsStatus==="ok"?"✅ Terhubung ke Google Sheets":sheetsStatus==="error"?"❌ Gagal terhubung ke Google Sheets":sheetsStatus==="loading"?"⏳ Menghubungkan ke Google Sheets...":"⚠ Google Sheets belum dikonfigurasi"}
            </div>
            <div style={{fontSize:11,color:"#888",lineHeight:1.5}}>
              {(!GOOGLE_API_KEY||!SHEETS_ID)?"Isi VITE_GOOGLE_API_KEY dan VITE_SHEETS_ID di environment variable untuk mengaktifkan sinkronisasi.":"Sheet ID: "+SHEETS_ID.slice(0,12)+"..."}
            </div>
          </div>

          {/* UPLOAD ARTICLES */}
          <div style={{marginTop:24,padding:"24px 22px",background:"#fff",borderRadius:12,border:"1px solid #e8e2d8",boxShadow:"0 2px 12px rgba(26,39,68,0.05)"}}>
            <h3 style={{fontFamily:"'Playfair Display',serif",fontSize:18,marginBottom:4,color:"#1a1a1a"}}>📤 Import Artikel dari Excel/CSV</h3>
            <p style={{fontSize:12,color:"#888",marginBottom:14,lineHeight:1.5}}>Upload file Excel (.xlsx) atau CSV dengan kolom: <strong>id, title, topics, level, body, image_url, vocab_1, trans_1, pos_1, context_1, ... vocab_10, trans_10, pos_10, context_10, q1_question, q1_a, q1_b, q1_c, q1_d, q1_answer, ... q5_answer</strong></p>
            <div style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
              <label style={{padding:"10px 20px",background:"#1a1a1a",color:"#fff",borderRadius:8,fontSize:13,fontWeight:700,cursor:"pointer",display:"inline-flex",alignItems:"center",gap:6}}>
                📁 Pilih File
                <input type="file" accept=".xlsx,.xls,.csv" style={{display:"none"}} onChange={e=>{if(e.target.files[0])handleArticleUpload(e.target.files[0]);e.target.value="";}}/>
              </label>
              {uploadStatus&&<span style={{fontSize:13,color:uploadStatus.startsWith("✅")?"#2d6a4f":uploadStatus.startsWith("❌")?"#c1554d":"#8b7355"}}>{uploadStatus}</span>}
            </div>
          </div>

          {/* UPLOAD VOCAB QUIZ */}
          <div style={{marginTop:16,padding:"24px 22px",background:"#fff",borderRadius:12,border:"1px solid #e8e2d8",boxShadow:"0 2px 12px rgba(26,39,68,0.05)"}}>
            <h3 style={{fontFamily:"'Playfair Display',serif",fontSize:18,marginBottom:4,color:"#1a1a1a"}}>🔤 Import Vocab Quiz dari Excel/CSV</h3>
            <p style={{fontSize:12,color:"#888",marginBottom:14,lineHeight:1.5}}>Upload file dengan kolom: <strong>word_en, translation_id, category</strong> (Verb/Noun/Adjective). Kata baru akan ditambahkan ke database vocab quiz.</p>
            <div style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
              <label style={{padding:"10px 20px",background:C.sage,color:"#fff",borderRadius:8,fontSize:13,fontWeight:700,cursor:"pointer",display:"inline-flex",alignItems:"center",gap:6}}>
                📁 Pilih File Vocab
                <input type="file" accept=".xlsx,.xls,.csv" style={{display:"none"}} onChange={async e=>{
                  const f=e.target.files[0];if(!f)return;e.target.value="";
                  setUploadStatus("Memproses vocab...");
                  try{
                    let rows;
                    if(f.name.endsWith(".csv")){rows=await parseCsvFile(f);}
                    else{const sh=await parseExcelFile(f);rows=Object.values(sh)[0];}
                    if(!rows||!rows.length){setUploadStatus("❌ File kosong.");return;}
                    rows=rows.map(r=>{const o={};Object.keys(r).forEach(k=>{o[k.trim().toLowerCase().replace(/\s+/g,"_")]=String(r[k]||"").trim();});return o;});
                    const parsed=parseVocabSheet(rows);
                    if(!parsed.length){setUploadStatus("❌ Tidak ada vocab valid. Pastikan kolom: word_en, translation_id, category");return;}
                    // If Sheets configured, append
                    if(GOOGLE_API_KEY&&SHEETS_ID){
                      setUploadStatus("Mengirim ke Google Sheets...");
                      try{await appendToSheet(SHEET_VOCAB,["word_en","translation_id","category"],rows);setUploadStatus(`✅ ${parsed.length} kata berhasil dikirim ke Sheets!`);}
                      catch(err){setUploadStatus(`⚠ Lokal OK. Sheets error: ${err.message}`);}
                    }else{setUploadStatus(`✅ ${parsed.length} kata dimuat (lokal).`);}
                    // Dispatch event to update VocabModule
                    window.__vocabUpdate=parsed;
                    window.dispatchEvent(new Event("vocabUpdate"));
                  }catch(err){setUploadStatus(`❌ Error: ${err.message}`);}
                }}/>
              </label>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── ARTICLE VIEW ──
  if(selArt){
    const vl=gv(selArt.id);const ql=gq(selArt.id);
    return(
      <div style={{minHeight:"100vh",background:dk?"#121310":"#f7f4ed",fontFamily:"'DM Sans',sans-serif",transition:"background .3s"}}>
        {/* Reading Progress Bar */}
        {artTab==="read"&&<ReadingProgressBar dark={dk}/>}
        <div style={{position:"sticky",top:48,zIndex:100,background:dk?"rgba(18,19,16,0.97)":"rgba(247,244,237,0.96)",backdropFilter:"blur(10px)",borderBottom:`1px solid ${bdrC}`,padding:"9px 0"}}>
          <div style={{maxWidth:860,margin:"0 auto",padding:"0 24px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
           <button onClick={closeArticle} style={{background:"none",border:"none",cursor:"pointer",fontSize:12,fontWeight:700,color:dk?"#c4c6bd":"#4f534b",fontFamily:"'DM Sans',sans-serif",letterSpacing:".04em",textTransform:"uppercase"}}>← All stories</button>
            <div style={{display:"flex",gap:8,alignItems:"center"}}>
              <button onClick={()=>setDark(d=>!d)} style={{padding:"6px 9px",background:"transparent",border:`1px solid ${dk?"#444":"#cbc7bc"}`,borderRadius:2,fontSize:10,cursor:"pointer",color:dk?"#e8c87a":"#55594f",fontWeight:700,fontFamily:"'DM Sans',sans-serif",textTransform:"uppercase",letterSpacing:".08em"}}>{dk?"Light":"Dark"}</button>
              <div style={{display:"flex",background:"transparent",border:`1px solid ${dk?"#444":"#cbc7bc"}`,borderRadius:2,padding:0,gap:0}}>
                <button onClick={()=>setLangMode("en")} style={{padding:"5px 9px",background:langMode==="en"?(dk?"#eee":"#171814"):"transparent",border:"none",cursor:"pointer",fontSize:10,fontWeight:700,color:langMode==="en"?(dk?"#111":"#fff"):"#888"}}>EN</button>
                <button onClick={()=>setLangMode("id")} style={{padding:"5px 9px",background:langMode==="id"?(dk?"#eee":"#171814"):"transparent",border:"none",cursor:"pointer",fontSize:10,fontWeight:700,color:langMode==="id"?(dk?"#111":"#fff"):"#888"}}>ID</button>
              </div>
              <div style={{display:"flex",background:"transparent",borderBottom:`1px solid ${dk?"#444":"#cbc7bc"}`}}>
                {[{id:"read",label:"Read"},{id:"vocab",label:"Vocabulary "+vl.length},{id:"quiz",label:"Quiz "+ql.length}].map(t=>(
                  <button key={t.id} onClick={()=>setArtTab(t.id)} style={{background:"transparent",border:"none",borderBottom:artTab===t.id?"2px solid #c65d2e":"2px solid transparent",padding:"7px 11px",cursor:"pointer",fontSize:10,fontWeight:700,color:artTab===t.id?txtP:"#888",fontFamily:"'DM Sans',sans-serif",textTransform:"uppercase",letterSpacing:".06em"}}>{t.label}</button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <article style={{maxWidth:860,margin:"0 auto",padding:"48px 24px 88px"}}>
          <span style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.16em",color:"#c65d2e"}}>{selArt.topics} · Level {selArt.level}</span>
          <h1 style={{fontSize:"clamp(40px,6vw,64px)",fontWeight:400,lineHeight:.98,letterSpacing:"-.035em",margin:"18px 0 22px",fontFamily:"'DM Serif Display',serif",color:txtP,transition:"color .3s",maxWidth:820}}>{selArt.title}</h1>
          <div style={{paddingBottom:24,borderBottom:"1px solid "+bdrC,marginBottom:32}}>
            <div style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:8,marginBottom:10}}>
              {selArt.word_count&&<span style={{fontSize:11,color:txtM}}>{selArt.word_count} words</span>}
              <span style={{fontSize:11,color:txtM}}>· {readingMinutes(selArt.word_count,selArt.body)} min read</span>
              <span style={{fontSize:11,color:txtM}}>· {vl.length} vocab · {ql.length} questions</span>
            </div>
            <div style={{display:"flex",flexWrap:"wrap",gap:16,fontSize:13,color:txtS}}>
              {selArt.writers&&<span>By {selArt.writers}</span>}
              {selArt.source&&<span>Source: {getSourceName(selArt.source)}</span>}
              {selArt.date&&<span>{String(selArt.date).split("T")[0]}</span>}
            </div>
          </div>
          <div style={{marginBottom:38,overflow:"hidden",borderBottom:`1px solid ${bdrC}`}}><img src={selArt.image} onError={handleArticleImageFallback} alt="" style={{width:"100%",height:"clamp(280px,48vw,480px)",objectFit:"cover",filter:dk?"brightness(0.72) saturate(.75)":"none",transition:"filter .3s",display:"block"}}/></div>

          {artTab==="read"&&<div>
            {!selArt.body_idn&&<p style={{fontSize:13,color:txtS,marginBottom:16}}>Terjemahan artikel ini belum tersedia.</p>}
            {(langMode==="en"||!selArt.body_idn)&&<div style={{background:"transparent",padding:"13px 0",marginBottom:36,fontSize:13,color:txtS,borderTop:"1px solid #c65d2e",borderBottom:`1px solid ${bdrC}`}}>
              <strong style={{color:txtP}}>{vl.length} vocabulary words</strong> are highlighted. Select an underlined word to see its meaning.
            </div>}
            {langMode==="id"&&selArt.body_idn?(
              <div>
                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:20,padding:"10px 14px",background:dk?"#1a2a1a":"#f0f9f0",borderRadius:8,border:"1px solid #2d6a4f44"}}>
                  <span>🇮🇩</span>
                  <span style={{fontSize:12,color:dk?"#a3d9a5":"#2d6a4f",fontWeight:600}}>Membaca dalam Bahasa Indonesia</span>
                  <button onClick={()=>setLangMode("en")} style={{marginLeft:"auto",fontSize:11,color:"#8b7355",background:"none",border:"1px solid #c9a84c",borderRadius:4,padding:"3px 8px",cursor:"pointer"}}>Switch ke 🇬🇧 EN</button>
                </div>
                {selArt.body_idn.split(/\n\n+|\n/).map(p=>p.trim()).filter(p=>p.length>0).map((p,i)=>(
                  <p key={i} style={{fontSize:18,lineHeight:1.7,marginBottom:22,color:dk?"#d4cfc8":"#2a2a2a",fontFamily:"'Source Serif 4','Georgia',serif",letterSpacing:"0.01em"}}>{p}</p>
                ))}
              </div>
            ):(
              <HighlightedText content={selArt.body} vocabList={vl} dark={dk}/>
            )}
            <div style={{marginTop:42,paddingTop:26,borderTop:`1px solid ${bdrC}`,textAlign:"center"}}>
              <button onClick={()=>saveReadingProgress()} disabled={readingSaveStatus==="saving"||readingSaveStatus==="saved"} style={{padding:"12px 24px",background:readingSaveStatus==="saved"?"#2d6a4f":"#1a2744",color:"#fff",border:"none",borderRadius:8,fontWeight:700,fontSize:14,cursor:readingSaveStatus==="saved"?"default":"pointer",opacity:readingSaveStatus==="saving" ? .7 : 1}}>{readingSaveStatus==="saving"?"Menyimpan progres...":readingSaveStatus==="saved"?"✓ Tersimpan di My Profile":"✓ Selesai baca"}</button>
              <p style={{fontSize:12,color:txtS,margin:"10px 0 0"}}>Tandai artikel ini selesai. Jika Anda mengerjakan quiz, skor akan tersimpan otomatis.</p>
              {readingSaveStatus==="error"&&<p style={{fontSize:12,color:"#c1554d",margin:"8px 0 0"}}>Progres belum tersimpan: {readingSaveError || "Silakan coba lagi."}</p>}
            </div>
          </div>}

          {artTab==="vocab"&&<VocabPracticeTab vl={vl} dark={dk} C={C} txtP={txtP} bdgBg={bdgBg} bgCard={bgCard} currentUser={currentUser} supabase={supabase} articleId={selArt.id}/>}
          {artTab==="quiz"&&<ReadingQuiz questions={ql} dark={dk} onAnswersChange={setReadingAns} onSubmit={async(result)=>{setReadingResult(result);setQuizSubmitted(true);await saveReadingProgress({article:selArt,result,answers:result.answers});}} onReset={()=>{setReadingResult(null);setQuizSubmitted(false);setReadingSaveStatus("idle");setReadingSaveError("");}}/>}
        </article>
        <TranslatePanel dark={dk} apiKey={GOOGLE_API_KEY}/>
      </div>
    );
  }

  // ── READING HOME ──
  const lead=filt[0];
  const supporting=filt.slice(1,4);
  const latest=filt.slice(4);
  const meta=(a)=>`${getSourceName(a.source)} · ${a.date?String(a.date).split("T")[0]+" · ":""}${readingMinutes(a.word_count,a.body)} menit baca${completedIds.has(a.id)?" · Quiz selesai":""}`;
  const openStory=(event,article)=>{if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();handleArticleClick(article);};
  return(
    <div className={dk?"news-shell news-dark":"news-shell"}>
      <nav className="news-topicbar" aria-label="Kategori berita">
        <div className="news-topicbar-inner">
          <details className="news-filter-menu"><summary aria-label="Filter topik">{cat.length ? (cat.length===1?cat[0]:`${cat.length} topik`) : "Terbaru"}<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg></summary><div className="news-filter-options"><button type="button" onClick={()=>setCat([])}>Terbaru · Semua topik</button>{ARTICLE_TOPICS.map(topic=><label key={topic}><input type="checkbox" checked={cat.includes(topic)} onChange={()=>setCat(prev=>prev.includes(topic)?prev.filter(t=>t!==topic):[...prev,topic])}/>{topic}</label>)}</div></details>
          <details className="news-filter-menu"><summary aria-label="Filter level membaca">{levelFilter.length ? (levelFilter.length===1?`Level ${levelFilter[0]}`:`${levelFilter.length} level`) : "Semua Level"}<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg></summary><div className="news-filter-options"><button type="button" onClick={()=>setLevelFilter([])}>Semua Level</button>{[["1","Mudah"],["2","Sedang"],["3","Sukar"]].map(([level,label])=><label key={level}><input type="checkbox" checked={levelFilter.includes(level)} onChange={()=>setLevelFilter(prev=>prev.includes(level)?prev.filter(l=>l!==level):[...prev,level])}/>Level {level} - {label}</label>)}</div></details>
          <div className="news-topic-actions">
            <button onClick={()=>setDark(d=>!d)} aria-label="Ganti tema">{dk?"Tema terang":"Tema gelap"}</button>
            {isAdmin&&<button onClick={()=>setShowAdmin(true)}>Admin</button>}
          </div>
        </div>
      </nav>

      <main className="news-main">

        {sheetsStatus==="loading"&&filt.length===0&&<ArticleSkeleton dark={dk}/>}
        {filt.length===0&&sheetsStatus!=="loading"&&<div className="news-empty"><strong>Belum ada artikel yang cocok.</strong><span>Pilih topik atau level lain.</span><button onClick={()=>{setCat([]);setLevelFilter([]);}}>Tampilkan semua artikel</button></div>}

        {lead&&<section className="news-lead-grid" aria-label="Top stories">
          <a className="news-lead news-card-link" href={articlePath(lead.id)} onClick={e=>openStory(e,lead)}>
            <div className="news-image"><img src={lead.image} onError={handleArticleImageFallback} alt=""/></div>
            <div className="news-story-label"><span>{lead.topics}</span><b>Level {lead.level}</b></div>
            <h2>{lead.title}</h2>
            <p>{lead.body.split("\n\n")[0]}</p>
            <div className="news-meta">{meta(lead)}</div>
          </a>
          <div className="news-supporting">
            {supporting.map(a=><a className="news-card-link" key={a.id} href={articlePath(a.id)} onClick={e=>openStory(e,a)}>
              <div className="news-supporting-image"><img src={a.image} onError={handleArticleImageFallback} alt=""/></div>
              <div className="news-story-label"><span>{a.topics}</span><b>Level {a.level}</b></div>
              <h3>{a.title}</h3>
              <div className="news-meta">{meta(a)}</div>
            </a>)}
          </div>
        </section>}

        {lead&&<section className="news-latest">
          <div className="news-section-heading"><span>Artikel lainnya</span><small>Berita pilihan untuk belajar bahasa Inggris</small></div>
          <div className="news-latest-layout">
            <div className="news-feed">
              {latest.map(a=>{
                const vc=gv(a.id).length,qc=gq(a.id).length;
                return <a className="news-card-link" key={a.id} href={articlePath(a.id)} onClick={e=>openStory(e,a)}>
                  <div className="news-feed-copy">
                    <div className="news-story-label"><span>{a.topics}</span><b>Level {a.level}</b></div>
                    <h3>{a.title}</h3>
                    <p>{a.body.split("\n\n")[0]}</p>
                    <div className="news-meta">{meta(a)} · {vc} kosakata · {qc} soal</div>
                  </div>
                  {a.image&&<div className="news-feed-image"><img src={a.image} onError={handleArticleImageFallback} alt=""/></div>}
                </a>;
              })}
            </div>
            <aside className="news-guide">
              <h3>Pilih topik</h3>
              <p className="news-guide-description">Pilih satu topik untuk melihat artikel terkait.</p>
              <div className="news-guide-topics" role="group" aria-label="Pilih satu topik">
                <button type="button" aria-pressed={cat.length===0} onClick={()=>setCat([])}>Semua topik</button>
                {ARTICLE_TOPICS.map(topic=><button type="button" key={topic} aria-pressed={cat.length===1&&cat[0]===topic} onClick={()=>setCat([topic])}>{topic}</button>)}
              </div>
            </aside>
          </div>
        </section>}

        <section className="news-audio">
          <div className="news-section-heading"><span>Dengar dan belajar</span><small>Podcast buku pilihan dalam Bahasa Indonesia</small></div>
          <PodcastSlider dark={dk} onSeeMore={()=>setShowPodcast(true)}/>
        </section>
      </main>
      <TranslatePanel dark={dk} apiKey={GOOGLE_API_KEY}/>
    </div>
  );
}

// ═══════════════════════════════════════
// MAIN APP
// ═══════════════════════════════════════
export default function App(){
  const [currentUser, setCurrentUser] = useState(null);
  const initialModule = new URLSearchParams(window.location.search).get("next") === "profile" ? "profile" : moduleFromPath();
  const [mod, setMod] = useState(initialModule); // vocab | reading | login | profile
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const isAdmin = currentUser?.email?.toLowerCase() === ADMIN_EMAIL;
  const requestedAdmin = window.location.pathname === "/admin" || window.location.pathname === "/admin/";

  useEffect(()=>{
    const s=document.createElement("style");
    s.textContent=`
      @import url('https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=DM+Sans:ital,wght@0,300;0,400;0,500;0,600;1,400&family=Playfair+Display:ital,wght@0,400;0,700;0,900;1,400&family=Source+Sans+3:wght@400;600;700&family=Source+Serif+4:ital,wght@0,400;0,600;1,400&display=swap');
      @keyframes ttIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:translateY(0)}}
      @keyframes fadeUp{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}
      @keyframes fadeIn{from{opacity:0}to{opacity:1}}
      @keyframes skPulse{0%,100%{opacity:1}50%{opacity:.4}}
      *{box-sizing:border-box;margin:0;padding:0}
      ::-webkit-scrollbar{width:5px}::-webkit-scrollbar-track{background:transparent}::-webkit-scrollbar-thumb{background:#ccc;border-radius:3px}
      .site-header{background:#172019;position:sticky;top:0;z-index:500;border-bottom:1px solid rgba(255,255,255,.12)}
      .site-header-inner{display:flex;align-items:center;justify-content:space-between;padding:0 24px;max-width:1236px;margin:0 auto;min-height:50px}
      .site-brand{cursor:pointer;padding-right:22px;flex-shrink:0;border-right:1px solid rgba(255,255,255,.18)}
      .site-brand-name{font-family:'DM Serif Display',serif;color:#fff;font-size:1.15rem;letter-spacing:-.01em}
      .site-nav{display:flex;flex:1;align-items:center}
      .site-auth{display:flex;align-items:center;flex-shrink:0}
      @media(max-width:620px){
        .site-header-inner{padding:0 12px}.site-brand{padding-right:10px}.site-brand-name{font-size:.98rem}
        .site-nav button{padding-inline:8px!important;font-size:.72rem!important}.site-profile-name{display:none}
      }

      .news-shell{--paper:#f7f4ed;--surface:#fffdf8;--ink:#171814;--muted:#6d7068;--rule:#c9c7bd;--soft-rule:#dfddd4;--accent:#c65d2e;min-height:100vh;background:var(--paper);color:var(--ink);font-family:'DM Sans',sans-serif;transition:background .2s,color .2s}
      .news-shell.news-dark{--paper:#121310;--surface:#181a16;--ink:#f2efe6;--muted:#a6a79f;--rule:#55574f;--soft-rule:#30322d;--accent:#e77a49}
      .news-topicbar{position:sticky;top:50px;z-index:150;background:color-mix(in srgb,var(--paper) 94%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--rule)}
      .news-topicbar-inner{max-width:1180px;margin:0 auto;padding:0 28px;display:flex;align-items:center;min-height:42px}
      .news-topicbar button{appearance:none;background:none;border:0;color:var(--muted);font:600 12px 'DM Sans',sans-serif;padding:13px 12px;cursor:pointer;letter-spacing:.02em}
      .news-topicbar>div>button:first-child{padding-left:0}
      .news-topicbar button.active{color:var(--ink);box-shadow:inset 0 -3px var(--accent)}
      .news-topic-actions{margin-left:auto;display:flex;align-items:center}
      .news-topic-actions button{padding-inline:10px;text-transform:uppercase;font-size:10px;letter-spacing:.1em}
      .news-filter-menu{position:relative;flex-shrink:0}.news-filter-menu summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:44px;padding:0 14px;color:var(--ink);font:600 12px 'DM Sans',sans-serif;white-space:nowrap}.news-filter-menu summary::-webkit-details-marker{display:none}.news-filter-menu summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.news-filter-menu[open] summary{color:var(--accent)}.news-filter-options{position:absolute;z-index:200;top:100%;left:0;min-width:190px;padding:7px;background:var(--surface);border:1px solid var(--rule);box-shadow:0 8px 20px rgba(0,0,0,.12)}.news-filter-options label{display:flex;align-items:center;gap:9px;padding:9px 10px;font-size:12px;color:var(--ink);cursor:pointer}.news-filter-options input{accent-color:var(--accent);width:16px;height:16px}.news-filter-options button{width:100%;text-align:left;padding:9px 10px;border-bottom:1px solid var(--soft-rule);color:var(--ink)}
      .news-main{max-width:1320px;margin:0 auto;padding:0 28px 80px}
      .news-scroll-hint{display:none;color:var(--muted);font-size:11px;padding-top:10px}
      .news-filter-row{min-height:50px;display:flex;align-items:center;justify-content:space-between;gap:20px;border-bottom:1px solid var(--rule)}
      .news-levels{display:flex;align-items:center;gap:2px;flex-wrap:wrap}
      .news-levels>span{margin-right:12px;color:var(--muted);font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
      .news-levels button{background:none;border:0;border-bottom:2px solid transparent;color:var(--muted);padding:9px 11px;font:600 12px 'DM Sans',sans-serif;cursor:pointer}
      .news-levels button.active{border-color:var(--accent);color:var(--ink)}
      .news-count,.news-meta{color:var(--muted);font-size:10px;line-height:1.5;letter-spacing:.025em}
      .news-lead-grid{display:grid;grid-template-columns:minmax(0,2fr) minmax(260px,1fr);gap:24px;padding:20px 0 24px}
      .news-lead,.news-supporting .news-card-link,.news-feed .news-card-link{cursor:pointer}
      .news-card-link{display:block;color:inherit;text-decoration:none}
      .news-lead{display:grid;grid-template-columns:minmax(190px,.8fr) minmax(0,1.2fr);column-gap:20px;align-content:start}.news-lead .news-image{grid-column:2;grid-row:1 / span 4}.news-lead .news-story-label,.news-lead h2,.news-lead p,.news-lead .news-meta{grid-column:1}
      .news-image{aspect-ratio:4/3;max-height:330px;overflow:hidden;background:var(--soft-rule);margin-bottom:0}
      .news-image img,.news-supporting-image img,.news-feed-image img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .25s ease,filter .2s}
      .news-lead:hover img,.news-supporting .news-card-link:hover img,.news-feed .news-card-link:hover img{transform:scale(1.018)}
      .news-card-link:focus-visible,.site-brand:focus-visible{outline:3px solid #F39C12;outline-offset:4px}
      .news-dark .news-image img,.news-dark .news-supporting-image img,.news-dark .news-feed-image img{filter:brightness(.78) saturate(.8)}
      .news-story-label{display:flex;align-items:center;gap:10px;margin-bottom:9px;font-size:10px;font-weight:700;letter-spacing:.11em;text-transform:uppercase}
      .news-story-label span{color:var(--accent)}
      .news-story-label b{color:var(--muted);font-weight:600;padding-left:10px;border-left:1px solid var(--rule)}
      .news-lead h2{font-family:'DM Serif Display',serif;font-size:clamp(26px,2.4vw,34px);font-weight:400;line-height:1.08;letter-spacing:-.02em;margin-bottom:8px;max-width:850px}
      .news-lead p{font-family:'Source Serif 4',serif;color:var(--muted);font-size:14px;line-height:1.5;margin-bottom:8px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .news-supporting{display:grid;grid-auto-rows:max-content;align-content:start;gap:16px;border-left:1px solid var(--rule);padding-left:24px}
      .news-supporting .news-card-link+.news-card-link{border-top:1px solid var(--rule);padding-top:16px}
      .news-supporting .news-card-link{display:grid;grid-template-columns:minmax(0,1fr) 112px;column-gap:14px;align-content:start}.news-supporting-image{grid-column:2;grid-row:1 / span 3;aspect-ratio:4/3;overflow:hidden;background:var(--soft-rule);margin-bottom:0}
      .news-supporting h3,.news-feed h3{font-family:'DM Serif Display',serif;font-weight:400;letter-spacing:-.012em}
      .news-supporting h3{font-size:20px;line-height:1.12;margin-bottom:6px}
      .news-section-heading{display:flex;justify-content:space-between;align-items:baseline;gap:16px;padding:20px 0 10px;border-bottom:2px solid var(--ink)}
      .news-section-heading span{font:400 24px 'DM Serif Display',serif}
      .news-section-heading small{color:var(--muted);font-size:11px}
      .news-latest-layout{display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:28px}.news-feed{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:24px;align-content:start}.news-feed .news-card-link:nth-child(even){border-left:1px solid var(--soft-rule);padding-left:24px}
      .news-feed .news-card-link{display:grid;grid-template-columns:minmax(0,1fr) 150px;gap:20px;padding:16px 0;border-bottom:1px solid var(--soft-rule)}
      .news-feed h3{font-size:22px;line-height:1.12;margin:0 0 6px}
      .news-feed p{font-family:'Source Serif 4',serif;color:var(--muted);font-size:13px;line-height:1.5;margin-bottom:10px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .news-feed-image{aspect-ratio:4/3;overflow:hidden;background:var(--soft-rule);order:2}
      .news-guide{margin-top:22px;padding:22px 0;border-top:4px solid var(--accent);align-self:start;position:sticky;top:118px}
      .news-aside-kicker{color:var(--accent);font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase}
      .news-guide h3{font:400 28px/1.05 'DM Serif Display',serif;margin:10px 0 20px}
      .news-guide-description{font:13px/1.5 'DM Sans',sans-serif;color:var(--muted);margin:-10px 0 14px}.news-guide-topics{display:flex;flex-direction:column}.news-guide-topics button{text-align:left;background:none;border:0;border-top:1px solid var(--soft-rule);color:var(--ink);font:600 13px 'DM Sans',sans-serif;padding:11px 2px;cursor:pointer}.news-guide-topics button[aria-pressed="true"]{color:var(--accent)}.news-guide-topics button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
      .news-guide dl>div{display:grid;grid-template-columns:34px 1fr;gap:12px;padding:13px 0;border-top:1px solid var(--soft-rule)}
      .news-guide dt{font:400 16px 'DM Serif Display',serif;color:var(--accent)}
      .news-guide dd{display:flex;flex-direction:column;gap:3px}
      .news-guide dd strong{font-size:12px}.news-guide dd span{font:12px/1.4 'Source Serif 4',serif;color:var(--muted)}
      .news-audio{margin-top:28px;border-bottom:1px solid var(--rule);padding-bottom:34px}
      .news-empty{padding:80px 0;border-bottom:2px solid var(--ink);display:flex;flex-direction:column;gap:7px;text-align:center;color:var(--muted)}
      .news-empty strong{font:400 30px 'DM Serif Display',serif;color:var(--ink)}
      @media(max-width:820px){
        .news-topicbar{top:48px}.news-topicbar-inner{padding:0 12px;min-width:0}.news-main{padding:0 20px 64px}
        .news-lead-grid{grid-template-columns:1fr;gap:20px}.news-supporting{grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:auto;border-left:0;border-top:1px solid var(--rule);padding:16px 0 0}.news-supporting .news-card-link+.news-card-link{border-top:0;padding-top:0;border-left:1px solid var(--rule);padding-left:16px}
        .news-latest-layout{grid-template-columns:1fr}.news-guide{position:static;margin-top:0}.news-feed .news-card-link{grid-template-columns:minmax(0,1fr) 120px}.news-section-heading small{display:none}
      }
      @media(max-width:560px){
        .news-filter-row{align-items:center;padding:6px 0}.news-levels>span{width:100%;margin-bottom:0}.news-count{display:none}
        .news-lead{display:block}.news-lead .news-image{aspect-ratio:16/9;margin-bottom:12px}.news-supporting{grid-template-columns:1fr}.news-supporting .news-card-link{display:grid;grid-template-columns:100px minmax(0,1fr);column-gap:14px;align-content:start}.news-supporting .news-card-link+.news-card-link{border-left:0;padding-left:0;border-top:1px solid var(--rule);padding-top:14px}.news-supporting-image{grid-column:1;grid-row:1 / span 3;aspect-ratio:4/3;margin:0}.news-supporting h3{font-size:18px}.news-supporting .news-story-label{margin-bottom:5px}.news-feed{grid-template-columns:1fr}.news-feed .news-card-link:nth-child(even){border-left:0;padding-left:0}
        .news-feed .news-card-link{grid-template-columns:minmax(0,1fr) 90px;gap:12px}.news-feed h3{font-size:19px}.news-feed p{display:none}.news-feed-image{aspect-ratio:1/1}.news-meta{font-size:10px}.news-section-heading span{font-size:22px}
      }
    `;
    document.head.appendChild(s);
    return()=>document.head.removeChild(s);
  },[]);

  // Check session on mount — tanpa block render
  useEffect(() => {
    if (!supabase) { setSessionLoaded(true); return; }
    supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user) {
        setCurrentUser(data.session.user);
        const activeModule = moduleFromPath();
        setMod(activeModule === "login" ? "reading" : activeModule);
        if (activeModule === "login") window.history.replaceState({}, document.title, "/");
      }
      setSessionLoaded(true);
    });
    // Listen for auth state changes (e.g. after OAuth redirect)
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        setCurrentUser(session.user);
        const activeModule = moduleFromPath();
        setMod(activeModule === "login" ? "reading" : activeModule);
        // Supabase has persisted the session; remove tokens from the URL.
        if (window.location.hash) {
          const path = activeModule === "login" ? "/" : `${window.location.pathname}${window.location.search}`;
          window.history.replaceState({}, document.title, path);
        }
      } else {
        setCurrentUser(null);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const syncModuleWithUrl = () => setMod(moduleFromPath());
    window.addEventListener("popstate", syncModuleWithUrl);
    return () => window.removeEventListener("popstate", syncModuleWithUrl);
  }, []);

  const navigateTo = (module, { replace=false } = {}) => {
    const path = modulePath(module);
    const method = replace ? "replaceState" : "pushState";
    window.history[method]({}, "", path);
    setMod(module);
  };

  const handleLogout = async () => {
    if (supabase) await supabase.auth.signOut();
    setCurrentUser(null);
    navigateTo("reading", { replace:true });
  };

  const Header = () => {
    const navStyle = (active) => ({
      background:"none",border:"none",padding:"16px 15px 13px",color:active?"#fff":"rgba(255,255,255,0.58)",
      fontFamily:"'DM Sans',sans-serif",fontSize:"0.78rem",fontWeight:active?700:600,cursor:"pointer",
      borderBottom:active?"3px solid #F39C12":"3px solid transparent",transition:"color .15s,border-color .15s",whiteSpace:"nowrap"
    });
    return (
      <div className="site-header">
        <div className="site-header-inner">
          {/* Home icon logo */}
          <div onClick={()=>navigateTo("reading")} title="Beranda" style={{display:"none",alignItems:"center",padding:"14px 8px",cursor:"pointer",flexShrink:0}}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={mod==="reading"?"#fff":"rgba(255,255,255,0.45)"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5z"/>
              <polyline points="9 21 9 12 15 12 15 21"/>
            </svg>
          </div>

          {/* Brand name */}
          <a className="site-brand" href="/" onClick={e=>{e.preventDefault();navigateTo("reading");}} aria-label="Tumbuh Academy, beranda">
            <span className="site-brand-name">Tumbuh<span style={{color:"#e77a49"}}>Academy</span></span>
          </a>

          {/* Nav */}
          <div className="site-nav" aria-label="Navigasi utama">
            <button onClick={()=>navigateTo("vocab")} style={navStyle(mod==="vocab")}>Vocab</button>
            <button onClick={()=>navigateTo("reading")} style={navStyle(mod==="reading")}>Newsroom</button>
          </div>

          {/* Auth area — name only, no Keluar button */}
          <div className="site-auth">
            {currentUser ? (
              <button onClick={()=>navigateTo("profile")} style={{background:"none",border:"none",padding:"8px 10px",color:mod==="profile"?"#fff":"rgba(255,255,255,0.6)",fontFamily:"'DM Sans',sans-serif",fontSize:"0.82rem",cursor:"pointer",borderBottom:mod==="profile"?"3px solid #F39C12":"3px solid transparent",transition:"all .15s",whiteSpace:"nowrap",display:"flex",alignItems:"center",gap:7}}>
                <div style={{width:26,height:26,borderRadius:"50%",background:"rgba(243,156,18,0.2)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,color:"#F39C12",fontWeight:700,flexShrink:0}}>
                  {(currentUser.user_metadata?.name||currentUser.email||"?")[0].toUpperCase()}
                </div>
                <span className="site-profile-name">{currentUser.user_metadata?.name || currentUser.email?.split("@")[0] || "Profil"}</span>
              </button>
            ) : (
              <button onClick={()=>navigateTo("login")} style={{background:"#e77a49",border:"none",padding:"8px 17px",color:"#fff",fontFamily:"'DM Sans',sans-serif",fontSize:"0.75rem",fontWeight:700,cursor:"pointer",borderRadius:2,whiteSpace:"nowrap",transition:"all .15s",textTransform:"uppercase",letterSpacing:".06em"}}
                onMouseEnter={e=>e.currentTarget.style.background="#c65d2e"}
                onMouseLeave={e=>e.currentTarget.style.background="#e77a49"}>
                Masuk
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Tunggu session check selesai dulu sebelum render
  if (!sessionLoaded) return null;

  // Login page — tetap dengan header supaya bisa balik
  if (mod === "login") {
    return (
      <div>
        <Header />
        <LoginPage
          onLoginSuccess={(u) => { setCurrentUser(u); navigateTo("reading", { replace:true }); }}
          supabase={supabase}
        />
      </div>
    );
  }

  if (requestedAdmin && !currentUser) {
    return <div><Header /><LoginPage onLoginSuccess={(u) => { setCurrentUser(u); }} supabase={supabase} /></div>;
  }

  if (mod === "profile" && !currentUser) {
    return <div><Header /><LoginPage onLoginSuccess={(u) => { setCurrentUser(u); navigateTo("profile", { replace:true }); }} supabase={supabase} /></div>;
  }

  if (requestedAdmin && !isAdmin) {
    return <div><Header /><div style={{maxWidth:560,margin:"72px auto",padding:"0 24px",fontFamily:"'DM Sans',sans-serif"}}><h1 style={{fontFamily:"'DM Serif Display',serif",fontSize:34,marginBottom:12}}>Akses ditolak</h1><p style={{color:"#666",lineHeight:1.6}}>Halaman ini hanya tersedia untuk administrator EduEnglish.</p></div></div>;
  }

  // Semua halaman utama — terbuka untuk semua, login tidak wajib
  return (
    <div>
      <Header />
      {mod === "vocab"    && <VocabModule supabase={supabase} currentUser={currentUser} />}
      {mod === "reading"  && <ReadingModule supabase={supabase} currentUser={currentUser} isAdmin={isAdmin} initialAdmin={requestedAdmin} />}
      {mod === "profile"  && currentUser && <UserProfile user={currentUser} onLogout={handleLogout} supabase={supabase} />}
    </div>
  );
}
