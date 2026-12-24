#!/usr/bin/env node
/**
 * Haftalık yayın özetini GitHub Issue üzerine tek sabit başlık altında yorum olarak yazar.
 *
 * Kurallar:
 * - Varsayılan repo: mustafaksit/lymia-content
 * - Varsayılan Issue başlığı: "Lymia Haftalık Rapor" (yoksa açar, varsa altına yorum ekler)
 * - Yorum en fazla 6 satır, sade Türkçe.
 * - Kalan hazır stok < 14 ise ayrı uyarı satırı ekler.
 *
 * Kullanım:
 *   node pipeline/otomasyon/rapor-issue.mjs [--report qa/otomasyon/last-publish-report.json] [--title "Lymia Haftalık Rapor"] [--repo mustafaksit/lymia-content] [--error "..."] [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { istanbulNow } from './lib-yayin.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_TITLE = 'Lymia Haftalık Rapor';
const DEFAULT_REPO = 'mustafaksit/lymia-content';

/**
 * Rapor nesnesinden en fazla 6 satırlık sade Türkçe Issue yorumu üretir.
 */
export function formatIssueComment(report, errorOverride = null) {
  const now = istanbulNow();
  const weekKey = report?.weekKey ?? now.weekKey;
  const errText = errorOverride || report?.error || null;
  const isFailure =
    Boolean(errText) ||
    report?.status === 'validation_failed' ||
    report?.status === 'rolled_back' ||
    report?.status === 'error';

  const remainingReady = typeof report?.remainingReady === 'number' ? report.remainingReady : null;
  const weeksRemaining =
    typeof report?.weeksRemaining === 'number'
      ? report.weeksRemaining
      : remainingReady !== null
        ? Math.floor(remainingReady / 7)
        : null;
  const versionText =
    report?.newContentVersion != null ? `contentVersion ${report.newContentVersion}` : 'bilinmiyor';
  const stockLine =
    remainingReady !== null
      ? `Kalan stok: ${remainingReady} hazır hikaye (yaklaşık ${weeksRemaining} hafta)`
      : 'Kalan stok: bilinmiyor';
  const lowStock = remainingReady !== null && remainingReady < 14;

  const lines = [];

  if (isFailure) {
    const stateLabel =
      report?.status === 'rolled_back' ? 'Otomatik geri alındı' : 'Canlıya dokunulmadı';
    const shortErr = String(errText || report?.cdnStatus || 'Bilinmeyen hata')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    lines.push(`Hata (${weekKey}): Haftalık yayın tamamlanamadı.`);
    lines.push(`Sebep: ${shortErr}`);
    lines.push(`Sürüm: ${versionText} | Durum: ${stateLabel}`);
    lines.push(stockLine);
    if (lowStock) {
      lines.push(`Uyarı: Hazır stok 14 altına düştü (${remainingReady} kaldı), yeni stok üretimi gerekiyor.`);
    }
    lines.push(`Gereken iş: ${report?.userActionRequired || 'İş akışı günlüğünü incele.'}`);
    return lines.slice(0, 6).join('\n');
  }

  const published = Array.isArray(report?.publishedStories) ? report.publishedStories : [];
  if (published.length > 0) {
    const names = published.map((s) => s.title || s.id).join(', ');
    const trimmedNames = names.length > 140 ? `${names.slice(0, 137)}...` : names;
    lines.push(`Yayın (${weekKey}): ${published.length} hikaye — ${trimmedNames}`);
  } else {
    const why =
      report?.status === 'skipped_same_week'
        ? 'bu hafta zaten yayın yapıldı'
        : report?.status === 'no_ready_stories'
          ? 'yayına hazır hikaye kalmadı'
          : report?.message || 'yayın yapılmadı';
    lines.push(`Yayın (${weekKey}): 0 hikaye (${why})`);
  }

  lines.push(`Sürüm: ${versionText} | Canlı test: ${report?.cdnStatus || 'Bilinmiyor'}`);

  const rejected = Array.isArray(report?.rejectedStories) ? report.rejectedStories : [];
  const rejText =
    rejected.length === 0
      ? 'Yok'
      : `${rejected.length} (${rejected
          .slice(0, 3)
          .map((r) => r.id)
          .join(', ')}${rejected.length > 3 ? '...' : ''})`;
  lines.push(`Elenen: ${rejText}`);
  lines.push(stockLine);
  if (lowStock) {
    lines.push(`Uyarı: Hazır stok 14 altına düştü (${remainingReady} kaldı), yeni stok üretimi gerekiyor.`);
  }
  lines.push(`Gereken iş: ${report?.userActionRequired || 'Yok'}`);

  return lines.slice(0, 6).join('\n');
}

