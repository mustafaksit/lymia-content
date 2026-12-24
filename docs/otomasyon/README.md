# Lymia Otomatik Hikaye Yayın ve Stok Rehberi

Bu rehber, Lymia uygulamasının haftalık hikaye yayınının ve otomatik stok üretiminin nasıl çalıştığını, nasıl durdurulup başlatıldığını ve sorun çıktığında ne yapılacağını sade bir dille anlatır.

---

## 1. Sistem Nasıl Çalışıyor?

Sistem, **GitHub Actions** (GitHub sunucularında bilgisayarın kapalıyken bile zamanı gelince otomatik çalışan görev servisi) üzerinde çalışır. Bilgisayarının açık olmasına veya elle bir işlem yapmana gerek yoktur.

- **Yayın zamanı:** Her salı Türkiye saatiyle **10:10**'da (sunucu saatine göre UTC 07:10) otomatik başlar.
- **Hikaye seçimi:** Sistem `pipeline/otomasyon/kuyruk.json` dosyasındaki kuyruğa (yayın sırasına) bakar. Metni, 5 seviyeli sesi, zamanlama dosyaları ve kapağı eksiksiz olup kalite denetiminden geçmiş, yani durumu `"hazır"` olan sıradaki **7 hikayeyi** seçer.
- **Eski uygulamaya dokunmama kuralı:** Eski sürüm uygulamanın okuduğu `content/index.json` dosyasına ve eski hikaye klasörüne hiç dokunulmaz. Yalnızca yeni uygulamanın okuduğu `content/v2/index.json` kataloğu (uygulamadaki hikaye listesi) güncellenir.
- **Sürüm numarası (`contentVersion`):** `contentVersion`, mobil uygulamanın yeni hikaye geldiğini anlamak için kontrol ettiği sayaç numarasıdır. Her yayında mutlaka 1 artar ve hiçbir zaman geri düşmez.
- **Önbellek temizliği ve canlı doğrulama:** Yeni katalog GitHub'a kaydedildikten sonra **jsDelivr** (dosyaları kullanıcılara hızlı ulaştıran içerik dağıtım ağı, yani CDN) önbelleği (dosyaların geçici kopyası) temizlenir. Sistem ardından hem doğrudan GitHub üzerinden hem de jsDelivr üzerinden yeni sürümün, 7 hikayenin, kapak görsellerinin ve 5 seviye ses/zamanlama dosyalarının sağlam şekilde açıldığını canlı olarak doğrular.
- **Tek rapor yeri:** Her haftalık çalışmanın sonucu, depodaki **GitHub Issue #5 ("Lymia Haftalık Rapor")** (GitHub'da bildirim ve kayıtların toplandığı tek başlık) altına en fazla 6 satırlık sade Türkçe bir yorum olarak yazılır. Yayında kaç hikaye çıktığı, kalan stok sayısı ve bir sorun olup olmadığı tek yerden takip edilir.

---

## 2. Nasıl Durdurulur / Yeniden Açılır?

Otomatik haftalık yayını (veya otomatik stok üretimini) istediğin zaman GitHub web sitesinden tarayıcı üzerinden durdurabilir ve yeniden açabilirsin.

### Durdurma adımları

1. Tarayıcıda `mustafaksit/lymia-content` deposunun sayfası açılır.
2. Üst menüdeki **Actions** sekmesine girilir.
3. Sol sütundaki listeden **Haftalık Hikaye Yayını** (stok üretimini durdurmak için **Otomatik Stok Üretimi**) seçilir.
4. Sağ üst köşedeki üç nokta (**...**) düğmesine tıklanır.
5. Açılan menüden **Disable workflow** (iş akışını devre dışı bırak) seçilir.

Bu işlemden sonra sistem zamanı gelse bile kendiliğinden çalışmaz.

### Yeniden açma adımları

1. Aynı **Actions** sayfasında sol sütundan **Haftalık Hikaye Yayını** (veya **Otomatik Stok Üretimi**) seçilir.
2. Sayfanın üstündeki sarı uyarı şeridinde yer alan **Enable workflow** düğmesine (veya sağ üstteki üç nokta menüsünden **Enable workflow** seçeneğine) tıklanır.

---

## 3. Nasıl Elle Başlatılır ve Deneme (`dry_run`) Modu Nasıl Çalışır?

Salı saat 10:10'u beklemeden sistemi elle başlatmak veya canlıya dokunmadan deneme yapmak için şu adımlar izlenebilir:

