import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import * as appSchemas from './app-schemas.mjs';
import { runRollback } from './geri-al.mjs';
import {
  isJsdelivrSizeLimit403,
  isTransientCdnStatus,
  runWeeklyPublish,
  verifyRemoteRelease,
} from './haftalik-yayin.mjs';
import { buildQueue } from './kuyruk-olustur.mjs';
import {
  REQUIRED_LEVELS,
  applyRollbackToCatalog,
  buildCatalogEntry,
  checkSameWeekGuard,
  istanbulNow,
  selectWeeklyBatch,
  validateCandidate,
  verifyCatalogDiff,
} from './lib-yayin.mjs';
import { formatIssueComment } from './rapor-issue.mjs';

/** Minimal geçerli WebP başlığı (RIFF....WEBP) içeren küçük buffer. */
function fakeWebpBuffer(size = 256) {
  const buf = Buffer.alloc(Math.max(16, size), 0x20);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  return buf;
}

/** Geçerli sahte MP3 buffer (>1024B). */
function fakeMp3Buffer(size = 2048) {
  return Buffer.alloc(size, 0xff);
}

/** Geçerli 5 seviyeli hikaye nesnesi üretir. */
function makeStoryFixture(id, { title = `Story ${id}`, genre = 'adventure' } = {}) {
  const levels = {};
  for (const lvl of REQUIRED_LEVELS) {
    const lc = lvl.toLowerCase();
    levels[lvl] = {
      paragraphs: [
        {
          sentences: [
            { text: 'Tom walked down the quiet road.', audioStart: 0.1, audioEnd: 2.1 },
            { text: 'He found an old wooden key.', audioStart: 2.5, audioEnd: 4.5 },
          ],
        },
      ],
      audio: `audio/${lc}/${id}.mp3`,
      wordTimings: `audio/${lc}/${id}.timings.json`,
      quiz: [
        { q: 'Who walked?', options: ['Tom', 'Sam', 'Ben'], answer: 0 },
        { q: 'Where did he walk?', options: ['Hill', 'Road', 'Sea'], answer: 1 },
        { q: 'What did he find?', options: ['Cup', 'Hat', 'Key'], answer: 2 },
      ],
    };
  }
  return {
    id,
    title,
    genre,
    summary: 'Tom finds a wooden key on a quiet road.',
    coverScene: 'A boy holding a wooden key on a sunlit country lane.',
    levels,
  };
}

/** Bir temp çalışma alanı ve eksiksiz v2 hikaye/kapak/ses dosyaları hazırlar. */
function createTempWorkspace(storySpecs) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'lymia-auto-test-'));
  mkdirSync(path.join(root, 'content/v2/stories'), { recursive: true });
  mkdirSync(path.join(root, 'content/v2/covers'), { recursive: true });
  mkdirSync(path.join(root, 'pipeline/otomasyon'), { recursive: true });
  mkdirSync(path.join(root, 'qa/otomasyon'), { recursive: true });
  for (const lvl of REQUIRED_LEVELS) {
    mkdirSync(path.join(root, 'content/audio', lvl.toLowerCase()), { recursive: true });
  }

  const baseStory = makeStoryFixture('st-0001', { title: 'Existing Story', genre: 'mystery' });
  const baseCoverBuf = fakeWebpBuffer();
  const baseHash = crypto.createHash('sha256').update(baseCoverBuf).digest('hex').slice(0, 8);
  const baseCoverName = `st-0001-${baseHash}.webp`;
  writeFileSync(path.join(root, 'content/v2/covers', baseCoverName), baseCoverBuf);
  writeFileSync(path.join(root, 'content/v2/stories/st-0001.json'), JSON.stringify(baseStory, null, 2));

  const index = {
    schemaVersion: 1,
    contentVersion: 26,
    updatedAt: '2026-11-09',
    adConfig: {
      adsEnabled: true,
      nativeEveryNCards: 8,
      interstitialMinIntervalSec: 180,
      interstitialDailyCap: 8,
      interstitialStartAfterStories: 2,
      rewardedEnabled: true,
    },
    stories: [buildCatalogEntry(baseStory, `covers/${baseCoverName}`, 1)],
  };
  writeFileSync(path.join(root, 'content/v2/index.json'), JSON.stringify(index, null, 2) + '\n');

  const sources = { series: 'classics', stories: {} };

  for (const spec of storySpecs) {
    const story = spec.story ?? makeStoryFixture(spec.id, spec);
    writeFileSync(
      path.join(root, 'content/v2/stories', `${spec.id}.json`),
      JSON.stringify(story, null, 2),
    );
    sources.stories[spec.id] = { author: spec.author ?? `Author ${spec.id}` };

    if (spec.withCover !== false) {
      const buf = spec.coverBuf ?? fakeWebpBuffer(spec.coverSize ?? 256);
      const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
      const coverName = spec.coverFileName ?? `${spec.id}-${hash}.webp`;
      writeFileSync(path.join(root, 'content/v2/covers', coverName), buf);
    }

    if (spec.withAudio !== false) {
      for (const lvl of REQUIRED_LEVELS) {
        const lc = lvl.toLowerCase();
        writeFileSync(
          path.join(root, 'content/audio', lc, `${spec.id}.mp3`),
          fakeMp3Buffer(spec.mp3Size ?? 2048),
        );
        const words = ['Tom', 'walked', 'down', 'the', 'quiet', 'road', 'He', 'found', 'an', 'old', 'wooden', 'key'];
        const timings = (spec.badTimings ? words.slice(0, 5) : words).map((w, i) => ({
          word: w,
          start: Number((0.1 + i * 0.3).toFixed(3)),
          end: Number((0.35 + i * 0.3).toFixed(3)),
        }));
        writeFileSync(
          path.join(root, 'content/audio', lc, `${spec.id}.timings.json`),
          JSON.stringify(timings),
        );
      }
    }
  }

  writeFileSync(path.join(root, 'content/v2/sources.json'), JSON.stringify(sources, null, 2));
  return root;
}

