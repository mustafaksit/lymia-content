# Faz 2 Kapak Üretim ve Bağımsız Denetim Raporu

- **Tarih:** 2026-12-24
- **Stil referansı:** `docs/COVER-STYLE.md` (Lymia Sunny Storybook / LSS) ve yayındaki onaylı 5 kapak (`st-0273..st-0277`)
- **Üretim yolu 1 (yerel görsel üretim aracı):** 10 kapak üretildi; ardından modelin ücretsiz kotası doldu (`429 RESOURCE_EXHAUSTED`, ~4 saat 52 dk bekleme penceresi).
- **Üretim yolu 2 (`pipeline/generate-cover.mjs`):** Yerel `.env` dosyasında `GEMINI_API_KEY` boş olduğundan çalışmadı (ücretli API/faturalandırma açılmadı).
- **Üretim yolu 3 (`gemini-auto-create-script`):** Etkileşimli tarayıcı profili (`gemini-profile` Temmuz 2026'dan kalma) nedeniyle insansız çalıştırılmadı; kalan 43 kapak için hazır `prompts.json` paketi üretildi.

## Pilot Stil Karşılaştırması (3 Pilot vs 5 Yayındaki Kapak)

- Görsel kanıt: `qa/otomasyon/pilot-style-comparison.webp`
- Bağımsız Kapak Denetçisi bulgusu:
  - `st-0324` (Nils and the Wild Geese): **GEÇTİ (7/7)**
  - `st-0325` (Gulliver in the Land of Giants): **GEÇTİ (7/7)**
  - `st-0323` (The Swiss Family Robinson, ilk deneme): **KALDI** (geniş planda yüzler küçük kaldı, ağaç ev çatısı 3:4 kırpmada üst kenardan kesildi) -> yakın orta plan + tavan boşluğu ve doygunluk kalibrasyonuyla yeniden üretildi.

## 1. Dalga Bağımsız Kapak Denetimi (8 Yeni Kapak)

- Görsel kanıt: `qa/otomasyon/covers-audit-sheet-1.webp`

| ID | Hikaye | Sonuç | Not |
|---|---|---|---|
| `st-0324` | Nils and the Wild Geese | **GEÇTİ (7/7)** | `content/v2/covers/st-0324-065bac7e.webp` (112 KB) |
| `st-0325` | Gulliver in the Land of Giants | **GEÇTİ (7/7)** | `content/v2/covers/st-0325-c4fde3ab.webp` (166 KB) |
| `st-0326` | Robin Hood and Little John | **GEÇTİ (7/7)** | `content/v2/covers/st-0326-246dd858.webp` (211 KB) |
| `st-0327` | William Tell | **GEÇTİ (7/7)** | `content/v2/covers/st-0327-f0e21f5c.webp` (228 KB) |
| `st-0331` | Prince Ahmed and the Fairy Peri Banou | **GEÇTİ (7/7)** | `content/v2/covers/st-0331-9faa3f36.webp` (163 KB) |
| `st-0337` | The Arrest of Arsène Lupin | **GEÇTİ (7/7)** | `content/v2/covers/st-0337-2155b0c6.webp` (171 KB) |
| `st-0344` | Rebecca of Sunnybrook Farm | **GEÇTİ (7/7)** | `content/v2/covers/st-0344-c85a030c.webp` (197 KB) |
| `st-0323` | The Swiss Family Robinson (v2) | **KALDI** | Çatı tepesi 3:4 kırpmada üstten kesildi; çocuk/ip merdiven çakışması. Kalan pakete düzeltme notuyla eklendi. |
| `st-0332` | A Case of Identity | **KALDI** | Mary Sutherland'ın kucağındaki eldivenli elde fazla parmak anomalisi. Kalan pakete düzeltme notuyla eklendi. |
| `st-0343` | Little Lord Fauntleroy | **KALDI** | Sargılı ayaktan çıkan başparmak orantısız, karakterler alt yarıya sıkışmış. Kalan pakete düzeltme notuyla eklendi. |

## Kalan 43 Kapak

- Tek dosya prompt paketi (dosya adları kimlikle eşleştirilmiş, içe aktarma komutu hazır): `qa/otomasyon/kalan-kapaklar-promptlar.md`
- `gemini-auto-create-script` hazır JSON paketi: `qa/otomasyon/kalan-kapaklar-gemini-script.json`
- İçe aktarma komutu:
  `node pipeline/import-covers-v2.mjs --src <KLASOR> --ids st-0323,... --allow-unlisted && node pipeline/otomasyon/kuyruk-olustur.mjs`

## 2. Dalga Bağımsız Kapak Denetimi (24 Aralık 2026 — 8 Yeni Kapak)

- Görsel kanıt: `qa/otomasyon/covers-audit-sheet-2.webp`
- 10 görsel üretildi (2 yeniden deneme: `st-0323` çatı/kalabalık düzeltmesi, `st-0340` 1814 liman düzeltmesi), 8/8 bağımsız Kapak Denetçisi'nden 6/6 geçti; ardından ücretsiz kota doldu (`429 RESOURCE_EXHAUSTED`, ~00:03 TSİ yenilenme).

| ID | Hikaye | Sonuç | Dosya |
|---|---|---|---|
| `st-0323` | The Swiss Family Robinson | **GEÇTİ (6/6)** | `content/v2/covers/st-0323-7164408e.webp` (196 KB) |
| `st-0328` | Sadko and the Sea King | **GEÇTİ (6/6)** | `content/v2/covers/st-0328-e7127801.webp` (215 KB) |
| `st-0329` | Thor's Journey to Utgard | **GEÇTİ (6/6)** | `content/v2/covers/st-0329-1b7c4ceb.webp` (188 KB) |
| `st-0332` | A Case of Identity | **GEÇTİ (6/6)** | `content/v2/covers/st-0332-3f9094ca.webp` (185 KB) |
| `st-0333` | The Naval Treaty | **GEÇTİ (6/6)** | `content/v2/covers/st-0333-c53fc49a.webp` (193 KB) |
| `st-0339` | Sense and Sensibility | **GEÇTİ (6/6)** | `content/v2/covers/st-0339-505d99b0.webp` (192 KB) |
| `st-0340` | Persuasion | **GEÇTİ (6/6)** | `content/v2/covers/st-0340-687c4659.webp` (168 KB) |
| `st-0343` | Little Lord Fauntleroy | **GEÇTİ (6/6)** | `content/v2/covers/st-0343-6691e02e.webp` (162 KB) |

**Toplam durum:** 15/50 kapak tamamlandı (7 yayında, 8 kuyrukta `hazır`), 35 kapak kaldı.


## Dalga 3 Denetimi (25 Aralık 2026)

Bağımsız temiz-bağlamlı Kapak Denetçileri (`034167b2`, `fe734c28`, `569568dc`, `a56ec035`) tarafından `900x1200` (3:4) kırpılmış WebP görseller `content/v2/covers/st-0273-b429f5d1.webp` referansına karşı 6 ölçütle incelendi. Kanıt şeridi: `qa/otomasyon/covers-audit-sheet-3.webp`.

| Kimlik | Başlık | Deneme | Karar | İçe Alınan Dosya | Not |
|---|---|---|---|---|---|
| `st-0330` | The Ebony Horse | 1/3 | GEÇTİ (6/6) | `st-0330-071c8bbc.webp` | 6/6 temiz |
| `st-0334` | The Stolen White Elephant | 1/3 | GEÇTİ (6/6) | `st-0334-cdcc287e.webp` | 6/6 temiz |
| `st-0335` | The Queer Feet | 2/3 | GEÇTİ (6/6) | `st-0335-85e2b95d.webp` | 1. deneme dev çatal/mini portmanto nedeniyle reddedildi; 2. deneme 6/6 |
| `st-0336` | The Flying Stars | 2/3 | GEÇTİ (6/6) | `st-0336-1182d1e3.webp` | 1. deneme tek eldiven hatası nedeniyle reddedildi; 2. deneme 6/6 |
| `st-0338` | The Stolen Bacillus | 2/3 | KALDI | alınmadı | 1. deneme 1920'ler otomobil/direksiyon; 2. deneme ters takip yönü ve gömülü at başı. Dalga 4'te 3. deneme yapılacak |
| `st-0341` | Northanger Abbey | 1/3 | GEÇTİ (6/6) | `st-0341-7ccf9f56.webp` | 6/6 temiz |
| `st-0342` | The Courtship of Miles Standish | 1/3 | GEÇTİ (6/6) | `st-0342-a927c2d4.webp` | 6/6 temiz |
| `st-0345` | Hans Brinker and the Silver Skates | 1/3 | GEÇTİ (6/6) | `st-0345-3a6ae71e.webp` | 6/6 temiz |
| `st-0346` | What Katy Did | 1/3 | KALDI | alınmadı | 1. deneme sağdaki çocukta eksik ikinci bacak. Dalga 4'te 2. deneme yapılacak |

- **Sonuç:** 7 yeni kapak içe alındı (`hazır=15`, `yayında=7`, `kapak bekliyor=28`, `lastPublishedWeek=2026-W52`).
- **Kota:** `st-0347` çağrısında 429 (`4h51m55s` reset, ~16:27 TSİ) görüldü; Dalga 4 16:40 TSİ için zamanlandı.


## Dalga 4 Denetimi (25–26 Aralık 2026)

Bağımsız temiz-bağlamlı Kapak Denetçileri (`e11e8aad`, `4c59ef18`, `16bb0e5a`) tarafından `900x1200` (3:4) kırpılmış WebP görseller `content/v2/covers/st-0273-b429f5d1.webp` referansına karşı 6 ölçütle incelendi. Kanıt şeridi: `qa/otomasyon/covers-audit-sheet-4.webp`.

| Kimlik | Başlık | Deneme | Karar | İçe Alınan Dosya | Not |
|---|---|---|---|---|---|
| `st-0338` | The Stolen Bacillus | 3/3 | KALDI (limit doldu) | alınmadı | 3. denemede de kovalamaca yönü ters, 2. bacak eksik ve sağda polis kesik. Kural gereği 3/3 sonrası içe alınmadı, kuyruk sonuna not düşüldü (yeni/basit tek-fayton sahne tasarımı gerekir) |
| `st-0346` | What Katy Did | 2/3 | GEÇTİ (6/6) | `st-0346-9e121b71.webp` | 2. denemede 6 çocuğun da ayak/bacak anatomisi ve tüm ölçütler 6/6 temiz |
| `st-0347` | Silas Marner | 1/3 | GEÇTİ (6/6) | `st-0347-9f51d3b8.webp` | 6/6 temiz |
| `st-0348` | Five Little Peppers and How They Grew | 2/3 | KALDI | alınmadı | 1. deneme sıcak soba üstü el + fırın içi alev; 2. deneme sobada fazladan 2. yan kapak. Prompt temizlendi, Dalga 5'te son 3. deneme yapılacak |
| `st-0350` | Mrs. Wiggs of the Cabbage Patch | 1/3 | GEÇTİ (6/6) | `st-0350-9cd33c15.webp` | 6/6 temiz |
| `st-0351` | In the Abyss | 1/3 | GEÇTİ (6/6) | `st-0351-711546ac.webp` | 6/6 temiz |
| `st-0352` | The Magic Shop | 1/3 | GEÇTİ (6/6) | `st-0352-6a3a3a09.webp` | 6/6 temiz |

- **Sonuç:** 5 yeni kapak içe alındı (`hazır=20`, `yayında=7`, `kapak bekliyor=23`, `lastPublishedWeek=2026-W52`).
- **Not:** `st-0349` geçici HTTP 503, `st-0353` uyku kesintisi nedeniyle zaman aşımına uğradı; Dalga 5 (26 Aralık 20:00 TSİ) sırasıyla devam edecek.


## Dalga 5 Denetimi (27 Aralık 2026)

Bağımsız temiz-bağlamlı Kapak Denetçileri (`c800a8f4`, `9e6d4c17`, `84dd4b38`, `60b5119a`, `adfb37b2`, `0550bf99`, `def26f46`) tarafından `900x1200` (3:4) kırpılmış WebP görseller `content/v2/covers/st-0273-b429f5d1.webp` referansına karşı 6 ölçütle incelendi. Kanıt şeridi: `qa/otomasyon/covers-audit-sheet-5.webp`.

| Kimlik | Başlık | Deneme | Karar | İçe Alınan Dosya | Not |
|---|---|---|---|---|---|
| `st-0348` | Five Little Peppers and How They Grew | 3/3 | GEÇTİ (6/6) | `st-0348-*.webp` | 3. denemede tek ön fırın kapağı ve soba fiziği 6/6 temiz |
| `st-0349` | The Story of the Treasure Seekers | 1/3 | GEÇTİ (6/6) | `st-0349-*.webp` | 6/6 temiz |
| `st-0353` | The Truth About Pyecraft | 2/3 | GEÇTİ (6/6) | `st-0353-*.webp` | 1. deneme kopuk kol; 2. deneme 6/6 temiz |
| `st-0354` | Doctor Ox's Experiment | 1/3 | GEÇTİ (6/6) | `st-0354-*.webp` | 6/6 temiz |
| `st-0355` | Off on a Comet | 1/3 | GEÇTİ (6/6) | `st-0355-*.webp` | 6/6 temiz |
| `st-0356` | The Clock That Went Backward | 2/3 | GEÇTİ (6/6) | `st-0356-*.webp` | 1. deneme fazladan 4 parmak; 2. deneme 6/6 temiz (rakamsız kadran) |
| `st-0357` | Gulliver and the Flying Island | 1/3 | GEÇTİ (6/6) | `st-0357-*.webp` | 6/6 temiz |
| `st-0358` | Daedalus and Icarus | 3/3 | GEÇTİ (6/6) | `st-0358-*.webp` | 1. deneme İngiliz anahtarı, 2. deneme kanat Z-sırası; 3. deneme 6/6 temiz |
| `st-0359` | Baucis and Philemon | 1/3 | GEÇTİ (6/6) | `st-0359-*.webp` | 6/6 temiz |
| `st-0360` | Persephone and the Pomegranate | 1/3 | GEÇTİ (6/6) | `st-0360-*.webp` | 6/6 temiz |

- **Sonuç:** 10 yeni kapak içe alındı (`hazır=30`, `yayında=7`, `kapak bekliyor=13`, `lastPublishedWeek=2026-W52`). Kalan 12 uygun hikaye (`st-0361`–`st-0372`; `st-0338` 3/3 limitli) için Dalga 6 zamanlandı.


## Dalga 6a (28 Aralık 2026 — 8 yeni kapak: `st-0361`–`st-0368`, ilk denemede 8/8 GEÇTİ)

Referans: `content/v2/covers/st-0273-b429f5d1.webp` | 3:4 (`900x1200`) denetim tablosu: `qa/otomasyon/covers-audit-sheet-6.webp`

| ID | Başlık | Deneme | Denetçi Sonucu | İçe Alınan Dosya |
|---|---|---|---|---|
| `st-0361` | Arachne the Weaver | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0361-7fbb99ea.webp` |
| `st-0362` | The Three Golden Apples | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0362-8d673d1e.webp` |
| `st-0363` | Hans in Luck | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0363-f30dfabf.webp` |
| `st-0364` | King Thrushbeard | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0364-fc8801a3.webp` |
| `st-0365` | The Swineherd | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0365-7f4b83ee.webp` |
| `st-0366` | The Shepherdess and the Chimney-Sweep | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0366-9ac037d6.webp` |
| `st-0367` | Clod Hans | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0367-37639fd4.webp` |
| `st-0368` | Diamonds and Toads | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0368-ba10cd4e.webp` |

- **Sonuç:** 8 yeni kapak içe alındı (`hazır=38`, `yayında=7`, `kapak bekliyor=5`, `lastPublishedWeek=2026-W52`). Kalan 4 uygun hikaye (`st-0369`–`st-0372`; `st-0338` 3/3 limitli) devam ediyor.


## Dalga 6b (28 Aralık 2026 — son 4 uygun kapak: `st-0369`–`st-0372`, 4/4 GEÇTİ)

3:4 (`900x1200`) tam 12'li Dalga 6 tablosu: `qa/otomasyon/covers-audit-sheet-6.webp`

| ID | Başlık | Deneme | Denetçi Sonucu | İçe Alınan Dosya |
|---|---|---|---|---|
| `st-0369` | Ricky of the Tuft | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0369-ab9132f1.webp` |
| `st-0370` | The Bamboo Cutter's Daughter | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0370-2c849553.webp` |
| `st-0371` | Nasreddin Hodja and the Borrowed Pot | 2/3 (1. deneme kulp çevresinde el çakışması nedeniyle reddedildi) | GEÇTİ (6/6) | `content/v2/covers/st-0371-83bc9130.webp` |
| `st-0372` | The Frog Princess | 1/3 | GEÇTİ (6/6) | `content/v2/covers/st-0372-281db034.webp` |

- **Dalga 6 Toplam Sonuç:** 12/12 uygun kapak (`st-0361`–`st-0372`) 6/6 denetimden geçerek içe alındı. Kuyruk son durumu: `toplam=50`, `yayında=7`, `hazır=42` (6 haftalık stok!), `kapak bekliyor=1` (yalnızca 3/3 limitli `st-0338`, yeni otomatik tur gerekmiyor), `lastPublishedWeek=2026-W52`.
