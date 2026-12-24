#!/usr/bin/env node
/**
 * Otomatik hikaye stok üretim hattı (Faz 4).
 *
 * Hazır stok eşiğin altındaysa (varsayılan < 21), aday havuzundan (aday-havuzu.json)
 * 1929 öncesi doğrulanmış kamu malı / anonim halk hikayesi seçer; 10 adımlı tam kalite
 * hattından geçirip kuyruğa ekler:
 *   1. Aday seçimi (year < 1929 veya anonim, ülke istisnası yok)
 *   2. Çakışma kontrolü (başlık Jaccard < 0.5, eser/özet/karakter kontrolü)
 *   3. Kaynağı sources.json'a (veya trial modunda sources-trial.json'a) yaz
 *   4. WRITER-BRIEF.md kurallarıyla 5 seviye (A1..C1) + summary + coverScene + quiz üret
 *   5. shuffle-quiz.py + gates.py (en fazla 3 düzeltme turu)
 *   6. Dört bağımsız, temiz bağlamlı denetçi (gramer, seviye, quiz_tutarlilik, guvenlik_telif)
 *   7. Herhangi biri FAIL -> yazara geri gönder -> gates.py + 4 denetçi yeniden (en fazla 3 tur; geçmezse ele)
 *   8. Ses üretimi (generate-audio.py + audio-check.py; edge-tts 403/hata durumunda piper yedek veya durum koruma)
 *   9. Kapak üretimi (Gemini ücretsiz görsel API + import-covers-v2.mjs --allow-unlisted; yoksa kalan-kapaklar-promptlar.md)
 *  10. Kuyruğa ekleme (kuyruk-olustur.mjs -> "hazır" veya "kapak bekliyor")
 *
 * Kullanım:
 *   node pipeline/otomasyon/stok-uretim.mjs [--max 2] [--threshold 21] [--ignore-threshold]
 *     [--trial-dir qa/otomasyon/deneme] [--skip-audio] [--skip-cover] [--dry-run] [--no-lt]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { callGemini, parseJsonResponse } from '../lib/gemini.mjs';
import { buildQueue } from './kuyruk-olustur.mjs';
import { REQUIRED_LEVELS, buildCatalogEntry, findCoverForStory, istanbulNow } from './lib-yayin.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_THRESHOLD = 21;
const DEFAULT_MAX = 2;
const MAX_GATE_ROUNDS = 3;
const MAX_REVIEW_ROUNDS = 3;
const CORE_TARGETS = { A1: 0.92, A2: 0.95 };

export const VALID_GENRES = new Set(['classic', 'adventure', 'mystery', 'daily', 'scifi', 'romance']);
export const REVIEWER_NAMES = ['gramer', 'seviye', 'quiz_tutarlilik', 'guvenlik_telif'];
export const STAGES = [
  'selected',
  'written',
  'gates_passed',
  'reviewed',
  'audio_done',
  'cover_done',
  'queued',
  'eliminated',
];

const TITLE_STOPWORDS = new Set(['the', 'a', 'an', 'of', 'and', 'in']);
const WORD_RE = /[A-Za-z][A-Za-z'’]*/g;

// Ülke bazlı telif istisnası veya 1929 sonrası/marka tartışmalı eserler
const COUNTRY_EXCEPTION_PATTERNS = [
  /\bpeter\s+pan\b/i,
  /\bj\.?\s*m\.?\s*barrie\b/i,
  /\bneverland\b/i,
  /\bwinnie[\s-]+the[\s-]+pooh\b/i,
  /\ba\.?\s*a\.?\s*milne\b/i,
  /\blittle\s+prince\b/i,
  /\bpetit\s+prince\b/i,
  /\bsaint[\s-]+exup[eé]ry\b/i,
  /\banne\s+frank\b/i,
  /\bagatha\s+christie\b/i,
  /\bhercule\s+poirot\b/i,
];

// Karakter çakışmasında ortak yer adları ve seri dedektifleri yanlış pozitif üretmesin
const GENERIC_OR_SERIES_NAMES = new Set([
  'london',
  'paris',
  'england',
  'scotland',
  'france',
  'yorkshire',
  'norfolk',
  'dover',
  'florida',
  'baltimore',
  'california',
  'amazon',
  'yukon',
  'klondike',
  'sherlock holmes',
  'holmes',
  'doctor watson',
  'watson',
  'inspector lestrade',
  'father brown',
  'robin hood',
  'gulliver',
  'arsène lupin',
  'arsene lupin',
  'king',
  'queen',
  'prince',
  'princess',
  'emperor',
  'fairy',
  'christmas',
  'new year\'s eve',
]);

// docs/COVER-STYLE.md sabit LSS blokları (birebir)
export const LSS_STYLE_BLOCK =
  "Style: a bright, cheerful children's storybook illustration in a clean cartoon picture-book style. Every shape has a clear, smooth dark-brown outline of even weight; forms are simple and rounded; colours are smooth gouache-like fills with soft, simple shading and gentle highlights. Bright, saturated, sunny colours with high clarity and warm natural light. Characters are cute and friendly, with large expressive eyes, simple rounded faces, smooth skin and rosy cheeks. Medium level of detail: a handful of clear storytelling props, easy to read even as a small thumbnail, with an uncluttered background. Layered depth: leafy plants, flowers or small objects in the foreground, the main subject in the middle, a simple bright setting behind. Mood: cheerful, cozy and safe for children aged 4 and up. Full-bleed: the painting fills the whole canvas edge to edge, with no border, frame, vignette or white margin.";

export const LSS_AVOID_BLOCK =
  'Avoid: fine cross-hatching, etching or engraving lines, hyper-detailed textures, realistic wrinkles or aged skin, sepia or muted vintage tones, photorealism, 3D render, anime or manga style, flat vector art; any text, letters, numbers, logos, signatures or watermarks (signs and books stay blank or pictorial); anything scary, violent or sad; an overall dark image (night scenes still glow with warm lamps, moonlight and stars).';

// ---------------------------------------------------------------- Yardımcılar

export function tokenizeLower(text) {
  return (String(text ?? '').toLowerCase().match(WORD_RE) || []).map((w) => w.replace(/’/g, "'"));
}

export function titleTokenSet(title) {
  return new Set(tokenizeLower(title).filter((w) => !TITLE_STOPWORDS.has(w)));
}

export function jaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter += 1;
  }
  return inter / (setA.size + setB.size - inter);
}

export function ngrams(words, n = 3) {
  const out = new Set();
  for (let i = 0; i <= words.length - n; i += 1) {
    out.add(words.slice(i, i + n).join(' '));
  }
  return out;
}

export function isQuotaError(err) {
  const msg = String(err?.message ?? err ?? '');
  return /\b429\b|\b402\b|quota|kotayı tüketti|rate limit|resource_exhausted/i.test(msg);
}

