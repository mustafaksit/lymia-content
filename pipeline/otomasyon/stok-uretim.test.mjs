import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { REQUIRED_LEVELS } from './lib-yayin.mjs';
import {
  LSS_AVOID_BLOCK,
  LSS_STYLE_BLOCK,
  REVIEWER_NAMES,
  VALID_GENRES,
  appendPendingCoverPrompt,
  buildLssCoverPrompt,
  checkCollision,
  evaluateGateReport,
  loadExistingCorpus,
  loadState,
  parseReviewerOutput,
  runFourReviewers,
  runReviewLoop,
  runStockProduction,
  saveState,
  shuffleStoryQuizInPlace,
  validateCandidateEligibility,
} from './stok-uretim.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function makeStoryObj(id, title = 'Dick Whittington and His Cat', genre = 'classic') {
  const levels = {};
  for (const lvl of REQUIRED_LEVELS) {
    const lc = lvl.toLowerCase();
    levels[lvl] = {
      paragraphs: [
        {
          sentences: [
            { text: 'Dick walked to London with hope.', audioStart: 0, audioEnd: 0 },
            { text: 'He bought a clever cat.', audioStart: 0, audioEnd: 0 },
          ],
        },
      ],
      audio: `audio/${lc}/${id}.mp3`,
      wordTimings: `audio/${lc}/${id}.timings.json`,
      quiz: [
        { q: 'Where did Dick walk?', options: ['London', 'Paris', 'Rome'], answer: 0 },
        { q: 'What did Dick buy?', options: ['A dog', 'A cat', 'A bird'], answer: 1 },
        { q: 'How did Dick feel?', options: ['Angry', 'Tired', 'Hopeful'], answer: 2 },
      ],
    };
  }
  return {
    id,
    title,
    genre,
    summary: 'A poor boy travels to London and finds fortune with his clever cat.',
    coverScene: 'A cheerful boy stands on a sunny London hill beside a friendly cat.',
    levels,
  };
}

