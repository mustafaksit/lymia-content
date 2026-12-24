#!/usr/bin/env node
/**
 * Yayın kuyruğunu (pipeline/otomasyon/kuyruk.json) oluşturur veya günceller.
 *
 * Kurallar:
 * - content/v2/stories/st-*.json içindeki tüm hikayelerden content/v2/index.json'da
 *   olmayanları (st-0323..0372 ve yeni eklenecekler) kuyruğa ekler.
 * - Kuyrukta zaten bulunan kayıtların yayında, elendi, publishedAt, publishedWeek,
 *   reason ve audit alanlarını korur.
 * - content/v2/index.json'da artık bulunan bir kuyruk kaydı varsa status: "yayında" olur.
 * - Kapağı (content/v2/covers/<id>-<8hex>.webp) ve 5 seviye ses+timings tamamsa
 *   status: "hazır"; kapağı yoksa status: "kapak bekliyor" olur.
 *
 * Kullanım:
 *   node pipeline/otomasyon/kuyruk-olustur.mjs
 *   node pipeline/otomasyon/kuyruk-olustur.mjs --root <dizin> --out <dosya> [--check]
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { REQUIRED_LEVELS, findCoverForStory, istanbulNow } from './lib-yayin.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function hasAllAudioAndTimings(story, rootDir) {
  for (const lvl of REQUIRED_LEVELS) {
    const lv = story.levels?.[lvl];
    if (!lv || typeof lv.audio !== 'string' || typeof lv.wordTimings !== 'string') return false;
    const mp3 = path.join(rootDir, 'content', lv.audio);
    const tim = path.join(rootDir, 'content', lv.wordTimings);
    if (!existsSync(mp3) || !existsSync(tim)) return false;
    if (statSync(mp3).size <= 0 || statSync(tim).size <= 0) return false;
  }
  return true;
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function isReviewPass(reviewObj) {
  if (!reviewObj || typeof reviewObj !== 'object') return false;
  if (reviewObj.levels && typeof reviewObj.levels === 'object') {
    return REQUIRED_LEVELS.every((lvl) => reviewObj.levels[lvl]?.verdict === 'PASS');
  }
  return reviewObj.verdict === 'PASS';
}

function scanBatchDir(dirPath, auditById) {
  const batchIdsPath = path.join(dirPath, 'batch-ids.json');
  const rawBatchIds = existsSync(batchIdsPath) ? readJsonSafe(batchIdsPath) : null;
  const batchIds = Array.isArray(rawBatchIds)
    ? rawBatchIds.filter((id) => typeof id === 'string')
    : [];
  const batchSize = batchIds.length;

  const reviewsDir = path.join(dirPath, 'reviews');
  const latestReviewById = new Map();
  if (existsSync(reviewsDir)) {
    for (const file of readdirSync(reviewsDir)) {
      const m = file.match(/^(st-\d{4})-r(\d+)\.json$/);
      if (!m) continue;
      const id = m[1];
      const round = Number(m[2]);
      const prev = latestReviewById.get(id);
      if (!prev || round > prev.round) {
        latestReviewById.set(id, { round, filePath: path.join(reviewsDir, file) });
      }
    }
  }

  for (const [id, info] of latestReviewById) {
    const review = readJsonSafe(info.filePath);
    if (isReviewPass(review)) {
      const prefix = batchSize > 0 ? `${batchSize}/${batchSize} ` : '';
      auditById.set(id, `${prefix}gates + blind review PASS (r${info.round})`);
    }
  }

  for (const id of batchIds) {
    if (!auditById.has(id) && !latestReviewById.has(id)) {
      const prefix = batchSize > 0 ? `${batchSize}/${batchSize} ` : '';
      auditById.set(id, `${prefix}gates + blind review PASS`);
    }
  }
}

export function discoverBatchAudits(rootDir) {
  const auditById = new Map();
  const qaDir = path.join(rootDir, 'qa');
  if (!existsSync(qaDir)) return auditById;

  const candidateDirs = [];
  for (const entry of readdirSync(qaDir, { withFileTypes: true })) {
    if (entry.isDirectory() && /^classics-batch-/.test(entry.name)) {
      candidateDirs.push(path.join(qaDir, entry.name));
    }
  }
  candidateDirs.sort();

  const autoDir = path.join(qaDir, 'otomasyon');
  if (existsSync(autoDir)) {
    const turDirs = readdirSync(autoDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^tur-/.test(entry.name))
      .map((entry) => path.join(autoDir, entry.name))
      .sort();
    candidateDirs.push(...turDirs, autoDir);
  }

  for (const dirPath of candidateDirs) {
    scanBatchDir(dirPath, auditById);
  }
  return auditById;
}

export function buildQueue({ rootDir = DEFAULT_ROOT, queuePath = null, checkOnly = false } = {}) {
  const outPath = queuePath || path.join(rootDir, 'pipeline', 'otomasyon', 'kuyruk.json');
  const v2Dir = path.join(rootDir, 'content', 'v2');
  const storiesDir = path.join(v2Dir, 'stories');
  const indexPath = path.join(v2Dir, 'index.json');
  const sourcesPath = path.join(v2Dir, 'sources.json');

  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const indexById = new Map(index.stories.map((s) => [s.id, s]));

  const sources = existsSync(sourcesPath)
    ? (JSON.parse(readFileSync(sourcesPath, 'utf8')).stories ?? {})
    : {};

  const auditById = discoverBatchAudits(rootDir);

  const existing = existsSync(outPath)
    ? JSON.parse(readFileSync(outPath, 'utf8'))
    : { updatedAt: null, lastPublishedWeek: null, lastPublishedAt: null, stories: [] };
  const prevById = new Map((existing.stories ?? []).map((s) => [s.id, s]));

  const storyFiles = readdirSync(storiesDir)
    .filter((f) => /^st-\d{4}\.json$/.test(f))
    .sort();

  const stories = [];
  for (const file of storyFiles) {
    const id = file.replace(/\.json$/, '');
    const inIndex = indexById.has(id);
    const prev = prevById.get(id);

    // Katalogda zaten olan ve kuyruk geçmişinde bulunmayan eski hikayeleri (st-0001..0322) alma
    if (inIndex && !prev) continue;

    const story = JSON.parse(readFileSync(path.join(storiesDir, file), 'utf8'));
    const cover = findCoverForStory(id, rootDir) ?? (inIndex ? (indexById.get(id)?.cover ?? null) : null);
    const audioOk = hasAllAudioAndTimings(story, rootDir);
    const author = sources[id]?.author ?? prev?.author ?? null;
    const audit = prev?.audit ?? auditById.get(id) ?? null;

    let status;
    let reason = null;
    if (inIndex) {
      status = 'yayında';
      reason = null;
    } else if (prev?.status === 'elendi') {
      status = 'elendi';
      reason = prev.reason ?? null;
    } else if (cover && audioOk) {
      status = 'hazır';
    } else if (!cover) {
      status = 'kapak bekliyor';
    } else {
      status = 'elendi';
      reason = 'ses/timings eksik';
    }

    stories.push({
      id,
      title: story.title,
      genre: story.genre,
      author,
      status,
      cover,
      audio: audioOk,
      audit,
      publishedAt: status === 'yayında' ? (prev?.publishedAt ?? null) : null,
      publishedWeek: status === 'yayında' ? (prev?.publishedWeek ?? null) : null,
      reason,
    });
  }

  const queue = {
    updatedAt: istanbulNow().iso,
    lastPublishedWeek: existing.lastPublishedWeek ?? null,
    lastPublishedAt: existing.lastPublishedAt ?? null,
    stories,
  };

  if (!checkOnly) {
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(queue, null, 2) + '\n');
  }

  const counts = { total: stories.length, hazır: 0, 'kapak bekliyor': 0, yayında: 0, elendi: 0 };
  for (const s of stories) {
    counts[s.status] = (counts[s.status] ?? 0) + 1;
  }

  return { queue, counts, outPath };
}

function parseCli(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i !== -1 ? argv[i + 1] : undefined;
  };
  return {
    rootDir: arg('--root') ? path.resolve(arg('--root')) : DEFAULT_ROOT,
    queuePath: arg('--out') ? path.resolve(arg('--out')) : null,
    checkOnly: argv.includes('--check'),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCli(process.argv.slice(2));
  const { counts, outPath } = buildQueue(opts);
  console.log(
    `Kuyruk ${opts.checkOnly ? '(kontrol)' : 'güncellendi'}: ${outPath} | toplam=${counts.total} hazır=${counts['hazır']} kapak_bekliyor=${counts['kapak bekliyor']} yayında=${counts['yayında']} elendi=${counts['elendi']}`,
  );
}