async function postViaApi({ repo, title, body, token, fetchImpl = globalThis.fetch }) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'lymia-weekly-publish',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const listRes = await fetchImpl(
    `https://api.github.com/repos/${repo}/issues?state=open&per_page=100`,
    { headers },
  );
  if (!listRes.ok) {
    throw new Error(`GitHub issues listesi alınamadı (HTTP ${listRes.status})`);
  }
  const issues = await listRes.json();
  let target = issues.find((i) => !i.pull_request && i.title === title);

  if (!target) {
    const createRes = await fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title,
        body: 'Lymia haftalık otomatik hikaye yayın özetleri bu başlık altında toplanır.',
      }),
    });
    if (!createRes.ok) {
      throw new Error(`GitHub Issue oluşturulamadı (HTTP ${createRes.status})`);
    }
    target = await createRes.json();
  }

  const commentRes = await fetchImpl(
    `https://api.github.com/repos/${repo}/issues/${target.number}/comments`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ body }),
    },
  );
  if (!commentRes.ok) {
    throw new Error(`GitHub Issue yorumu eklenemedi (HTTP ${commentRes.status})`);
  }
  const comment = await commentRes.json();
  return { issueNumber: target.number, commentUrl: comment.html_url ?? null };
}

function postViaGh({ repo, title, body }) {
  const listRaw = execFileSync(
    'gh',
    ['issue', 'list', '--repo', repo, '--state', 'open', '--limit', '100', '--json', 'number,title'],
    { encoding: 'utf8' },
  );
  const issues = JSON.parse(listRaw);
  let target = issues.find((i) => i.title === title);

  if (!target) {
    const url = execFileSync(
      'gh',
      [
        'issue',
        'create',
        '--repo',
        repo,
        '--title',
        title,
        '--body',
        'Lymia haftalık otomatik hikaye yayın özetleri bu başlık altında toplanır.',
      ],
      { encoding: 'utf8' },
    ).trim();
    const numMatch = url.match(/\/issues\/(\d+)/);
    if (!numMatch) throw new Error(`Oluşturulan Issue numarası okunamadı: ${url}`);
    target = { number: Number(numMatch[1]) };
  }

  const commentOut = execFileSync(
    'gh',
    ['issue', 'comment', String(target.number), '--repo', repo, '--body', body],
    { encoding: 'utf8' },
  ).trim();
  return { issueNumber: target.number, commentUrl: commentOut || null };
}

export async function publishIssueReport({
  reportPath = path.join(DEFAULT_ROOT, 'qa', 'otomasyon', 'last-publish-report.json'),
  title = DEFAULT_TITLE,
  repo = DEFAULT_REPO,
  errorOverride = null,
  dryRun = false,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || null,
  fetchImpl = globalThis.fetch,
} = {}) {
  const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null;
  const comment = formatIssueComment(report, errorOverride);

  if (dryRun) {
    return { dryRun: true, comment, lineCount: comment.split('\n').length };
  }

  if (token) {
    const res = await postViaApi({ repo, title, body: comment, token, fetchImpl });
    return { dryRun: false, via: 'api', ...res, comment };
  }

  const res = postViaGh({ repo, title, body: comment });
  return { dryRun: false, via: 'gh', ...res, comment };
}

function parseCli(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i !== -1 ? argv[i + 1] : undefined;
  };
  return {
    reportPath: arg('--report')
      ? path.resolve(arg('--report'))
      : path.join(DEFAULT_ROOT, 'qa', 'otomasyon', 'last-publish-report.json'),
    title: arg('--title') || DEFAULT_TITLE,
    repo: arg('--repo') || process.env.GITHUB_REPOSITORY || DEFAULT_REPO,
    errorOverride: arg('--error') || null,
    dryRun: argv.includes('--dry-run'),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCli(process.argv.slice(2));
  try {
    const res = await publishIssueReport(opts);
    if (res.dryRun) {
      console.log(res.comment);
    } else {
      console.log(`Issue #${res.issueNumber} yorumlandı (${res.via})${res.commentUrl ? `: ${res.commentUrl}` : ''}`);
    }
  } catch (err) {
    console.error(`Issue raporu hatası: ${err.message}`);
    process.exit(1);
  }
}
