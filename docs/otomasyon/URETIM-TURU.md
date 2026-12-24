# 21 Hikayelik Klasik Üretim Turu

Bu doküman, `mustafaksit/lymia-content` deposunda tek seferde 21 yeni kamu malı klasik hikaye üretmek, denetlemek, ses ve kapaklarını hazırlayıp yayın stokuna (`pipeline/otomasyon/kuyruk.json`) eklemek için kullanılacak hazır ajan promptunu içerir.

## Ne zaman kullanılır

- `pipeline/otomasyon/kuyruk.json` içindeki hazır hikaye stoku 14'ün altına indiğinde (2 haftadan az yayın stoku kaldığında).
- Günlük ücretsiz LLM üretimi kapalıyken veya tek seferde 3 haftalık (21 hikaye) yeni klasik hikaye stoku doldurmak gerektiğinde.

## Kısa kullanım kılavuzu

1. `mustafaksit/lymia-content` deposunda çalışan yeni bir yapay zeka ajanı oturumu (kodlama/içerik orkestratörü) aç.
2. Aşağıdaki `text` bloğunun tamamını kopyalayıp tek seferde yapıştır.
3. Ajan soru sormadan 6 adımı sırayla tamamlar, `pipeline/otomasyon/kuyruk.json` dosyasını günceller ve değişikliği push eder.
4. Ücretsiz kapak üretimi o an çalışmıyorsa ajan eksik kapak promptlarını `qa/otomasyon/kalan-kapaklar-promptlar.md` dosyasına ekler. Görseller üretilip `node pipeline/import-covers-v2.mjs --allow-unlisted` ile alındıktan sonra `node pipeline/otomasyon/kuyruk-olustur.mjs` yeniden çalıştırılır.
5. Bu turda `content/v2/index.json` güncellenmez. Haftalık yayın zamanlayıcısı her salı 10:10'da kuyruktaki hazır hikayeleri kendisi yayınlar.

## Hazır üretim turu promptu