function normalizeWorkString(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function distinctiveNames(names) {
  return new Set(
    (names || [])
      .map((n) => String(n ?? '').trim().toLowerCase())
      .filter((n) => n && !GENERIC_OR_SERIES_NAMES.has(n)),
  );
}

export function findPythonBin(rootDir) {
  const venvPy = path.join(rootDir, 'pipeline', '.venv', 'bin', 'python');
  if (existsSync(venvPy)) return venvPy;
  const venvPy3 = path.join(rootDir, 'pipeline', '.venv', 'bin', 'python3');
  if (existsSync(venvPy3)) return venvPy3;
  return 'python3';
}

export function getReadyStockCount(rootDir, queuePath = null) {
  const qPath = queuePath || path.join(rootDir, 'pipeline', 'otomasyon', 'kuyruk.json');
  if (!existsSync(qPath)) return 0;
  try {
    const q = JSON.parse(readFileSync(qPath, 'utf8'));
    return (q.stories || []).filter((s) => s.status === 'hazır').length;
  } catch {
    return 0;
  }
}

/**
 * Bir adayın kamu malı / 1929 öncesi ve ülke istisnası kurallarına uygunluğunu doğrular.
 */
export function validateCandidateEligibility(candidate) {
  const errors = [];
  if (!candidate || typeof candidate !== 'object') {
    return { ok: false, errors: ['Aday nesnesi geçersiz'] };
  }
  const requiredStr = ['title', 'work', 'author', 'sourceUrl', 'genre', 'episode', 'fourPlus'];
  for (const field of requiredStr) {
    if (typeof candidate[field] !== 'string' || !candidate[field].trim()) {
      errors.push(`Zorunlu alan eksik veya boş: ${field}`);
    }
  }
  if (!VALID_GENRES.has(candidate.genre)) {
    errors.push(`Geçersiz tür: ${candidate.genre}`);
  }
  if (!Array.isArray(candidate.names)) {
    errors.push('names dizi olmalı');
  }
  if (!Array.isArray(candidate.keyTerms) || candidate.keyTerms.length < 3) {
    errors.push('keyTerms en az 3 kelime içermeli');
  }

  const isAnon = /anonymous|folk|anonim|tradition/i.test(String(candidate.author ?? ''));
  if (candidate.year === null || candidate.year === undefined) {
    if (!isAnon) errors.push('year eksik (yalnız anonim halk hikayelerinde boş olabilir)');
  } else if (typeof candidate.year !== 'number' || !Number.isInteger(candidate.year)) {
    errors.push(`year tam sayı olmalı: ${candidate.year}`);
  } else if (candidate.year >= 1929) {
    errors.push(`1929 öncesi kuralı ihlali: year=${candidate.year}`);
  }

  if (typeof candidate.sourceUrl === 'string' && !/^https?:\/\//i.test(candidate.sourceUrl)) {
    errors.push(`sourceUrl geçerli URL değil: ${candidate.sourceUrl}`);
  }

  const combined = `${candidate.title || ''} ${candidate.work || ''} ${candidate.author || ''} ${(candidate.names || []).join(' ')}`;
  for (const re of COUNTRY_EXCEPTION_PATTERNS) {
    if (re.test(combined)) {
      errors.push(`Ülke bazlı telif istisnası tespit edildi: ${re}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Yayındaki 250 + kuyruktaki tüm hikayelerden çakışma korpusunu yükler.
 */
export function loadExistingCorpus(rootDir, trialDir = null) {
  const v2Dir = path.join(rootDir, 'content', 'v2');
  const indexPath = path.join(v2Dir, 'index.json');
  const sourcesPath = path.join(v2Dir, 'sources.json');
  const storiesDir = path.join(v2Dir, 'stories');
  const queuePath = path.join(rootDir, 'pipeline', 'otomasyon', 'kuyruk.json');

  const byId = new Map();

  const mergeItem = (id, patch) => {
    const prev = byId.get(id) || { id, title: '', summary: '', work: '', episode: '', names: [] };
    byId.set(id, {
      ...prev,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== null && v !== '')),
      names: patch.names?.length ? patch.names : prev.names,
    });
  };

  if (existsSync(indexPath)) {
    const idx = JSON.parse(readFileSync(indexPath, 'utf8'));
    for (const s of idx.stories || []) {
      mergeItem(s.id, { title: s.title, summary: s.summary || '' });
    }
  }

  if (existsSync(storiesDir)) {
    for (const f of readdirSync(storiesDir).filter((x) => /^st-\d{4}\.json$/.test(x))) {
      const id = f.replace(/\.json$/, '');
      if (!byId.has(id)) {
        try {
          const st = JSON.parse(readFileSync(path.join(storiesDir, f), 'utf8'));
          mergeItem(id, { title: st.title, summary: st.summary || '' });
        } catch {
          // bozuk dosya varsa atla
        }
      }
    }
  }

  if (existsSync(sourcesPath)) {
    const src = JSON.parse(readFileSync(sourcesPath, 'utf8'));
    for (const [id, s] of Object.entries(src.stories || {})) {
      mergeItem(id, { title: s.title, work: s.work || '', episode: s.episode || '', names: s.names || [] });
    }
  }

  if (existsSync(queuePath)) {
    const q = JSON.parse(readFileSync(queuePath, 'utf8'));
    for (const s of q.stories || []) {
      mergeItem(s.id, { title: s.title });
    }
  }

  if (trialDir) {
    const trialSources = path.join(trialDir, 'sources-trial.json');
    if (existsSync(trialSources)) {
      const src = JSON.parse(readFileSync(trialSources, 'utf8'));
      for (const [id, s] of Object.entries(src.stories || {})) {
        mergeItem(id, { title: s.title, work: s.work || '', episode: s.episode || '', names: s.names || [] });
      }
    }
    const trialStories = path.join(trialDir, 'stories');
    if (existsSync(trialStories)) {
      for (const f of readdirSync(trialStories).filter((x) => /^st-\d{4}\.json$/.test(x))) {
        const id = f.replace(/\.json$/, '');
        try {
          const st = JSON.parse(readFileSync(path.join(trialStories, f), 'utf8'));
          mergeItem(id, { title: st.title, summary: st.summary || '' });
        } catch {
          // atla
        }
      }
    }
  }

  return [...byId.values()];
}

/**
 * Adım 2: Başlık Jaccard (< 0.5), eser adı, özet/konu 3-gram ve karakter çakışması kontrolü.
 */
export function checkCollision(candidate, corpus, { excludeIds = new Set() } = {}) {
  const cTitle = titleTokenSet(candidate.title);
  const cWork = normalizeWorkString(candidate.work);
  const cEpisode3 = ngrams(tokenizeLower(candidate.episode), 3);
  const cSummary3 = candidate.summary ? ngrams(tokenizeLower(candidate.summary), 3) : new Set();
  const cNames = distinctiveNames(candidate.names);

  const collisions = [];
  let worstTitleJaccard = 0;
  let worstTitleMatch = null;

  for (const item of corpus) {
    if (excludeIds.has(item.id)) continue;

    // 1. Başlık Jaccard
    const tj = jaccard(cTitle, titleTokenSet(item.title));
    if (tj > worstTitleJaccard) {
      worstTitleJaccard = tj;
      worstTitleMatch = `${item.id} (${item.title})`;
    }
    if (tj >= 0.5) {
      collisions.push(`Başlık çakışması (Jaccard=${tj.toFixed(3)} >= 0.5): ${item.id} "${item.title}"`);
    }

    // 2. Aynı eser
    const eWork = normalizeWorkString(item.work);
    if (cWork && eWork && cWork === eWork) {
      collisions.push(`Aynı kaynak eser: ${item.id} "${item.work}"`);
    }

    // 3. Özet / konu 3-gram çakışması
    if (cSummary3.size && item.summary) {
      const sj = jaccard(cSummary3, ngrams(tokenizeLower(item.summary), 3));
      if (sj >= 0.2) {
        collisions.push(`Özet 3-gram çakışması (${sj.toFixed(3)} >= 0.2): ${item.id} "${item.title}"`);
      }
    }
    if (cEpisode3.size && item.episode) {
      const ej = jaccard(cEpisode3, ngrams(tokenizeLower(item.episode), 3));
      if (ej >= 0.25) {
        collisions.push(`Konu 3-gram çakışması (${ej.toFixed(3)} >= 0.25): ${item.id} "${item.title}"`);
      }
    }

    // 4. Karakter isimleri çakışması (en az 2 ortak ayırt edici isim ve Jaccard >= 0.5)
    const eNames = distinctiveNames(item.names);
    if (cNames.size >= 2 && eNames.size >= 2) {
      let overlap = 0;
      for (const n of cNames) {
        if (eNames.has(n)) overlap += 1;
      }
      const nj = jaccard(cNames, eNames);
      if (overlap >= 2 && nj >= 0.5) {
        collisions.push(`Karakter çakışması (${overlap} ortak, Jaccard=${nj.toFixed(2)}): ${item.id} "${item.title}"`);
      }
    }
  }

  return {
    ok: collisions.length === 0,
    collisions,
    worstTitleJaccard: Number(worstTitleJaccard.toFixed(3)),
    worstTitleMatch,
  };
}

/** Bir sonraki boş st-XXXX ID'sini üretir. */
export function allocateNextStoryId(rootDir, trialDir = null, reservedIds = new Set()) {
  let maxNum = 0;
  const scanId = (id) => {
    const m = /^st-(\d{4})$/.exec(String(id || ''));
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  };

  const dirs = [path.join(rootDir, 'content', 'v2', 'stories')];
  if (trialDir) dirs.push(path.join(trialDir, 'stories'));

  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      scanId(f.replace(/\.json$/, ''));
    }
  }
  const indexPath = path.join(rootDir, 'content', 'v2', 'index.json');
  if (existsSync(indexPath)) {
    const idx = JSON.parse(readFileSync(indexPath, 'utf8'));
    for (const s of idx.stories || []) scanId(s.id);
  }
  const sourcesPath = path.join(rootDir, 'content', 'v2', 'sources.json');
  if (existsSync(sourcesPath)) {
    const src = JSON.parse(readFileSync(sourcesPath, 'utf8'));
    for (const id of Object.keys(src.stories || {})) scanId(id);
  }
  for (const id of reservedIds) scanId(id);

  return `st-${String(maxNum + 1).padStart(4, '0')}`;
}

// ---------------------------------------------------------------- Durum / Checkpoint

export function loadState(statePath) {
  if (!existsSync(statePath)) {
    return {
      updatedAt: null,
      active: null,
      completed: [],
      eliminated: [],
      skipped: [],
    };
  }
  return JSON.parse(readFileSync(statePath, 'utf8'));
}

export function saveState(statePath, state) {
  const next = { ...state, updatedAt: istanbulNow().iso };
  mkdirSync(path.dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(next, null, 2) + '\n');
  return next;
}

export function usedCandidateTitles(state) {
  const used = new Set();
  if (state.active?.candidate?.title) used.add(state.active.candidate.title.toLowerCase());
  for (const c of state.completed || []) used.add(String(c.title || c.candidateTitle || '').toLowerCase());
  for (const e of state.eliminated || []) used.add(String(e.title || e.candidateTitle || '').toLowerCase());
  for (const s of state.skipped || []) used.add(String(s.title || s.candidateTitle || '').toLowerCase());
  return used;
}

/**
 * Adım 1 + 2: Aday havuzundan uygun ve çakışmasız ilk adayı seçer.
 */
export function selectNextCandidate(pool, state, corpus, { dryRun = false } = {}) {
  const used = usedCandidateTitles(state);
  const rejected = [];

  for (const cand of pool.candidates || []) {
    const key = String(cand.title || '').toLowerCase();
    if (!key || used.has(key)) continue;

    const elig = validateCandidateEligibility(cand);
    if (!elig.ok) {
      rejected.push({ title: cand.title, reason: `Uygunluk hatası: ${elig.errors.join('; ')}` });
      if (!dryRun) {
        state.skipped.push({ title: cand.title, reason: elig.errors.join('; '), at: istanbulNow().iso });
      }
      continue;
    }

    const col = checkCollision(cand, corpus);
    if (!col.ok) {
      rejected.push({ title: cand.title, reason: `Çakışma: ${col.collisions.join('; ')}` });
      if (!dryRun) {
        state.skipped.push({ title: cand.title, reason: col.collisions.join('; '), at: istanbulNow().iso });
      }
      continue;
    }

    return { candidate: cand, collisionInfo: col, rejected };
  }

  return { candidate: null, collisionInfo: null, rejected };
}

// ---------------------------------------------------------------- Adım 3: Kaynak yazımı

export function buildSourceRecord(candidate) {
  return {
    title: candidate.title,
    work: candidate.work,
    author: candidate.author,
    year: candidate.year ?? null,
    firstPublished: candidate.year ?? null,
    sourceUrl: candidate.sourceUrl,
    genre: candidate.genre,
    episode: candidate.episode,
    names: candidate.names || [],
    keyTerms: candidate.keyTerms || [],
    fourPlus: candidate.fourPlus,
    batch: 'auto',
  };
}

export function writeSourceEntry(sourcesPath, storyId, candidate) {
  const base = existsSync(sourcesPath)
    ? JSON.parse(readFileSync(sourcesPath, 'utf8'))
    : { _doc: 'Auto-generated public domain sources', stories: {} };
  if (!base.stories) base.stories = {};
  base.stories[storyId] = buildSourceRecord(candidate);
  mkdirSync(path.dirname(sourcesPath), { recursive: true });
  writeFileSync(sourcesPath, JSON.stringify(base, null, 2) + '\n');
  return base.stories[storyId];
}

function removeSourceEntry(sourcesPath, storyId) {
  if (!existsSync(sourcesPath)) return;
  const base = JSON.parse(readFileSync(sourcesPath, 'utf8'));
  if (base.stories && storyId in base.stories) {
    delete base.stories[storyId];
    writeFileSync(sourcesPath, JSON.stringify(base, null, 2) + '\n');
  }
}

// ---------------------------------------------------------------- Adım 4: Hikaye yazımı

function sanitizeText(str) {
  return String(str ?? '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeStory(rawStory, storyId, candidate) {
  const levels = {};
  for (const lvl of REQUIRED_LEVELS) {
    const lv = rawStory.levels?.[lvl];
    if (!lv) continue;
    const lc = lvl.toLowerCase();
    levels[lvl] = {
      paragraphs: (lv.paragraphs || []).map((p) => ({
        sentences: (p.sentences || [])
          .map((s) => {
            const text = sanitizeText(typeof s === 'string' ? s : s.text);
            return text ? { text, audioStart: 0, audioEnd: 0 } : null;
          })
          .filter(Boolean),
      })).filter((p) => p.sentences.length > 0),
      audio: `audio/${lc}/${storyId}.mp3`,
      wordTimings: `audio/${lc}/${storyId}.timings.json`,
      quiz: (lv.quiz || []).map((q) => ({
        q: sanitizeText(q.q),
        options: (q.options || []).map((o) => sanitizeText(o)),
        answer: Number.isInteger(q.answer) ? q.answer : 0,
      })),
    };
  }

  return {
    id: storyId,
    title: candidate.title,
    genre: candidate.genre,
    summary: sanitizeText(rawStory.summary),
    coverScene: sanitizeText(rawStory.coverScene),
    levels,
  };
}

function levelSpecBlock(levels) {
  const specs = {
    A1: '- A1: 260-310 words (write 7-8 paragraphs, 6-7 short sentences per paragraph, ~45-50 sentences total), MAX 8 words per sentence (median 5-7). ONLY present simple and past simple (can/can\'t/could/must allowed). STRICTLY FORBIDDEN: if, unless, will, would, shall, \'ll, which, whose, whom, relative who, that-clauses ("said that he"), passive voice, perfect tenses (has/had + V3), continuous tenses (was/is + -ing). Very simple core NGSL-500 words only (core >= 92%).',
    A2: '- A2: 420-490 words (write 8-9 paragraphs, 6-7 sentences per paragraph, ~52-58 sentences total), MAX 12 words per sentence (median 7-9). ONLY present simple and past simple (can/can\'t/could/must allowed). STRICTLY FORBIDDEN: if, unless, will, would, shall, \'ll, which, whose, whom, relative who, that-clauses, passive voice, perfect tenses, continuous tenses. Core NGSL-1000 words (core >= 95%).',
    B1: '- B1: 650-780 words (write 9-10 paragraphs, 6-7 sentences per paragraph, ~60-68 sentences total), MAX 16 words per sentence (median 10-12). Past continuous, will, and simple relative clauses (who/which/that) allowed. STRICTLY FORBIDDEN: conditional if/unless (except "asked if"), passive voice.',
    B2: '- B2: 960-1120 words (write 10-12 paragraphs, 6-7 sentences per paragraph, ~65-75 sentences total), MAX 22 words per sentence (median 13-16). Conditionals, passive, reported speech, past perfect allowed.',
    C1: '- C1: 1260-1460 words (write 11-13 paragraphs, 5-6 sentences per paragraph, ~60-68 sentences total), MAX 32 words per sentence (median 18-24). Genuinely literary prose with varied syntax (inversion, participle clauses, irony). NO moralizing padding at the end.',
  };
  return levels.map((l) => specs[l]).join('\n');
}

function commonWriterRules(candidate) {
  const namesList = (candidate.names || []).length ? candidate.names.join(', ') : '(NONE - describe characters generically, e.g. "the old miller", "the mother goat")';
  const keyTermsList = (candidate.keyTerms || []).slice(0, 5).join(', ');
  return [
    'MANDATORY RULES (WRITER-BRIEF.md):',
    '1. Retell in 100% ORIGINAL English prose. NEVER copy sentences from the source or translations.',
    '2. ZERO film/cartoon/musical adaptation names, songs, or scenes. Follow ONLY the original public-domain book.',
    `3. Proper names: use ONLY names from this allowed list: ${namesList}. Do NOT invent new character names.`,
    `4. Story key terms (exempt in A1/A2 core vocabulary): ${keyTermsList}.`,
    `5. 4+ App Store safety (BINDING): ${candidate.fourPlus}. NO blood, injury detail, murder, stabbing, gore, drunkenness, nudity, sexual content, suicide, or racial/ethnic caricature.`,
    '6. Formatting: straight double quotes " and straight apostrophe \' ONLY. NO digits anywhere (write numbers in words: "seven", "three", "nineteen"). Every sentence ends with ., !, or ? (closing quote may follow).',
    '7. Dialogue quotes: put dialogue and its tag in the SAME sentence object ("Help me!" she cried.). If one speaker speaks multiple consecutive sentences, open " on the first sentence and close " ONLY on the last sentence — NEVER close and immediately reopen an untagged quote on consecutive sentences.',
    '8. Do NOT repeat any 25+ character sentence verbatim. Every sentence must be natural children\'s-book English (no robotic textbook lines, no ambiguous "he/she said").',
    '9. Quiz: EXACTLY 3 questions per level, EXACTLY 3 distinct options per question, answer is 0, 1, or 2, question ends with ?. Every question MUST be unambiguously answerable from THAT level\'s text alone.',
  ].join('\n');
}

function countLevelWords(lv) {
  if (!lv?.paragraphs) return 0;
  let total = 0;
  for (const p of lv.paragraphs) {
    for (const s of p.sentences || []) {
      const text = typeof s === 'string' ? s : s?.text || '';
      total += (text.match(WORD_RE) || []).length;
    }
  }
  return total;
}

async function callJsonLlm(llmCall, prompt, maxTries = 3) {
  let lastErr;
  for (let t = 1; t <= maxTries; t += 1) {
    const raw = await llmCall(prompt, { json: true });
    try {
      return parseJsonResponse(raw);
    } catch (err) {
      lastErr = err;
      if (t >= maxTries) throw err;
    }
  }
  throw lastErr;
}

function dedupeIssues(issues, maxItems = 25) {
  const seen = new Set();
  const out = [];
  for (const iss of issues) {
    const key = `${iss.level || ''}|${iss.reason || ''}|${iss.sentence || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(iss);
    if (out.length >= maxItems) break;
  }
  return out;
}

export async function generateStoryWithLlm(storyId, candidate, llmCall = callGemini, log = console.log) {
  const baseHeader = [
    `Story ID: ${storyId}`,
    `Title: ${candidate.title}`,
    `Source work: ${candidate.work} by ${candidate.author} (${candidate.year ?? 'traditional'})`,
    `Genre: ${candidate.genre}`,
    `Plot/episode guide: ${candidate.episode}`,
    '',
    commonWriterRules(candidate),
  ].join('\n');

  const levelJsonShape =
    '{"paragraphs":[{"sentences":[{"text":"..."}]}],"quiz":[{"q":"...?","options":["A","B","C"],"answer":0}]}';

  // Çağrı 1: summary, coverScene, A1
  const promptA1 = [
    'You are an award-winning native-English children\'s storybook author writing for a CEFR graded-reader app.',
    baseHeader,
    '',
    'Produce ONLY valid JSON with keys: "summary", "coverScene", "levels": { "A1": ... }.',
    '- "summary": ONE natural present-tense sentence, 10-18 words, no spoilers.',
    '- "coverScene": ONE descriptive present-tense sentence with a finite verb ("stands", "holds", "walks"), depicting a cheerful 4+ scene from the original book with zero film-specific colors/costumes.',
    levelSpecBlock(['A1']),
    'CRITICAL: Write the COMPLETE multi-paragraph story meeting the exact word count and paragraph count range above (NOT a short summary), and include EXACTLY 3 quiz questions with 3 options each.',
    '',
    'Exact JSON shape for A1:',
    levelJsonShape,
  ].join('\n');

  const partA1 = await callJsonLlm(llmCall, promptA1);
  const a1Level = partA1.levels?.A1 || partA1.A1;
  log(`[${storyId}]   A1 + meta yazıldı (${countLevelWords(a1Level)} kelime)`);

  const a1Text = (a1Level?.paragraphs || [])
    .map((p) => (p.sentences || []).map((s) => (typeof s === 'string' ? s : s.text)).join(' '))
    .join('\n');

  const levels = { A1: a1Level };

  // Çağrı 2-5: A2, B1, B2, C1 (seviye başına tek küçük çağrı; A1 olay örgüsü referansıyla tam tutarlılık)
  for (const lvl of ['A2', 'B1', 'B2', 'C1']) {
    const isC1 = lvl === 'C1';
    const promptLvl = [
      isC1
        ? `You are an award-winning native-English literary author writing the ${lvl} level of the SAME graded story.`
        : `You are an award-winning native-English children's storybook author continuing the SAME graded story at the ${lvl} level.`,
      baseHeader,
      '',
      isC1
        ? 'A1 plot reference (KEEP ALL MAIN EVENTS, CHARACTERS, AND ENDING 100% CONSISTENT; write rich literary C1 prose, NO moralizing summary paragraph at the end):'
        : 'A1 plot reference (KEEP ALL MAIN EVENTS, CHARACTERS, AND ENDING 100% CONSISTENT; expand detail naturally, NEVER contradict):',
      a1Text,
      '',
      `Produce ONLY valid JSON with shape: { "levels": { "${lvl}": ... } }.`,
      levelSpecBlock([lvl]),
      'CRITICAL: Write the COMPLETE multi-paragraph story meeting the exact word count and paragraph count range above (NOT a short summary), and include EXACTLY 3 quiz questions with 3 options each.',
      '',
      `Exact JSON shape for ${lvl}:`,
      levelJsonShape,
    ].join('\n');

    const part = await callJsonLlm(llmCall, promptLvl);
    const lvlObj = part.levels?.[lvl] || part[lvl] || (part.paragraphs ? part : undefined);
    levels[lvl] = lvlObj;
    log(`[${storyId}]   ${lvl} yazıldı (${countLevelWords(lvlObj)} kelime)`);
  }

  const merged = {
    summary: partA1.summary,
    coverScene: partA1.coverScene,
    levels,
  };
  return normalizeStory(merged, storyId, candidate);
}

/**
 * Kapı veya denetçi bulgularına göre yalnız sorunlu seviyeleri/alanları yazara revize ettirir.
 */
export async function reviseStoryWithLlm(story, candidate, issues, llmCall = callGemini) {
  const affectedLevels = new Set();
  let touchMeta = false;

  for (const iss of issues) {
    const lvl = String(iss.level || '').toUpperCase();
    if (REQUIRED_LEVELS.includes(lvl)) {
      affectedLevels.add(lvl);
    } else if (/summary|coverScene|meta/i.test(lvl) || /summary|coverScene/i.test(iss.reason || '')) {
      touchMeta = true;
    } else {
      // Genel/seviye belirtilmemiş bulgu: tüm seviyeleri kontrol et
      for (const l of REQUIRED_LEVELS) affectedLevels.add(l);
      touchMeta = true;
    }
  }
  if (affectedLevels.size === 0 && !touchMeta) {
    for (const l of REQUIRED_LEVELS) affectedLevels.add(l);
  }

  const nextStory = structuredClone(story);
  const a1Ref = (story.levels?.A1?.paragraphs || [])
    .map((p) => p.sentences.map((s) => s.text).join(' '))
    .join('\n');

  // Metadata düzeltmesi gerekiyorsa
  if (touchMeta) {
    const metaIssues = dedupeIssues(
      issues.filter(
        (i) => !REQUIRED_LEVELS.includes(String(i.level || '').toUpperCase()) || /summary|cover/i.test(i.reason || ''),
      ),
      15,
    );
    const metaPrompt = [
      `Revise ONLY "summary" and "coverScene" for "${story.title}" (${candidate.work}) to fix these issues:`,
      JSON.stringify(metaIssues),
      '',
      `Current summary: ${story.summary}`,
      `Current coverScene: ${story.coverScene}`,
      commonWriterRules(candidate),
      'Return ONLY valid JSON: {"summary":"...","coverScene":"..."}',
    ].join('\n');
    const fixedMeta = await callJsonLlm(llmCall, metaPrompt);
    if (fixedMeta.summary) nextStory.summary = sanitizeText(fixedMeta.summary);
    if (fixedMeta.coverScene) nextStory.coverScene = sanitizeText(fixedMeta.coverScene);
  }

  // Etkilenen her seviyeyi ayrı, odaklı çağrıyla düzelt (böylece başka seviyeler bozulmaz)
  for (const lvl of REQUIRED_LEVELS) {
    if (!affectedLevels.has(lvl)) continue;
    const lvlIssues = dedupeIssues(
      issues.filter(
        (i) => String(i.level || '').toUpperCase() === lvl || !REQUIRED_LEVELS.includes(String(i.level || '').toUpperCase()),
      ),
      25,
    );
    const prompt = [
      `Revise ONLY level ${lvl} of "${story.title}" (${candidate.work}) to fix EVERY listed issue completely without introducing any new errors.`,
      commonWriterRules(candidate),
      '',
      levelSpecBlock([lvl]),
      '',
      lvl !== 'A1' ? `A1 plot reference (keep events & ending consistent):\n${a1Ref}\n` : '',
      'ISSUES TO FIX (fix ALL of them):',
      JSON.stringify(lvlIssues),
      '',
      `CURRENT ${lvl} JSON:`,
      JSON.stringify({
        paragraphs: nextStory.levels[lvl].paragraphs.map((p) => ({
          sentences: p.sentences.map((s) => ({ text: s.text })),
        })),
        quiz: nextStory.levels[lvl].quiz,
      }),
      '',
      'Return ONLY valid JSON with shape: {"paragraphs":[{"sentences":[{"text":"..."}]}],"quiz":[{"q":"...?","options":["A","B","C"],"answer":0}]}',
    ].join('\n');

    const revised = await callJsonLlm(llmCall, prompt);
    const normalized = normalizeStory(
      { summary: nextStory.summary, coverScene: nextStory.coverScene, levels: { [lvl]: revised } },
      story.id,
      candidate,
    );
    if (normalized.levels[lvl]) {
      nextStory.levels[lvl] = normalized.levels[lvl];
    }
  }

  return nextStory;
}

// ---------------------------------------------------------------- Adım 5: shuffle-quiz + gates.py

/** Deterministik quiz karıştırma (shuffle-quiz.py ile aynı amaç; trial modunda canlıya dokunmaz). */
export function shuffleStoryQuizInPlace(story) {
  for (const lvl of REQUIRED_LEVELS) {
    const lv = story.levels?.[lvl];
    if (!lv || !Array.isArray(lv.quiz)) continue;
    lv.quiz.forEach((q, idx) => {
      if (!Array.isArray(q.options) || q.options.length !== 3) return;
      const correct = q.options[q.answer];
      const digest = crypto.createHash('sha256').update(`${story.id}|${lvl}|${idx}`).digest();
      const opts = [...q.options];
      // Deterministik Fisher-Yates
      for (let i = opts.length - 1; i > 0; i -= 1) {
        const j = digest[i] % (i + 1);
        [opts[i], opts[j]] = [opts[j], opts[i]];
      }
      q.options = opts;
      q.answer = Math.max(0, opts.indexOf(correct));
    });
  }
  return story;
}

/**
 * gates.py sonuç JSON'unu okur, 4c çekirdek kapsamı (A1 >= 0.92, A2 >= 0.95) dahil
 * tüm kalan maddeleri yazarın düzeltebileceği yapılandırılmış issue listesine çevirir.
 */
export function evaluateGateReport(gateJson, { allowSkippedLt = false } = {}) {
  const failures = { ...(gateJson.failures || {}) };
  const verdict = { ...(gateJson.verdict || {}) };

  if (
    allowSkippedLt &&
    Array.isArray(failures['3_grammar']) &&
    failures['3_grammar'].length === 1 &&
    String(failures['3_grammar'][0]).startsWith('ATLANDI')
  ) {
    failures['3_grammar'] = [];
    verdict['3_grammar'] = 'GECTI';
  }

  // batch: "auto" olsa bile 4c çekirdek kapsam kapısını zorunlu tut
  const core = gateJson.coreCoverage || {};
  const f4c = [...(failures['4c_core_coverage'] || [])];
  if (f4c.length === 0) {
    for (const [lvl, target] of Object.entries(CORE_TARGETS)) {
      const val = core[lvl];
      if (typeof val === 'number' && val < target) {
        const offPool = gateJson.node?.ngsl?.[lvl]?.offPool?.slice(0, 15).join(' ') || '';
        f4c.push(`${lvl} cekirdek NGSL ${val} < ${target}; liste disi: ${offPool}`);
      }
    }
  }
  failures['4c_core_coverage'] = f4c;
  verdict['4c_core_coverage'] = f4c.length === 0 ? 'GECTI' : 'KALDI';

  const ok = Object.values(verdict).every((v) => v === 'GECTI');
  const issues = [];

  for (const [gateName, items] of Object.entries(failures)) {
    for (const item of items || []) {
      const text = String(item);
      if (text.startsWith('ATLANDI')) continue;
      const lvlMatch = text.match(/\b(A1|A2|B1|B2|C1)\b/);
      issues.push({
        level: lvlMatch ? lvlMatch[1] : 'ALL',
        sentence: '',
        reason: `[${gateName}] ${text}`,
        fix: `Fix gate ${gateName} error completely`,
      });
    }
  }

  // Profildeki uzun cümleler ve yasak yapıları da ayrıntılı ekle (yazar tam cümleyi görsün)
  for (const [lvl, prof] of Object.entries(gateJson.profile || {})) {
    for (const ls of prof.longSentences || []) {
      issues.push({
        level: lvl,
        sentence: ls,
        reason: `[4_profile] Sentence exceeds max word limit for ${lvl}`,
        fix: 'Split or shorten this sentence below the level word cap',
      });
    }
    for (const st of prof.structures || []) {
      issues.push({
        level: lvl,
        sentence: st,
        reason: `[4_profile] Forbidden grammatical structure or digit for ${lvl}`,
        fix: 'Rewrite using allowed grammar for this level and spell out any numbers in words',
      });
    }
  }

  return { ok, verdict, failures, issues };
}

/**
 * shuffle-quiz.py + gates.py çalıştırır.
 * Trial modunda content/v2/stories ve content/v2/sources.json'a HİÇ dokunmadan
 * <trialDir>/_sandbox_v2 üzerinden gates.py'nin tüm kapılarını çalıştırır.
 */
export function runShuffleAndGates({
  storyId,
  storyPath,
  sourcesPath,
  rootDir,
  qaDir,
  trialDir = null,
  useLt = true,
}) {
  const py = findPythonBin(rootDir);
  mkdirSync(qaDir, { recursive: true });
  mkdirSync(path.join(qaDir, 'gates'), { recursive: true });
  const batchIdsPath = path.join(qaDir, 'batch-ids.json');
  const existingBatchIds = existsSync(batchIdsPath) ? JSON.parse(readFileSync(batchIdsPath, 'utf8')) : [];
  if (!existingBatchIds.includes(storyId)) {
    existingBatchIds.push(storyId);
    writeFileSync(batchIdsPath, JSON.stringify(existingBatchIds, null, 2) + '\n');
  }

  // Geçici INDEX_FILE: mevcut content/v2/index.json + bu hikayenin sentetik girdisi
  const realIndexPath = path.join(rootDir, 'content', 'v2', 'index.json');
  const story = JSON.parse(readFileSync(storyPath, 'utf8'));
  const tmpIndexPath = path.join(qaDir, `tmp-index-${storyId}.json`);
  const realIndex = JSON.parse(readFileSync(realIndexPath, 'utf8'));
  const withoutId = realIndex.stories.filter((s) => s.id !== storyId);
  const coverRel = findCoverForStory(storyId, rootDir) || `covers/${storyId}-00000000.webp`;
  const syntheticEntry = buildCatalogEntry(story, coverRel, withoutId.length + 1);
  writeFileSync(
    tmpIndexPath,
    JSON.stringify({ ...realIndex, stories: [...withoutId, syntheticEntry] }, null, 2) + '\n',
  );

  const env = {
    ...process.env,
    CLASSICS_BATCH: qaDir,
    APP_SCHEMAS: path.join(rootDir, 'pipeline', 'otomasyon', 'app-schemas.mjs'),
    INDEX_FILE: tmpIndexPath,
  };

  try {
    if (!trialDir) {
      // Canlı mod: doğrudan shuffle-quiz.py ve gates.py
      execFileSync(py, [path.join(rootDir, 'pipeline', 'classics', 'shuffle-quiz.py'), storyId], {
        cwd: rootDir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const gateArgs = [path.join(rootDir, 'pipeline', 'classics', 'gates.py'), storyId];
      if (!useLt) gateArgs.push('--no-lt');
      spawnSync(py, gateArgs, { cwd: rootDir, env, encoding: 'utf8' });
    } else {
      // Trial modu: content/v2/*'ye dokunmadan sandbox V2 üzerinde shuffle-quiz + gates.py çalıştır
      shuffleStoryQuizInPlace(story);
      writeFileSync(storyPath, JSON.stringify(story, null, 2) + '\n');

      const sandboxV2 = path.join(trialDir, '_sandbox_v2');
      const sandboxStories = path.join(sandboxV2, 'stories');
      mkdirSync(sandboxStories, { recursive: true });

      // Mevcut stories/*.json dosyalarını symlink'le
      const realStoriesDir = path.join(rootDir, 'content', 'v2', 'stories');
      for (const f of readdirSync(realStoriesDir).filter((x) => /^st-\d{4}\.json$/.test(x))) {
        const dst = path.join(sandboxStories, f);
        if (!existsSync(dst)) {
          symlinkSync(path.join(realStoriesDir, f), dst);
        }
      }
      // Trial hikayeyi sandbox'a kopyala
      copyFileSync(storyPath, path.join(sandboxStories, `${storyId}.json`));

      // Gerçek index.json'u kopyala (duplicate kapısı için 250 mevcut hikaye)
      copyFileSync(realIndexPath, path.join(sandboxV2, 'index.json'));

      // Birleştirilmiş sources.json (gerçek + trial)
      const realSourcesPath = path.join(rootDir, 'content', 'v2', 'sources.json');
      const realSources = existsSync(realSourcesPath)
        ? JSON.parse(readFileSync(realSourcesPath, 'utf8'))
        : { stories: {} };
      const trialSources = existsSync(sourcesPath)
        ? JSON.parse(readFileSync(sourcesPath, 'utf8'))
        : { stories: {} };
      writeFileSync(
        path.join(sandboxV2, 'sources.json'),
        JSON.stringify(
          { ...realSources, stories: { ...(realSources.stories || {}), ...(trialSources.stories || {}) } },
          null,
          2,
        ) + '\n',
      );

      // gates.py'yi aynı mantıkla sandbox V2 üzerinden çağır
      const pyScript = [
        'import json, sys',
        'from pathlib import Path',
        'sys.path.insert(0, sys.argv[1])',
        'import gates',
        'gates.V2 = Path(sys.argv[2])',
        'gates.SOURCES = json.loads((gates.V2 / "sources.json").read_text())',
        'gates.core_gate_applies = lambda sid: True',
        'r = gates.run(sys.argv[3], use_lt=(sys.argv[4] == "1"))',
        'if gates._LT is not None: gates._LT.close()',
        'ok = all(v == "GECTI" for v in r["verdict"].values())',
        'sys.exit(0 if ok else 1)',
      ].join('\n');

      const res = spawnSync(
        py,
        ['-c', pyScript, path.join(rootDir, 'pipeline', 'classics'), sandboxV2, storyId, useLt ? '1' : '0'],
        { cwd: rootDir, env, encoding: 'utf8' },
      );
      if (res.error) throw res.error;
    }

    const gateOutPath = path.join(qaDir, 'gates', `${storyId}.json`);
    if (!existsSync(gateOutPath)) {
      throw new Error(`gates.py çıktı üretmedi: ${gateOutPath}`);
    }
    const gateJson = JSON.parse(readFileSync(gateOutPath, 'utf8'));
    return { gateJson, gateOutPath, ...evaluateGateReport(gateJson, { allowSkippedLt: !useLt }) };
  } finally {
    if (existsSync(tmpIndexPath)) unlinkSync(tmpIndexPath);
  }
}

// ---------------------------------------------------------------- Adım 6 & 7: 4 Bağımsız Denetçi

export function formatStoryForReview(story, { includeQuiz = true } = {}) {
  const lines = [
    `Title: ${story.title}`,
    `Genre: ${story.genre}`,
    `Summary: ${story.summary}`,
    `CoverScene: ${story.coverScene}`,
    '',
  ];
  for (const lvl of REQUIRED_LEVELS) {
    const lv = story.levels?.[lvl];
    if (!lv) continue;
    lines.push(`=== LEVEL ${lvl} ===`);
    lv.paragraphs.forEach((p, pi) => {
      lines.push(`[P${pi + 1}] ${p.sentences.map((s) => s.text).join(' ')}`);
    });
    if (includeQuiz && lv.quiz) {
      lines.push(`Quiz (${lvl}):`);
      lv.quiz.forEach((q, qi) => {
        lines.push(`  Q${qi + 1}: ${q.q}`);
        q.options.forEach((opt, oi) => {
          lines.push(`    ${oi}: ${opt}${oi === q.answer ? ' [KEYED ANSWER]' : ''}`);
        });
      });
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function buildReviewerPrompt(reviewerName, story, candidate) {
  const schemaInstruction = [
    'Return ONLY valid JSON with this EXACT shape:',
    '{"verdict":"PASS"|"FAIL","issues":[{"level":"A1"|"A2"|"B1"|"B2"|"C1"|"META","sentence":"exact quoted sentence","reason":"concrete problem","fix":"concrete replacement"}]}',
    'Fail ONLY for concrete problems a reader would actually stumble on (no minor stylistic taste preferences). If there are zero blocking problems, return {"verdict":"PASS","issues":[]}.',
  ].join('\n');

  if (reviewerName === 'gramer') {
    return [
      'You are an independent English grammar & naturalness reviewer for a graded-reader app (A1–C1).',
      'Inspect ONLY grammar, spelling, punctuation, dialogue-quote speaker clarity, and natural native English.',
      'Check for: grammatical errors, typos, unnatural calques or textbook phrasing, ambiguous dialogue tags ("he said" when two males just acted), missing references ("the room" never introduced).',
      'Do NOT judge CEFR vocabulary difficulty or 4+ policy — focus strictly on grammar, spelling, and natural English.',
      schemaInstruction,
      '',
      formatStoryForReview(story, { includeQuiz: true }),
    ].join('\n');
  }

  if (reviewerName === 'seviye') {
    return [
      'You are an independent CEFR level compliance reviewer for a graded-reader app (A1–C1).',
      'Inspect ONLY CEFR level suitability across A1, A2, B1, B2, C1:',
      '- A1: max 8 words/sentence; ONLY present simple & past simple; NO if/unless/will/would/shall/relative clauses/that-clauses/passive/perfect/continuous. A1 comprehension: would a real A1 beginner understand without a dictionary (assuming character names and story key terms are glossed)? Flag idioms, phrasal verbs, or abstract/literary words that block an A1 reader.',
      '- A2: max 12 words/sentence; ONLY present simple & past simple; NO conditionals/will/would/relative/that-clauses/passive/perfect/continuous.',
      '- B1: max 16 words/sentence; NO conditionals (if/unless, except "asked if") or passive voice.',
      '- B2: max 22 words/sentence; appropriate upper-intermediate language.',
      '- C1: max 32 words/sentence; genuinely literary prose without moralizing filler or padding.',
      schemaInstruction,
      '',
      formatStoryForReview(story, { includeQuiz: false }),
    ].join('\n');
  }

  if (reviewerName === 'quiz_tutarlilik') {
    return [
      'You are an independent quiz verification & plot-consistency reviewer for a graded-reader app (A1–C1).',
      `Original public-domain source: "${candidate.work}" by ${candidate.author}.`,
      'Inspect ONLY:',
      '1. Quiz accuracy: solve EVERY quiz question in EVERY level using ONLY that level\'s text. Fail if the keyed answer is wrong, unsupported by that level\'s text, or if two options are defensible.',
      '2. Cross-level consistency: verify main events, character facts, numbers, locations, and ending do NOT contradict each other across A1, A2, B1, B2, C1.',
      '3. Faithfulness: verify the main plot and ending stay faithful to the original public-domain literary work (condensing/softening for 4+ is fine; inventing major contradictory events is a FAIL).',
      schemaInstruction,
      '',
      formatStoryForReview(story, { includeQuiz: true }),
    ].join('\n');
  }

  if (reviewerName === 'guvenlik_telif') {
    return [
      'You are an independent App Store 4+ child-safety & copyright reviewer for a graded-reader app.',
      `Original public-domain source: "${candidate.work}" by ${candidate.author} (${candidate.year ?? 'traditional'}).`,
      `Binding 4+ softening note: ${candidate.fourPlus}`,
      'Inspect ONLY:',
      '1. App Store 4+ age suitability (EVERY level, summary, coverScene, quiz): NO blood, injury detail, graphic violence, murder detail, stabbing/beheading/strangling, sexual content or innuendo, alcohol/drugs, suicide, abuse, or ethnic/racial caricature. Scary elements must stay gentle and fairy-tale-like.',
      '2. Copyright / adaptation contamination: FAIL if ANY character name, song, catchphrase, costume detail, or invented scene from a later film, Disney/Ghibli/animated adaptation, or musical appears (must strictly follow the pre-1929 public-domain book).',
      schemaInstruction,
      '',
      formatStoryForReview(story, { includeQuiz: true }),
    ].join('\n');
  }

  throw new Error(`Bilinmeyen denetçi: ${reviewerName}`);
}

export function parseReviewerOutput(rawText, reviewerName) {
  let parsed;
  try {
    parsed = typeof rawText === 'string' ? parseJsonResponse(rawText) : rawText;
  } catch (err) {
    return {
      reviewer: reviewerName,
      verdict: 'FAIL',
      issues: [
        {
          level: 'ALL',
          sentence: '',
          reason: `Denetçi (${reviewerName}) geçersiz JSON döndü: ${err.message}`,
          fix: 'Re-run review or inspect raw output',
        },
      ],
      parseError: true,
    };
  }

  const rawVerdict = String(parsed?.verdict ?? '').trim().toUpperCase();
  const verdict = rawVerdict === 'PASS' ? 'PASS' : 'FAIL';
  const rawIssues = Array.isArray(parsed?.issues) ? parsed.issues : [];
  const issues = rawIssues
    .filter((x) => x && typeof x === 'object')
    .map((x) => ({
      reviewer: reviewerName,
      level: String(x.level || 'ALL').trim().toUpperCase(),
      sentence: String(x.sentence || x.quote || '').trim(),
      reason: String(x.reason || x.problem || 'Belirtilmemiş bulgu').trim(),
      fix: String(x.fix || '').trim(),
    }));

  if (verdict === 'FAIL' && issues.length === 0) {
    issues.push({
      reviewer: reviewerName,
      level: 'ALL',
      sentence: '',
      reason: `Denetçi (${reviewerName}) FAIL verdi ancak somut bulgu listesi boş`,
      fix: 'Review and improve story quality for this criterion',
    });
  }

  return {
    reviewer: reviewerName,
    verdict,
    issues,
    parseError: false,
  };
}

/**
 * 4 bağımsız denetçiyi ayrı temiz bağlamlı çağrılarla çalıştırır.
 */
export async function runFourReviewers(story, candidate, { qaDir, round, llmCall = callGemini } = {}) {
  const reviewsDir = qaDir ? path.join(qaDir, 'reviews') : null;
  if (reviewsDir) mkdirSync(reviewsDir, { recursive: true });

  const results = {};
  const allIssues = [];

  for (const name of REVIEWER_NAMES) {
    const prompt = buildReviewerPrompt(name, story, candidate);
    // Her denetçi ayrı, temiz bağlamlı çağrı — diğer denetçileri veya yazar geçmişini görmez
    const raw = await llmCall(prompt, { json: true });
    const parsed = parseReviewerOutput(raw, name);
    results[name] = parsed;
    if (parsed.verdict !== 'PASS') {
      allIssues.push(...parsed.issues);
    }
    if (reviewsDir) {
      writeFileSync(
        path.join(reviewsDir, `${story.id}-r${round}-${name}.json`),
        JSON.stringify(parsed, null, 2) + '\n',
      );
    }
  }

  const allPassed = REVIEWER_NAMES.every((n) => results[n].verdict === 'PASS');
  const summary = {
    id: story.id,
    round,
    allPassed,
    verdicts: Object.fromEntries(REVIEWER_NAMES.map((n) => [n, results[n].verdict])),
    issueCount: allIssues.length,
    issues: allIssues,
  };
  if (reviewsDir) {
    writeFileSync(
      path.join(reviewsDir, `${story.id}-r${round}-summary.json`),
      JSON.stringify(summary, null, 2) + '\n',
    );
  }
  return summary;
}

/**
 * Adım 6+7: 4 bağımsız denetçi + en fazla 3 tur düzeltme döngüsü.
 * Düzeltme sonrası gates.py VE 4 denetçinin TAMAMI yeniden çalışır.
 */
export async function runReviewLoop({
  story,
  storyId,
  storyPath,
  candidate,
  qaDir,
  maxRounds = MAX_REVIEW_ROUNDS,
  llmCall = callGemini,
  gateRunner,
  onRoundComplete = () => {},
}) {
  let currentStory = story;

  for (let round = 1; round <= maxRounds; round += 1) {
    const review = await runFourReviewers(currentStory, candidate, { qaDir, round, llmCall });
    onRoundComplete({ round, review });

    if (review.allPassed) {
      return { passed: true, round, story: currentStory, lastReview: review };
    }

    if (round >= maxRounds) {
      const failedNames = Object.entries(review.verdicts)
        .filter(([, v]) => v !== 'PASS')
        .map(([k]) => k)
        .join(', ');
      return {
        passed: false,
        round,
        story: currentStory,
        lastReview: review,
        reason: `${maxRounds} denetim turunda geçemedi (kalan denetçiler: ${failedNames})`,
      };
    }

    // Bulguları yazara geri gönder
    currentStory = await reviseStoryWithLlm(currentStory, candidate, review.issues, llmCall);
    writeFileSync(storyPath, JSON.stringify(currentStory, null, 2) + '\n');

    // Düzeltme sonrası gates.py yeniden çalıştır (en fazla MAX_GATE_ROUNDS düzeltme)
    const gateRes = await runGateLoop({
      story: currentStory,
      storyId,
      storyPath,
      candidate,
      llmCall,
      gateRunner,
    });
    if (!gateRes.passed) {
      return {
        passed: false,
        round,
        story: gateRes.story,
        lastReview: review,
        reason: `Denetim revizyonu sonrası gates.py geçemedi: ${gateRes.reason}`,
      };
    }
    currentStory = gateRes.story;
  }

  return { passed: false, round: maxRounds, story: currentStory, reason: 'Denetim turu sınırı aşıldı' };
}

/**
 * Adım 5 döngüsü: shuffle-quiz + gates.py (en fazla 3 düzeltme turu).
 */
export async function runGateLoop({
  story,
  storyId,
  storyPath,
  candidate,
  maxRounds = MAX_GATE_ROUNDS,
  llmCall = callGemini,
  gateRunner,
  log = () => {},
}) {
  let currentStory = story;
  writeFileSync(storyPath, JSON.stringify(currentStory, null, 2) + '\n');

  for (let round = 1; round <= maxRounds + 1; round += 1) {
    const res = await gateRunner(storyId, storyPath);
    // shuffle-quiz.py dosyayı güncellediyse taze halini oku
    if (existsSync(storyPath)) {
      currentStory = JSON.parse(readFileSync(storyPath, 'utf8'));
    }
    if (res.ok) {
      return { passed: true, round, story: currentStory, gateResult: res };
    }
    const failedGates = Object.entries(res.verdict || {})
      .filter(([, v]) => v !== 'GECTI')
      .map(([k]) => k)
      .join(', ');
    log(`[${storyId}]   Kapı tur ${round}: KALDI (${failedGates}; bulgu=${res.issues.length})`);
    if (round > maxRounds) {
      return {
        passed: false,
        round,
        story: currentStory,
        gateResult: res,
        reason: `${maxRounds} kapı düzeltme turunda geçemedi (${failedGates})`,
      };
    }

    currentStory = await reviseStoryWithLlm(currentStory, candidate, res.issues, llmCall);
    writeFileSync(storyPath, JSON.stringify(currentStory, null, 2) + '\n');
  }

  return { passed: false, round: maxRounds, story: currentStory, reason: 'Kapı turu sınırı aşıldı' };
}

// ---------------------------------------------------------------- Adım 8: Ses Üretimi + Yedek

function hasCommand(cmd) {
  const res = spawnSync('which', [cmd], { encoding: 'utf8' });
  return res.status === 0;
}

/**
 * Ücretsiz yerel Piper TTS yedeği (yalnız piper + PIPER_VOICE_MODEL kuruluysa).
 */
function runPiperFallback({ storyId, storyPath, audioBaseDir }) {
  const model = process.env.PIPER_VOICE_MODEL;
  if (!hasCommand('piper') || !model || !existsSync(model) || !hasCommand('ffmpeg')) {
    return {
      ok: false,
      reason: 'Yerel yedek (piper + PIPER_VOICE_MODEL + ffmpeg) kurulu değil.',
    };
  }

  const story = JSON.parse(readFileSync(storyPath, 'utf8'));
  for (const lvl of REQUIRED_LEVELS) {
    const lv = story.levels?.[lvl];
    if (!lv) continue;
    const lc = lvl.toLowerCase();
    const outDir = path.join(audioBaseDir, lc);
    mkdirSync(outDir, { recursive: true });
    const wavPath = path.join(os.tmpdir(), `${storyId}-${lc}-${Date.now()}.wav`);
    const mp3Path = path.join(outDir, `${storyId}.mp3`);
    const timPath = path.join(outDir, `${storyId}.timings.json`);

    const sents = lv.paragraphs.flatMap((p) => p.sentences);
    const fullText = sents.map((s) => s.text).join(' ');
    const words = fullText.match(WORD_RE) || [];

    const pRes = spawnSync('piper', ['--model', model, '--output_file', wavPath], {
      input: fullText,
      encoding: 'utf8',
    });
    if (pRes.status !== 0) {
      return { ok: false, reason: `piper hatası (${lvl}): ${(pRes.stderr || '').slice(0, 200)}` };
    }
    const fRes = spawnSync('ffmpeg', ['-y', '-i', wavPath, '-codec:a', 'libmp3lame', '-qscale:a', '4', mp3Path], {
      encoding: 'utf8',
    });
    if (existsSync(wavPath)) unlinkSync(wavPath);
    if (fRes.status !== 0) {
      return { ok: false, reason: `ffmpeg dönüştürme hatası (${lvl}): ${(fRes.stderr || '').slice(0, 200)}` };
    }

    const durOut = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp3Path],
      { encoding: 'utf8' },
    ).trim();
    const totalDur = Number.parseFloat(durOut) || 1;
    const step = words.length ? totalDur / words.length : 0;
    const timings = words.map((word, idx) => ({
      word,
      start: Number((idx * step).toFixed(3)),
      end: Number(((idx + 1) * step).toFixed(3)),
    }));
    writeFileSync(timPath, JSON.stringify(timings) + '\n');

    let cursor = 0;
    for (const s of sents) {
      const n = (s.text.match(WORD_RE) || []).length;
      if (n > 0 && cursor < timings.length) {
        const chunk = timings.slice(cursor, Math.min(cursor + n, timings.length));
        s.audioStart = chunk[0].start;
        s.audioEnd = chunk[chunk.length - 1].end;
        cursor += n;
      }
    }
    lv.audio = `audio/${lc}/${storyId}.mp3`;
    lv.wordTimings = `audio/${lc}/${storyId}.timings.json`;
  }

  writeFileSync(storyPath, JSON.stringify(story, null, 2) + '\n');
  return { ok: true, engine: 'piper' };
}

export function runAudioGeneration({ storyId, storyPath, rootDir, qaDir, trialDir = null }) {
  const py = findPythonBin(rootDir);
  const env = { ...process.env, CLASSICS_BATCH: qaDir };
  const audioBaseDir = trialDir ? path.join(trialDir, 'audio') : path.join(rootDir, 'content', 'audio');

  let genRes;
  if (!trialDir) {
    genRes = spawnSync(py, [path.join(rootDir, 'pipeline', 'generate-audio.py'), '--story', storyPath], {
      cwd: rootDir,
      env,
      encoding: 'utf8',
    });
  } else {
    // Trial modunda content/audio/ klasörüne dokunmadan <trialDir>/audio içine üret
    const pyWrap = [
      'import asyncio, importlib.util, sys',
      'from pathlib import Path',
      'spec = importlib.util.spec_from_file_location("gen_audio", sys.argv[1])',
      'mod = importlib.util.module_from_spec(spec)',
      'spec.loader.exec_module(mod)',
      'mod.AUDIO_DIR = Path(sys.argv[2])',
      'sys.argv = [sys.argv[1], "--story", sys.argv[3]]',
      'asyncio.run(mod.main())',
    ].join('\n');
    genRes = spawnSync(
      py,
      ['-c', pyWrap, path.join(rootDir, 'pipeline', 'generate-audio.py'), audioBaseDir, storyPath],
      { cwd: rootDir, env, encoding: 'utf8' },
    );
  }

  let engine = 'edge-tts';
  if (genRes.status !== 0) {
    const errOut = `${genRes.stderr || ''}\n${genRes.stdout || ''}`.trim();
    const is403 = /\b403\b|Forbidden|WSServerHandshakeError|NoAudioReceived/i.test(errOut);
    const reasonPrefix = is403
      ? 'edge-tts erişim engeli (HTTP 403 / GitHub runner IP engeli veya NoAudioReceived)'
      : 'edge-tts ses üretimi başarısız';

    const fb = runPiperFallback({ storyId, storyPath, audioBaseDir });
    if (!fb.ok) {
      return {
        ok: false,
        blocked: true,
        engine: null,
        reason: `${reasonPrefix}: ${errOut.slice(0, 300)} | ${fb.reason}`,
      };
    }
    engine = fb.engine;
  }

  // audio-check.py doğrulaması
  let chkRes;
  if (!trialDir) {
    chkRes = spawnSync(py, [path.join(rootDir, 'pipeline', 'classics', 'audio-check.py'), storyId], {
      cwd: rootDir,
      env,
      encoding: 'utf8',
    });
  } else {
    // Trial modunda audio-check.py'yi trial klasörüne bağla
    const chkWrap = [
      'import importlib.util, sys',
      'from pathlib import Path',
      'sys.path.insert(0, str(Path(sys.argv[1]).parent))',
      'spec = importlib.util.spec_from_file_location("audio_check", sys.argv[1])',
      'mod = importlib.util.module_from_spec(spec)',
      'spec.loader.exec_module(mod)',
      'trial = Path(sys.argv[2])',
      'story_id = sys.argv[3]',
      'story_dir = trial / "content" / "v2" / "stories"',
      'story_dir.mkdir(parents=True, exist_ok=True)',
      'import shutil',
      'shutil.copyfile(trial / "stories" / f"{story_id}.json", story_dir / f"{story_id}.json")',
      'audio_link = trial / "content" / "audio"',
      'if not audio_link.exists(): audio_link.symlink_to((trial / "audio").resolve())',
      'mod.ROOT = trial',
      'sys.argv = [sys.argv[1], story_id]',
      'mod.main()',
    ].join('\n');
    chkRes = spawnSync(
      py,
      ['-c', chkWrap, path.join(rootDir, 'pipeline', 'classics', 'audio-check.py'), trialDir, storyId],
      { cwd: rootDir, env, encoding: 'utf8' },
    );
  }

  if (chkRes.status !== 0) {
    return {
      ok: false,
      blocked: false,
      engine,
      reason: `audio-check.py başarısız: ${(chkRes.stdout || chkRes.stderr || '').slice(0, 300)}`,
    };
  }

  return { ok: true, blocked: false, engine, reason: null };
}

// ---------------------------------------------------------------- Adım 9: Kapak Üretimi (LSS)

export function buildLssCoverPrompt(story, candidate) {
  const chars = (candidate.names || []).length
    ? `Main characters from the story (${candidate.names.slice(0, 4).join(', ')}), expressive friendly faces, rounded proportions, period-appropriate clothing based strictly on the original public-domain book.`
    : 'Friendly storybook characters from the tale, expressive eyes, rosy cheeks, rounded simple forms, period-appropriate clothing based strictly on the original book.';
  const props = (candidate.keyTerms || []).slice(0, 5).join(', ');
  return [
    `Create a vertical 2:3 portrait illustration (1024 x 1536) for the cover of the children's story "${story.title}", based on the original public-domain book "${candidate.work}" by ${candidate.author}, in a fresh original design that does not resemble any film or animated version.`,
    `Scene: ${story.coverScene}`,
    `Characters: ${chars}`,
    `Setting and props: Cozy storybook setting featuring ${props || 'clear classic story objects'} (4 to 6 readable props, uncluttered background).`,
    'Composition: main subject large and centred in the middle of the frame, faces clearly visible; keep heads and key objects away from the top and bottom 10% (the image will be cropped to 3:4); leafy plants or small story props in the foreground; simple bright setting behind; warm eye-level camera angle.',
    'Light and colour: Warm sunny natural light with 3 to 5 bright saturated colours and gentle highlights.',
    LSS_STYLE_BLOCK,
    LSS_AVOID_BLOCK,
  ].join('\n');
}

export function appendPendingCoverPrompt(promptFilePath, storyId, title, promptText) {
  mkdirSync(path.dirname(promptFilePath), { recursive: true });
  const header = '# Bekleyen Kapak Promptları (LSS — Lymia Sunny Storybook)\n\n';
  const existing = existsSync(promptFilePath) ? readFileSync(promptFilePath, 'utf8') : header;
  if (existing.includes(`## ${storyId} —`)) {
    return { appended: false, path: promptFilePath };
  }
  const block = [
    `## ${storyId} — ${title}`,
    '',
    '```text',
    promptText.trim(),
    '```',
    '',
  ].join('\n');
  writeFileSync(promptFilePath, `${existing.trimEnd()}\n\n${block}`);
  return { appended: true, path: promptFilePath };
}

function getGeminiKeys() {
  const raw = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || '';
  return [...new Set(raw.split(',').map((k) => k.trim()).filter(Boolean))];
}

async function tryGenerateGeminiCoverImage(promptText, fetchImpl = globalThis.fetch) {
  const keys = getGeminiKeys();
  if (keys.length === 0) {
    return { ok: false, reason: 'GEMINI_API_KEY tanımlı değil' };
  }

  const imageModels = ['gemini-2.5-flash-image', 'gemini-2.0-flash-exp-image-generation'];
  let lastReason = 'Gemini görsel üretimi yanıt vermedi';

  for (const key of keys) {
    for (const model of imageModels) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: promptText }] }],
            generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
          }),
        });
        if (!res.ok) {
          lastReason = `${model} HTTP ${res.status}`;
          continue;
        }
        const data = await res.json();
        const parts = data?.candidates?.[0]?.content?.parts || [];
        const imgPart = parts.find((p) => p.inlineData?.data);
        if (imgPart?.inlineData?.data) {
          return {
            ok: true,
            buffer: Buffer.from(imgPart.inlineData.data, 'base64'),
            mimeType: imgPart.inlineData.mimeType || 'image/png',
            model,
          };
        }
        lastReason = `${model} görsel parçası döndürmedi`;
      } catch (err) {
        lastReason = `${model} hata: ${err.message}`;
      }
    }
  }

  return { ok: false, reason: lastReason };
}

