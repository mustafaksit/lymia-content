# Denetçi 7/7 — Son Okur Raporu: st-0375 (r3)

- **Alt Ajan:** `e49fbc55-d42b-4501-8b41-bb46d41d7b54`
- **Puan:** **7.1/10** (< 8.0)
- **Karar:** `VERDICT: FAIL`

## Öncelikli Düzeltme Listesi (8.5+ İçin)

### A1 (KRİTİK — cümle <= 8 kelime, 250-330w, yasak gramer yok, core >= 0.92)
1. **P1:** Jack'in sahte "Ernest" kardeşi uydurduğunu ve Lady Bracknell'in Algernon'un teyzesi olduğunu açıkça kur (`He also talked about a fake brother, Ernest.` + `Lady Bracknell was Algernon's aunt.`).
2. **P2:** Gwendolen'in gelişi ve Jack'in evlilik teklifini ekle (`Jack asked Gwendolen to marry him.`) ki Lady Bracknell'in P3'teki "no" cevabı havada kalmasın.
3. **P4:** Jack eve dönünce öfkelenmesini köprüle (`Then Jack came home and felt very angry. Still, Algernon stayed and asked Cecily to marry him.`).
4. **P5:** `"Outside, both men wanted to eat warm muffins."` kopukluğunu gider: `"Both women felt angry and went inside. Jack and Algernon stayed outside and ate muffins."` (veya `warm muffins`).
5. **P6-P7:** Miss Prism'i kısaca tanıt (`Cecily's teacher, Miss Prism, came in.`), ve finalde `"Jack had his father's name. Their father's first name was Ernest. So Jack was really Ernest!"` nedenselliğini tamamla.

### A2 (KRİTİK — cümle <= 12 kelime, 400-520w, yasak `that`-clause/pasif yok, core >= 0.95)
1. **P1:** `"young girl"` -> `"young woman"`.
2. **P3:** Lady Bracknell'in yan odaya geçişini ve teyze bağını ekle: `"Algernon took his aunt, Lady Bracknell, into the next room."` (böylece `"Then Lady Bracknell returned"` mantıklı olur ve kardeşlik bağı kurulur!).
3. **P4:** `"wrote it on his shirt"` -> `"wrote it on his shirt sleeve"` (A2 Quiz Q2'yi de `"On his shirt sleeve"` diye güncelle!).
4. **P5:** Miss Prism ve Chasuble'ı tek cümleyle tanıt: `"Cecily's teacher, Miss Prism, and the local minister, Chasuble, stood in the garden."`
5. **P7:** `"Algernon told his aunt he wanted to marry Cecily."` -> A2'de `that`-clause yasak, o yüzden doğrudan konuşma kullan: `"I want to marry Cecily," Algernon told his aunt. Lady Bracknell liked Cecily's money, so she said yes. However, Jack was Cecily's guardian, and he said no.`
6. **P8:** `"Jack had the same name as his father, an army officer. An old army book gave his father's name: Ernest."`
7. **A2 Quiz:** Q1 şık 0'daki `"To avoid boring family dinners"` -> `"To avoid family dinners"` (metinle birebir); Q2 şık 0 -> `"On his shirt sleeve"`; ve A2 Quiz `correctIndex` değerlerini karıştır (hepsi `0, 0, 0` olmasın, örn. `0, 2, 1`).

### B1 (cümle <= 16, 620-820w, past perfect/participle clause/pasif YOK!)
1. **P1:** Jack'in sahte kardeş uydurduğunu ekle (`and invented a wild younger brother named Ernest, while using that name himself in London`).
2. **P4:** `"both elders"` -> `"them both out for a walk"`.
3. **P7:** Ardışık `"Both angry women... Both women..."` tekrarını gider (NOT: participle clause `leaving...` kullanma! `"Then they walked inside and left the guilty men beside the tea table."`).
4. **P9:** Bebeği el çantasına koyma adımını ekle ve ardışık diyalog etiketi tekrarını gider: `Miss Prism hung her head. "I mixed up the book and the baby," she admitted softly. "I put the baby in my black handbag and left it at Victoria Station."`

### B2 (cümle <= 22, 950-1150w)
1. **P3:** `"next door"` -> `"into the next room"`.
2. **P6:** `"send Algernon away... sent the carriage away"` -> ikincisi `"Algernon dismissed the carriage"`.
3. **P8 (DİYALOG):** Çay sahnesine Gwendolen ve Cecily arasında 2-3 kısa iğneli diyalog repliği ekle (örn. şeker ve pasta konusunda) — Wilde komedisi canlansın!
4. **P10:** `"bound her until thirty-five"` -> `"needed his consent to marry until she turned thirty-five"`.
5. **P11:** `"every couple"` -> `"both couples"` ve P11'i el çantası teşhisinden sonra iki ferah paragrafa böl (12 paragraf).

### C1 (cümle <= 32, 1250-1550w)
1. **Diyalog Zenginleştirme (P4, P8, P11-P12):** Lady Bracknell sorgusu, çay masası çatışması ve el çantası anına toplam 4-6 keskin, özgün (asıl oyundan kopyalanmamış!) Wilde ruhlu kısa diyalog repliği ekle.
2. **P5:** Ardışık `"strolled... strolled"` tekrarını gider (ikincisi `"emerged"` veya `"stepped out"`).
3. **P6:** `"adult naming ceremony ... legally become Ernest"` -> `"christen him Ernest at half past five"`.
4. **P8:** `"Before the garden path had settled"` -> `"Before the dust had even settled on the garden path"`.
5. **P10:** İkinci `"Scarcely had..."` tekrarını değiştir: `"Their celebration lasted only a moment before Lady Bracknell strode in..."`.
6. **P12:** `"Chasuble claimed Miss Prism"` -> `"Chasuble warmly took Miss Prism's hand"`.
7. **C1 Quiz Q3:** Soru kökünü `"What irony emerged by the end of the final revelation?"` (veya şık 1'i `"That he had unwittingly spoken the truth about his own name all along"`) yap.