```text
Repo: mustafaksit/lymia-content (yerel çalışma kopyasındasın).
Görev: Tek seferde 21 yeni, 1929 öncesi kamu malı klasik hikaye üret, otomatik kapılardan ve 4 ayrı temiz-bağlam denetçiden geçir, 5 seviye sesini ve LSS kapaklarını hazırla, yayın kuyruğunu (pipeline/otomasyon/kuyruk.json) güncelle, commit ve push yap.

DEĞİŞMEZ KURALLAR
- content/index.json ve content/stories/ klasörüne asla dokunma (v1 katalog kilitlidir).
- content/v2/index.json dosyasına bu turda dokunma. Haftalık yayın zamanlayıcısı her salı 10:10'da stoku kendisi yayınlayacaktır.
- contentVersion değerini elle değiştirme.
- Mevcut hikayeleri, sesleri veya kapakları silme, üzerine yazma.
- Ücretli API, ücretli servis veya abonelik açma/kullanma. Tüm üretim yerel araçlar, alt ajanlar ve ücretsiz yöntemlerle yapılır.
- Soru sormadan, adım adım ilerle. Her kapıyı ve komutu gerçekten çalıştırıp çıktısını doğrula; kanıtsız geçti yazma.

ADIM 1: 21 ADAY SEÇİMİ VE SOURCES.JSON KAYDI
1. pipeline/otomasyon/aday-havuzu.json dosyasını oku ve 21 adet kullanılmamış, 1929 öncesi kamu malı (public domain) aday seç. Ülke bazlı telif istisnası (örneğin Peter Pan / UK GOSH, Winnie-the-Pooh vb.) taşıyan eserleri seçme.
2. Çeşitlilik sağla: aynı yazardan ve aynı türden/alt temadan yığılma olmasın; farklı yazarlar, dönemler ve hikaye türleri dengeli dağılsın.
3. Çakışma kontrolü yap: content/v2/index.json, content/v2/sources.json, content/v2/stories/ ve pipeline/otomasyon/kuyruk.json içindeki mevcut tüm hikayelerle (başlık, eser adı ve özet bazında) sıfır çakışma olduğunu doğrula.
4. Sıradaki boş 21 hikaye kimliğini (st-XXXX) belirle ve bu tur için bir çalışma klasörü oluştur (örneğin qa/otomasyon/tur-YYYY-MM-DD/ ve içinde batch-ids.json).
5. Seçilen 21 adayı content/v2/sources.json içindeki stories.<id> yapısına eksiksiz ekle (work, author, year, sourceUrl, episode, names, keyTerms, fourPlus).
6. Seçilen eserlerin bilinen film, çizgi film veya müzikal uyarlamalarına özgü yasak karakter, isim, replik veya öğeleri varsa pipeline/classics/copyright-terms.json listesine ekle.

ADIM 2: HİKAYE YAZIMI VE OTOMATİK KAPILAR
1. Her hikaye için ayrı bir yazar alt ajanı başlat (aynı dosyaya iki ajan dokunmaz; bağımsız hikayeler paralel işlenebilir).
2. Her yazar yalnızca pipeline/classics/WRITER-BRIEF.md kurallarına ve content/v2/sources.json > stories.<id> kaydına uyarak 5 seviye (A1, A2, B1, B2, C1), summary, coverScene ve her seviye için 3'er soruluk quiz içeren content/v2/stories/st-XXXX.json dosyasını yazsın. Yazar content/v2/index.json dosyasına dokunmaz, index-add.mjs çalıştırmaz ve commit/push atmaz.
3. Her hikaye için python3 pipeline/classics/shuffle-quiz.py çalıştırarak quiz şıklarını deterministik karıştır (doğru cevap korunur).
4. CLASSICS_BATCH=<tur-klasoru> ile pipeline/.venv/bin/python pipeline/classics/gates.py çalıştır (paralel yazarlar için gerekiyorsa paylaşımlı LanguageTool sunucusu kullan).
5. 4c dahil tüm otomatik kapılardan (şema, D1-D5, gramer, seviye profili ve A1/A2 sözcük/dil bilgisi kuralları, telif, tekrar) 0 hata alınana kadar ilgili yazara düzelttir. (Not: content/v2/index.json bu turda güncellenmediği için kapı yalnız index girdisi eksikliğini bildirirse bunu ayrı doğrula; metin, şema, D1-D5, gramer, 4a/4b/4c, telif ve tekrar kapılarının tamamı 0 hata olmalıdır.)

ADIM 3: 4 AYRI TEMİZ-BAĞLAM DENETÇİ İLE KÖR İNCELEME
1. pipeline/classics/review-input.py ile yalnız okur metnini içeren kör inceleme girdilerini üret. Denetçilere yazar geçmişi, kaynak notları, kapı logları veya önceki incelemeler verilmez.
2. Her hikaye için yazar geçmişini kesinlikle görmeyen, taze bağlamlı 4 ayrı uzman denetçi alt ajanı çalıştır (pipeline/classics/REVIEWER-PROMPT.md kurallarını ve "a reader would actually stumble on" ilkesini esas alarak):
   - Denetçi 1 (Gramer ve doğallık): dil bilgisi hataları, doğal İngilizce akışı, ders kitabı veya çeviri kokan ifadeler, konuşmacı belirsizliği.
   - Denetçi 2 (Seviye ve A1 anlaşılırlığı): A1-C1 dil bilgisi kısıtları, kelime/cümle uzunluğu profili, C1'in şişirme olmadan edebi olması ve A1 metninin gerçek bir A1 okuru tarafından sözlüksüz anlaşılırlığı.
   - Denetçi 3 (Quiz ve tutarlılık): 5 seviye arası olay/anlam tutarlılığı, mantık ve olay örgüsü bütünlüğü, her seviyedeki 3 quiz sorusunun metinle birebir doğruluğu, tek savunulabilir doğru şık ve net çeldiriciler.
   - Denetçi 4 (4+ güvenlik ve telif): App Store 4+ uygunluğu (kan, yara, şiddet betimi, korkutuculuk, alkol/madde, intihar, cinsellik, etnik/ırksal karikatür sıfır tolerans), 1929 öncesi özgün edebi esere sadakat ve film/çizgi film/müzikal öğesi yasağı.
3. 4 denetçiden herhangi birinden KALDI (FAIL) alan hikayeyi yalnızca somut bulgularla kendi yazarına geri gönder; düzeltme sonrası shuffle-quiz.py + gates.py yeniden çalıştır ve tekrar taze denetçiden geçir.
4. Bir hikaye en fazla 3 tur düzeltilir. 3 tur sonunda hala geçmeyen hikayeyi ele (content/v2/stories/<id>.json dosyasını ve content/v2/sources.json kaydını geri al) ve mümkünse aday havuzundan yedek adayla 21 sayısını tamamla; elenenleri tur özetinde belirt.

ADIM 4: 5 SEVİYE SES VE ZAMANLAMA ÜRETİMİ
1. Denetimden geçen her hikaye için 5 seviyenin MP3 ses ve kelime/cümle timings dosyalarını üret:
   pipeline/.venv/bin/python pipeline/generate-audio.py --story content/v2/stories/<id>.json
2. python3 pipeline/classics/audio-check.py çalıştır ve tüm yeni hikayelerde 0 hata olduğunu doğrula (süre, kelime hizalaması ve cümle zamanları tam olmalı). Hata çıkan sesi yeniden üretip tekrar doğrula.

ADIM 5: LSS STİLİ KAPAK ÜRETİMİ, DENETİM VE İÇE AKTARMA
1. docs/COVER-STYLE.md dosyasını oku. Her hikaye için LSS (Lymia Sunny Storybook) stiline, sabit Style/Avoid bloklarına ve 2:3 (1024x1536, 3:4 kırpma güvenli alan) kadraj kurallarına birebir uyan kapak promptu hazırla.
2. Ücretsiz kapak üretim yolu çalışıyorsa görselleri üret. Ücretsiz yol çalışmıyorsa durma; üretilemeyen kapakların eksiksiz LSS promptlarını hikaye kimliği ve başlığıyla qa/otomasyon/kalan-kapaklar-promptlar.md dosyasına ekle.
3. Üretilen her kapağı bağımsız bir kapak denetçi alt ajanından geçir: yazı/harf/rakam yok, çerçeve/beyaz kenar/vinyet yok, 4+ güvenli, LSS stili tutarlı (temiz koyu kahve kontur, parlak güneşli guaj renkler, tarama/gravür yok), 3:4 kırpmada baş ve ana nesneler kesilmiyor, film/çizgi film tasarımına benzemiyor. Kalan kapakları yeniden üret.
4. Geçen kapakları şu komutla içeri al:
   node pipeline/import-covers-v2.mjs --allow-unlisted

ADIM 6: KUYRUĞU GÜNCELLE, COMMIT VE PUSH YAP
1. Kuyruğu güncelle:
   node pipeline/otomasyon/kuyruk-olustur.mjs
2. Son doğrulama yap: git status ve git diff --stat ile content/index.json, content/stories/ ve content/v2/index.json dosyalarına dokunulmadığını, contentVersion alanının değişmediğini ve pipeline/otomasyon/kuyruk.json dosyasının yeni hikayeleri içerdiğini kontrol et.
3. Değişiklikleri anlamlı bir commit mesajıyla commit et ve mustafaksit/lymia-content deposuna push et.
4. content/v2/index.json dosyasına bu turda dokunma; haftalık yayın zamanlayıcısı salı 10:10'da kendisi yayınlayacaktır.

TUR SONU ÖZETİ
Bitince yalnızca kısa ve kanıtlı bir özet ver:
- Eklenen hikaye kimlikleri ve başlıkları (tamamlanan / elenen sayısı)
- gates.py (4c dahil), 4'lü kör denetim ve audio-check.py sonuçları
- Kapak durumu (içe aktarılanlar ve varsa qa/otomasyon/kalan-kapaklar-promptlar.md dosyasına eklenenler)
- Güncel kuyruk.json stok sayısı ve push edilen commit SHA'sı
```
