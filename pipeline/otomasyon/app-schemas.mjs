/**
 * Runtime content validation (zod) - yerel kopya (gizli bilgi icermez).
 * Kaynak: lymia-app src/services/schemas.ts (commit 01bb3fb / origin/release/1.2).
 *
 * Uygulama reposunun olmadigi ortamlarda (orn. GitHub Actions) veya TypeScript
 * tip-silme desteklemeyen Node 20'de gate-node.mjs tarafindan kullanilir.
 */
import { z } from 'zod';

// Uygulamanin BILDIGI seviyeler (C1 dahil, App 1.1). Asagidaki parse'lar bilinmeyen
// seviye kodlarini (or. ileride C2) REDDETMEZ, YOKSAYAR - boylece yeni bir seviye
// yayinlansa bile eski surum tum katalogu dusurmez.
const KNOWN_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'];
const isKnownLevel = (s) => KNOWN_LEVELS.includes(s);

/** Yalniz bilinen seviye anahtarlarini tutan sayi haritasi (bilinmeyeni atar). */
const knownLevelNumberMap = z
  .record(z.string(), z.number())
  .transform((rec) =>
    Object.fromEntries(Object.entries(rec).filter(([k]) => isKnownLevel(k))),
  );

const GENRE = z.enum(['horror', 'mystery', 'adventure', 'romance', 'scifi', 'daily', 'classic']);

export const adConfigSchema = z.object({
  adsEnabled: z.boolean(),
  nativeEveryNCards: z.number().int().positive(),
  interstitialMinIntervalSec: z.number().nonnegative(),
  interstitialDailyCap: z.number().int().nonnegative(),
  interstitialStartAfterStories: z.number().int().nonnegative(),
  rewardedEnabled: z.boolean(),
});

export const catalogStorySchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string().min(1),
  summary: z.string().optional(),
  genre: GENRE,
  // Bilinmeyen seviyeleri ayikla (indexi reddetme). Sonuc yalniz bilinen seviyeler.
  levels: z
    .array(z.string())
    .min(1)
    .transform((arr) => arr.filter(isKnownLevel)),
  wordCount: knownLevelNumberMap,
  minutes: knownLevelNumberMap,
  cover: z.string(),
  isNew: z.boolean(),
  order: z.number(),
});

export const catalogIndexSchema = z.object({
  schemaVersion: z.number(),
  contentVersion: z.number(),
  updatedAt: z.string(),
  adConfig: adConfigSchema,
  stories: z.array(catalogStorySchema),
});

const sentenceSchema = z.object({
  text: z.string(),
  audioStart: z.number(),
  audioEnd: z.number(),
});

const quizQuestionSchema = z.object({
  q: z.string().min(1),
  options: z.array(z.string()).length(3),
  answer: z.number().int().min(0).max(2),
});

const storyLevelSchema = z.object({
  paragraphs: z
    .array(z.object({ sentences: z.array(sentenceSchema).min(1) }))
    .min(1),
  audio: z.string(),
  wordTimings: z.string(),
  quiz: z.array(quizQuestionSchema),
});

export const storySchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  genre: GENRE,
  // Bilinmeyen seviye anahtarlarini YOKSAY (reddetme): once her anahtari
  // storyLevelSchema ile dogrula, sonra yalniz bilinen seviyeleri tut.
  levels: z
    .record(z.string(), storyLevelSchema)
    .transform((levels) =>
      Object.fromEntries(Object.entries(levels).filter(([k]) => isKnownLevel(k))),
    )
    .refine((levels) => Object.keys(levels).length > 0, { message: 'story has no levels' }),
});

/** Parse + validate; returns null on any schema violation. */
export function safeParseIndex(data) {
  const result = catalogIndexSchema.safeParse(data);
  return result.success ? result.data : null;
}

export function safeParseStory(data) {
  const result = storySchema.safeParse(data);
  return result.success ? result.data : null;
}