function makeTempWorkspace({ readyCount = 0 } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'lymia-stok-test-'));
  mkdirSync(path.join(root, 'content', 'v2', 'stories'), { recursive: true });
  mkdirSync(path.join(root, 'content', 'v2', 'covers'), { recursive: true });
  mkdirSync(path.join(root, 'pipeline', 'otomasyon'), { recursive: true });
  mkdirSync(path.join(root, 'qa', 'otomasyon'), { recursive: true });

  writeFileSync(
    path.join(root, 'content', 'v2', 'index.json'),
    JSON.stringify(
      {
        schemaVersion: 2,
        contentVersion: 1,
        updatedAt: '2026-12-24',
        adConfig: {
          adsEnabled: true,
          nativeEveryNCards: 6,
          interstitialMinIntervalSec: 180,
          interstitialDailyCap: 4,
          interstitialStartAfterStories: 2,
          rewardedEnabled: true,
        },
        stories: [
          {
            id: 'st-0300',
            slug: 'the-three-golden-apples',
            title: 'The Three Golden Apples',
            summary: 'Hercules seeks three golden apples from a distant garden.',
            genre: 'classic',
            levels: REQUIRED_LEVELS,
            wordCount: { A1: 260, A2: 420, B1: 680, B2: 980, C1: 1300 },
            minutes: { A1: 2, A2: 3, B1: 5, B2: 8, C1: 10 },
            cover: 'covers/st-0300-abcdef01.webp',
            isNew: false,
            order: 1,
          },
        ],
      },
      null,
      2,
    ),
  );
  writeFileSync(
    path.join(root, 'content', 'v2', 'sources.json'),
    JSON.stringify(
      {
        stories: {
          'st-0300': {
            title: 'The Three Golden Apples',
            work: 'A Wonder-Book: The Three Golden Apples',
            author: 'Nathaniel Hawthorne',
            firstPublished: 1852,
            genre: 'classic',
            episode: 'Hercules travels west to fetch three golden apples.',
            names: ['Hercules', 'Atlas'],
            keyTerms: ['apples', 'garden', 'giant'],
            fourPlus: 'Uygun.',
            batch: 'classics-batch-03',
          },
        },
      },
      null,
      2,
    ),
  );

  const queueStories = [];
  for (let i = 0; i < readyCount; i += 1) {
    const id = `st-${String(301 + i).padStart(4, '0')}`;
    queueStories.push({
      id,
      title: `Ready Story ${i + 1}`,
      genre: 'classic',
      author: 'Test Author',
      status: 'hazır',
      cover: `covers/${id}-11223344.webp`,
      audio: true,
      audit: 'ok',
      publishedAt: null,
      publishedWeek: null,
      reason: null,
    });
  }
  writeFileSync(
    path.join(root, 'pipeline', 'otomasyon', 'kuyruk.json'),
    JSON.stringify({ updatedAt: '2026-12-24T00:00:00Z', stories: queueStories }, null, 2),
  );

  const pool = {
    candidates: [
      {
        title: 'Dick Whittington and His Cat',
        work: 'English Fairy Tales: Whittington and His Cat',
        author: 'Joseph Jacobs',
        year: 1890,
        sourceUrl: 'https://www.gutenberg.org/ebooks/7439',
        genre: 'classic',
        episode: 'A poor orphan walks to London and finds fortune through his cat.',
        names: ['Dick Whittington', 'Dick', 'Mr. Fitzwarren', 'London'],
        keyTerms: ['cat', 'mayor', 'bells', 'ship', 'mice'],
        fourPlus: 'Tamamen 4+ uygun.',
      },
      {
        title: 'The Snowman',
        work: 'Sneemanden (The Snowman)',
        author: 'Hans Christian Andersen',
        year: 1861,
        sourceUrl: 'https://www.gutenberg.org/ebooks/1597',
        genre: 'classic',
        episode: 'A garden snowman admires a warm indoor stove until spring melts him.',
        names: [],
        keyTerms: ['snowman', 'stove', 'frost', 'yard', 'poker'],
        fourPlus: 'Tamamen 4+ uygun.',
      },
    ],
  };
  writeFileSync(path.join(root, 'pipeline', 'otomasyon', 'aday-havuzu.json'), JSON.stringify(pool, null, 2));

  return root;
}

describe('aday-havuzu.json doğrulaması', () => {
  it('en az 20 aday içerir, hepsi 1929 öncesi / anonim, zorunlu alanlar tam ve mevcut 300 hikaye ile 0 çakışma', () => {
    const poolPath = path.join(REPO_ROOT, 'pipeline', 'otomasyon', 'aday-havuzu.json');
    const pool = JSON.parse(readFileSync(poolPath, 'utf8'));
    const copyright = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'pipeline', 'classics', 'copyright-terms.json'), 'utf8'),
    ).terms;

    assert.ok(Array.isArray(pool.candidates), 'candidates dizi olmalı');
    assert.ok(
      pool.candidates.length >= 20,
      `En az 20 aday bekleniyor, bulunan: ${pool.candidates.length}`,
    );

    const corpus = loadExistingCorpus(REPO_ROOT);
    assert.ok(corpus.length >= 300, `Mevcut korpus en az 300 hikaye olmalı, bulunan: ${corpus.length}`);

    const genresSeen = new Set();
    const seenCandidates = [];

    for (const cand of pool.candidates) {
      const elig = validateCandidateEligibility(cand);
      assert.equal(elig.ok, true, `"${cand.title}" uygunluk hatası: ${elig.errors.join('; ')}`);
      assert.ok(VALID_GENRES.has(cand.genre), `Geçersiz tür: ${cand.genre}`);
      genresSeen.add(cand.genre);

      // Mevcut 300 hikaye ile 0 çakışma
      const col = checkCollision(cand, corpus);
      assert.equal(col.ok, true, `"${cand.title}" mevcut katalogla çakıştı: ${col.collisions.join('; ')}`);

      // Havuz içi 0 çakışma
      const selfCol = checkCollision(cand, seenCandidates);
      assert.equal(
        selfCol.ok,
        true,
        `"${cand.title}" havuzdaki başka adayla çakıştı: ${selfCol.collisions.join('; ')}`,
      );
      seenCandidates.push({ id: `pool-${seenCandidates.length}`, ...cand });

      // Telifli film terimi 0 eşleşme
      const checkText = [cand.title, cand.work, ...(cand.names || []), ...(cand.keyTerms || [])].join(' ');
      for (const term of copyright) {
        const re = new RegExp(`(?<![A-Za-z])${term.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`, 'i');
        assert.equal(
          re.test(checkText),
          false,
          `"${cand.title}" telif terimi içeriyor: ${term.term} (${term.work})`,
        );
      }
    }

    assert.ok(genresSeen.size >= 5, `Tür çeşitliliği en az 5 olmalı, bulunan: ${[...genresSeen].join(', ')}`);
  });
});

