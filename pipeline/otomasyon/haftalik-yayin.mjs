#!/usr/bin/env node
/**
 * Haftalık otomatik hikaye yayın betiği (v2 katalog).
 *
 * Kullanım:
 *   node pipeline/otomasyon/haftalik-yayin.mjs [bayraklar]
 *
 * Bayraklar:
 *   --dry-run                  Canlı dosyaları değiştirmez, tüm kontrolleri yapıp rapor yazar
 *   --count <N>                Yayınlanacak hikaye sayısı (varsayılan: 7)
 *   --force-same-week          Aynı hafta korumasını yoksay
 *   --no-push                  Commit/push/CDN doğrulaması yapmadan yerel dosyaları günceller
 *   --no-cdn-verify            Push sonrası CDN purge/doğrulamasını atlar
 *   --verify-timeout-sec <N>   Canlı CDN doğrulama zaman aşımı (varsayılan: 1800 sn)
 *   --poll-interval-sec <N>    CDN kontrol aralığı (varsayılan: 15 sn)
 *   --branch <dal>             Hedef git dalı (varsayılan: main)
 *   --issue-title <başlık>     Rapor Issue başlığı (varsayılan: "Lymia Haftalık Rapor")
 *   --ids <st-XXXX,st-YYYY>    Belirli hikaye ID'lerini seç (test için)
 *   --select-only              Sadece hafta kontrolü + seçim yapar, JSON çıktı verip çıkar
 *   --root <dizin>             Çalışma repo kökü (testler için)
 *   --queue <dosya>            kuyruk.json yolu
 *   --report <dosya>           Sonuç raporu JSON yolu
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as appSchemas from './app-schemas.mjs';
import { runRollback } from './geri-al.mjs';
import {
  MIN_MP3_BYTES,
  REQUIRED_LEVELS,
  buildCatalogEntry,
  buildCdnUrls,
  checkSameWeekGuard,
  detectRepoSlug,
  hasValidWebpHeader,
  istanbulNow,
  selectWeeklyBatch,
  validateCandidate,
  verifyCatalogDiff,
} from './lib-yayin.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function runGit(args, cwd) {
  return spawnSync('git', args, { cwd, encoding: 'utf8' });
}

function isGitRepo(cwd) {
  const res = runGit(['rev-parse', '--is-inside-work-tree'], cwd);
  return res.status === 0 && res.stdout.trim() === 'true';
}

function checkV1Untouched(cwd) {
  if (!isGitRepo(cwd)) return { ok: true, diff: '' };
  const diff = runGit(['diff', '--', 'content/index.json', 'content/stories'], cwd);
  const status = runGit(['status', '--porcelain', '--', 'content/index.json', 'content/stories'], cwd);
  const combined = ((diff.stdout ?? '') + (status.stdout ?? '')).trim();
  return { ok: combined.length === 0, diff: combined };
}

function saveReport(reportPath, data) {
  if (!reportPath) return;
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(data, null, 2) + '\n');
}

function countRemaining(queueStories, justPublishedIds = []) {
  const pubSet = new Set(justPublishedIds);
  let ready = 0;
  let pendingCover = 0;
  const rejected = [];
  for (const s of queueStories) {
    if (pubSet.has(s.id)) continue;
    if (s.status === 'hazır') ready += 1;
    else if (s.status === 'kapak bekliyor') pendingCover += 1;
    else if (s.status === 'elendi') rejected.push({ id: s.id, title: s.title, reason: s.reason ?? 'elendi' });
  }
  return { ready, pendingCover, rejected };
}

function collectPublishAssetPaths(validatedCandidates) {
  const paths = ['content/v2/index.json'];
  for (const v of validatedCandidates) {
    paths.push(`content/v2/stories/${v.id}.json`);
    paths.push(`content/v2/${v.coverRelPath}`);
    for (const lvl of REQUIRED_LEVELS) {
      const lv = v.story.levels[lvl];
      paths.push(`content/${lv.audio}`);
      paths.push(`content/${lv.wordTimings}`);
    }
  }
  return [...new Set(paths)];
}

async function purgeAssets(cdn, paths, fetchImpl) {
  const results = [];
  for (const p of paths) {
    try {
      const res = await fetchImpl(cdn.purge(p), { cache: 'no-store' });
      results.push({ path: p, status: res.status });
    } catch (err) {
      results.push({ path: p, status: 0, error: err.message });
    }
  }
  return results;
}

export function isTransientCdnStatus(status) {
  return status === 403 || status === 429 || status >= 500;
}

export async function isJsdelivrSizeLimit403(res) {
  if (!res || res.status !== 403 || typeof res.text !== 'function') return false;
  try {
    const body = await res.text();
    return /Package size exceeded/i.test(body);
  } catch {
    return false;
  }
}

export async function fetchWithRetry(url, fetchImpl, opts = {}) {
  const { retryDelayMs = 1500, ...fetchInit } = opts;
  const init = { cache: 'no-store', ...fetchInit };
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetchImpl(url, init);
      if (!isTransientCdnStatus(res.status) || attempt === 1) {
        return res;
      }
    } catch (err) {
      lastErr = err;
      if (attempt === 1) throw err;
    }
    if (retryDelayMs > 0) await sleep(retryDelayMs);
  }
  throw lastErr;
}

async function verifyRemoteMp3(url, fetchImpl, opts = {}) {
  const { retryDelayMs = 1500 } = opts;
  try {
    const head = await fetchWithRetry(url, fetchImpl, { method: 'HEAD', retryDelayMs });
    if (head.ok) {
      const cl = Number(head.headers?.get?.('content-length') ?? '0');
      if (cl > MIN_MP3_BYTES) return { ok: true, bytes: cl };
    }
  } catch {
    // HEAD başarısızsa GET ile dene
  }
  let res;
  try {
    res = await fetchWithRetry(url, fetchImpl, { retryDelayMs });
  } catch (err) {
    return { ok: false, state: 'unreachable', reason: `Ağ hatası: ${err.message}` };
  }
  if (!res.ok) {
    if (await isJsdelivrSizeLimit403(res)) {
      return { ok: false, state: 'size_limit_403', reason: 'HTTP 403 (Package size exceeded)' };
    }
    if (isTransientCdnStatus(res.status) || res.status !== 404) {
      return { ok: false, state: 'unreachable', reason: `HTTP ${res.status}` };
    }
    return { ok: false, state: 'corrupt', reason: `HTTP ${res.status}` };
  }
  const ab = await res.arrayBuffer();
  if (ab.byteLength <= MIN_MP3_BYTES) {
    return { ok: false, state: 'corrupt', reason: `MP3 çok küçük (${ab.byteLength} bayt)` };
  }
  return { ok: true, bytes: ab.byteLength };
}

/**
 * Verilen URL tabanında (raw veya jsDelivr) yeni contentVersion ve tüm yeni hikaye varlıklarını doğrular.
 * verifiedSet verilirse daha önceki poll turunda HTTP 200 + geçerli içerikle doğrulanan relPath'ler atlanır.
 * Dönen state: 'ok' | 'stale' | 'corrupt' | 'unreachable' | 'size_limit_403'
 */