1. Depo sayfasında üst menüdeki **Actions** sekmesine girilir.
2. Sol sütundan **Haftalık Hikaye Yayını** seçilir.
3. Sağ üstteki **Run workflow** (iş akışını çalıştır) düğmesine tıklanır.
4. Açılan küçük pencerede iki kutucuk bulunur:
   - **`dry_run` (Deneme modu):** İşaretlendiğinde sistem hangi 7 hikayeyi seçeceğini ve tüm dosya kontrollerini gerçekmiş gibi çalıştırır; ancak canlı kataloğu değiştirmez, depoya kayıt (commit/push) atmaz ve Issue #5'e yorum yazmaz. Bir sonraki yayında ne olacağını risksiz görmek için kullanılır.
   - **`force_same_week` (Aynı hafta korumasını yoksay):** Aşağıda anlatılan aynı hafta korumasını bilerek geçmek gerektiğinde işaretlenir.
5. Yeşil **Run workflow** düğmesine tıklanarak işlem başlatılır.

### Aynı hafta ikinci kez çalışırsa neden yayın yapmaz?

Sistem `pipeline/otomasyon/kuyruk.json` içindeki `lastPublishedWeek` (en son yayın yapılan hafta kodu) bilgisini kontrol eder. O hafta içinde zaten bir yayın yapılmışsa, yanlışlıkla üst üste ikinci kez 7 hikaye yayınlanmasını önlemek için sistem 0 hikaye ile güvenle durur ve canlı kataloğa dokunmaz. Aynı hafta içinde gerçekten ikinci bir paket yayınlamak istersen `Run workflow` penceresindeki `force_same_week` kutucuğunu işaretlemen yeterlidir.

---

## 4. Kapağı Bekleyen Hikayelere Kapak Nasıl Eklenir?

Metni ve 5 seviyeli sesi hazır olan ancak kapak görseli henüz eklenmemiş hikayeler kuyrukta `"kapak bekliyor"` durumunda bekler. Kapak eklenmeden haftalık yayına alınmazlar.

1. **Hazır tarifleri bulma:** Kapağı bekleyen hikayelerin görsel üretim tarifleri (prompt metinleri) `qa/otomasyon/kalan-kapaklar-promptlar.md` dosyasında listelenir.
2. **Toplu kapak üretimi (isteğe bağlı):** `qa/otomasyon/kalan-kapaklar-gemini-script.json` dosyası toplu üretim için hazırlanmıştır. Bu dosya `gemini-auto-create-script/prompts.json` olarak kopyalanıp o projede `npm run ui` komutuyla toplu görsel üretimi çalıştırılabilir.
3. **Dosya adlandırma:** Üretilen her görsel kendi hikaye kimliğiyle adlandırılır (örneğin `st-0323.png`, `st-0328.png`) ve hepsi tek bir klasöre (örneğin `~/Downloads/lymia-kapaklar`) konur.
4. **Kapağı projeye alma ve kuyruğu güncelleme:** İçerik deposunun ana klasöründe terminal (komut satırı penceresi) üzerinden şu iki komut sırayla çalıştırılır:

```bash
node pipeline/import-covers-v2.mjs --src <KLASOR_YOLU> --ids st-0323,st-0328 --allow-unlisted
node pipeline/otomasyon/kuyruk-olustur.mjs
```

- İlk komut görselleri uygulamanın beklediği WebP (hızlı yüklenen modern görsel biçimi) formatına çevirip `content/v2/covers/` klasörüne taşır. `--allow-unlisted` bayrağı, henüz canlı katalogda olmayan kuyruk hikayelerinin kapaklarının da kabul edilmesini sağlar. Kapağı bekleyen tüm hikaye kimliklerinin eksiksiz listesi `qa/otomasyon/kalan-kapaklar-promptlar.md` dosyasının üst kısmında kopyalamaya hazır haldedir.
- İkinci komut (`kuyruk-olustur.mjs`) kuyruğu yeniden tarar ve kapağı eklenen hikayelerin durumunu `"kapak bekliyor"` yerine `"hazır"` yapar.

Değişiklikler depoya kaydedilip gönderildiğinde (commit ve push), yeni kapağı eklenen hikayeler sıradaki salı yayınında otomatik olarak yerini alır.

---

## 5. Stok Nasıl Yenilenir?

### Asıl sıfır-bütçe stok yenileme yolu (`URETIM-TURU.md`)

