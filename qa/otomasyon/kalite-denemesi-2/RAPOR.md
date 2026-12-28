# Kalite Denemesi 2 Raporu (Tam Kaynak + 7 Bağımsız Denetçi Düzeni)

Tarih: 28 Aralık 2026 | Depo: `mustafaksit/lymia-content`

## 1. Üretilen 3 Hikaye ve Asıl Kamu Malı Kaynakları

| ID | Başlık | Yazar / Yıl | Asıl Kamu Malı Kaynak | Dondurulmuş Sürüm | 7/7 Denetim | Son Okur | Kör Puan | Ses (`audio-check`) | Kuyruk Durumu |
|---|---|---|---|---|---|---:|---:|---|---|
| `st-0373` | *The King of the Golden River* | John Ruskin (1851) | Project Gutenberg #701 (`https://www.gutenberg.org/ebooks/701`) | `r6` | 7/7 GEÇTİ | 8.3/10 | **9.4/10** | 5/5 OK (0 hata) | `kapak bekliyor` |
| `st-0374` | *The Six Napoleons* | Arthur Conan Doyle (1904) | Project Gutenberg #108 (`https://www.gutenberg.org/ebooks/108`) | `r10` | 7/7 GEÇTİ | 8.9/10 | **9.1/10** | 5/5 OK (0 hata) | `kapak bekliyor` |
| `st-0375` | *The Importance of Being Earnest* | Oscar Wilde (1895) | Project Gutenberg #844 (`https://www.gutenberg.org/ebooks/844`) | `r9` | 7/7 GEÇTİ | 8.9/10 | **9.0/10** | 5/5 OK (0 hata) | `kapak bekliyor` |

- **Elenen hikaye:** 0.
- **Kopya kontrolü:** 3 hikayenin tamamında asıl kaynağa karşı `0` adet 8+ kelimelik dizi ve `0` birebir cümle (`st-0374` ve `st-0375`'te 6-gram bile `0`).
- **Telif & 4+:** 3 hikayede `copyright-terms.json` `0` eşleşme, App Store 4+ `0` ihlal.

## 2. Dondurulmuş Son Metin Üzerinde 7 Bağımsız Denetçi Tablosu

| Hikaye | 1/7 Kaynak | 2/7 Gramer-1 | 3/7 Gramer-2 (Kör) | 4/7 Seviye | 5/7 Quiz+Mantık | 6/7 Güvenlik+Telif | 7/7 Son Okur | Toplam Bulunan / Düzeltilen |
|---|---|---|---|---|---|---|---|---|
| `st-0373` (`r6`) | PASS | PASS | PASS (uyumlu) | PASS | PASS (15/15) | PASS | PASS (8.3/10) | 101 / 101 |
| `st-0374` (`r10`) | PASS | PASS | PASS (uyumlu) | PASS | PASS (15/15) | PASS | PASS (8.9/10) | 145 / 145 |
| `st-0375` (`r9`) | PASS | PASS | PASS (uyumlu) | PASS | PASS (15/15) | PASS | PASS (8.9/10) | 129 / 129 |

## 3. Bağımsız Kör Karşılaştırma Sonucu (`kor-karsilastirma.md`)

- **Yeni 3 hikaye ortalaması:** **9.17 / 10** (`st-0373`: 9.4, `st-0374`: 9.1, `st-0375`: 9.0 — üçü de >= 8.0 eşiğini aştı).
- **Yayındaki 3 klasik ortalaması:** **9.10 / 10** (`st-0275` *Mowgli's Brothers*: 9.4, `st-0277` *The Snow Queen*: 9.1, `st-0273` *Pinocchio*: 8.8).
- **Eski Groq denemesi (`3.25 / 10`) -> Yeni düzen (`9.17 / 10`):** +5.92 puan kalite artışı.

## 4. Ses, Kuyruk, Otomasyon ve Korunan Dosyalar

- **Ses ve zamanlama:** `audio-check.py` 15/15 seviye temiz (`qa/otomasyon/kalite-denemesi-2/audio-check.txt`).
- **Kuyruk (`pipeline/otomasyon/kuyruk.json`):** `toplam=53`, `yayında=7`, `hazır=42`, `kapak bekliyor=4` (`st-0338`, `st-0373`, `st-0374`, `st-0375`), `lastPublishedWeek=2026-W52`.
- **21 hikayelik üretim turu:** `docs/otomasyon/URETIM-TURU.md` tam kaynak + 7 denetçili + kaldığı yerden devam eden düzene göre yeniden yazıldı; `pipeline/otomasyon/aday-havuzu.json` 22 çakışmasız adayla güncel; `node --test pipeline/otomasyon/*.test.mjs` **29/29 geçti**.
- **Groq günlük zamanlayıcısı:** `.github/workflows/stok-uretim.yml` içindeki `schedule:` kapalı bırakıldı.
- **Korumalı katalog dosyaları:** `content/index.json`, `content/stories/` ve `content/v2/index.json` 0 bayt değişti.