describe('Uygunluk ve çakışma kuralları', () => {
  it('1929 ve sonrası ile ülke telif istisnalarını (Peter Pan, Winnie-the-Pooh) reddeder', () => {
    const base = {
      title: 'Test Tale',
      work: 'Test Work',
      author: 'Someone',
      year: 1929,
      sourceUrl: 'https://www.gutenberg.org/ebooks/1',
      genre: 'classic',
      episode: 'A test episode.',
      names: [],
      keyTerms: ['a', 'b', 'c'],
      fourPlus: 'Uygun.',
    };
    assert.equal(validateCandidateEligibility(base).ok, false);
    assert.equal(
      validateCandidateEligibility({ ...base, year: 1904, title: 'Peter Pan', author: 'J. M. Barrie' }).ok,
      false,
    );
    assert.equal(
      validateCandidateEligibility({ ...base, year: 1926, title: 'Winnie-the-Pooh', author: 'A. A. Milne' }).ok,
      false,
    );
    assert.equal(
      validateCandidateEligibility({ ...base, year: null, author: 'Anonymous folk tradition' }).ok,
      true,
    );
  });

  it('başlık Jaccard >= 0.5, aynı eser ve karakter çakışmasını yakalar', () => {
    const corpus = [
      {
        id: 'st-0362',
        title: 'The Three Golden Apples',
        work: 'A Wonder-Book: The Three Golden Apples',
        summary: 'Hercules searches for three golden apples in a garden.',
        episode: 'Hercules searches for three golden apples in a garden.',
        names: ['Hercules', 'Atlas'],
      },
    ];
    // Jaccard({atalanta, golden, apples}, {three, golden, apples}) = 2/4 = 0.5
    const hitTitle = checkCollision(
      {
        title: 'Atalanta and the Golden Apples',
        work: 'Metamorphoses',
        episode: 'Atalanta runs a race.',
        names: ['Atalanta'],
      },
      corpus,
    );
    assert.equal(hitTitle.ok, false);
    assert.ok(hitTitle.collisions[0].includes('Başlık çakışması'));

    const hitChars = checkCollision(
      {
        title: 'Completely Different Title',
        work: 'Other Book',
        episode: 'Different plot altogether.',
        names: ['Hercules', 'Atlas'],
      },
      corpus,
    );
    assert.equal(hitChars.ok, false);
    assert.ok(hitChars.collisions.some((c) => c.includes('Karakter çakışması')));

    const clean = checkCollision(
      {
        title: "Atalanta's Footrace",
        work: 'Metamorphoses Book X',
        episode: 'Atalanta races Hippomenes across a bright meadow.',
        names: ['Atalanta', 'Hippomenes'],
      },
      corpus,
    );
    assert.equal(clean.ok, true);
  });
});

