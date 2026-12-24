# Faz 4 Otomatik Stok Üretimi Kalite Denemesi Raporu

- **Tarih:** 2026-12-24
- **Karar:** `.github/workflows/stok-uretim.yml` içindeki günlük zamanlama (`schedule`) **KAPALI** tutuldu (`workflow_dispatch` açık bırakıldı). Yedek üretim yolu olarak tek seferde 21 hikaye üreten ajan promptu `docs/otomasyon/URETIM-TURU.md` dosyasına yazıldı.

## 1. Ücretsiz API Kota Gerçeği

- `GEMINI_API_KEY`: Yerel `.env` dosyasında boş, GitHub Secrets üzerinde tanımlı değil.
- `CEREBRAS_API_KEY`: Önceki testlerde `402 Payment Required` (`docs/DEVAM-NOTU.md`).
- `GROQ_API_KEY`: Ücretsiz katman 3 modelle test edildi (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`).
  - `qwen/qwen3.8-27b` 1.000 çıkış token/dakika sınırıyla uzun hikaye üretemedi.
  - `openai/gpt-oss-120b` ve `openai/gpt-oss-20b` 2. hikayenin (`st-0374`) C1 aşamasında günlük RPD/TPD kotasını tüketti (`quota_paused`, checkpoint kaydedilip `exitCode=0` ile temiz durdu).

## 2. Otomatik Kapı Sonuçları (`qa/otomasyon/kalite-denemesi/run.log`)

| # | ID | Başlık | Sonuç | Kapı Özeti |
|---|---|---|---|---|
| 1 | `st-0373` | Dick Whittington and His Cat | **ELENDİ (4 tur)** | Kelime uzunlukları tüm seviyelerde düşük (A1: 241, A2: 301, B1: 352, B2: 800, C1: 1058); `4c` çekirdek NGSL kapsamı A1 `0.7081` (<0.92), A2 `0.7617` (<0.95). Ayrıca başlık `audit.mjs` profanity kuralına takıldığı için `aday-havuzu.json`'dan çıkarıldı. |
| 2 | `st-0374` | The Snowman | **KOTA DURDU (`quota_paused`)** | A1 (294), A2 (389), B1 (553), B2 (911) üretildi; C1 aşamasında Groq günlük kotası doldu, checkpoint korundu. |
| 3 | — | Başlamadı | **KOTA DURDU** | 2. hikayede günlük kota tükendiği için başlanmadı. |

## 3. Bağımsız Kör Karşılaştırma (3 Yayındaki Klasik vs Yeni Otomatik Taslak)

Bağımsız Kör Kalite Denetçisi, hangi hikayenin yeni hangisinin yayında olduğunu bilmeden 4 anonimleştirilmiş 5 seviyeli metni değerlendirdi:

| Anonim Kod | Gerçek Kaynak | Doğal İngilizce | Seviye / A1-A2 | Olay Örgüsü / Quiz | 4+ / Zevk | Ortalama | Karar |
|---|---|---|---|---|---|---|---|
| `Story_D` | Yayında (`st-0277`, The Snow Queen) | 9 | 10 | 9 | 9 | **9.25 / 10** | Yayına hazır |
| `Story_A` | Yayında (`st-0275`, Mowgli's Brothers) | 9 | 9 | 9 | 8 | **8.75 / 10** | Yayına hazır |
| `Story_C` | Yayında (`st-0273`, Pinocchio) | 9 | 8 | 8 | 8 | **8.25 / 10** | Yayına hazır |
| `Story_B` | Yeni otomatik (`st-0373`, Groq) | 4 | 3 | 2 | 4 | **3.25 / 10** | **Belirgin biçimde zayıf** |

Kör denetçinin `Story_B` için tespit ettiği somut kusurlar:
1. Özet-metin çelişkisi ve coğrafi mantık kopuklukları (özette mutfak/aşçı varken A1-A2'de liman güvertesi; Londra'dan Londra'ya gemi açılması; deniz aşırı krallığa at arabasıyla gidilip gemiyle dönülmesi).
2. Bozuk quizler (metinde hiç geçmeyen isim/yer şıkları, "Kim?" sorusuna yer adı çeldiricisi, B1-B2-C1 boyunca aynı 3 sorunun tekrarı, kilitli cevap indeksleri).
3. Dengesiz seviye uzunlukları ve yapay şişirme (B1 yalnızca 352 kelime; B2 sonunda çatışmasız festival/heykel dolgu paragrafları).
4. Doğal olmayan mekanik cümleler ve C1 sonunda aynı ahlaki dersin 3 paragraf üst üste tekrarı.

## 4. Sonuç

Ücretsiz API katmanıyla tam otomatik günlük üretim hem kota (2. hikayede günlük limit) hem kalite (`3.25` vs `8.25–9.25`) açısından yayın çıtasının belirgin biçimde altındadır. Faz 4 kuralı gereği günlük zamanlama kapalı bırakılmış, kaliteli 21'lik toplu üretim için `docs/otomasyon/URETIM-TURU.md` hazırlanmıştır.