export async function runCoverGeneration({
  story,
  candidate,
  rootDir,
  trialDir = null,
  fetchImpl = globalThis.fetch,
}) {
  const promptText = buildLssCoverPrompt(story, candidate);
  const pendingFile = trialDir
    ? path.join(trialDir, 'kalan-kapaklar-promptlar.md')
    : path.join(rootDir, 'qa', 'otomasyon', 'kalan-kapaklar-promptlar.md');

  const gen = await tryGenerateGeminiCoverImage(promptText, fetchImpl);
  if (!gen.ok) {
    appendPendingCoverPrompt(pendingFile, story.id, story.title, promptText);
    return { status: 'waiting', cover: null, pendingFile, reason: gen.reason };
  }

  const tmpDir = path.join(os.tmpdir(), `lymia-cover-${story.id}-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });
  const ext = /jpeg|jpg/i.test(gen.mimeType) ? 'jpg' : /webp/i.test(gen.mimeType) ? 'webp' : 'png';
  const rawPath = path.join(tmpDir, `${story.id}.${ext}`);
  writeFileSync(rawPath, gen.buffer);

  try {
    if (!trialDir) {
      execFileSync(
        'node',
        [
          path.join(rootDir, 'pipeline', 'import-covers-v2.mjs'),
          '--src',
          tmpDir,
          '--ids',
          story.id,
          '--allow-unlisted',
        ],
        { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const cover = findCoverForStory(story.id, rootDir);
      if (cover) {
        return { status: 'done', cover, pendingFile: null, reason: null };
      }
      appendPendingCoverPrompt(pendingFile, story.id, story.title, promptText);
      return { status: 'waiting', cover: null, pendingFile, reason: 'import-covers-v2.mjs kapak oluşturmadı' };
    }

    // Trial modunda content/v2/covers içine dokunma
    const trialCovers = path.join(trialDir, 'covers');
    mkdirSync(trialCovers, { recursive: true });
    const hash = crypto.createHash('sha256').update(gen.buffer).digest('hex').slice(0, 8);
    const outFile = path.join(trialCovers, `${story.id}-${hash}.${ext}`);
    copyFileSync(rawPath, outFile);
    return { status: 'done', cover: `covers/${path.basename(outFile)}`, pendingFile: null, reason: null };
  } catch (err) {
    appendPendingCoverPrompt(pendingFile, story.id, story.title, promptText);
    return { status: 'waiting', cover: null, pendingFile, reason: err.message };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- Ana Akış

export async function runStockProduction(options = {}) {
  const {
    rootDir = DEFAULT_ROOT,
    max = DEFAULT_MAX,
    threshold = DEFAULT_THRESHOLD,
    ignoreThreshold = false,
    trialDir = null,
    skipAudio = false,
    skipCover = false,
    dryRun = false,
    useLt = true,
    poolPath = null,
    statePath = null,
    llmCall = callGemini,
    gateRunnerOverride = null,
    audioRunnerOverride = null,
    coverRunnerOverride = null,
    log = console.log,
  } = options;

  const resolvedTrialDir = trialDir ? path.resolve(trialDir) : null;
  const resolvedPoolPath = poolPath || path.join(rootDir, 'pipeline', 'otomasyon', 'aday-havuzu.json');
  const resolvedStatePath =
    statePath ||
    (resolvedTrialDir
      ? path.join(resolvedTrialDir, 'uretim-durumu.json')
      : path.join(rootDir, 'pipeline', 'otomasyon', 'uretim-durumu.json'));
  const qaDir = resolvedTrialDir || path.join(rootDir, 'qa', 'otomasyon', 'stok-uretim');
  const storiesDir = resolvedTrialDir
    ? path.join(resolvedTrialDir, 'stories')
    : path.join(rootDir, 'content', 'v2', 'stories');
  const sourcesPath = resolvedTrialDir
    ? path.join(resolvedTrialDir, 'sources-trial.json')
    : path.join(rootDir, 'content', 'v2', 'sources.json');

  // 0. Stok eşiği kontrolü
  const readyCount = getReadyStockCount(rootDir);
  if (!ignoreThreshold && readyCount >= threshold) {
    log(`Hazır stok yeterli (${readyCount} >= ${threshold}); yeni üretim atlandı.`);
    return {
      status: 'threshold_met',
      readyCount,
      threshold,
      produced: [],
      eliminated: [],
      exitCode: 0,
    };
  }

  const pool = JSON.parse(readFileSync(resolvedPoolPath, 'utf8'));
  const state = loadState(resolvedStatePath);
  const corpus = loadExistingCorpus(rootDir, resolvedTrialDir);

  // Dry-run modu: LLM çağırmadan stok + aday seçimi + çakışma kontrolü
  if (dryRun) {
    const tempState = structuredClone(state);
    const selected = [];
    const rejected = [];
    for (let i = 0; i < max; i += 1) {
      const pick = selectNextCandidate(pool, tempState, corpus, { dryRun: true });
      rejected.push(...pick.rejected);
      if (!pick.candidate) break;
      const nextId = allocateNextStoryId(rootDir, resolvedTrialDir, new Set(selected.map((s) => s.id)));
      selected.push({
        id: nextId,
        title: pick.candidate.title,
        work: pick.candidate.work,
        author: pick.candidate.author,
        year: pick.candidate.year,
        genre: pick.candidate.genre,
        worstTitleJaccard: pick.collisionInfo.worstTitleJaccard,
        worstTitleMatch: pick.collisionInfo.worstTitleMatch,
      });
      tempState.completed.push({ title: pick.candidate.title });
    }
    log(
      `[DRY-RUN] Hazır stok: ${readyCount} (eşik: ${threshold}${ignoreThreshold ? ', yoksayıldı' : ''}) | ` +
        `Havuz: ${(pool.candidates || []).length} aday | Seçilen: ${selected.length}/${max}`,
    );
    for (const s of selected) {
      log(
        `  - ${s.id}: ${s.title} (${s.author}, ${s.year ?? 'anonim'}, ${s.genre}) | en yakın başlık Jaccard=${s.worstTitleJaccard} (${s.worstTitleMatch})`,
      );
    }
    return {
      status: 'dry_run',
      readyCount,
      threshold,
      selected,
      rejected,
      exitCode: 0,
    };
  }

  mkdirSync(storiesDir, { recursive: true });
  mkdirSync(qaDir, { recursive: true });

  const produced = [];
  const eliminated = [];
  let attempts = 0;
  const maxAttempts = Math.max(max * 3, max + 2);

  while (produced.length < max && attempts < maxAttempts) {
    attempts += 1;

    // Yarım kalan iş varsa kaldığı yerden devam et, yoksa yeni aday seç
    let job = state.active && !['queued', 'eliminated'].includes(state.active.stage) ? state.active : null;

    if (!job) {
      const pick = selectNextCandidate(pool, state, corpus);
      if (!pick.candidate) {
        log('Aday havuzunda uygun ve çakışmasız yeni hikaye kalmadı.');
        saveState(resolvedStatePath, state);
        break;
      }
      const storyId = allocateNextStoryId(rootDir, resolvedTrialDir);
      job = {
        id: storyId,
        candidateTitle: pick.candidate.title,
        candidate: pick.candidate,
        stage: 'selected',
        gateRounds: 0,
        reviewRounds: 0,
        coverStatus: 'pending',
        audioStatus: 'pending',
        lastError: null,
        startedAt: istanbulNow().iso,
        updatedAt: istanbulNow().iso,
      };
      state.active = job;
      saveState(resolvedStatePath, state);
      log(`[${job.id}] Adım 1-2: Aday seçildi -> "${job.candidate.title}" (${job.candidate.author}, ${job.candidate.year ?? 'anonim'})`);
    } else {
      log(`[${job.id}] Kaldığı yerden devam ediliyor (stage=${job.stage}): "${job.candidate.title}"`);
    }

    const storyPath = path.join(storiesDir, `${job.id}.json`);
    const gateRunner =
      gateRunnerOverride ||
      ((sid, sPath) =>
        runShuffleAndGates({
          storyId: sid,
          storyPath: sPath,
          sourcesPath,
          rootDir,
          qaDir,
          trialDir: resolvedTrialDir,
          useLt,
        }));

    try {
      // Adım 3 & 4: Kaynak yaz + Hikaye yaz
      let story = existsSync(storyPath) ? JSON.parse(readFileSync(storyPath, 'utf8')) : null;
      if (job.stage === 'selected') {
        writeSourceEntry(sourcesPath, job.id, job.candidate);
        log(`[${job.id}] Adım 3: Kaynak yazıldı -> ${sourcesPath}`);

        story = await generateStoryWithLlm(job.id, job.candidate, llmCall, log);
        writeFileSync(storyPath, JSON.stringify(story, null, 2) + '\n');
        job.stage = 'written';
        job.updatedAt = istanbulNow().iso;
        saveState(resolvedStatePath, state);
        log(`[${job.id}] Adım 4: 5 seviyeli hikaye yazıldı -> ${storyPath}`);
      }

      // Adım 5: shuffle-quiz + gates.py (en fazla 3 düzeltme turu)
      if (job.stage === 'written') {
        if (!story) story = JSON.parse(readFileSync(storyPath, 'utf8'));
        const gateRes = await runGateLoop({
          story,
          storyId: job.id,
          storyPath,
          candidate: job.candidate,
          llmCall,
          gateRunner,
          log,
        });
        job.gateRounds = gateRes.round;
        if (!gateRes.passed) {
          eliminateJob(state, job, gateRes.reason, { storyPath, sourcesPath, trialDir: resolvedTrialDir });
          saveState(resolvedStatePath, state);
          eliminated.push({ id: job.id, title: job.candidate.title, reason: gateRes.reason });
          log(`[${job.id}] ELENDİ (kapılar): ${gateRes.reason}`);
          continue;
        }
        story = gateRes.story;
        job.stage = 'gates_passed';
        job.updatedAt = istanbulNow().iso;
        saveState(resolvedStatePath, state);
        log(`[${job.id}] Adım 5: Tüm otomatik kapılar GEÇTİ (tur=${gateRes.round}).`);
      }

      // Adım 6 & 7: 4 bağımsız denetçi + en fazla 3 tur düzeltme
      if (job.stage === 'gates_passed') {
        if (!story) story = JSON.parse(readFileSync(storyPath, 'utf8'));
        const revRes = await runReviewLoop({
          story,
          storyId: job.id,
          storyPath,
          candidate: job.candidate,
          qaDir,
          llmCall,
          gateRunner,
          onRoundComplete: ({ round, review }) => {
            const vStr = Object.entries(review.verdicts)
              .map(([k, v]) => `${k}=${v}`)
              .join(', ');
            log(`[${job.id}]   Denetim tur ${round}: ${vStr} (bulgu=${review.issueCount})`);
          },
        });
        job.reviewRounds = revRes.round;
        if (!revRes.passed) {
          eliminateJob(state, job, revRes.reason, { storyPath, sourcesPath, trialDir: resolvedTrialDir });
          saveState(resolvedStatePath, state);
          eliminated.push({ id: job.id, title: job.candidate.title, reason: revRes.reason });
          log(`[${job.id}] ELENDİ (denetim): ${revRes.reason}`);
          continue;
        }
        story = revRes.story;
        job.stage = 'reviewed';
        job.updatedAt = istanbulNow().iso;
        saveState(resolvedStatePath, state);
        log(`[${job.id}] Adım 6-7: 4 bağımsız denetçi GEÇTİ (tur=${revRes.round}).`);
      }

      // Adım 8: Ses üretimi + audio-check.py
      if (job.stage === 'reviewed') {
        if (skipAudio) {
          job.audioStatus = 'skipped';
          job.stage = 'audio_done';
          job.updatedAt = istanbulNow().iso;
          saveState(resolvedStatePath, state);
          log(`[${job.id}] Adım 8: Ses üretimi atlandı (--skip-audio).`);
        } else {
          const audioRes = audioRunnerOverride
            ? await audioRunnerOverride({ storyId: job.id, storyPath, rootDir, qaDir, trialDir: resolvedTrialDir })
            : runAudioGeneration({ storyId: job.id, storyPath, rootDir, qaDir, trialDir: resolvedTrialDir });

          if (!audioRes.ok) {
            job.audioStatus = audioRes.blocked ? 'blocked' : 'failed';
            job.lastError = audioRes.reason;
            job.updatedAt = istanbulNow().iso;
            saveState(resolvedStatePath, state);
            log(`[${job.id}] Adım 8 DURDU (durum korundu, stage=reviewed): ${audioRes.reason}`);
            return {
              status: 'audio_blocked',
              readyCount,
              produced,
              eliminated,
              blockedJob: { id: job.id, title: job.candidate.title, reason: audioRes.reason },
              exitCode: 0,
            };
          }
          job.audioStatus = `done (${audioRes.engine})`;
          job.stage = 'audio_done';
          job.updatedAt = istanbulNow().iso;
          saveState(resolvedStatePath, state);
          log(`[${job.id}] Adım 8: Ses ve timing doğrulandı (${audioRes.engine}).`);
        }
      }

      // Adım 9: Kapak üretimi (LSS)
      if (job.stage === 'audio_done') {
        if (!story) story = JSON.parse(readFileSync(storyPath, 'utf8'));
        if (skipCover) {
          const promptText = buildLssCoverPrompt(story, job.candidate);
          const pendingFile = resolvedTrialDir
            ? path.join(resolvedTrialDir, 'kalan-kapaklar-promptlar.md')
            : path.join(rootDir, 'qa', 'otomasyon', 'kalan-kapaklar-promptlar.md');
          appendPendingCoverPrompt(pendingFile, job.id, story.title, promptText);
          job.coverStatus = 'waiting';
          job.stage = 'cover_done';
          job.updatedAt = istanbulNow().iso;
          saveState(resolvedStatePath, state);
          log(`[${job.id}] Adım 9: Kapak atlandı (--skip-cover); LSS prompt kaydedildi -> ${pendingFile}`);
        } else {
          const covRes = coverRunnerOverride
            ? await coverRunnerOverride({ story, candidate: job.candidate, rootDir, trialDir: resolvedTrialDir })
            : await runCoverGeneration({ story, candidate: job.candidate, rootDir, trialDir: resolvedTrialDir });
          job.coverStatus = covRes.status;
          job.stage = 'cover_done';
          job.updatedAt = istanbulNow().iso;
          saveState(resolvedStatePath, state);
          log(
            covRes.status === 'done'
              ? `[${job.id}] Adım 9: Kapak üretildi ve alındı (${covRes.cover}).`
              : `[${job.id}] Adım 9: Kapak bekliyor (${covRes.reason}); prompt eklendi -> ${covRes.pendingFile}`,
          );
        }
      }

      // Adım 10: Kuyruğa ekle
      if (job.stage === 'cover_done') {
        let queueStatus = job.coverStatus === 'done' ? 'hazır' : 'kapak bekliyor';
        if (!resolvedTrialDir) {
          const { queue, outPath } = buildQueue({ rootDir });
          const entry = queue.stories.find((s) => s.id === job.id);
          if (entry) {
            entry.audit = `auto gates + 4-reviewer PASS (r${job.reviewRounds || 1})`;
            queueStatus = entry.status;
            writeFileSync(outPath, JSON.stringify(queue, null, 2) + '\n');
          }
          log(`[${job.id}] Adım 10: Kuyruk güncellendi -> durum="${queueStatus}"`);
        } else {
          log(`[${job.id}] Adım 10 (trial): Canlı kuyruğa dokunulmadı; tahmini durum="${queueStatus}"`);
        }

        job.stage = 'queued';
        job.queueStatus = queueStatus;
        job.completedAt = istanbulNow().iso;
        state.completed.push({
          id: job.id,
          title: job.candidate.title,
          author: job.candidate.author,
          genre: job.candidate.genre,
          queueStatus,
          gateRounds: job.gateRounds,
          reviewRounds: job.reviewRounds,
          completedAt: job.completedAt,
        });
        state.active = null;
        saveState(resolvedStatePath, state);
        produced.push(state.completed[state.completed.length - 1]);
        corpus.push({
          id: job.id,
          title: job.candidate.title,
          work: job.candidate.work,
          episode: job.candidate.episode,
          names: job.candidate.names,
        });
      }
    } catch (err) {
      if (isQuotaError(err)) {
        job.lastError = `Kota doldu: ${err.message}`;
        job.updatedAt = istanbulNow().iso;
        saveState(resolvedStatePath, state);
        log(`[${job.id}] LLM kotası doldu; durum kaydedildi (stage=${job.stage}), temiz çıkılıyor.`);
        return {
          status: 'quota_paused',
          readyCount,
          produced,
          eliminated,
          pausedJob: { id: job.id, title: job.candidate.title, stage: job.stage },
          exitCode: 0,
        };
      }
      job.lastError = err.message;
      job.updatedAt = istanbulNow().iso;
      saveState(resolvedStatePath, state);
      throw err;
    }
  }

  return {
    status: 'completed',
    readyCount: resolvedTrialDir ? readyCount : getReadyStockCount(rootDir),
    produced,
    eliminated,
    exitCode: 0,
  };
}

function eliminateJob(state, job, reason, { storyPath, sourcesPath, trialDir }) {
  job.stage = 'eliminated';
  job.lastError = reason;
  job.eliminatedAt = istanbulNow().iso;
  state.eliminated.push({
    id: job.id,
    title: job.candidate.title,
    reason,
    gateRounds: job.gateRounds,
    reviewRounds: job.reviewRounds,
    eliminatedAt: job.eliminatedAt,
  });
  state.active = null;
  // Canlı modda elenen yarım hikayeyi content/v2/stories ve sources.json'dan temizle
  if (!trialDir) {
    if (existsSync(storyPath)) unlinkSync(storyPath);
    removeSourceEntry(sourcesPath, job.id);
  }
}

// ---------------------------------------------------------------- CLI

export function parseCli(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i !== -1 ? argv[i + 1] : undefined;
  };
  const maxRaw = arg('--max');
  const thrRaw = arg('--threshold');
  return {
    rootDir: arg('--root') ? path.resolve(arg('--root')) : DEFAULT_ROOT,
    max: maxRaw !== undefined ? Math.max(0, Number.parseInt(maxRaw, 10)) : DEFAULT_MAX,
    threshold: thrRaw !== undefined ? Math.max(0, Number.parseInt(thrRaw, 10)) : DEFAULT_THRESHOLD,
    ignoreThreshold: argv.includes('--ignore-threshold'),
    trialDir: arg('--trial-dir') || null,
    poolPath: arg('--pool') ? path.resolve(arg('--pool')) : null,
    statePath: arg('--state') ? path.resolve(arg('--state')) : null,
    skipAudio: argv.includes('--skip-audio'),
    skipCover: argv.includes('--skip-cover'),
    dryRun: argv.includes('--dry-run'),
    useLt: !argv.includes('--no-lt'),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCli(process.argv.slice(2));
  try {
    const res = await runStockProduction(opts);
    process.exit(res.exitCode ?? 0);
  } catch (err) {
    console.error(`Stok üretim hatası: ${err.message}`);
    process.exit(1);
  }
}