describe('Stok eşiği (>= 21) erken çıkış testi', () => {
  it('hazır stok >= 21 ise LLM çağırmadan hemen exitCode=0 ile çıkar; --ignore-threshold bunu aşar', async () => {
    const root = makeTempWorkspace({ readyCount: 21 });
    let llmCalls = 0;
    try {
      const res = await runStockProduction({
        rootDir: root,
        threshold: 21,
        max: 2,
        llmCall: async () => {
          llmCalls += 1;
          return '{}';
        },
        log: () => {},
      });
      assert.equal(res.status, 'threshold_met');
      assert.equal(res.exitCode, 0);
      assert.equal(res.readyCount, 21);
      assert.equal(llmCalls, 0);

      // --ignore-threshold + --dry-run ile eşiği atlar ve aday seçer
      const dryRes = await runStockProduction({
        rootDir: root,
        threshold: 21,
        ignoreThreshold: true,
        dryRun: true,
        max: 2,
        log: () => {},
      });
      assert.equal(dryRes.status, 'dry_run');
      assert.equal(dryRes.selected.length, 2);
      assert.equal(llmCalls, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('4 bağımsız denetçi ayrıştırma ve 3 tur eleme mantığı', () => {
  it('parseReviewerOutput geçerli PASS/FAIL, kod bloklu JSON ve bozuk çıktıyı doğru ayrıştırır', () => {
    const passRes = parseReviewerOutput('```json\n{"verdict":"pass","issues":[]}\n```', 'gramer');
    assert.equal(passRes.verdict, 'PASS');
    assert.equal(passRes.issues.length, 0);

    const failRes = parseReviewerOutput(
      JSON.stringify({
        verdict: 'FAIL',
        issues: [{ level: 'a1', sentence: 'He was running.', reason: 'continuous in A1', fix: 'He ran.' }],
      }),
      'seviye',
    );
    assert.equal(failRes.verdict, 'FAIL');
    assert.equal(failRes.issues[0].level, 'A1');
    assert.equal(failRes.issues[0].reviewer, 'seviye');

    const badJson = parseReviewerOutput('not json at all', 'quiz_tutarlilik');
    assert.equal(badJson.verdict, 'FAIL');
    assert.equal(badJson.parseError, true);
    assert.equal(badJson.issues.length, 1);

    const emptyFail = parseReviewerOutput('{"verdict":"FAIL","issues":[]}', 'guvenlik_telif');
    assert.equal(emptyFail.verdict, 'FAIL');
    assert.equal(emptyFail.issues.length, 1);
  });

  it('runFourReviewers 4 bağımsız çağrı yapar; 1 denetçi bile FAIL derse genel sonuç FAIL olur', async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'lymia-rev-test-'));
    try {
      const story = makeStoryObj('st-0900');
      const candidate = {
        title: story.title,
        work: 'English Fairy Tales',
        author: 'Joseph Jacobs',
        year: 1890,
        fourPlus: '4+ uygun.',
      };
      const seenPrompts = [];
      const res = await runFourReviewers(story, candidate, {
        qaDir: tmp,
        round: 1,
        llmCall: async (prompt) => {
          seenPrompts.push(prompt);
          if (prompt.includes('quiz verification')) {
            return JSON.stringify({
              verdict: 'FAIL',
              issues: [{ level: 'A1', sentence: 'Q2', reason: 'Ambiguous option', fix: 'Replace option' }],
            });
          }
          return JSON.stringify({ verdict: 'PASS', issues: [] });
        },
      });
      assert.equal(seenPrompts.length, 4);
      assert.equal(res.allPassed, false);
      assert.deepEqual(res.verdicts, {
        gramer: 'PASS',
        seviye: 'PASS',
        quiz_tutarlilik: 'FAIL',
        guvenlik_telif: 'PASS',
      });
      for (const name of REVIEWER_NAMES) {
        assert.ok(existsSync(path.join(tmp, 'reviews', `st-0900-r1-${name}.json`)));
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('runReviewLoop 3 turda geçemeyen hikayeyi eler ve her revizyon sonrası gates + 4 denetçiyi yeniden çalıştırır', async () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'lymia-loop-test-'));
    try {
      const story = makeStoryObj('st-0901');
      const storyPath = path.join(tmp, 'st-0901.json');
      writeFileSync(storyPath, JSON.stringify(story, null, 2));
      const candidate = {
        title: story.title,
        work: 'English Fairy Tales',
        author: 'Joseph Jacobs',
        year: 1890,
        names: ['Dick'],
        keyTerms: ['cat', 'mayor', 'bells'],
        fourPlus: '4+ uygun.',
      };

      let reviewerCalls = 0;
      let revisionCalls = 0;
      let gateCalls = 0;

      const res = await runReviewLoop({
        story,
        storyId: 'st-0901',
        storyPath,
        candidate,
        qaDir: tmp,
        maxRounds: 3,
        llmCall: async (prompt) => {
          if (prompt.startsWith('Revise ONLY level')) {
            revisionCalls += 1;
            return JSON.stringify({
              paragraphs: story.levels.A1.paragraphs,
              quiz: story.levels.A1.quiz,
            });
          }
          reviewerCalls += 1;
          if (prompt.includes('CEFR level compliance')) {
            return JSON.stringify({
              verdict: 'FAIL',
              issues: [{ level: 'A1', sentence: 'Dick walked.', reason: 'too short', fix: 'Expand slightly' }],
            });
          }
          return JSON.stringify({ verdict: 'PASS', issues: [] });
        },
        gateRunner: async () => {
          gateCalls += 1;
          return { ok: true, verdict: { '1_schema': 'GECTI' }, failures: {}, issues: [] };
        },
      });

      assert.equal(res.passed, false);
      assert.equal(res.round, 3);
      assert.equal(reviewerCalls, 12, '3 tur x 4 bağımsız denetçi = 12 çağrı');
      assert.equal(revisionCalls, 2, '1. ve 2. tur sonrası toplam 2 revizyon');
      assert.equal(gateCalls, 2, 'Her revizyon sonrası gates.py yeniden çalışmalı');
      assert.ok(res.reason.includes('seviye'));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('Checkpoint / resume ve trial-dir izolasyon testi', () => {
  it('kota dolunca stage kaydedip exitCode=0 döner; sonraki çalışmada kaldığı stage üzerinden devam eder', async () => {
    const root = makeTempWorkspace({ readyCount: 0 });
    const trialDir = path.join(root, 'trial-out');
    const storyFixture = makeStoryObj('st-0301');

    let writePhaseCalls = 0;
    let reviewPhaseCalls = 0;
    let gateRuns = 0;

    try {
      // 1. Koşu: hikaye yazılır (5 seviye çağrısı), ardından gates çalışır ve denetim ilk çağrısında 429 kota hatası verir
      let callCount = 0;
      const run1 = await runStockProduction({
        rootDir: root,
        trialDir,
        max: 1,
        ignoreThreshold: true,
        skipAudio: true,
        skipCover: true,
        llmCall: async (prompt) => {
          callCount += 1;
          if (prompt.includes('Produce ONLY valid JSON with keys: "summary"')) {
            writePhaseCalls += 1;
            return JSON.stringify({
              summary: storyFixture.summary,
              coverScene: storyFixture.coverScene,
              levels: { A1: storyFixture.levels.A1 },
            });
          }
          for (const lvl of ['A2', 'B1', 'B2', 'C1']) {
            if (prompt.includes(`{ "levels": { "${lvl}": ... } }`)) {
              writePhaseCalls += 1;
              return JSON.stringify({ levels: { [lvl]: storyFixture.levels[lvl] } });
            }
          }
          // Denetim aşamasında kota bitti simülasyonu
          throw new Error('Gemini HTTP 429: tüm sağlayıcılar kotayı tüketti (quota)');
        },
        gateRunnerOverride: async () => {
          gateRuns += 1;
          return { ok: true, verdict: { '1_schema': 'GECTI' }, failures: {}, issues: [] };
        },
        log: () => {},
      });

      assert.equal(run1.status, 'quota_paused');
      assert.equal(run1.exitCode, 0);
      assert.equal(writePhaseCalls, 5);
      assert.equal(gateRuns, 1);

      const stateAfter1 = loadState(path.join(trialDir, 'uretim-durumu.json'));
      assert.equal(stateAfter1.active.stage, 'gates_passed');
      assert.equal(stateAfter1.active.id, 'st-0301');

      // Trial modunda canlı content/v2/stories ve sources.json'a dokunulmamış olmalı
      assert.equal(existsSync(path.join(root, 'content', 'v2', 'stories', 'st-0301.json')), false);
      const liveSources = JSON.parse(readFileSync(path.join(root, 'content', 'v2', 'sources.json'), 'utf8'));
      assert.equal('st-0301' in liveSources.stories, false);

      // 2. Koşu: kaldığı stage=gates_passed'den devam etmeli, hikaye yazımını ve gates'i TEKRARLAMAMALI
      const run2 = await runStockProduction({
        rootDir: root,
        trialDir,
        max: 1,
        ignoreThreshold: true,
        skipAudio: true,
        skipCover: true,
        llmCall: async () => {
          reviewPhaseCalls += 1;
          return JSON.stringify({ verdict: 'PASS', issues: [] });
        },
        gateRunnerOverride: async () => {
          gateRuns += 1;
          return { ok: true, verdict: { '1_schema': 'GECTI' }, failures: {}, issues: [] };
        },
        log: () => {},
      });

      assert.equal(run2.status, 'completed');
      assert.equal(run2.produced.length, 1);
      assert.equal(run2.produced[0].id, 'st-0301');
      assert.equal(writePhaseCalls, 5, 'Yazma adımı tekrar çalıştırılmamalı');
      assert.equal(gateRuns, 1, 'Geçilmiş kapı adımı tekrar çalıştırılmamalı');
      assert.equal(reviewPhaseCalls, 4, '4 bağımsız denetçi çalışmalı');

      const stateAfter2 = loadState(path.join(trialDir, 'uretim-durumu.json'));
      assert.equal(stateAfter2.active, null);
      assert.equal(stateAfter2.completed.length, 1);
      assert.ok(existsSync(path.join(trialDir, 'kalan-kapaklar-promptlar.md')));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('Kapak LSS promptu, 4c çekirdek kapsamı ve quiz karıştırma', () => {
  it('LSS promptu COVER-STYLE.md sabit bloklarını içerir ve aynı ID iki kez eklenmez', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'lymia-lss-test-'));
    try {
      const story = makeStoryObj('st-0373');
      const cand = {
        work: 'English Fairy Tales',
        author: 'Joseph Jacobs',
        names: ['Dick'],
        keyTerms: ['cat', 'mayor', 'bells'],
      };
      const prompt = buildLssCoverPrompt(story, cand);
      assert.ok(prompt.includes(LSS_STYLE_BLOCK));
      assert.ok(prompt.includes(LSS_AVOID_BLOCK));
      assert.ok(prompt.includes('1024 x 1536'));

      const outFile = path.join(tmp, 'kalan-kapaklar-promptlar.md');
      const first = appendPendingCoverPrompt(outFile, 'st-0373', story.title, prompt);
      const second = appendPendingCoverPrompt(outFile, 'st-0373', story.title, prompt);
      assert.equal(first.appended, true);
      assert.equal(second.appended, false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('evaluateGateReport batch=auto olsa bile A1 < 0.92 / A2 < 0.95 çekirdek kapsamını KALDI sayar', () => {
    const res = evaluateGateReport({
      verdict: { '1_schema': 'GECTI', '4c_core_coverage': 'GECTI' },
      failures: { '1_schema': [], '4c_core_coverage': [] },
      coreCoverage: { A1: 0.88, A2: 0.96 },
      node: { ngsl: { A1: { offPool: ['wizard(3)', 'potion(2)'] } } },
      profile: {},
    });
    assert.equal(res.ok, false);
    assert.equal(res.verdict['4c_core_coverage'], 'KALDI');
    assert.ok(res.issues.some((i) => i.level === 'A1' && i.reason.includes('wizard(3)')));
  });

  it('shuffleStoryQuizInPlace doğru cevabı korur ve deterministiktir', () => {
    const s1 = makeStoryObj('st-0373');
    const origAnswers = s1.levels.A1.quiz.map((q) => q.options[q.answer]);
    shuffleStoryQuizInPlace(s1);
    const afterAnswers = s1.levels.A1.quiz.map((q) => q.options[q.answer]);
    assert.deepEqual(afterAnswers, origAnswers);
  });
});