export async function verifyRemoteRelease(
  baseUrlFn,
  expectedVersion,
  validatedCandidates,
  fetchImpl = globalThis.fetch,
  opts = {},
) {
  const { retryDelayMs = 1500, verifiedSet = null } =
    opts instanceof Set ? { verifiedSet: opts } : opts;

  const indexRelPath = 'content/v2/index.json';
  let byId = null;
  let verifiedVersion = expectedVersion;

  if (!verifiedSet?.has(indexRelPath)) {
    let idxRes;
    try {
      idxRes = await fetchWithRetry(baseUrlFn(indexRelPath), fetchImpl, { retryDelayMs });
    } catch (err) {
      return { state: 'unreachable', indexVerified: false, reason: `index.json erişilemedi: ${err.message}` };
    }
    if (!idxRes.ok) {
      if (await isJsdelivrSizeLimit403(idxRes)) {
        return {
          state: 'size_limit_403',
          indexVerified: false,
          reason: 'index.json HTTP 403 (Package size exceeded)',
        };
      }
      return { state: 'unreachable', indexVerified: false, reason: `index.json HTTP ${idxRes.status}` };
    }

    let idx;
    try {
      idx = await idxRes.json();
    } catch (err) {
      return { state: 'corrupt', reason: `index.json parse hatası: ${err.message}` };
    }

    if (typeof idx?.contentVersion !== 'number' || idx.contentVersion < expectedVersion) {
      return { state: 'stale', indexVerified: false, version: idx?.contentVersion ?? null };
    }

    if (!appSchemas.safeParseIndex(idx)) {
      return { state: 'corrupt', reason: 'Canlı index.json uygulama şemasından geçmedi' };
    }

    byId = new Map(idx.stories.map((s) => [s.id, s]));
    for (const v of validatedCandidates) {
      if (!byId.get(v.id)) {
        return { state: 'corrupt', reason: `Canlı index.json içinde hikaye eksik: ${v.id}` };
      }
    }
    verifiedVersion = idx.contentVersion;
    verifiedSet?.add(indexRelPath);
  }

  const sizeLimitFailures = [];
  const unreachableFailures = [];

  for (const v of validatedCandidates) {
    const entry = byId?.get(v.id);
    const coverEntryPath = entry?.cover ?? v.coverRelPath;

    // Hikaye JSON
    const storyRelPath = `content/v2/stories/${v.id}.json`;
    let stJson = null;
    if (verifiedSet?.has(storyRelPath)) {
      stJson = v.story;
    } else {
      let stRes;
      try {
        stRes = await fetchWithRetry(baseUrlFn(storyRelPath), fetchImpl, { retryDelayMs });
      } catch (err) {
        unreachableFailures.push({ path: storyRelPath, reason: `Hikaye JSON erişilemedi (${v.id}): ${err.message}` });
      }
      if (stRes) {
        if (!stRes.ok) {
          if (await isJsdelivrSizeLimit403(stRes)) {
            sizeLimitFailures.push({
              path: storyRelPath,
              reason: `Hikaye JSON HTTP 403 (Package size exceeded): ${v.id}`,
            });
          } else if (isTransientCdnStatus(stRes.status) || stRes.status !== 404) {
            unreachableFailures.push({ path: storyRelPath, reason: `Hikaye JSON HTTP ${stRes.status}: ${v.id}` });
          } else {
            return { state: 'corrupt', reason: `Hikaye JSON HTTP ${stRes.status}: ${v.id}` };
          }
        } else {
          try {
            stJson = await stRes.json();
          } catch {
            return { state: 'corrupt', reason: `Hikaye JSON bozuk: ${v.id}` };
          }
          if (!appSchemas.safeParseStory(stJson)) {
            return { state: 'corrupt', reason: `Canlı hikaye şema hatası: ${v.id}` };
          }
          for (const lvl of REQUIRED_LEVELS) {
            if (!stJson.levels?.[lvl]) {
              return { state: 'corrupt', reason: `Canlı hikayede seviye eksik: ${v.id}/${lvl}` };
            }
          }
          verifiedSet?.add(storyRelPath);
        }
      }
    }

    // Kapak WebP
    const coverRelPath = `content/v2/${coverEntryPath}`;
    if (!verifiedSet?.has(coverRelPath)) {
      let covRes;
      try {
        covRes = await fetchWithRetry(baseUrlFn(coverRelPath), fetchImpl, { retryDelayMs });
      } catch (err) {
        unreachableFailures.push({ path: coverRelPath, reason: `Kapak erişilemedi (${coverEntryPath}): ${err.message}` });
      }
      if (covRes) {
        if (!covRes.ok) {
          if (await isJsdelivrSizeLimit403(covRes)) {
            sizeLimitFailures.push({
              path: coverRelPath,
              reason: `Kapak HTTP 403 (Package size exceeded): ${coverEntryPath}`,
            });
          } else if (isTransientCdnStatus(covRes.status) || covRes.status !== 404) {
            unreachableFailures.push({ path: coverRelPath, reason: `Kapak HTTP ${covRes.status}: ${coverEntryPath}` });
          } else {
            return { state: 'corrupt', reason: `Kapak HTTP ${covRes.status}: ${coverEntryPath}` };
          }
        } else {
          const covBuf = Buffer.from(await covRes.arrayBuffer());
          if (covBuf.length === 0 || !hasValidWebpHeader(covBuf)) {
            return { state: 'corrupt', reason: `Kapak geçersiz WebP: ${coverEntryPath}` };
          }
          verifiedSet?.add(coverRelPath);
        }
      }
    }

    // 5 seviye MP3 + timings
    const levelsSource = stJson ?? v.story;
    for (const lvl of REQUIRED_LEVELS) {
      const lv = levelsSource?.levels?.[lvl];
      if (!lv) {
        return { state: 'corrupt', reason: `Canlı hikayede seviye eksik: ${v.id}/${lvl}` };
      }

      const mp3RelPath = `content/${lv.audio}`;
      if (!verifiedSet?.has(mp3RelPath)) {
        const mp3Check = await verifyRemoteMp3(baseUrlFn(mp3RelPath), fetchImpl, { retryDelayMs });
        if (mp3Check.ok) {
          verifiedSet?.add(mp3RelPath);
        } else if (mp3Check.state === 'corrupt') {
          return { state: 'corrupt', reason: `MP3 hatası (${v.id}/${lvl}): ${mp3Check.reason}` };
        } else if (mp3Check.state === 'size_limit_403') {
          sizeLimitFailures.push({ path: mp3RelPath, reason: `MP3 hatası (${v.id}/${lvl}): ${mp3Check.reason}` });
        } else {
          unreachableFailures.push({ path: mp3RelPath, reason: `MP3 hatası (${v.id}/${lvl}): ${mp3Check.reason}` });
        }
      }

      const timRelPath = `content/${lv.wordTimings}`;
      if (!verifiedSet?.has(timRelPath)) {
        let timRes;
        try {
          timRes = await fetchWithRetry(baseUrlFn(timRelPath), fetchImpl, { retryDelayMs });
        } catch (err) {
          unreachableFailures.push({
            path: timRelPath,
            reason: `Timings erişilemedi (${v.id}/${lvl}): ${err.message}`,
          });
        }
        if (timRes) {
          if (!timRes.ok) {
            if (await isJsdelivrSizeLimit403(timRes)) {
              sizeLimitFailures.push({
                path: timRelPath,
                reason: `Timings HTTP 403 (Package size exceeded): ${v.id}/${lvl}`,
              });
            } else if (isTransientCdnStatus(timRes.status) || timRes.status !== 404) {
              unreachableFailures.push({
                path: timRelPath,
                reason: `Timings HTTP ${timRes.status}: ${v.id}/${lvl}`,
              });
            } else {
              return { state: 'corrupt', reason: `Timings HTTP ${timRes.status}: ${v.id}/${lvl}` };
            }
          } else {
            try {
              const timJson = await timRes.json();
              if (!Array.isArray(timJson) || timJson.length === 0) {
                return { state: 'corrupt', reason: `Timings boş veya geçersiz: ${v.id}/${lvl}` };
              }
            } catch {
              return { state: 'corrupt', reason: `Timings JSON bozuk: ${v.id}/${lvl}` };
            }
            verifiedSet?.add(timRelPath);
          }
        }
      }
    }
  }

  if (unreachableFailures.length > 0) {
    return {
      state: 'unreachable',
      indexVerified: true,
      version: verifiedVersion,
      reason: unreachableFailures[0].reason,
      failedPaths: [...unreachableFailures, ...sizeLimitFailures].map((f) => f.path),
    };
  }

  if (sizeLimitFailures.length > 0) {
    return {
      state: 'size_limit_403',
      indexVerified: true,
      version: verifiedVersion,
      reason: sizeLimitFailures[0].reason,
      failedCount: sizeLimitFailures.length,
      failedPaths: sizeLimitFailures.map((f) => f.path),
    };
  }

  return { state: 'ok', indexVerified: true, version: verifiedVersion };
}

