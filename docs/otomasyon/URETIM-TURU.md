# 21 Hikayelik Klasik Üretim Turu (Tam Kaynak + 7 Denetçili Düzen)

Bu doküman, `mustafaksit/lymia-content` deposunda tek yapıştırmayla **21 yeni, 1929 öncesi kamu malı klasik hikaye** üretmek, asıl kaynak metinden doğrulamak, `gates.py` ve **7 ayrı temiz-bağlam denetçiden** (2 kör gramer denetçisi dahil) geçirmek, 5 seviyeli sesini hazırlamak ve yayın kuyruğuna (`pipeline/otomasyon/kuyruk.json`) eklemek için kullanılacak hazır ajan promptunu içerir.

## Ne zaman kullanılır

- `pipeline/otomasyon/kuyruk.json` içindeki hazır hikaye stoku 14'ün altına indiğinde (2 haftadan az yayın stoku kaldığında).
- Günlük ücretsiz Groq zamanlayıcısı (`.github/workflows/stok-uretim.yml`) kalite nedeniyle bilinçli olarak kapalıdır; yeni stok bu tek yapıştırmalık üretim turuyla üretilir.

## Kısa kullanım kılavuzu

1. `mustafaksit/lymia-content` deposunda çalışan yeni bir yapay zeka orkestratör oturumu aç.
2. Aşağıdaki `text` bloğunun tamamını kopyalayıp tek seferde yapıştır.
3. Ajan soru sormadan, yarıda kalırsa `qa/otomasyon/uretim-turu-durum.json` üzerinden **kaldığı yerden devam ederek** 21 hikayeyi üretir, denetler, seslendirir ve kuyruğa ekler.
4. Kapak kotası dolarsa ajan hikayeyi elenmiş saymaz; sesli ve 7/7 onaylı hikayeyi kuyrukta `kapak bekliyor` durumunda tutar ve eksik kapak promptlarını `qa/otomasyon/kalan-kapaklar-promptlar.md` ile `qa/otomasyon/kalan-kapaklar-gemini-script.json` dosyalarına ekler.
5. Bu turda `content/index.json`, `content/stories/` ve `content/v2/index.json` dosyalarına **asla dokunulmaz**. Haftalık yayın zamanlayıcısı her salı 10:10'da (Europe/Istanbul) hazır hikayeleri kendisi yayınlar.

## Hazır üretim turu promptu (Tek yapıştırma — 21 hikaye)

