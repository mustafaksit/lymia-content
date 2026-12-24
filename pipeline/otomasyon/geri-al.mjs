#!/usr/bin/env node
/**
 * Haftalık yayını güvenli şekilde geri alır.
 *
 * Kurallar:
 * - Belirli ID'leri (--ids) veya son yayınlanan haftanın (kuyruk.lastPublishedWeek) hikayelerini
 *   content/v2/index.json içinden çıkarır.
 * - contentVersion ASLA geri gitmez; her zaman +1 artar.
 * - Çıkarılan hikayeleri kuyruk.json içinde "hazır" (kapak yoksa "kapak bekliyor") durumuna alır
 *   ve lastPublishedWeek/lastPublishedAt alanlarını önceki yayına (veya null'a) çeker.
 * - İsteğe bağlı commit, push ve jsDelivr purge yapar.
 *
 * Kullanım:
 *   node pipeline/otomasyon/geri-al.mjs [--ids st-0323,st-0324] [--branch main] [--no-push] [--no-purge] [--dry-run]
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as appSchemas from './app-schemas.mjs';
import {
  applyRollbackToCatalog,
  buildCdnUrls,
  detectRepoSlug,
  findCoverForStory,
  istanbulNow,
} from './lib-yayin.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function runGit(args, cwd) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} başarısız: ${(res.stderr || res.stdout || '').trim()}`);
  }
  return (res.stdout ?? '').trim();
}

export async function runRollback({
  rootDir = DEFAULT_ROOT,
  queuePath = null,
  ids = null,
  reason = null,
  branch = 'main',
  noPush = false,
  noPurge = false,
  dryRun = false,
  nowDate = new Date(),
  fetchImpl = globalThis.fetch,
} = {}) {
  const indexPath = path.join(rootDir, 'content', 'v2', 'index.json');
  const qPath = queuePath || path.join(rootDir, 'pipeline', 'otomasyon', 'kuyruk.json');
  const now = istanbulNow(nowDate);

  const oldIndex = JSON.parse(readFileSync(indexPath, 'utf8'));
  const queue = JSON.parse(readFileSync(qPath, 'utf8'));

  let targetIds;
  if (Array.isArray(ids) && ids.length > 0) {
    targetIds = [...new Set(ids)];
  } else if (queue.lastPublishedWeek) {
    targetIds = queue.stories
      .filter((s) => s.status === 'yayında' && s.publishedWeek === queue.lastPublishedWeek)
      .map((s) => s.id);
  } else {
    throw new Error('Geri alınacak hikaye bulunamadı (--ids verilmedi ve lastPublishedWeek boş).');
  }

  if (targetIds.length === 0) {
    throw new Error('Geri alınacak eşleşen hikaye bulunamadı.');
  }

  const rollback = applyRollbackToCatalog(oldIndex, targetIds, now.date, appSchemas);
  if (!rollback.ok) {
    throw new Error(`Geri alma katalog doğrulaması başarısız: ${rollback.errors.join('; ')}`);
  }

  const removeSet = new Set(targetIds);
  const updatedStories = queue.stories.map((s) => {
    if (!removeSet.has(s.id)) return s;
    const cover = findCoverForStory(s.id, rootDir) ?? s.cover;
    const hasValidCover = Boolean(cover && !/-pending\.webp$/i.test(cover));
    return {
      ...s,
      status: hasValidCover && s.audio !== false ? 'hazır' : 'kapak bekliyor',
      cover,
      publishedAt: null,
      publishedWeek: null,
      reason: null,
    };
  });

  // Kalan yayında hikayelerden en son haftayı ve zamanı bul
  const remainingPublished = updatedStories
    .filter((s) => s.status === 'yayında' && s.publishedWeek)
    .sort((a, b) => String(b.publishedAt ?? '').localeCompare(String(a.publishedAt ?? '')));

  const prevPub = remainingPublished[0] ?? null;
  const newQueue = {
    ...queue,
    updatedAt: now.iso,
    lastPublishedWeek: prevPub ? prevPub.publishedWeek : null,
    lastPublishedAt: prevPub ? prevPub.publishedAt : null,
    stories: updatedStories,
  };

  if (!dryRun) {
    writeFileSync(indexPath, JSON.stringify(rollback.newIndex, null, 2) + '\n');
    writeFileSync(qPath, JSON.stringify(newQueue, null, 2) + '\n');

    if (!noPush) {
      const relQueue = path.relative(rootDir, qPath);
      runGit(['add', 'content/v2/index.json', relQueue], rootDir);
      const reasonSuffix = reason ? ` — ${reason}` : '';
      const commitMsg = `revert(v2): geri al (${targetIds.join(', ')}) contentVersion ${rollback.newIndex.contentVersion}${reasonSuffix}`;
      runGit(['commit', '-m', commitMsg], rootDir);
      runGit(['push', 'origin', branch], rootDir);

      if (!noPurge && typeof fetchImpl === 'function') {
        const slug = detectRepoSlug(rootDir);
        const cdn = buildCdnUrls({ ...slug, branch });
        try {
          await fetchImpl(cdn.purge('content/v2/index.json'));
        } catch {
          // purge ağ hatası geri almayı bozmaz
        }
      }
    }
  }

  return {
    ok: true,
    dryRun,
    rolledBackIds: targetIds,
    removedFromIndex: rollback.removedIds,
    oldContentVersion: oldIndex.contentVersion,
    newContentVersion: rollback.newIndex.contentVersion,
    lastPublishedWeek: newQueue.lastPublishedWeek,
  };
}

function parseCli(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i !== -1 ? argv[i + 1] : undefined;
  };
  return {
    rootDir: arg('--root') ? path.resolve(arg('--root')) : DEFAULT_ROOT,
    queuePath: arg('--queue') ? path.resolve(arg('--queue')) : null,
    ids: arg('--ids') ? arg('--ids').split(',').map((s) => s.trim()).filter(Boolean) : null,
    reason: arg('--reason') ?? null,
    branch: arg('--branch') || 'main',
    noPush: argv.includes('--no-push'),
    noPurge: argv.includes('--no-purge'),
    dryRun: argv.includes('--dry-run'),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCli(process.argv.slice(2));
  try {
    const res = await runRollback(opts);
    console.log(
      `Geri alma ${res.dryRun ? '(deneme)' : 'tamamlandı'}: ${res.rolledBackIds.join(', ')} | contentVersion ${res.oldContentVersion} -> ${res.newContentVersion} | lastPublishedWeek=${res.lastPublishedWeek ?? 'null'}`,
    );
  } catch (err) {
    console.error(`Geri alma hatası: ${err.message}`);
    process.exit(1);
  }
}