Yeni hikaye stoğu üretmek için kullanılan ana yöntem `docs/otomasyon/URETIM-TURU.md` dosyasında yer alan **21 hikayelik hazır üretim turu promptu**dur. Ücretli API veya abonelik kullanmadan tek seferde 3 haftalık (21 hikaye) kamu malı klasik üretir, 5 seviye metin/quiz, otomatik kalite kapıları (4c dahil), 4 ayrı temiz-bağlam denetçi, 5 seviye seslendirme ve LSS kapak aşamalarından geçirip `pipeline/otomasyon/kuyruk.json` dosyasını günceller.

### Günlük stok üretimi iş akışı (`stok-uretim.yml`) - bilinçli olarak kapalı

`.github/workflows/stok-uretim.yml` iş akışındaki günlük otomatik zamanlama (`schedule`), Faz 4 kalite denemesi sonucunda **şu an bilinçli olarak kapalı** tutulmaktadır (ücretsiz Groq kotasının 2. hikayede dolması ve 4c kelime kapısının geçilememesi nedeniyle). İş akışı şu an yalnızca elle (**Actions -> Otomatik Stok Üretimi -> Run workflow**) çalıştırılabilir:

- **Stok 21'in üzerindeyse:** Kuyrukta en az 21 `"hazır"` hikaye (3 haftalık stok) varsa sistem yeni hikaye üretmeden sessizce kapanır.
- **Stok 21'in altına inerse (elle çalıştırıldığında):** Sistem her çalışmada en fazla `max_stories` (varsayılan **2**) yeni hikaye üretmeyi dener; istenirse `dry_run` ile deneme modunda çalıştırılabilir.

### Stok 14'ün altına inerse ne olur?

Her haftalık yayın sonunda kalan `"hazır"` hikaye sayısı **14'ün altına** (yani 2 haftalık stoğun altına) düşerse, **GitHub Issue #5 ("Lymia Haftalık Rapor")** yorumuna otomatik olarak ayrı bir uyarı satırı eklenir:

`Uyarı: Hazır stok 14 altına düştü (... kaldı), yeni stok üretimi gerekiyor.`

Bu uyarı göründüğünde `docs/otomasyon/URETIM-TURU.md` dosyasındaki hazır ajan promptu ile tek seferde 21 yeni hikaye üretilerek stok yenilenir.

---

## 6. Geri Alma (Acil Durum)

Yayınlanan 7 hikayede beklenmedik bir sorun çıkarsa iki katmanlı koruma bulunur:

### Otomatik geri alma

Haftalık yayın depoya gönderildikten sonra sistem canlı dosyaları tek tek kontrol eder. GitHub ham dosyalarında veya jsDelivr tarafında bozuk dosya ya da şema hatası (uygulamanın okuyamayacağı eksik/bozuk JSON yapısı) tespit edilirse, sistem kendiliğinden geri alma (`geri-al.mjs`) çalıştırır. Sorunlu 7 hikayeyi katalogdan çıkarır, jsDelivr önbelleğini tekrar temizler ve yapılan geri almayı Issue #5'e raporlar.

### Elle geri alma (`geri-al.mjs`)

Yayın başarılı geçtikten sonra bir hikayede içerik, ses veya kapak sorunu fark edilirse, içerik deposunun ana klasöründe terminal üzerinden şu komut çalıştırılabilir:

- Son yayınlanan haftanın 7 hikayesinin tamamını geri almak için:

```bash
node pipeline/otomasyon/geri-al.mjs
```

- Yalnızca belirli hikaye kimliklerini katalogdan çıkarmak için:

```bash
node pipeline/otomasyon/geri-al.mjs --ids st-0324,st-0325
```

- Önce canlıya dokunmadan ne yapılacağını görmek için komutun sonuna `--dry-run` eklenebilir:

```bash
node pipeline/otomasyon/geri-al.mjs --dry-run
```

Geri alınan hikayeler `kuyruk.json` içinde yeniden `"hazır"` (kapağı yoksa `"kapak bekliyor"`) durumuna döner ve `lastPublishedWeek` bilgisi önceki yayına çekilir.

### `contentVersion` neden geri gitmez?

