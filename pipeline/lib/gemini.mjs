import { loadEnv } from './env.mjs';

loadEnv();

/**
 * Çoklu-sağlayıcı LLM çağrısı. Gemini + OpenAI-uyumlu ücretsiz sağlayıcılar
 * (Groq, Cerebras, Together, Mistral, OpenRouter, GitHub Models) tek havuzda
 * toplanır. Bir uç nokta günlük/dakikalık limite takılınca sıradaki canlı uca
 * geçilir. Böylece ücretsiz katmanların kotaları birleştirilir.
 *
 * .env'de yalnız ANAHTARI OLAN sağlayıcı etkinleşir:
 *   GEMINI_API_KEY, GROQ_API_KEY, CEREBRAS_API_KEY, TOGETHER_API_KEY,
 *   MISTRAL_API_KEY, OPENROUTER_API_KEY, GITHUB_MODELS_TOKEN
 * Havuz sırası env GEMINI_MODELS ile Gemini modelleri için özelleştirilebilir.
 */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_MODELS = (
  process.env.GEMINI_MODELS
    ? process.env.GEMINI_MODELS.split(',')
    : [
        'gemini-2.5-flash',
        'gemini-3.5-flash',
        'gemini-flash-latest',
        'gemini-3-flash-preview',
        'gemini-flash-lite-latest',
        'gemini-3.1-flash-lite',
      ]
).map((m) => m.trim());

// OpenAI-uyumlu ücretsiz sağlayıcılar (hepsi /chat/completions). Ücretsiz ve
// cömert olanlar önce; Gemini (en dar günlük kota) en sona konur.
const OPENAI_PROVIDERS = [
  { name: 'groq', env: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1', models: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'] },
  { name: 'cerebras', env: 'CEREBRAS_API_KEY', baseUrl: 'https://api.cerebras.ai/v1', models: ['gpt-oss-120b', 'gemma-4-31b'] },
  { name: 'together', env: 'TOGETHER_API_KEY', baseUrl: 'https://api.together.xyz/v1', models: ['meta-llama/Llama-3.3-70B-Instruct-Turbo-Free'] },
  { name: 'mistral', env: 'MISTRAL_API_KEY', baseUrl: 'https://api.mistral.ai/v1', models: ['mistral-large-latest'] },
  { name: 'openrouter', env: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1', models: ['meta-llama/llama-3.3-70b-instruct:free', 'deepseek/deepseek-chat-v3.1:free'] },
  { name: 'github', env: 'GITHUB_MODELS_TOKEN', baseUrl: 'https://models.inference.ai.azure.com', models: ['gpt-4o', 'gpt-4o-mini'] },
];

/** GEMINI_API_KEYS (virgullu) > GEMINI_API_KEY. Bos/tekrar ayiklanir. */
function geminiKeys() {
  const raw = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || '';
  return [...new Set(raw.split(',').map((k) => k.trim()).filter(Boolean))];
}

/**
 * Etkin uc noktalari havuz olarak kur. SIRA: once Gemini (her anahtar x her
 * model), sonra OpenAI-uyumlu saglayicilar (YEDEK kanal). Coklu Gemini anahtari
 * round-robin ile denenir (callGemini); bir anahtar-model gunluk kotayi doldurunca
 * o uc olur, digerleri calismaya devam eder. Ucretli API YOK.
 */
function buildPool() {
  const pool = [];
  const gkeys = geminiKeys();
  gkeys.forEach((key, ki) => {
    for (const model of GEMINI_MODELS) {
      // anahtar#N etiketi: loglarda hangi anahtar oldugu gorunur (deger gizli)
      pool.push({ id: `gemini#${ki + 1}:${model}`, type: 'gemini', key, model, provider: 'gemini', keyIdx: ki + 1 });
    }
  });
  for (const p of OPENAI_PROVIDERS) {
    // <PROVIDER>_API_KEYS (virgullu, coklu) > tekil <PROVIDER>_API_KEY.
    // Ayni saglayicidan farkli hesap anahtarlari = ayri rate-limit havuzu.
    const plural = p.env.replace(/_API_KEY$/, '_API_KEYS');
    const raw = process.env[plural] || process.env[p.env] || '';
    const keys = [...new Set(raw.split(',').map((k) => k.trim()).filter(Boolean))];
    keys.forEach((key, ki) => {
      for (const model of p.models) {
        const id = keys.length > 1 ? `${p.name}#${ki + 1}:${model}` : `${p.name}:${model}`;
        pool.push({ id, type: 'openai', baseUrl: p.baseUrl, key, model, provider: p.name });
      }
    });
  }
  return pool;
}

const POOL = buildPool();
const RR = { i: 0 };
const dead = new Set();
const noJson = new Set(); // response_format desteklemeyen uçlar

/** Anahtar/uc basina kullanim ozeti (kota takibi). */
export function poolStatus() {
  return POOL.map((e) => ({ id: e.id, calls: e._calls || 0, dead: dead.has(e.id) }));
}

/** Kac Gemini anahtari yuklu (loglama icin). */
export function geminiKeyCount() {
  return geminiKeys().length;
}

