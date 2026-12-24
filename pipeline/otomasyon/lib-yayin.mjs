/**
 * Haftalık yayın otomasyonu için saf (pure) ve test edilebilir ortak fonksiyonlar.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { validateSchema } from '../lib/schema.mjs';
import { levelWordCount } from '../lib/validate.mjs';
import * as defaultAppSchemas from './app-schemas.mjs';

export const REQUIRED_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'];
export const MAX_COVER_BYTES = 300 * 1024;
export const MIN_MP3_BYTES = 1024;
const WORD_RE = /[A-Za-z][A-Za-z'’]*/g;

let ffprobeAvailableCache = null;

/** Europe/Istanbul saat dilimine göre tarih (YYYY-MM-DD) ve ISO hafta anahtarı (YYYY-Www). */
export function istanbulNow(date = new Date()) {
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(date).map((p) => [p.type, p.value]));
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;

  // ISO-8601 hafta hesabı (Istanbul takvim günü üzerinden UTC'de hesaplanır)
  const utc = new Date(Date.UTC(year, month - 1, day));
  const dayNum = utc.getUTCDay() || 7; // Pazartesi=1 .. Pazar=7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum); // ISO haftanın Perşembe günü
  const isoYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((utc - yearStart) / 86400000 + 1) / 7);
  const weekKey = `${isoYear}-W${String(weekNo).padStart(2, '0')}`;

  return {
    date: dateStr,
    weekKey,
    iso: date.toISOString(),
  };
}

/** Aynı hafta iki kez yayın yapılmasını engelleyen koruma kontrolü. */
export function checkSameWeekGuard(queue, currentWeekKey, forceSameWeek = false) {
  if (!forceSameWeek && queue?.lastPublishedWeek && queue.lastPublishedWeek === currentWeekKey) {
    return {
      blocked: true,
      reason: `Bu hafta (${currentWeekKey}) zaten yayın yapıldı (son yayın: ${queue.lastPublishedAt ?? 'bilinmiyor'}).`,
    };
  }
  return { blocked: false, reason: null };
}

/**
 * Hazır hikayelerden haftalık seçki çıkarır.
 * Çeşitlilik kuralı: aynı yazardan en fazla 2, aynı türden en fazla 2.
 * İlk geçişte katı kural uygulanır; hazır sayısı >= count ama katı kural count'u
 * dolduramıyorsa kalan slotlar için en az çakışanlar seçilerek tamamlanır.
 * Hazır hikaye < count ise tüm uygunlar döndürülür.
 */
export function selectWeeklyBatch(readyStories, count = 7, opts = {}) {
  const maxPerAuthor = opts.maxPerAuthor ?? 2;
  const maxPerGenre = opts.maxPerGenre ?? 2;
  if (!Array.isArray(readyStories) || readyStories.length === 0 || count <= 0) {
    return [];
  }

  const normAuthor = (s) => (s.author ? String(s.author).trim().toLowerCase() : null);
  const normGenre = (s) => (s.genre ? String(s.genre).trim().toLowerCase() : 'unknown');

  const selected = [];
  const remaining = [];
  const authorCounts = new Map();
  const genreCounts = new Map();

  const addStory = (story) => {
    selected.push(story);
    const a = normAuthor(story);
    const g = normGenre(story);
    if (a) authorCounts.set(a, (authorCounts.get(a) ?? 0) + 1);
    genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
  };

  // 1. geçiş: katı çeşitlilik kuralı
  for (let i = 0; i < readyStories.length; i++) {
    const story = readyStories[i];
    if (selected.length >= count) {
      remaining.push({ story, idx: i });
      continue;
    }
    const a = normAuthor(story);
    const g = normGenre(story);
    const aCount = a ? (authorCounts.get(a) ?? 0) : 0;
    const gCount = genreCounts.get(g) ?? 0;
    if (aCount < maxPerAuthor && gCount < maxPerGenre) {
      addStory(story);
    } else {
      remaining.push({ story, idx: i });
    }
  }

  // 2. geçiş: katı kural count'u dolduramadıysa en az çakışanlarla tamamla
  while (selected.length < count && remaining.length > 0) {
    let bestPos = 0;
    let bestScore = null;

    for (let i = 0; i < remaining.length; i++) {
      const { story, idx } = remaining[i];
      const a = normAuthor(story);
      const g = normGenre(story);
      const aCount = a ? (authorCounts.get(a) ?? 0) : 0;
      const gCount = genreCounts.get(g) ?? 0;
      const aOver = a ? Math.max(0, aCount - maxPerAuthor + 1) : 0;
      const gOver = Math.max(0, gCount - maxPerGenre + 1);
      const score = [aOver + gOver, Math.max(aOver, gOver), aCount + gCount, idx];

      if (bestScore === null || compareTuples(score, bestScore) < 0) {
        bestScore = score;
        bestPos = i;
      }
    }

    const [picked] = remaining.splice(bestPos, 1);
    addStory(picked.story);
  }

  return selected;
}