describe('istanbulNow ve aynı hafta koruması', () => {
  it('UTC gece geç saati Europe/Istanbul bir sonraki güne çevirir ve ISO hafta üretir', () => {
    // 2026-11-09T22:30:00Z -> Istanbul (+03:00) 2026-11-10 Salı (2026-W46)
    const res = istanbulNow(new Date('2026-11-09T22:30:00Z'));
    assert.equal(res.date, '2026-11-10');
    assert.equal(res.weekKey, '2026-W46');
  });

  it('aynı hafta korumasını uygular ve forceSameWeek ile aşar', () => {
    const queue = { lastPublishedWeek: '2026-W46', lastPublishedAt: '2026-11-10T07:10:00Z' };
    assert.equal(checkSameWeekGuard(queue, '2026-W46', false).blocked, true);
    assert.equal(checkSameWeekGuard(queue, '2026-W46', true).blocked, false);
    assert.equal(checkSameWeekGuard(queue, '2026-W47', false).blocked, false);
  });
});

describe('buildCatalogEntry slugify ve kuyruk-olustur dinamik audit taraması', () => {
  it('aksanlı başlıkları temiz ASCII slug olarak üretir', () => {
    const cases = [
      ['Les Misérables', 'les-miserables'],
      ['Arsène Lupin', 'arsene-lupin'],
      ['Božena', 'bozena'],
    ];
    for (const [title, expectedSlug] of cases) {
      const story = makeStoryFixture('st-9300', { title });
      const entry = buildCatalogEntry(story, 'covers/st-9300-abcdef12.webp', 1);
      assert.equal(entry.slug, expectedSlug, `${title} -> ${expectedSlug}`);
    }
  });

  it('qa/classics-batch-*/batch-ids.json ve reviews/ klasörlerinden audit bilgisini dinamik okur', () => {
    const root = createTempWorkspace([
      { id: 'st-9311', title: 'Batch Pass Review' },
      { id: 'st-9312', title: 'Batch Pass Only Ids' },
      { id: 'st-9313', title: 'Batch Fail Review' },
    ]);
    try {
      const batchDir = path.join(root, 'qa', 'classics-batch-04');
      const reviewsDir = path.join(batchDir, 'reviews');
      mkdirSync(reviewsDir, { recursive: true });
      writeFileSync(
        path.join(batchDir, 'batch-ids.json'),
        JSON.stringify(['st-9311', 'st-9312', 'st-9313']),
      );
      const passLevels = Object.fromEntries(
        REQUIRED_LEVELS.map((lvl) => [lvl, { verdict: 'PASS', issues: [] }]),
      );
      const failLevels = { ...passLevels, A1: { verdict: 'FAIL', issues: ['too hard'] } };
      writeFileSync(
        path.join(reviewsDir, 'st-9311-r1.json'),
        JSON.stringify({ id: 'st-9311', round: 1, levels: failLevels }),
      );
      writeFileSync(
        path.join(reviewsDir, 'st-9311-r2.json'),
        JSON.stringify({ id: 'st-9311', round: 2, levels: passLevels }),
      );
      writeFileSync(
        path.join(reviewsDir, 'st-9313-r1.json'),
        JSON.stringify({ id: 'st-9313', round: 1, levels: failLevels }),
      );

      const { queue } = buildQueue({ rootDir: root, checkOnly: true });
      const byId = new Map(queue.stories.map((s) => [s.id, s]));
      assert.equal(byId.get('st-9311').audit, '3/3 gates + blind review PASS (r2)');
      assert.equal(byId.get('st-9312').audit, '3/3 gates + blind review PASS');
      assert.equal(byId.get('st-9313').audit, null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('selectWeeklyBatch çeşitlilik seçimi', () => {
  it('aynı yazardan en fazla 2 ve aynı türden en fazla 2 kuralını uygular', () => {
    const pool = [
      { id: 'st-1', author: 'A', genre: 'classic' },
      { id: 'st-2', author: 'A', genre: 'classic' },
      { id: 'st-3', author: 'A', genre: 'adventure' }, // A 3. kez -> atlanmalı
      { id: 'st-4', author: 'B', genre: 'classic' }, // classic 3. kez -> atlanmalı
      { id: 'st-5', author: 'B', genre: 'adventure' },
      { id: 'st-6', author: 'C', genre: 'adventure' },
      { id: 'st-7', author: 'D', genre: 'mystery' },
      { id: 'st-8', author: 'E', genre: 'mystery' },
      { id: 'st-9', author: 'F', genre: 'scifi' },
    ];
    const picked = selectWeeklyBatch(pool, 7);
    assert.equal(picked.length, 7);

    const aCounts = new Map();
    const gCounts = new Map();
    for (const s of picked) {
      aCounts.set(s.author, (aCounts.get(s.author) ?? 0) + 1);
      gCounts.set(s.genre, (gCounts.get(s.genre) ?? 0) + 1);
    }
    for (const c of aCounts.values()) assert.ok(c <= 2, 'Yazar limiti 2 aşıldı');
    for (const c of gCounts.values()) assert.ok(c <= 2, 'Tür limiti 2 aşıldı');
    assert.ok(!picked.some((s) => s.id === 'st-3'));
    assert.ok(!picked.some((s) => s.id === 'st-4'));
  });

  it('katı kural 7 yi dolduramadığında en az çakışanlarla 7 ye tamamlar', () => {
    const pool = [
      { id: 'st-1', author: 'A', genre: 'classic' },
      { id: 'st-2', author: 'B', genre: 'classic' },
      { id: 'st-3', author: 'C', genre: 'classic' },
      { id: 'st-4', author: 'D', genre: 'classic' },
      { id: 'st-5', author: 'E', genre: 'adventure' },
      { id: 'st-6', author: 'F', genre: 'adventure' },
      { id: 'st-7', author: 'G', genre: 'mystery' },
      { id: 'st-8', author: 'A', genre: 'classic' },
    ];
    const picked = selectWeeklyBatch(pool, 7);
    assert.equal(picked.length, 7);
    // İlk geçişte classic(2) + adventure(2) + mystery(1) = 5 seçilir; kalan 2 slot için C ve D (yazar=0 çakışmasız) seçilir, A değil
    assert.ok(picked.some((s) => s.id === 'st-3'));
    assert.ok(picked.some((s) => s.id === 'st-4'));
    assert.ok(!picked.some((s) => s.id === 'st-8'));
  });

  it('hazır hikaye 7 den azsa tüm uygunları döndürür', () => {
    const pool = [
      { id: 'st-1', author: 'A', genre: 'classic' },
      { id: 'st-2', author: 'B', genre: 'mystery' },
      { id: 'st-3', author: 'C', genre: 'scifi' },
    ];
    const picked = selectWeeklyBatch(pool, 7);
    assert.equal(picked.length, 3);
  });
});

describe('validateCandidate aday doğrulama', () => {
  it('eksiksiz adayı kabul eder', () => {
    const root = createTempWorkspace([{ id: 'st-9001', genre: 'adventure' }]);
    try {
      const res = validateCandidate('st-9001', root, appSchemas, { checkFfprobe: false });
      assert.equal(res.ok, true, res.errors.join('; '));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('eksik kapağı ve pending kapağı reddeder', () => {
    const root = createTempWorkspace([{ id: 'st-9002', withCover: false }]);
    try {
      const missing = validateCandidate('st-9002', root, appSchemas, { checkFfprobe: false });
      assert.equal(missing.ok, false);
      assert.ok(missing.errors.some((e) => e.includes('Kapak')));

      const pending = validateCandidate('st-9002', root, appSchemas, {
        checkFfprobe: false,
        coverRelPath: 'covers/st-9002-pending.webp',
      });
      assert.equal(pending.ok, false);
      assert.ok(pending.errors.some((e) => e.includes('pending')));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('bozuk şemayı, 300KB üstü kapağı ve uyumsuz wordTimings i reddeder', () => {
    const badStory = makeStoryFixture('st-9003', { genre: 'adventure' });
    badStory.genre = 'invalid-genre';
    delete badStory.levels.C1;

    const root = createTempWorkspace([
      { id: 'st-9003', story: badStory },
      { id: 'st-9004', coverSize: 320 * 1024 },
      { id: 'st-9005', badTimings: true },
    ]);
    try {
      const rBadSchema = validateCandidate('st-9003', root, appSchemas, { checkFfprobe: false });
      assert.equal(rBadSchema.ok, false);
      assert.ok(rBadSchema.errors.some((e) => e.includes('safeParseStory')));
      assert.ok(rBadSchema.errors.some((e) => e.includes('Eksik seviye: C1')));

      const rOversize = validateCandidate('st-9004', root, appSchemas, { checkFfprobe: false });
      assert.equal(rOversize.ok, false);
      assert.ok(rOversize.errors.some((e) => e.includes('300KB')));

      const rTimings = validateCandidate('st-9005', root, appSchemas, { checkFfprobe: false });
      assert.equal(rTimings.ok, false);
      assert.ok(rTimings.errors.some((e) => e.includes('wordTimings kelime sayısı')));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('verifyCatalogDiff ve geri alma', () => {
  it('yalnız beklenen ID eklenip contentVersion +1 arttığında geçer, eski kayıt bozulursa kalır', () => {
    const root = createTempWorkspace([{ id: 'st-9010' }]);
    try {
      const oldIdx = JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8'));
      const story = JSON.parse(readFileSync(path.join(root, 'content/v2/stories/st-9010.json'), 'utf8'));
      const valid = validateCandidate('st-9010', root, appSchemas, { checkFfprobe: false });

      const newIdx = structuredClone(oldIdx);
      newIdx.contentVersion += 1;
      newIdx.updatedAt = '2026-11-10';
      newIdx.stories.push(buildCatalogEntry(story, valid.coverRelPath, 2));

      assert.equal(verifyCatalogDiff(oldIdx, newIdx, ['st-9010'], appSchemas).ok, true);

      // Eski hikaye değiştirilirse KALDI
      const mutated = structuredClone(newIdx);
      mutated.stories[0].title = 'Degisti';
      const resMut = verifyCatalogDiff(oldIdx, mutated, ['st-9010'], appSchemas);
      assert.equal(resMut.ok, false);
      assert.ok(resMut.errors.some((e) => e.includes('Eski hikaye değiştirildi')));

      // contentVersion +1 değilse KALDI
      const badVer = structuredClone(newIdx);
      badVer.contentVersion = oldIdx.contentVersion;
      assert.equal(verifyCatalogDiff(oldIdx, badVer, ['st-9010'], appSchemas).ok, false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('geri alma hikayeleri çıkarır ve contentVersion ı YİNE +1 artırır (asla geri gitmez)', () => {
    const root = createTempWorkspace([{ id: 'st-9020' }, { id: 'st-9021' }]);
    try {
      buildQueue({ rootDir: root });
      const oldIdx = JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8'));
      const s = JSON.parse(readFileSync(path.join(root, 'content/v2/stories/st-9020.json'), 'utf8'));
      const v = validateCandidate('st-9020', root, appSchemas, { checkFfprobe: false });
      const pubIdx = structuredClone(oldIdx);
      pubIdx.contentVersion = 27;
      pubIdx.stories.push(buildCatalogEntry(s, v.coverRelPath, 2));

      const rb = applyRollbackToCatalog(pubIdx, ['st-9020'], '2026-11-10', appSchemas);
      assert.equal(rb.ok, true);
      assert.equal(rb.newIndex.contentVersion, 28);
      assert.equal(rb.newIndex.stories.length, 1);
      assert.deepEqual(rb.removedIds, ['st-9020']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('haftalik-yayin + geri-al uçtan uca entegrasyon (geçici dizin)', () => {
  it('dry-run, canlı yayın (--no-push), aynı hafta koruması, bozuk aday reddi ve geri alma çalışır', async () => {
    const specs = [
      { id: 'st-9101', genre: 'adventure', author: 'A1' },
      { id: 'st-9102', genre: 'mystery', author: 'A2' },
      { id: 'st-9103', genre: 'classic', author: 'A3' },
      { id: 'st-9104', genre: 'scifi', author: 'A4', withCover: false },
    ];
    const root = createTempWorkspace(specs);
    try {
      const qRes = buildQueue({ rootDir: root });
      assert.equal(qRes.counts.total, 4);
      assert.equal(qRes.counts['hazır'], 3);
      assert.equal(qRes.counts['kapak bekliyor'], 1);

      const nowDate = new Date('2026-11-10T07:10:00Z'); // 2026-W46

      // 1. Eksik kapaklı bozuk aday zorlanırsa reddedilir ve index.json'a dokunulmaz
      const badRun = await runWeeklyPublish({
        rootDir: root,
        ids: ['st-9104'],
        noPush: true,
        checkFfprobe: false,
        nowDate,
      });
      assert.equal(badRun.exitCode, 1);
      assert.equal(badRun.report.status, 'validation_failed');
      assert.equal(JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8')).contentVersion, 26);

      // 2. Dry-run: canlı dosyaları değiştirmez
      const dryRun = await runWeeklyPublish({
        rootDir: root,
        count: 2,
        dryRun: true,
        checkFfprobe: false,
        nowDate,
      });
      assert.equal(dryRun.exitCode, 0);
      assert.equal(dryRun.report.status, 'dry_run_ok');
      assert.equal(dryRun.report.newContentVersion, 27);
      assert.equal(JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8')).contentVersion, 26);

      // 3. Canlı yayın (--no-push): 2 hikaye yayınlanır, contentVersion 27 olur
      const liveRun = await runWeeklyPublish({
        rootDir: root,
        count: 2,
        noPush: true,
        checkFfprobe: false,
        nowDate,
      });
      assert.equal(liveRun.exitCode, 0);
      assert.equal(liveRun.report.status, 'published');
      assert.equal(liveRun.report.newContentVersion, 27);
      assert.equal(liveRun.report.publishedStories.length, 2);
      const idxAfter = JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8'));
      assert.equal(idxAfter.contentVersion, 27);
      assert.equal(idxAfter.stories.length, 3);

      // 4. Aynı hafta ikinci çalıştırma atlanır (exit 0)
      const sameWeek = await runWeeklyPublish({
        rootDir: root,
        count: 2,
        noPush: true,
        checkFfprobe: false,
        nowDate,
      });
      assert.equal(sameWeek.exitCode, 0);
      assert.equal(sameWeek.report.status, 'skipped_same_week');
      assert.equal(JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8')).contentVersion, 27);

      // 5. Geri alma: son haftayı çıkarır, contentVersion 28'e artar, hikayeler tekrar hazır olur
      const rb = await runRollback({
        rootDir: root,
        noPush: true,
        nowDate,
      });
      assert.equal(rb.oldContentVersion, 27);
      assert.equal(rb.newContentVersion, 28);
      assert.equal(rb.lastPublishedWeek, null);
      assert.equal(rb.rolledBackIds.length, 2);
      const idxRb = JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8'));
      assert.equal(idxRb.contentVersion, 28);
      assert.equal(idxRb.stories.length, 1);
      const qRb = JSON.parse(readFileSync(path.join(root, 'pipeline/otomasyon/kuyruk.json'), 'utf8'));
      assert.equal(qRb.stories.filter((s) => s.status === 'hazır').length, 3);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('verifyRemoteRelease eski sürümü stale, bozuk kapak/MP3 ü corrupt, sağlam yayını ok raporlar', async () => {
    const root = createTempWorkspace([{ id: 'st-9201' }]);
    try {
      const valid = validateCandidate('st-9201', root, appSchemas, { checkFfprobe: false });
      const oldIdx = JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8'));
      const newIdx = structuredClone(oldIdx);
      newIdx.contentVersion = 27;
      newIdx.stories.push(buildCatalogEntry(valid.story, valid.coverRelPath, 2));

      const staleFetch = async () => ({ ok: true, status: 200, json: async () => oldIdx });
      const rStale = await verifyRemoteRelease((p) => `https://ex/${p}`, 27, [valid], staleFetch);
      assert.equal(rStale.state, 'stale');

      const okFetch = async (url, init) => {
        if (url.endsWith('content/v2/index.json')) return { ok: true, status: 200, json: async () => newIdx };
        if (url.endsWith('st-9201.json')) return { ok: true, status: 200, json: async () => valid.story };
        if (url.endsWith('.webp')) return { ok: true, status: 200, arrayBuffer: async () => fakeWebpBuffer() };
        if (url.endsWith('.mp3')) {
          if (init?.method === 'HEAD') return { ok: true, status: 200, headers: new Headers({ 'content-length': '4096' }) };
          return { ok: true, status: 200, arrayBuffer: async () => fakeMp3Buffer() };
        }
        if (url.endsWith('.timings.json')) {
          return { ok: true, status: 200, json: async () => [{ word: 'Tom', start: 0.1, end: 0.3 }] };
        }
        return { ok: false, status: 404 };
      };
      const rOk = await verifyRemoteRelease((p) => `https://ex/${p}`, 27, [valid], okFetch);
      assert.equal(rOk.state, 'ok');

      const brokenCoverFetch = async (url, init) => {
        if (url.endsWith('.webp')) return { ok: false, status: 404 };
        return okFetch(url, init);
      };
      const rCorrupt = await verifyRemoteRelease((p) => `https://ex/${p}`, 27, [valid], brokenCoverFetch, {
        retryDelayMs: 0,
      });
      assert.equal(rCorrupt.state, 'corrupt');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('verifyRemoteRelease jsDelivr geçici 403/429/5xx yanıtlarını unreachable raporlar (corrupt değil), 404 ve bozuk JSON corrupt kalır', async () => {
    assert.equal(isTransientCdnStatus(403), true);
    assert.equal(isTransientCdnStatus(429), true);
    assert.equal(isTransientCdnStatus(500), true);
    assert.equal(isTransientCdnStatus(503), true);
    assert.equal(isTransientCdnStatus(404), false);
    assert.equal(isTransientCdnStatus(200), false);

    const root = createTempWorkspace([{ id: 'st-9202' }]);
    try {
      const valid = validateCandidate('st-9202', root, appSchemas, { checkFfprobe: false });
      const oldIdx = JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8'));
      const newIdx = structuredClone(oldIdx);
      newIdx.contentVersion = 27;
      newIdx.stories.push(buildCatalogEntry(valid.story, valid.coverRelPath, 2));

      const okFetch = async (url, init) => {
        if (url.endsWith('content/v2/index.json')) return { ok: true, status: 200, json: async () => newIdx };
        if (url.endsWith('st-9202.json')) return { ok: true, status: 200, json: async () => valid.story };
        if (url.endsWith('.webp')) return { ok: true, status: 200, arrayBuffer: async () => fakeWebpBuffer() };
        if (url.endsWith('.mp3')) {
          if (init?.method === 'HEAD') return { ok: true, status: 200, headers: new Headers({ 'content-length': '4096' }) };
          return { ok: true, status: 200, arrayBuffer: async () => fakeMp3Buffer() };
        }
        if (url.endsWith('.timings.json')) {
          return { ok: true, status: 200, json: async () => [{ word: 'Tom', start: 0.1, end: 0.3 }] };
        }
        return { ok: false, status: 404 };
      };

      // Her varlık türünde (story JSON, kapak WebP, MP3, timings) HTTP 403 -> unreachable (asla corrupt değil)
      for (const [label, matcher] of [
        ['story', (u) => u.endsWith('st-9202.json')],
        ['cover', (u) => u.endsWith('.webp')],
        ['mp3', (u) => u.endsWith('.mp3')],
        ['timings', (u) => u.endsWith('.timings.json')],
      ]) {
        let calls = 0;
        const fetch403 = async (url, init) => {
          if (matcher(url)) {
            calls += 1;
            return { ok: false, status: 403 };
          }
          return okFetch(url, init);
        };
        const r403 = await verifyRemoteRelease((p) => `https://cdn.jsdelivr.net/gh/x/y@main/${p}`, 27, [valid], fetch403, {
          retryDelayMs: 0,
        });
        assert.equal(r403.state, 'unreachable', `${label} HTTP 403 unreachable dönmeli`);
        assert.notEqual(r403.state, 'corrupt');
        assert.ok(calls >= 2, `${label} için 1 yeniden deneme yapılmalı (calls=${calls})`);
      }

      // İlk 403 sonrası yeniden denemede 200 gelirse yayın doğrulanmalı ('ok')
      let coverAttempts = 0;
      const flakyCoverFetch = async (url, init) => {
        if (url.endsWith('.webp')) {
          coverAttempts += 1;
          if (coverAttempts === 1) return { ok: false, status: 403 };
        }
        return okFetch(url, init);
      };
      const rRecovered = await verifyRemoteRelease((p) => `https://ex/${p}`, 27, [valid], flakyCoverFetch, {
        retryDelayMs: 0,
      });
      assert.equal(rRecovered.state, 'ok');
      assert.equal(coverAttempts, 2);

      // 429 ve 503 de unreachable olmalı
      const fetch429 = async (url, init) => {
        if (url.endsWith('.timings.json')) return { ok: false, status: 429 };
        return okFetch(url, init);
      };
      const r429 = await verifyRemoteRelease((p) => `https://ex/${p}`, 27, [valid], fetch429, { retryDelayMs: 0 });
      assert.equal(r429.state, 'unreachable');

      const fetch503 = async (url, init) => {
        if (url.endsWith('st-9202.json')) return { ok: false, status: 503 };
        return okFetch(url, init);
      };
      const r503 = await verifyRemoteRelease((p) => `https://ex/${p}`, 27, [valid], fetch503, { retryDelayMs: 0 });
      assert.equal(r503.state, 'unreachable');

      // HTTP 404 hâlâ corrupt dönmeli
      for (const matcher of [
        (u) => u.endsWith('st-9202.json'),
        (u) => u.endsWith('.webp'),
        (u) => u.endsWith('.mp3'),
        (u) => u.endsWith('.timings.json'),
      ]) {
        const fetch404 = async (url, init) => {
          if (matcher(url)) return { ok: false, status: 404 };
          return okFetch(url, init);
        };
        const r404 = await verifyRemoteRelease((p) => `https://ex/${p}`, 27, [valid], fetch404, { retryDelayMs: 0 });
        assert.equal(r404.state, 'corrupt');
      }

      // HTTP 200 ama bozuk JSON hâlâ corrupt dönmeli
      const brokenJsonFetch = async (url, init) => {
        if (url.endsWith('st-9202.json')) {
          return {
            ok: true,
            status: 200,
            json: async () => {
              throw new SyntaxError('Unexpected token');
            },
          };
        }
        return okFetch(url, init);
      };
      const rBrokenJson = await verifyRemoteRelease((p) => `https://ex/${p}`, 27, [valid], brokenJsonFetch, {
        retryDelayMs: 0,
      });
      assert.equal(rBrokenJson.state, 'corrupt');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('verifyRemoteRelease verifiedSet ile kısmi ilerlemeyi korur ve 2. turda yalnız kalan URL leri kontrol eder', async () => {
    const root = createTempWorkspace([{ id: 'st-9203' }]);
    try {
      const valid = validateCandidate('st-9203', root, appSchemas, { checkFfprobe: false });
      const oldIdx = JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8'));
      const newIdx = structuredClone(oldIdx);
      newIdx.contentVersion = 27;
      newIdx.stories.push(buildCatalogEntry(valid.story, valid.coverRelPath, 2));

      const verifiedSet = new Set();
      let round = 1;
      const requestedByRound = { 1: [], 2: [] };
      const sizeLimitBody = 'Package size exceeded the configured limit of 50 MB.';

      const partialFetch = async (url, init) => {
        requestedByRound[round].push(url);
        if (round === 1 && (url.endsWith('.webp') || url.endsWith('/c1/st-9203.mp3'))) {
          return { ok: false, status: 403, text: async () => sizeLimitBody };
        }
        if (url.endsWith('content/v2/index.json')) return { ok: true, status: 200, json: async () => newIdx };
        if (url.endsWith('st-9203.json')) return { ok: true, status: 200, json: async () => valid.story };
        if (url.endsWith('.webp')) return { ok: true, status: 200, arrayBuffer: async () => fakeWebpBuffer() };
        if (url.endsWith('.mp3')) {
          if (init?.method === 'HEAD') return { ok: true, status: 200, headers: new Headers({ 'content-length': '4096' }) };
          return { ok: true, status: 200, arrayBuffer: async () => fakeMp3Buffer() };
        }
        if (url.endsWith('.timings.json')) {
          return { ok: true, status: 200, json: async () => [{ word: 'Tom', start: 0.1, end: 0.3 }] };
        }
        return { ok: false, status: 404 };
      };

      const r1 = await verifyRemoteRelease(
        (p) => `https://cdn.jsdelivr.net/gh/x/y@main/${p}`,
        27,
        [valid],
        partialFetch,
        { retryDelayMs: 0, verifiedSet },
      );
      assert.equal(r1.state, 'size_limit_403');
      assert.equal(r1.indexVerified, true);
      assert.equal(r1.failedCount, 2);
      assert.equal(verifiedSet.has('content/v2/index.json'), true);
      assert.equal(verifiedSet.has('content/v2/stories/st-9203.json'), true);
      assert.equal(verifiedSet.has(`content/v2/${valid.coverRelPath}`), false);
      assert.equal(verifiedSet.has('content/audio/c1/st-9203.mp3'), false);
      assert.equal(verifiedSet.has('content/audio/a1/st-9203.mp3'), true);
      assert.equal(verifiedSet.size, 11); // index + story + 4 mp3 + 5 timings

      round = 2;
      const r2 = await verifyRemoteRelease(
        (p) => `https://cdn.jsdelivr.net/gh/x/y@main/${p}`,
        27,
        [valid],
        partialFetch,
        { retryDelayMs: 0, verifiedSet },
      );
      assert.equal(r2.state, 'ok');
      assert.equal(r2.version, 27);
      assert.equal(verifiedSet.size, 13);
      assert.deepEqual(
        [...new Set(requestedByRound[2])].sort(),
        [
          'https://cdn.jsdelivr.net/gh/x/y@main/content/audio/c1/st-9203.mp3',
          `https://cdn.jsdelivr.net/gh/x/y@main/content/v2/${valid.coverRelPath}`,
        ].sort(),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('Package size exceeded 403 gövdesi size_limit_403 olarak tanınır; 404 yine corrupt, düz 403 unreachable kalır', async () => {
    assert.equal(
      await isJsdelivrSizeLimit403({
        status: 403,
        text: async () => 'Package size exceeded the configured limit of 50 MB.',
      }),
      true,
    );
    assert.equal(await isJsdelivrSizeLimit403({ status: 403, text: async () => 'Forbidden' }), false);
    assert.equal(await isJsdelivrSizeLimit403({ status: 403 }), false);
    assert.equal(
      await isJsdelivrSizeLimit403({ status: 404, text: async () => 'Package size exceeded' }),
      false,
    );

    const root = createTempWorkspace([{ id: 'st-9204' }]);
    try {
      const valid = validateCandidate('st-9204', root, appSchemas, { checkFfprobe: false });
      const oldIdx = JSON.parse(readFileSync(path.join(root, 'content/v2/index.json'), 'utf8'));
      const newIdx = structuredClone(oldIdx);
      newIdx.contentVersion = 27;
      newIdx.stories.push(buildCatalogEntry(valid.story, valid.coverRelPath, 2));

      const sizeLimit403 = () => ({
        ok: false,
        status: 403,
        text: async () => 'Package size exceeded the configured limit of 50 MB.',
      });

      const okFetch = async (url, init) => {
        if (url.endsWith('content/v2/index.json')) return { ok: true, status: 200, json: async () => newIdx };
        if (url.endsWith('st-9204.json')) return { ok: true, status: 200, json: async () => valid.story };
        if (url.endsWith('.webp')) return { ok: true, status: 200, arrayBuffer: async () => fakeWebpBuffer() };
        if (url.endsWith('.mp3')) {
          if (init?.method === 'HEAD') return { ok: true, status: 200, headers: new Headers({ 'content-length': '4096' }) };
          return { ok: true, status: 200, arrayBuffer: async () => fakeMp3Buffer() };
        }
        if (url.endsWith('.timings.json')) {
          return { ok: true, status: 200, json: async () => [{ word: 'Tom', start: 0.1, end: 0.3 }] };
        }
        return { ok: false, status: 404 };
      };

      // Her varlık türünde Package size exceeded 403 -> size_limit_403 (indexVerified: true)
      for (const [label, matcher] of [
        ['story', (u) => u.endsWith('st-9204.json')],
        ['cover', (u) => u.endsWith('.webp')],
        ['mp3', (u) => u.endsWith('/b2/st-9204.mp3')],
        ['timings', (u) => u.endsWith('/b2/st-9204.timings.json')],
      ]) {
        const res = await verifyRemoteRelease(
          (p) => `https://cdn.jsdelivr.net/gh/x/y@main/${p}`,
          27,
          [valid],
          async (url, init) => (matcher(url) ? sizeLimit403() : okFetch(url, init)),
          { retryDelayMs: 0 },
        );
        assert.equal(res.state, 'size_limit_403', `${label} size_limit_403 dönmeli`);
        assert.equal(res.indexVerified, true);
      }

      // index.json'un kendisi 50MB 403 dönerse indexVerified false kalır
      const rIdxLimit = await verifyRemoteRelease(
        (p) => `https://cdn.jsdelivr.net/gh/x/y@main/${p}`,
        27,
        [valid],
        async (url, init) => (url.endsWith('index.json') ? sizeLimit403() : okFetch(url, init)),
        { retryDelayMs: 0 },
      );
      assert.equal(rIdxLimit.state, 'size_limit_403');
      assert.equal(rIdxLimit.indexVerified, false);

      // Bir varlık size_limit_403 iken başka bir varlık 404 ise hâlâ anında corrupt dönmeli
      const rMixed404 = await verifyRemoteRelease(
        (p) => `https://cdn.jsdelivr.net/gh/x/y@main/${p}`,
        27,
        [valid],
        async (url, init) => {
          if (url.endsWith('.webp')) return sizeLimit403();
          if (url.endsWith('/c1/st-9204.mp3')) return { ok: false, status: 404 };
          return okFetch(url, init);
        },
        { retryDelayMs: 0 },
      );
      assert.equal(rMixed404.state, 'corrupt');

      // Bir varlık size_limit_403 iken başka bir varlık 503 ise unreachable dönmeli
      const rMixed503 = await verifyRemoteRelease(
        (p) => `https://cdn.jsdelivr.net/gh/x/y@main/${p}`,
        27,
        [valid],
        async (url, init) => {
          if (url.endsWith('.webp')) return sizeLimit403();
          if (url.endsWith('/c1/st-9204.timings.json')) return { ok: false, status: 503 };
          return okFetch(url, init);
        },
        { retryDelayMs: 0 },
      );
      assert.equal(rMixed503.state, 'unreachable');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('rapor-issue formatIssueComment', () => {
  it('normal yayında ve düşük stokta (<14) en fazla 6 satır üretir', () => {
    const normal = formatIssueComment({
      status: 'published',
      weekKey: '2026-W46',
      newContentVersion: 27,
      publishedStories: [
        { id: 'st-0323', title: 'The Swiss Family Robinson' },
        { id: 'st-0324', title: 'The Count of Monte Cristo' },
      ],
      rejectedStories: [],
      cdnStatus: 'Geçti',
      remainingReady: 21,
      weeksRemaining: 3,
      userActionRequired: 'Yok',
    });
    assert.ok(normal.split('\n').length <= 6);
    assert.ok(!normal.includes('Uyarı:'));

    const low = formatIssueComment({
      status: 'published',
      weekKey: '2026-W50',
      newContentVersion: 31,
      publishedStories: [{ id: 'st-0350', title: 'Test' }],
      rejectedStories: [],
      cdnStatus: 'Geçti',
      remainingReady: 10,
      weeksRemaining: 1,
      userActionRequired: 'Yeni stok üret.',
    });
    assert.ok(low.split('\n').length <= 6);
    assert.ok(low.includes('Uyarı: Hazır stok 14 altına düştü'));

    const err = formatIssueComment(
      { status: 'rolled_back', weekKey: '2026-W50', newContentVersion: 32, remainingReady: 10 },
      'Canlı MP3 404 döndü',
    );
    assert.ok(err.split('\n').length <= 6);
    assert.ok(err.includes('Hata (2026-W50)'));
    assert.ok(err.includes('Otomatik geri alındı'));
  });
});