export function requireApiKey() {
  if (POOL.length === 0) {
    throw new Error(
      'Hiç LLM sağlayıcı anahtarı yok. Repo kökünde .env dosyasına en az birini ekleyin: ' +
        'GEMINI_API_KEY, GROQ_API_KEY, CEREBRAS_API_KEY, TOGETHER_API_KEY, MISTRAL_API_KEY, ' +
        'OPENROUTER_API_KEY, GITHUB_MODELS_TOKEN.',
    );
  }
  return true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FETCH_TIMEOUT_MS = 150000; // gpt-oss-120b gibi agir reasoning modelleri icin
/** Asili baglantiya karsi: 45sn'de iptal eder (aksi halde tum kosu donar). */
async function fetchWithTimeout(url, opts) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...opts, signal: ac.signal });
  } finally {
    clearTimeout(t);
  }
}

function parseRetryAfterMs(raw) {
  if (!raw || raw === '-') return null;
  const s = String(raw).trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  let total = 0;
  let matched = false;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/gi)) {
    matched = true;
    const n = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === 'ms') total += n;
    else if (unit === 's') total += n * 1000;
    else if (unit === 'm') total += n * 60000;
    else if (unit === 'h') total += n * 3600000;
  }
  return matched ? Math.round(total) : null;
}