export async function runWeeklyPublish(opts = {}) {
  const {
    rootDir = DEFAULT_ROOT,
    queuePath = null,
    reportPath = null,
    dryRun = false,
    count = 7,
    forceSameWeek = false,
    noPush = false,
    noCdnVerify = false,
    verifyTimeoutSec = 1800,
    pollIntervalSec = 15,
    branch = 'main',
    issueTitle = 'Lymia Haftalık Rapor',
    ids = null,
    strict = true,
    selectOnly = false,
    nowDate = new Date(),
    fetchImpl = globalThis.fetch,
    checkAudioFiles = true,
    checkFfprobe = true,
  } = opts;

  const qPath = queuePath || path.join(rootDir, 'pipeline', 'otomasyon', 'kuyruk.json');
  const rPath = reportPath || path.join(rootDir, 'qa', 'otomasyon', 'last-publish-report.json');
  const indexPath = path.join(rootDir, 'content', 'v2', 'index.json');
  const now = istanbulNow(nowDate);

  if (!existsSync(qPath)) {
    throw new Error(`Kuyruk dosyası bulunamadı: ${qPath} (önce kuyruk-olustur.mjs çalıştırılmalı)`);
  }
  if (!existsSync(indexPath)) {
    throw new Error(`Katalog index dosyası bulunamadı: ${indexPath}`);
  }

  const queue = JSON.parse(readFileSync(qPath, 'utf8'));
  const oldIndex = JSON.parse(readFileSync(indexPath, 'utf8'));
  const oldIndexIds = new Set(oldIndex.stories.map((s) => s.id));

  // Adım 1: Aynı hafta koruması
  const guard = checkSameWeekGuard(queue, now.weekKey, forceSameWeek);
  if (guard.blocked) {
    const rem = countRemaining(queue.stories);
    const report = {
      status: 'skipped_same_week',
      dryRun,
      weekKey: now.weekKey,
      date: now.date,
      timestamp: now.iso,
      issueTitle,
      oldContentVersion: oldIndex.contentVersion,
      newContentVersion: oldIndex.contentVersion,
      publishedStories: [],
      rejectedStories: rem.rejected,
      cdnStatus: 'Atlandı (aynı hafta)',
      remainingReady: rem.ready,
      remainingPendingCover: rem.pendingCover,
      weeksRemaining: Math.floor(rem.ready / Math.max(1, count)),
      stockLowWarning: rem.ready < 14,
      userActionRequired: 'Yok',
      message: guard.reason,
    };
    if (!selectOnly) saveReport(rPath, report);
    return { exitCode: 0, report, selectedIds: [] };
  }

  // Adım 2: Haftalık seçki
  let selectedCandidates;
  if (Array.isArray(ids) && ids.length > 0) {
    const byId = new Map(queue.stories.map((s) => [s.id, s]));
    selectedCandidates = ids.map((id) => byId.get(id) ?? { id, title: id, genre: 'classic', author: null, cover: null, status: 'hazır' });
  } else {
    const readyStories = queue.stories.filter((s) => s.status === 'hazır' && !oldIndexIds.has(s.id));
    if (readyStories.length === 0) {
      const rem = countRemaining(queue.stories);
      const report = {
        status: 'no_ready_stories',
        dryRun,
        weekKey: now.weekKey,
        date: now.date,
        timestamp: now.iso,
        issueTitle,
        oldContentVersion: oldIndex.contentVersion,
        newContentVersion: oldIndex.contentVersion,
        publishedStories: [],
        rejectedStories: rem.rejected,
        cdnStatus: 'Yayın yapılmadı (hazır hikaye yok)',
        remainingReady: 0,
        remainingPendingCover: rem.pendingCover,
        weeksRemaining: 0,
        stockLowWarning: true,
        userActionRequired:
          rem.pendingCover > 0
            ? `${rem.pendingCover} hikaye kapak bekliyor; kapak üretimi veya yeni stok gerekiyor.`
            : 'Yeni hikaye stoğu üretilmesi gerekiyor.',
        message: 'Yayına hazır hikaye bulunamadı.',
      };
      if (!selectOnly) saveReport(rPath, report);
      return { exitCode: 0, report, selectedIds: [] };
    }
    selectedCandidates = selectWeeklyBatch(readyStories, count);
  }

  const selectedIds = selectedCandidates.map((s) => s.id);
  if (selectOnly) {
    return {
      exitCode: 0,
      selectedIds,
      weekKey: now.weekKey,
      skipped: false,
      audioPatterns: selectedIds.map((id) => `/content/audio/*/${id}.*`),
    };
  }

  // Adım 3: Aday doğrulama
  const validated = [];
  const failedCandidates = [];
  for (const cand of selectedCandidates) {
    if (oldIndexIds.has(cand.id)) {
      failedCandidates.push({ id: cand.id, title: cand.title, errors: ['Hikaye zaten content/v2/index.json içinde mevcut'] });
      continue;
    }
    const v = validateCandidate(cand.id, rootDir, appSchemas, {
      coverRelPath: cand.cover,
      checkAudioFiles,
      checkFfprobe,
    });
    if (!v.ok) {
      failedCandidates.push({ id: cand.id, title: cand.title ?? v.story?.title ?? cand.id, errors: v.errors });
    } else {
      validated.push({ ...v, queueItem: cand });
    }
  }

  if (failedCandidates.length > 0 && (strict || validated.length === 0)) {
    const rem = countRemaining(queue.stories);
    const reasonText = failedCandidates
      .map((f) => `${f.id}: ${f.errors.join(', ')}`)
      .join(' | ');
    const report = {
      status: 'validation_failed',
      dryRun,
      weekKey: now.weekKey,
      date: now.date,
      timestamp: now.iso,
      issueTitle,
      oldContentVersion: oldIndex.contentVersion,
      newContentVersion: oldIndex.contentVersion,
      publishedStories: [],
      failedCandidates,
      rejectedStories: [
        ...rem.rejected,
        ...failedCandidates.map((f) => ({ id: f.id, title: f.title, reason: f.errors[0] })),
      ],
      cdnStatus: 'Doğrulama başarısız (canlıya dokunulmadı)',
      remainingReady: rem.ready,
      remainingPendingCover: rem.pendingCover,
      weeksRemaining: Math.floor(rem.ready / Math.max(1, count)),
      stockLowWarning: rem.ready < 14,
      userActionRequired: `Bozuk adayları düzelt: ${failedCandidates.map((f) => f.id).join(', ')}`,
      error: `Aday doğrulama başarısız: ${reasonText}`,
    };
    saveReport(rPath, report);
    return { exitCode: 1, report, selectedIds };
  }

  // Adım 4: Bellek içi katalog güncellemesi ve diff doğrulaması
  const publishedIds = validated.map((v) => v.id);
  const newIndex = structuredClone(oldIndex);
  let maxOrder = Math.max(0, ...newIndex.stories.map((s) => s.order ?? 0));
  for (const v of validated) {
    newIndex.stories.push(buildCatalogEntry(v.story, v.coverRelPath, ++maxOrder));
  }
  newIndex.contentVersion = oldIndex.contentVersion + 1;
  newIndex.updatedAt = now.date;

  const diffCheck = verifyCatalogDiff(oldIndex, newIndex, publishedIds, appSchemas);
  if (!diffCheck.ok) {
    const rem = countRemaining(queue.stories);
    const report = {
      status: 'error',
      dryRun,
      weekKey: now.weekKey,
      date: now.date,
      timestamp: now.iso,
      issueTitle,
      oldContentVersion: oldIndex.contentVersion,
      newContentVersion: oldIndex.contentVersion,
      publishedStories: [],
      rejectedStories: rem.rejected,
      cdnStatus: 'Katalog fark kontrolü başarısız (canlıya dokunulmadı)',
      remainingReady: rem.ready,
      remainingPendingCover: rem.pendingCover,
      weeksRemaining: Math.floor(rem.ready / Math.max(1, count)),
      stockLowWarning: rem.ready < 14,
      userActionRequired: 'Katalog şemasını incele.',
      error: `verifyCatalogDiff başarısız: ${diffCheck.errors.join('; ')}`,
    };
    saveReport(rPath, report);
    return { exitCode: 1, report, selectedIds: publishedIds };
  }

  const v1Check = checkV1Untouched(rootDir);
  if (!v1Check.ok) {
    const rem = countRemaining(queue.stories);
    const report = {
      status: 'error',
      dryRun,
      weekKey: now.weekKey,
      date: now.date,
      timestamp: now.iso,
      issueTitle,
      oldContentVersion: oldIndex.contentVersion,
      newContentVersion: oldIndex.contentVersion,
      publishedStories: [],
      rejectedStories: rem.rejected,
      cdnStatus: 'v1 dosyalarında değişiklik tespit edildi',
      remainingReady: rem.ready,
      remainingPendingCover: rem.pendingCover,
      weeksRemaining: Math.floor(rem.ready / Math.max(1, count)),
      stockLowWarning: rem.ready < 14,
      userActionRequired: 'v1 içerik farkını temizle.',
      error: `v1 içerik dosyaları temiz değil: ${v1Check.diff}`,
    };
    saveReport(rPath, report);
    return { exitCode: 1, report, selectedIds: publishedIds };
  }

  const publishedSummaries = validated.map((v) => ({
    id: v.id,
    title: v.story.title,
    genre: v.story.genre,
    author: v.queueItem?.author ?? null,
    cover: v.coverRelPath,
  }));
  const remAfter = countRemaining(queue.stories, publishedIds);

  // Adım 5: Dry-run çıkışı (dosyalara dokunmaz)
  if (dryRun) {
    const report = {
      status: 'dry_run_ok',
      dryRun: true,
      weekKey: now.weekKey,
      date: now.date,
      timestamp: now.iso,
      issueTitle,
      oldContentVersion: oldIndex.contentVersion,
      newContentVersion: newIndex.contentVersion,
      publishedStories: publishedSummaries,
      rejectedStories: remAfter.rejected,
      validation: 'PASS',
      catalogDiff: 'PASS',
      v1Untouched: true,
      cdnStatus: 'Deneme modu (canlıya yazılmadı)',
      remainingReady: remAfter.ready,
      remainingPendingCover: remAfter.pendingCover,
      weeksRemaining: Math.floor(remAfter.ready / Math.max(1, count)),
      stockLowWarning: remAfter.ready < 14,
      userActionRequired: remAfter.ready < 14 ? 'Yeni hikaye stoğu üretimi planla.' : 'Yok',
    };
    saveReport(rPath, report);
    return { exitCode: 0, report, selectedIds: publishedIds };
  }

  // Adım 6: Canlı yazım + kuyruk güncelleme
  writeFileSync(indexPath, JSON.stringify(newIndex, null, 2) + '\n');

  const pubSet = new Set(publishedIds);
  const newQueue = {
    ...queue,
    updatedAt: now.iso,
    lastPublishedWeek: now.weekKey,
    lastPublishedAt: now.iso,
    stories: queue.stories.map((s) =>
      pubSet.has(s.id)
        ? {
            ...s,
            status: 'yayında',
            cover: validated.find((v) => v.id === s.id)?.coverRelPath ?? s.cover,
            publishedAt: now.iso,
            publishedWeek: now.weekKey,
            reason: null,
          }
        : s,
    ),
  };
  writeFileSync(qPath, JSON.stringify(newQueue, null, 2) + '\n');

  // v1 hâlâ temiz mi son kontrol
  const v1Post = checkV1Untouched(rootDir);
  if (!v1Post.ok) {
    throw new Error(`Yazım sonrası v1 farkı oluştu: ${v1Post.diff}`);
  }

  // Git commit + push
  if (!noPush) {
    const relQueue = path.relative(rootDir, qPath);
    const addRes = runGit(['add', 'content/v2/index.json', relQueue], rootDir);
    if (addRes.status !== 0) {
      throw new Error(`git add başarısız: ${addRes.stderr}`);
    }
    const commitMsg = `content(v2): haftalik yayin +${publishedIds.length} hikaye (${publishedIds.join(', ')}) contentVersion ${newIndex.contentVersion} [${now.weekKey}]`;
    const commitRes = runGit(['commit', '-m', commitMsg], rootDir);
    if (commitRes.status !== 0) {
      throw new Error(`git commit başarısız: ${commitRes.stderr || commitRes.stdout}`);
    }
    const pushRes = runGit(['push', 'origin', branch], rootDir);
    if (pushRes.status !== 0) {
      throw new Error(`git push başarısız: ${pushRes.stderr || pushRes.stdout}`);
    }
  }

  // Adım 7 & 8: jsDelivr purge + canlı CDN doğrulama
  let status = 'published';
  let cdnStatus = noPush || noCdnVerify ? 'Atlandı (--no-push/--no-cdn-verify)' : 'Geçti';
  let finalVersion = newIndex.contentVersion;
  let errorMsg = null;

  if (!noPush && !noCdnVerify) {
    const slug = detectRepoSlug(rootDir);
    const cdn = buildCdnUrls({ ...slug, branch });
    const assetPaths = collectPublishAssetPaths(validated);

    await purgeAssets(cdn, assetPaths, fetchImpl);

    const deadline = Date.now() + verifyTimeoutSec * 1000;
    let rawVerified = false;
    let lastRawState = { state: 'stale' };
    let lastCdnState = { state: 'stale' };
    let pollCycle = 0;
    let cdnSizeLimitPolls = 0;
    const rawVerifiedSet = new Set();
    const cdnVerifiedSet = new Set();

    while (true) {
      pollCycle += 1;

      if (!rawVerified) {
        lastRawState = await verifyRemoteRelease(cdn.raw, newIndex.contentVersion, validated, fetchImpl, {
          verifiedSet: rawVerifiedSet,
        });
        if (lastRawState.state === 'ok') {
          rawVerified = true;
        } else if (lastRawState.state === 'corrupt') {
          // Raw üzerinde bozuk dosya -> otomatik geri alma
          const rb = await runRollback({
            rootDir,
            queuePath: qPath,
            ids: publishedIds,
            reason: `canli raw dogrulama hatasi: ${lastRawState.reason}`,
            branch,
            noPush,
            fetchImpl,
          });
          status = 'rolled_back';
          finalVersion = rb.newContentVersion;
          cdnStatus = `Bozuk dosya tespit edildi, geri alındı (${lastRawState.reason})`;
          errorMsg = `Canlı raw doğrulama hatası, geri alındı: ${lastRawState.reason}`;
          break;
        }
      }

      lastCdnState = await verifyRemoteRelease(cdn.jsdelivr, newIndex.contentVersion, validated, fetchImpl, {
        verifiedSet: cdnVerifiedSet,
      });
      if (lastCdnState.state === 'ok') {
        status = 'published';
        cdnStatus = `Geçti (jsDelivr v${lastCdnState.version}, ${publishedIds.length} hikaye + kapak + 5 seviye ses/timings doğrulandı)`;
        break;
      }

      if (lastCdnState.state === 'corrupt') {
        // Yeni sürüm jsDelivr'a geldi ama dosya/şema bozuk -> otomatik geri alma
        const rb = await runRollback({
          rootDir,
          queuePath: qPath,
          ids: publishedIds,
          reason: `canli CDN bozuk icerik: ${lastCdnState.reason}`,
          branch,
          noPush,
          fetchImpl,
        });
        status = 'rolled_back';
        finalVersion = rb.newContentVersion;
        cdnStatus = `Bozuk içerik tespit edildi, geri alındı (${lastCdnState.reason})`;
        errorMsg = `Canlı jsDelivr doğrulama hatası, geri alındı: ${lastCdnState.reason}`;
        break;
      }

      if (lastCdnState.state === 'size_limit_403' && lastCdnState.indexVerified) {
        cdnSizeLimitPolls += 1;
        if (rawVerified && cdnSizeLimitPolls >= 2) {
          const ver = lastCdnState.version ?? newIndex.contentVersion;
          status = 'published';
          cdnStatus = `Geçti (jsDelivr v${ver} + raw.githubusercontent.com yedeği; jsDelivr 50MB paket sınırı nedeniyle birkaç varlık mirror ile doğrulandı)`;
          break;
        }
      } else {
        cdnSizeLimitPolls = 0;
      }

      if (Date.now() >= deadline) {
        if (
          rawVerified &&
          (lastCdnState.state === 'stale' ||
            lastCdnState.state === 'unreachable' ||
            lastCdnState.state === 'size_limit_403')
        ) {
          // Yalnızca jsDelivr eski sürümde veya geçici erişim gecikmesinde kaldı, raw sağlam -> GERİ ALMA YAPMA!
          status = 'published_cdn_delay';
          cdnStatus =
            'Önbellek/CDN erişim gecikmesi (raw.githubusercontent.com doğrulandı, jsDelivr: ' +
            (lastCdnState.reason || lastCdnState.state) +
            ')';
        } else {
          status = 'error';
          cdnStatus = `Doğrulama zaman aşımı (raw=${lastRawState.state}, jsDelivr=${lastCdnState.state})`;
          errorMsg = `Canlı doğrulama zaman aşımı: raw=${lastRawState.state} (${lastRawState.reason ?? ''}), jsDelivr=${lastCdnState.state}`;
        }
        break;
      }

      await sleep(pollIntervalSec * 1000);
      if (pollCycle % 4 === 0) {
        const toPurge = assetPaths.filter((p) => !cdnVerifiedSet.has(p));
        await purgeAssets(cdn, toPurge.length > 0 ? toPurge : assetPaths, fetchImpl);
      }
    }
  }

  const finalRem =
    status === 'rolled_back'
      ? countRemaining(JSON.parse(readFileSync(qPath, 'utf8')).stories)
      : remAfter;

  const report = {
    status,
    dryRun: false,
    weekKey: now.weekKey,
    date: now.date,
    timestamp: now.iso,
    issueTitle,
    oldContentVersion: oldIndex.contentVersion,
    newContentVersion: finalVersion,
    publishedStories: status === 'rolled_back' ? [] : publishedSummaries,
    rolledBackIds: status === 'rolled_back' ? publishedIds : [],
    rejectedStories: finalRem.rejected,
    cdnStatus,
    remainingReady: finalRem.ready,
    remainingPendingCover: finalRem.pendingCover,
    weeksRemaining: Math.floor(finalRem.ready / Math.max(1, count)),
    stockLowWarning: finalRem.ready < 14,
    userActionRequired:
      status === 'rolled_back'
        ? 'Otomatik geri alma yapıldı; hata günlüğünü incele.'
        : finalRem.ready < 14
          ? 'Hazır stok 14 altına düştü, yeni stok üretimi gerekiyor.'
          : 'Yok',
    ...(errorMsg ? { error: errorMsg } : {}),
  };

  saveReport(rPath, report);
  const exitCode = status === 'rolled_back' || status === 'error' ? 1 : 0;
  return { exitCode, report, selectedIds: publishedIds };
}