```text
Repo: mustafaksit/lymia-content (yerel çalışma kopyasındasın).
Görev: Tam kaynak metin okuma + 7 ayrı temiz-bağlam denetçi düzeniyle 21 yeni kamu malı klasik hikaye üret, seslerini hazırla, kuyruğu güncelle, commit ve push yap. Soru sorma, onay bekleme. Yarıda kalırsa kaldığın yerden devam et.

DEĞİŞMEZ KURALLAR
1. content/index.json, content/stories/ ve content/v2/index.json dosyalarına ASLA dokunma. Yayını salı zamanlayıcısı yapar; contentVersion değişmez.
2. Mevcut hikayeleri, sesleri veya kapakları silme, üzerine yazma; force push yapma.
3. Ücretli API, ücretli servis veya faturalandırma açma. Groq günlük zamanlayıcısı (.github/workflows/stok-uretim.yml) kapalı kalsın.
4. API anahtarını koda, loga, rapora veya repoya yazma.
5. Yazar ajan kendi işini onaylayamaz; denetçiler birbirinin sonucunu görmez. Yalnız "geçti" yazan denetim geçersizdir.
6. Her hikaye için asıl 1929 öncesi kamu malı metni baştan sona okunmadan yazıma başlanmaz. Metin bulunamazsa hikayeyi atla, ASLA hafızadan yazma.

ADIM 0: KALDIĞI YERDEN DEVAM KONTROLÜ
1. git fetch origin && git pull --ff-only origin main yap.
2. qa/otomasyon/uretim-turu-durum.json dosyasını kontrol et:
   - Varsa ve completed < 21 ise yeni tur açma; kayıtlı çalışma klasöründen (workDir) ve yarıda kalan hikaye/adımdan devam et.
   - Yoksa veya önceki tur 21/21 tamamlandıysa yeni çalışma klasörü oluştur (qa/otomasyon/tur-YYYY-MM-DD/) ve qa/otomasyon/uretim-turu-durum.json durum dosyasını başlat (targetCount: 21, stories: [], completedIds: [], eliminatedIds: []).
3. Her hikaye tamamlandığında (veya kota dolup durmadan hemen önce) uretim-turu-durum.json dosyasını güncelle, o ana kadar tamamlanan onaylı hikayeleri commit ve push et ki yarım kalan iş asla kaybolmasın.

ADIM 1: ADAY SEÇİMİ, ÇAKIŞMA KONTROLÜ VE TAM KAYNAK METİN
1. pipeline/otomasyon/aday-havuzu.json (ve gerekirse Project Gutenberg / Wikisource) üzerinden 1929 öncesi yayınlanmış kamu malı veya anonim halk hikayelerinden aday seç. Çeviri eserse çevirmenin de 1929 öncesi / kamu malı olduğunu doğrula. Ülke bazlı istisnaları (ör. Peter Pan UK/GOSH, Winnie-the-Pooh vb.) ele.
2. Çeşitlilik: aynı yazardan veya aynı türden yığılma olmasın.
3. Çakışma kontrolü: content/v2/index.json, content/v2/sources.json, content/v2/stories/ ve pipeline/otomasyon/kuyruk.json içindeki tüm eserlerle başlık, konu, karakter ve olay örgüsü bazında 0 çakışma doğrula.
4. Seçilen her aday için asıl kamu malı tam metni indirip <workDir>/sources/<id>-source.txt olarak kaydet (Project Gutenberg başlık/lisans kalıplarını temizle). Metin bulunamazsa adayı atla, yedek aday seç.
5. Kaynağı content/v2/sources.json içine yaz (work, author, year, sourceUrl, episode, names, keyTerms, fourPlus). Gerekirse modern film/çizgi film terimlerini pipeline/classics/copyright-terms.json listesine ekle.

ADIM 2: OLAY LİSTESİ VE 5 SEVİYELİ YAZIM
1. Yazar alt ajan (self) önce <workDir>/sources/<id>-source.txt dosyasını BAȘTAN SONA okur ve <workDir>/sources/<id>-outline.md dosyasını çıkarır:
   - Kronolojik olay listesi (olaylar ve final asıl metinle aynı kalır)
   - İzinli karakter ve yer adları
   - App Store 4+ yaş için yumuşatılan yerlerin açık notu (şiddet, kan, alkol, tütün, kumar/bahis, korku, hakaret, etnik karikatür sıfır tolerans)
2. Yazar, pipeline/classics/WRITER-BRIEF.md kurallarına ve çıkardığı olay listesine birebir uyarak content/v2/stories/<id>.json dosyasını 5 seviyede (A1, A2, B1, B2, C1) + summary + coverScene + seviye başına 3'er soruluk (toplam 15) quiz ile yazar. Asıl metinden cümle kopyalamaz (0 adet 8+ kelimelik dizi, 0 birebir cümle).
3. Quiz şıklarını python3 pipeline/classics/shuffle-quiz.py ile deterministik karıştır.
4. Otomatik kapıları çalıştır (ana repoyu kirletmeden geçici index + CLASSICS_BATCH=/tmp/lymia-tur-batch kullanarak):
   CLASSICS_BATCH=/tmp/lymia-tur-batch APP_SCHEMAS=pipeline/otomasyon/app-schemas.mjs INDEX_FILE=/tmp/lymia-tur-index-<id>.json pipeline/.venv/bin/python3 pipeline/classics/gates.py --no-lt content/v2/stories/<id>.json
   7 aktif kapının tamamı (1_schema, 2_detectors, 4_profile, 4c_core_coverage, 4p_fourplus, 6_copyright, 7_duplicate) 0 hata + Python ile kaynak metne karşı 0 adet 8-gram kopya doğrulanmadan denetçiye geçilmez. Çıktıyı <workDir>/gates/<id>-rN.txt olarak kaydet.

ADIM 3: 7 AYRI TEMİZ-BAĞLAM DENETÇİ (SIRALI + DONDURULMUŞ SON METİN)
Her hikaye için <workDir>/reviews/input/<id>-rN-full.md (anahtarlı) ve <id>-rN-no-keys.md (anahtarsız) dosyalarını üret. Ardından her biri temiz bağlamlı, yazar olmayan ve önceki denetçilerin görüşünü GÖRMEYEN 7 ayrı alt ajan (research) çalıştır:
1) Kaynak denetçisi (1/7): <id>-source.txt ve <id>-outline.md ile 5 seviyeyi karşılaştırır; olay, karakter, yer, kronoloji ve final sadakatini sınar.
2) Gramer denetçisi 1 (2/7): 5 seviye + 15 quiz + üst bilgiyi cümle cümle dil bilgisi, zaman uyumu, artikel/edat, imla, noktalama ve doğal İngilizce yönünden denetler.
3) Gramer denetçisi 2 — Kör (3/7): Gramer-1'in sonucunu kesinlikle görmeden hikayeyi 5 seviyede + 15 quizde cümle cümle okur.
   **EK KURAL:** Gramer-1 ile Gramer-2 farklı karar verirse (biri PASS biri FAIL) hikaye KALDI sayılır ve düzeltilir!
4) Seviye denetçisi (4/7): WRITER-BRIEF.md ve gates profili üzerinden A1-C1 gramer kısıtlarını (A1/A2 yasaklı yapıları, B1'de past perfect / ön konumlu participle / çekimli pasif / if-unless sızıntısı), cümle tavanlarını ve C1 edebi düzeyini denetler.
5) Quiz ve mantık denetçisi (5/7): ÖNCE yalnızca <id>-no-keys.md üzerinden 15 soruyu kör çözer, SONRA <id>-full.md anahtarıyla 15/15 eşleşmeyi ve 5 seviye arası olay/yer/zaman/sayı/karakter tutarlılığını doğrular.
6) Güvenlik ve telif denetçisi (6/7): App Store 4+ (şiddet, korku, alkol, tütün, kumar/bahis, hakaret, etnik karikatür = 0), copyright-terms.json (0 eşleşme), modern film/dizi öğesi (0) ve kaynak metinden birebir kopyalanmış cümle / 8+ kelimelik dizi (0) kontrolü yapar.
7) Son okur (7/7): Editoryal direktör gözüyle A1'den C1'e okur, 10 üzerinden puan verir. 8.0 altı KALDI sayılır.

DÜZELTME VE DONDURULMUŞ METİN KURALI:
- Her denetçi raporunu <workDir>/reviews/<id>-rN-a{1..7}-*.md olarak kaydet. Hatalı cümle, neden ve önerilen düzeltme olmadan yalnız "geçti" yazan rapor geçersizdir.
- 7 denetçiden biri bile KALDI derse (veya Gramer-1 ile Gramer-2 uyuşmazsa) bulguları yazara ver; yazar düzeltsin, gates.py yeniden geçsin.
- Metin değiştiyse sonda gates.py VE 7/7 denetçinin TAMAMI değişmemiş aynı dondurulmuş son metin üzerinde yeniden çalışır. Hikaye ancak aynı son metin 7/7 denetçiden de geçtiğinde onaylanır!
- En fazla 3 tam tur. 3 turda geçemeyen hikayeyi ele (content/v2/stories/<id>.json ve content/v2/sources.json kaydını geri al, eliminatedIds'e ekle) ve havuzdan yeni adayla 21 sayısını tamamla.

ADIM 4: 5 SEVİYELİ SES VE DOĞRULAMA
1. 7/7 onaylı her hikaye için 5 seviyeli MP3 ve kelime zamanlamalarını üret:
   pipeline/.venv/bin/python pipeline/generate-audio.py --story content/v2/stories/<id>.json
2. Ses doğrulaması yap ve logu <workDir>/audio-check.txt dosyasına yaz:
   CLASSICS_BATCH=/tmp/lymia-tur-batch python3 pipeline/classics/audio-check.py <onayli-idler...>
   0 hata zorunludur.

ADIM 5: KAPAKLAR (ÜCRETSİZ KOTA VARSA ÜRET, YOKSA KAPAK BEKLİYOR BIRAK)
1. docs/COVER-STYLE.md LSS stilini ve content/v2/covers/st-0273-b429f5d1.webp referansını kullanarak ücretsiz görsel aracıyla kapak üretmeyi dene (her hikaye için tek görsel, SVG/kodla çizme).
2. Üretilen her kapağı ayrı temiz-bağlamlı Kapak Denetçisine 3:4 (900x1200) kırpılmış haliyle 6 ölçütle denetlet (yazı/harf, el/yüz/anatomi, hikaye/4+ uyumu, 3:4 kırpma, film benzerliği, LSS uyumu). En fazla 3 deneme; geçenleri node pipeline/import-covers-v2.mjs --src <dir> --ids ... --allow-unlisted ile içe al.
3. Ücretsiz görsel kotası dolarsa veya yoksa hikayeyi elenmiş sayma: promptları qa/otomasyon/kalan-kapaklar-promptlar.md ve qa/otomasyon/kalan-kapaklar-gemini-script.json dosyalarına ekle; hikaye kuyrukta "kapak bekliyor" durumunda kalsın.

ADIM 6: KUYRUK, TEST, COMMIT VE PUSH
1. node pipeline/otomasyon/kuyruk-olustur.mjs çalıştır. lastPublishedWeek ve mevcut yayında/hazır hikayelerin korunduğunu doğrula.
2. node --test pipeline/otomasyon/*.test.mjs ile otomasyon testlerini çalıştır.
3. git diff -- content/index.json content/stories/ content/v2/index.json çıktısının 0 bayt olduğunu ve qa/classics-batch-03/ içinde artık dosya olmadığını doğrula.
4. Değişiklikleri (story JSON'ları, audio/timing dosyaları, sources.json, kuyruk.json, kanıt klasörü ve uretim-turu-durum.json) commit ve origin/main'e push et.

TUR SONU RAPORU (en fazla 10 satır + 3 satır özet)
Eklenen hikaye listesi, kaynak bağlantıları, 7 denetçi sonuçları, bulunan/düzeltilen hata sayıları, audio-check ve kapak durumu, elenenler, güncel kuyruk.json stok sayıları ve commit SHA'sı.
```