async function callOpenAI(ep, prompt, json) {
  const isGroqGptOss = ep.provider === 'groq' && /gpt-oss/i.test(ep.model);
  const isGroqQwen = ep.provider === 'groq' && /qwen/i.test(ep.model);
  const needsLongOutput = /"paragraphs"/i.test(prompt);
  if (isGroqQwen && needsLongOutput) {
    // qwen/qwen3.8-27b ucretsiz katmanda 1000 OTPM ile sinirli; uzun hikaye uretiminde atla
    return { retriable: 'skip', status: 429 };
  }
  const body = {
    model: ep.model,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.8,
    ...(json && !noJson.has(ep.id) ? { response_format: { type: 'json_object' } } : {}),
    ...(isGroqGptOss ? { reasoning_effort: 'low', max_completion_tokens: 4500 } : {}),
    ...(isGroqQwen ? { reasoning_effort: 'none', max_completion_tokens: 900 } : {}),
  };
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${ep.key}` };
  if (ep.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/mustafaksit/taleup-content';
    headers['X-Title'] = 'TaleUp Content Pipeline';
  }
  const res = await fetchWithTimeout(`${ep.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (res.status === 400 && json) {
    const errText = await res.text().catch(() => '');
    if (/json_validate_failed|Failed to generate JSON/i.test(errText)) {
      console.log(`  ${ep.id} HTTP 400 (json_validate_failed) -> tekrar denenecek`);
      return { retriable: 'server', status: 400 };
    }
    if (!noJson.has(ep.id)) {
      // bu uç response_format'ı desteklemiyor -> işaretle, json modu olmadan tekrar
      noJson.add(ep.id);
      return callOpenAI(ep, prompt, json);
    }
    throw new Error(`${ep.id} HTTP 400: ${errText.slice(0, 300)}`);
  }
  // OpenAI sağlayıcılarında 429 çoğunlukla DAKİKA limiti (kalıcı değil) -> backoff+retry.
  // 402 = ödeme/kredi bitti -> kalıcı kota.
  if (res.status === 402) return { retriable: 'quota', status: res.status };
  if (res.status === 429) {
    const retryAfter = res.headers.get('retry-after') || res.headers.get('x-ratelimit-reset-tokens') || '-';
    let perDay = false;
    let tooLarge = false;
    try {
      const errText = await res.text();
      if (/per day|\bTPD\b|\bRPD\b/i.test(errText)) perDay = true;
      if (/Request too large/i.test(errText)) tooLarge = true;
    } catch {
      /* ignore */
    }
    const tag = perDay ? ', daily-quota' : tooLarge ? ', too-large' : '';
    console.log(`  ${ep.id} HTTP 429 (retry-after: ${retryAfter}${tag})`);
    return {
      retriable: perDay ? 'quota' : tooLarge ? 'skip' : 'rate',
      status: res.status,
      retryAfterMs: parseRetryAfterMs(retryAfter),
    };
  }
  if (res.status >= 500) return { retriable: 'server', status: res.status };
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`${ep.id} HTTP ${res.status}: ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  const text = data.choices?.[0]?.message?.content ?? '';
  return { text };
}

async function callGeminiEndpoint(ep, prompt, json) {
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.8, ...(json ? { responseMimeType: 'application/json' } : {}) },
  };
  const res = await fetchWithTimeout(`${GEMINI_BASE}/${ep.model}:generateContent?key=${ep.key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 429) {
    // Yalnizca ACIKCA gunluk (PerDay) kota -> uc oldurulur. Belirsiz/dakika
    // (PerMinute) 429 -> GECICI: backoff + rotasyon ile toparlanir. Coklu
    // anahtarda dakika-limitini per-day sanip anahtari oldurmek havuzu
    // gereksiz cokertiyordu; varsayilan artik gecici.
    let perDay = false;
    try {
      const b = await res.json();
      const ids = (b.error?.details || []).flatMap((d) => d.violations || []).map((v) => v.quotaId || '');
      if (ids.some((id) => /PerDay/i.test(id))) perDay = true;
    } catch {
      /* belirsiz -> gecici say */
    }
    return { retriable: perDay ? 'quota' : 'rate', status: 429 };
  }
  if (res.status >= 500) return { retriable: 'server', status: res.status };
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`${ep.id} HTTP ${res.status}: ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ?? '';
  return { text };
}

/**
 * Havuzdaki canlı uçları sırayla dener; kota (429) -> uç öldürülür ve sonrakine
 * geçilir; sunucu/dakika hatası -> kısa backoff + aynı uçta tekrar (birkaç kez).
 */
export async function callGemini(prompt, { json = false } = {}) {
  requireApiKey();
  let lastError;
  let guard = 0;
  const skippedThisCall = new Set();
  const maxSteps = Math.max(POOL.length * 3, 40) + 6; // tek uc + backoff icin yeterli
  while (guard++ < maxSteps) {
    // Round-robin: canli uclar arasinda hazir olani sec (bekleme suresindeki uca takilma).
    const live = POOL.filter((e) => !dead.has(e.id) && !skippedThisCall.has(e.id));
    if (!live.length) throw new Error('Gemini HTTP 429: tüm sağlayıcılar kotayı tüketti (quota)');
    const now = Date.now();
    const ready = live.filter((e) => (e._cooldownUntil || 0) <= now);
    let ep;
    if (ready.length > 0) {
      ep = ready[RR.i++ % ready.length];
    } else {
      live.sort((a, b) => (a._cooldownUntil || 0) - (b._cooldownUntil || 0));
      ep = live[0];
      const waitMs = Math.min(Math.max((ep._cooldownUntil || 0) - now, 1000), 30000);
      await sleep(waitMs);
    }
    ep._calls = (ep._calls || 0) + 1;
    let out;
    try {
      out = ep.type === 'openai' ? await callOpenAI(ep, prompt, json) : await callGeminiEndpoint(ep, prompt, json);
    } catch (e) {
      lastError = e;
      const transient = e.name === 'AbortError' || /timeout|network|fetch failed|ECONNRESET/i.test(e.message);
      if (transient) {
        ep._fails = (ep._fails || 0) + 1;
        console.log(`  ${ep.id} zaman asimi/ag hatasi (deneme ${ep._fails}) -> kisa bekleyip tekrar`);
        if (ep._fails >= 6) {
          dead.add(ep.id);
          console.log(`  ${ep.id} tekrarlayan zaman asimi -> bırakılıyor`);
        } else {
          ep._cooldownUntil = Date.now() + 3000;
        }
        continue;
      }
      dead.add(ep.id); // gercekten kalici hata (auth/model-not-found vb.)
      console.log(`  ${ep.id} hata: ${e.message.slice(0, 80)} -> sıradaki sağlayıcı`);
      continue;
    }
    if ('text' in out) {
      if (out.text && out.text.trim()) {
        ep._fails = 0;
        ep._cooldownUntil = 0;
        return out.text;
      }
      ep._fails = (ep._fails || 0) + 1;
      lastError = new Error(`${ep.id} boş yanıt`);
      console.log(`  ${ep.id} boş yanıt (deneme ${ep._fails}) -> sıradaki uç`);
      ep._cooldownUntil = Date.now() + 5000;
      continue;
    }
    // retriable
    if (out.retriable === 'skip') {
      skippedThisCall.add(ep.id);
      lastError = new Error(`${ep.id} HTTP ${out.status}`);
      continue;
    }
    if (out.retriable === 'quota') {
      dead.add(ep.id);
      console.log(`  ${ep.id} kota doldu (${out.status}) -> sıradaki sağlayıcı`);
      lastError = new Error(`${ep.id} HTTP ${out.status}`);
      continue;
    }
    lastError = new Error(`${ep.id} HTTP ${out.status}`);
    ep._fails = (ep._fails || 0) + 1;
    // Gecici hata (rate/server): ucu OLDURME; sadece bu uc icin cooldown koy,
    // baska hazir uc varsa beklemeden ona gec.
    const defaultWait = out.retriable === 'rate' ? Math.min(5000 + ep._fails * 3000, 30000) : 5000;
    const cooldownMs = out.retryAfterMs != null ? Math.min(Math.max(out.retryAfterMs, 2000), 45000) : defaultWait;
    ep._cooldownUntil = Date.now() + cooldownMs;
  }
  throw lastError ?? new Error('LLM çağrısı başarısız');
}

/** Parses a JSON response, tolerating markdown code fences. */
export function parseJsonResponse(text) {
  let cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '') // reasoning etiketleri
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  // Ilk { ile son } arasini al (JSON disi on/son ekleri at)
  const a = cleaned.indexOf('{');
  const b = cleaned.lastIndexOf('}');
  if (a > 0 || (b >= 0 && b < cleaned.length - 1)) cleaned = cleaned.slice(a, b + 1);
  return JSON.parse(cleaned);
}