function parseCli(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i !== -1 ? argv[i + 1] : undefined;
  };
  return {
    rootDir: arg('--root') ? path.resolve(arg('--root')) : DEFAULT_ROOT,
    queuePath: arg('--queue') ? path.resolve(arg('--queue')) : null,
    reportPath: arg('--report') ? path.resolve(arg('--report')) : null,
    dryRun: argv.includes('--dry-run'),
    count: arg('--count') ? Number.parseInt(arg('--count'), 10) : 7,
    forceSameWeek: argv.includes('--force-same-week'),
    noPush: argv.includes('--no-push'),
    noCdnVerify: argv.includes('--no-cdn-verify'),
    verifyTimeoutSec: arg('--verify-timeout-sec') ? Number.parseInt(arg('--verify-timeout-sec'), 10) : 1800,
    pollIntervalSec: arg('--poll-interval-sec') ? Number.parseInt(arg('--poll-interval-sec'), 10) : 15,
    branch: arg('--branch') || 'main',
    issueTitle: arg('--issue-title') || 'Lymia Haftalık Rapor',
    ids: arg('--ids') ? arg('--ids').split(',').map((s) => s.trim()).filter(Boolean) : null,
    strict: !argv.includes('--no-strict'),
    selectOnly: argv.includes('--select-only'),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCli(process.argv.slice(2));
  try {
    const res = await runWeeklyPublish(opts);
    if (opts.selectOnly) {
      console.log(
        JSON.stringify({
          skipped: res.selectedIds.length === 0,
          weekKey: res.weekKey ?? res.report?.weekKey,
          reason: res.report?.message ?? null,
          selectedIds: res.selectedIds,
          audioPatterns: res.audioPatterns ?? [],
        }),
      );
      process.exit(0);
    }
    const r = res.report;
    console.log(
      `[${r.status}] hafta=${r.weekKey} | sürüm=${r.oldContentVersion}->${r.newContentVersion} | yayın=${r.publishedStories.length} | kalan=${r.remainingReady} | cdn=${r.cdnStatus}`,
    );
    if (r.error) console.error(`Hata: ${r.error}`);
    process.exit(res.exitCode);
  } catch (err) {
    console.error(`Haftalık yayın beklenmeyen hata: ${err.message}`);
    process.exit(1);
  }
}