function compareTuples(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/** Verilen hikaye ID'si için content/v2/covers/<id>-<hash8>.webp dosyasını bulur. */
export function findCoverForStory(storyId, rootDir) {
  const coversDir = path.join(rootDir, 'content', 'v2', 'covers');
  if (!existsSync(coversDir)) return null;
  const re = new RegExp(`^${escapeRegExp(storyId)}-[0-9a-f]{8}\\.webp$`);
  const matches = readdirSync(coversDir).filter((f) => re.test(f)).sort();
  if (matches.length === 0) return null;
  return `covers/${matches[0]}`;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** WebP ikili dosya başlığını (RIFF....WEBP) doğrular. */
export function hasValidWebpHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  return (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

/** ffprobe sistemde mevcut mu? */
export function isFfprobeAvailable() {
  if (ffprobeAvailableCache !== null) return ffprobeAvailableCache;
  try {
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    ffprobeAvailableCache = true;
  } catch {
    ffprobeAvailableCache = false;
  }
  return ffprobeAvailableCache;
}

/** MP3 süresini saniye cinsinden döner; ffprobe yoksa null, bozuksa NaN döner. */
export function probeAudioDuration(mp3Path) {
  if (!isFfprobeAvailable()) return null;
  try {
    const out = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp3Path],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
    const sec = Number.parseFloat(out);
    return Number.isFinite(sec) ? sec : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

/** Metindeki kelimeleri audio-check.py ile aynı desenle çıkarır. */
export function extractAudioWords(levelData) {
  const words = [];
  for (const p of levelData.paragraphs ?? []) {
    for (const s of p.sentences ?? []) {
      const m = String(s.text ?? '').match(WORD_RE);
      if (m) words.push(...m);
    }
  }
  return words;
}

/**
 * Bir yayın adayını (metin, 5 seviye, quiz, kapak, ses, timings, şema) eksiksiz doğrular.
 */
export function validateCandidate(storyId, rootDir, appSchemas = defaultAppSchemas, opts = {}) {
  const {
    checkAudioFiles = true,
    checkFfprobe = true,
    coverRelPath = null,
    maxCoverBytes = MAX_COVER_BYTES,
  } = opts;

  const errors = [];
  const storyPath = path.join(rootDir, 'content', 'v2', 'stories', `${storyId}.json`);
  if (!existsSync(storyPath)) {
    return {
      ok: false,
      id: storyId,
      errors: [`Hikaye dosyası yok: ${storyPath}`],
      coverRelPath: null,
      story: null,
    };
  }

  let story;
  try {
    story = JSON.parse(readFileSync(storyPath, 'utf8'));
  } catch (err) {
    return {
      ok: false,
      id: storyId,
      errors: [`Hikaye JSON parse hatası: ${err.message}`],
      coverRelPath: null,
      story: null,
    };
  }

  if (story.id !== storyId) {
    errors.push(`Hikaye ID uyuşmuyor: beklenen ${storyId}, dosyada ${story.id}`);
  }

  // 1. Uygulama zod şeması
  const appParsed = appSchemas.safeParseStory(story);
  if (!appParsed) {
    errors.push('appSchemas.safeParseStory başarısız');
  }

  // 2. İçerik deposu şeması (pipeline/lib/schema.mjs)
  const repoErrors = validateSchema(story);
  for (const e of repoErrors) {
    errors.push(`repoSchema: ${e}`);
  }

  // 3. 5 seviye ve quiz + cümle zamanlama kontrolü
  for (const lvl of REQUIRED_LEVELS) {
    const lv = story.levels?.[lvl];
    if (!lv) {
      errors.push(`Eksik seviye: ${lvl}`);
      continue;
    }

    if (!Array.isArray(lv.quiz) || lv.quiz.length !== 3) {
      errors.push(`${lvl}: quiz 3 sorulu olmalı (bulunan: ${lv.quiz?.length ?? 0})`);
    } else {
      lv.quiz.forEach((q, qi) => {
        if (typeof q?.q !== 'string' || !q.q.trim()) {
          errors.push(`${lvl}.quiz[${qi}]: soru metni boş`);
        }
        if (!Array.isArray(q?.options) || q.options.length !== 3 || !q.options.every((o) => typeof o === 'string' && o.trim())) {
          errors.push(`${lvl}.quiz[${qi}]: 3 dolu şık olmalı`);
        }
        if (!Number.isInteger(q?.answer) || q.answer < 0 || q.answer > 2) {
          errors.push(`${lvl}.quiz[${qi}]: answer 0..2 tam sayı olmalı`);
        }
      });
    }

    const sents = (lv.paragraphs ?? []).flatMap((p) => p.sentences ?? []);
    if (sents.length === 0) {
      errors.push(`${lvl}: cümle yok`);
    } else {
      for (let i = 0; i < sents.length; i++) {
        const s = sents[i];
        if (typeof s.audioStart !== 'number' || !Number.isFinite(s.audioStart) || s.audioStart < 0) {
          errors.push(`${lvl}: cümle[${i}] audioStart geçersiz`);
          break;
        }
        if (typeof s.audioEnd !== 'number' || !Number.isFinite(s.audioEnd) || s.audioEnd <= 0) {
          errors.push(`${lvl}: cümle[${i}] audioEnd <= 0`);
          break;
        }
        if (s.audioEnd < s.audioStart) {
          errors.push(`${lvl}: cümle[${i}] audioEnd < audioStart`);
          break;
        }
        if (i > 0 && s.audioStart < sents[i - 1].audioStart) {
          errors.push(`${lvl}: cümle audioStart monoton artmıyor (@${i})`);
          break;
        }
      }
    }

    if (checkAudioFiles) {
      if (typeof lv.audio !== 'string' || !lv.audio.trim()) {
        errors.push(`${lvl}: audio yolu boş`);
      } else {
        const mp3Path = path.join(rootDir, 'content', lv.audio);
        if (!existsSync(mp3Path)) {
          errors.push(`${lvl}: MP3 dosyası yok (${lv.audio})`);
        } else {
          const size = statSync(mp3Path).size;
          if (size <= MIN_MP3_BYTES) {
            errors.push(`${lvl}: MP3 çok küçük (${size} bayt <= ${MIN_MP3_BYTES})`);
          } else if (checkFfprobe) {
            const dur = probeAudioDuration(mp3Path);
            if (dur !== null && (!Number.isFinite(dur) || dur <= 1)) {
              errors.push(`${lvl}: MP3 süresi geçersiz (${dur}s)`);
            }
          }
        }
      }

      if (typeof lv.wordTimings !== 'string' || !lv.wordTimings.trim()) {
        errors.push(`${lvl}: wordTimings yolu boş`);
      } else {
        const timPath = path.join(rootDir, 'content', lv.wordTimings);
        if (!existsSync(timPath)) {
          errors.push(`${lvl}: wordTimings dosyası yok (${lv.wordTimings})`);
        } else {
          try {
            const timings = JSON.parse(readFileSync(timPath, 'utf8'));
            if (!Array.isArray(timings) || timings.length === 0) {
              errors.push(`${lvl}: wordTimings boş veya dizi değil`);
            } else {
              const textWords = extractAudioWords(lv);
              if (timings.length !== textWords.length) {
                errors.push(
                  `${lvl}: wordTimings kelime sayısı metinle uyuşmuyor (${timings.length} != ${textWords.length})`,
                );
              }
              const badEntry = timings.find(
                (t) =>
                  typeof t?.word !== 'string' ||
                  !t.word.trim() ||
                  typeof t?.start !== 'number' ||
                  typeof t?.end !== 'number' ||
                  !Number.isFinite(t.start) ||
                  !Number.isFinite(t.end) ||
                  t.end < t.start,
              );
              if (badEntry) {
                errors.push(`${lvl}: wordTimings içinde geçersiz kayıt var`);
              }
            }
          } catch (err) {
            errors.push(`${lvl}: wordTimings JSON parse hatası (${err.message})`);
          }
        }
      }
    }
  }

  // 4. Kapak WebP doğrulaması
  const resolvedCover = coverRelPath || findCoverForStory(storyId, rootDir);
  if (!resolvedCover) {
    errors.push('Kapak dosyası bulunamadı');
  } else if (/-pending\.webp$/i.test(resolvedCover)) {
    errors.push(`Kapak hâlâ pending: ${resolvedCover}`);
  } else {
    const coverAbs = path.join(rootDir, 'content', 'v2', resolvedCover);
    if (!existsSync(coverAbs)) {
      errors.push(`Kapak dosyası diskte yok: ${resolvedCover}`);
    } else {
      const buf = readFileSync(coverAbs);
      if (buf.length === 0) {
        errors.push(`Kapak dosyası boş: ${resolvedCover}`);
      } else if (buf.length > maxCoverBytes) {
        errors.push(`Kapak 300KB sınırını aşıyor: ${buf.length} bayt (${resolvedCover})`);
      }
      if (!hasValidWebpHeader(buf)) {
        errors.push(`Kapak geçerli RIFF/WEBP başlığına sahip değil: ${resolvedCover}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    id: storyId,
    errors,
    coverRelPath: resolvedCover,
    story,
  };
}

/** index-add.mjs ile birebir aynı katalog girdisi üretir. */
export function buildCatalogEntry(story, coverRelPath, order) {
  const slugify = (t) =>
    t
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const minutesFor = (wc) => Math.max(1, Math.round(wc / 128));
  const levels = REQUIRED_LEVELS.filter((l) => story.levels?.[l]);
  const wordCount = {};
  const minutes = {};
  for (const l of levels) {
    wordCount[l] = levelWordCount(story.levels[l]);
    minutes[l] = minutesFor(wordCount[l]);
  }
  return {
    id: story.id,
    slug: slugify(story.title),
    title: story.title,
    summary: story.summary.trim(),
    genre: story.genre,
    levels,
    wordCount,
    minutes,
    cover: coverRelPath,
    isNew: true,
    order,
  };
}

/**
 * Eski ve yeni katalog index'i arasındaki farkı doğrular:
 * - Eski hikayelerin tamamı değişmeden duruyor mu?
 * - Yalnızca expectedAddedIds mi eklendi?
 * - contentVersion tam +1 mi?
 * - appSchemas.safeParseIndex geçiyor mu?
 */
export function verifyCatalogDiff(oldIndex, newIndex, expectedAddedIds, appSchemas = defaultAppSchemas) {
  const errors = [];

  if (!appSchemas.safeParseIndex(newIndex)) {
    errors.push('Yeni index.json appSchemas.safeParseIndex kontrolünden geçemedi');
  }

  if (newIndex.contentVersion !== oldIndex.contentVersion + 1) {
    errors.push(
      `contentVersion +1 artmadı: eski=${oldIndex.contentVersion}, yeni=${newIndex.contentVersion}`,
    );
  }

  if (newIndex.schemaVersion !== oldIndex.schemaVersion) {
    errors.push(`schemaVersion değişti: ${oldIndex.schemaVersion} -> ${newIndex.schemaVersion}`);
  }

  if (JSON.stringify(newIndex.adConfig) !== JSON.stringify(oldIndex.adConfig)) {
    errors.push('adConfig beklenmedik şekilde değişti');
  }

  const oldById = new Map(oldIndex.stories.map((s) => [s.id, s]));
  const newById = new Map();
  for (const s of newIndex.stories) {
    if (newById.has(s.id)) {
      errors.push(`Yeni index içinde tekrar eden hikaye ID: ${s.id}`);
    }
    newById.set(s.id, s);
  }

  for (const [id, oldEntry] of oldById) {
    const newEntry = newById.get(id);
    if (!newEntry) {
      errors.push(`Eski hikaye kayboldu: ${id}`);
    } else if (JSON.stringify(newEntry) !== JSON.stringify(oldEntry)) {
      errors.push(`Eski hikaye değiştirildi: ${id}`);
    }
  }

  const actualAdded = newIndex.stories.map((s) => s.id).filter((id) => !oldById.has(id));
  const expectedSet = new Set(expectedAddedIds);
  const actualSet = new Set(actualAdded);

  for (const id of expectedSet) {
    if (!actualSet.has(id)) {
      errors.push(`Beklenen hikaye eklenmedi: ${id}`);
    }
  }
  for (const id of actualSet) {
    if (!expectedSet.has(id)) {
      errors.push(`Beklenmeyen hikaye eklendi: ${id}`);
    }
  }

  for (const id of actualAdded) {
    const entry = newById.get(id);
    if (!entry?.cover || /-pending\.webp$/i.test(entry.cover)) {
      errors.push(`Eklenen hikayenin kapağı geçersiz: ${id} (${entry?.cover})`);
    }
  }

  if (newIndex.stories.length !== oldIndex.stories.length + expectedAddedIds.length) {
    errors.push(
      `Toplam hikaye sayısı uyumsuz: eski=${oldIndex.stories.length}, beklenen=${oldIndex.stories.length + expectedAddedIds.length}, yeni=${newIndex.stories.length}`,
    );
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Katalogdan belirli ID'leri çıkararak geri alma nesnesi üretir.
 * contentVersion ASLA geri gitmez; her zaman +1 artar.
 */
export function applyRollbackToCatalog(oldIndex, rollbackIds, dateStr, appSchemas = defaultAppSchemas) {
  const errors = [];
  const removeSet = new Set(rollbackIds);
  const removedIds = oldIndex.stories.filter((s) => removeSet.has(s.id)).map((s) => s.id);
  const remaining = oldIndex.stories.filter((s) => !removeSet.has(s.id));

  const newIndex = {
    ...oldIndex,
    contentVersion: oldIndex.contentVersion + 1,
    updatedAt: dateStr,
    stories: remaining,
  };

  if (!appSchemas.safeParseIndex(newIndex)) {
    errors.push('Geri alma sonrası index.json appSchemas.safeParseIndex kontrolünden geçemedi');
  }
  if (newIndex.contentVersion !== oldIndex.contentVersion + 1) {
    errors.push('Geri alma sonrası contentVersion +1 artmadı');
  }

  return {
    ok: errors.length === 0,
    newIndex,
    removedIds,
    errors,
  };
}

/** Git origin URL'sinden owner/repo çıkarır (varsayılan: mustafaksit/lymia-content). */
export function detectRepoSlug(rootDir) {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const m = url.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
    if (m) return { owner: m[1], repo: m[2] };
  } catch {
    // varsayılana düş
  }
  return { owner: 'mustafaksit', repo: 'lymia-content' };
}

/** Repo-köküne göre verilen dosya yolları için raw / jsDelivr / purge URL üreticileri. */
export function buildCdnUrls({ owner = 'mustafaksit', repo = 'lymia-content', branch = 'main' } = {}) {
  const clean = (p) => String(p).replace(/^\/+/, '');
  return {
    raw: (p) => `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${clean(p)}`,
    jsdelivr: (p) => `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${clean(p)}`,
    purge: (p) => `https://purge.jsdelivr.net/gh/${owner}/${repo}@${branch}/${clean(p)}`,
  };
}