Lymia uygulaması telefonlarda yalnızca mevcut sürüm numarasından **daha büyük** bir `contentVersion` gördüğünde yeni kataloğu indirir. Geri alma sırasında numara düşürülseydi, sorunlu sürümü çoktan indirmiş telefonlar daha küçük numaralı kataloğu görmezden gelir ve hatalı hikaye kullanıcılarda kalırdı. Bu nedenle `geri-al.mjs` de her zaman `contentVersion` değerini **+1 artırır**; böylece bütün cihazlar temizlenen kataloğu hemen alır.

---

## 7. Sık Karşılaşılan Sorunlar ve Çözümleri

### jsDelivr önbellek gecikmesi ve 50MB paket sınırı

- **Belirti:** Issue #5 yorumunda `Önbellek/CDN erişim gecikmesi (raw.githubusercontent.com doğrulandı, jsDelivr: ...)` veya `jsDelivr 50MB paket sınırı` notu görülür.
- **Sebep:** Dosyalar GitHub'da sağlam şekilde güncellenmiştir ancak jsDelivr dağıtım ağı 30 dakikalık kontrol süresi içinde eski kopyayı henüz bırakmamış olabilir ya da depo boyutu nedeniyle bazı varlıklar jsDelivr'ın `50MB paket sınırı` engeline takılabilir. Dosyalar bozuk olmadığı için sistem geri alma yapmaz; uygulama 1.2 ve sonrası bu durumlarda otomatik olarak `raw.githubusercontent.com` yedeğine düşer.
- **Çözüm:** Önbellek gecikmesi çoğu zaman 1-2 saat içinde kendiliğinden düzelir; 50MB paket sınırında ise `raw.githubusercontent.com` yedeği otomatik devreye girdiği için ek işlem gerekmez. Beklemek istemezsen tarayıcıda şu adresi açarak önbellek temizliğini elle tetikleyebilirsin:
  `https://purge.jsdelivr.net/gh/mustafaksit/lymia-content@main/content/v2/index.json`

### Ücretsiz API kotası dolması

- **Belirti:** Stok üretimi veya kapak üretimi günlüğünde `429 RESOURCE_EXHAUSTED` veya kota doldu hatası görülür.
- **Sebep:** Metin veya kapak üretimi için kullanılan ücretsiz **API** (yapay zeka servislerine otomatik bağlanma arayüzü) günlük ya da saatlik sınırına ulaşmıştır.
- **Çözüm:** Bu durum salı günkü haftalık yayını etkilemez (yayın sırasında yapay zeka API'si kullanılmaz). Stok üretimi bir sonraki çalışmada kaldığı yerden devam eder. Kapak üretiminde kota dolduysa birkaç saat sonra kota yenilendiğinde 4. bölümdeki adımlarla kalan kapaklar tamamlanabilir.

### Aynı hafta ikinci çalıştırma

- **Belirti:** Elle başlatılan yayında Issue #5 veya günlükte `0 hikaye (bu hafta zaten yayın yapıldı)` yazar.
- **Sebep:** Aynı hafta içinde ikinci kez yanlışlıkla yayın yapılmasını engelleyen koruma devreye girmiştir.
- **Çözüm:** Eğer zaten o haftanın yayını çıktıysa ek bir işlem gerekmez. Gerçekten aynı hafta ikinci bir paket yayınlanacaksa **Run workflow** penceresinde `force_same_week` kutucuğu işaretlenerek tekrar çalıştırılır.

### Kapak eksikliği

- **Belirti:** Kuyrukta hikayeler olmasına rağmen `"yayına hazır hikaye kalmadı"` uyarısı gelir veya kalan hazır stok beklenenden az görünür.
- **Sebep:** Hikayelerin metin ve ses dosyaları hazır olsa bile kapağı eksik olanlar `"kapak bekliyor"` durumunda kalır ve yayına alınmaz.
- **Çözüm:** 4. bölümdeki adımlarla kapaklar üretilip `import-covers-v2.mjs --allow-unlisted` ve `kuyruk-olustur.mjs` komutları çalıştırılır.

### Workflow (iş akışı) yetki hatası

- **Belirti:** GitHub Actions günlüğünde `403`, `Permission denied` veya `Resource not accessible by integration` hatası görülür ve sistem depoya kayıt atamaz ya da Issue #5'e yorum yazamaz.
- **Sebep:** GitHub deposunun ayarlarında iş akışlarına yazma izni kısıtlanmış olabilir.
- **Çözüm:** Depo sayfasında **Settings -> Actions -> General** bölümüne girilir. Sayfanın altındaki **Workflow permissions** kısmında **Read and write permissions** seçeneğinin işaretli olduğundan emin olunup kaydedilir.
