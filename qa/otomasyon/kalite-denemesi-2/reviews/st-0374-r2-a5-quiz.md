# Denetçi 5/7 — Quiz ve Mantık Raporu: st-0374 (r2)

- **Alt Ajan:** `37191dfb-700a-4e81-a85d-5486a4ffd2ce`
- **Quiz:** **15/15 tam eşleşme (GEÇTİ)**
- **Mantık/Tutarlılık Kararı:** `VERDICT: FAIL` (5 somut sahne/tutarlılık bulgusu)

## Düzeltilecek 5 Bulgu
1. `[C1/P9]` `By eleven, a cab had carried us to a secluded Chiswick lane where we crouched behind a wooden fence beneath a pale doorway fanlight.` -> `By eleven, a cab had carried us to a secluded Chiswick lane, where we crouched behind a wooden fence facing a house lit only by a pale doorway fanlight.`
2. `[B2/P6]` `Having borrowed the photo, we drove to Morse Hudson first. The owner of the shop where Harker had bought his statue was away until afternoon. The angry shop owner confirmed...` -> `Having borrowed the photo, we called at the shop where Harker had bought his statue, but its owner was away until afternoon, so we drove to Morse Hudson first. The angry dealer confirmed...` (22 kelime tavanına dikkat! Gerekirse iki kısa cümle kur: `Having borrowed the photo, we called at Harker's shop, where the owner was away until afternoon. We drove to Morse Hudson first, and the angry dealer confirmed he had ordered his three statues from Gelder's company in east London.` -> kontrol et!)
3. `[A2/P6]` `They stood behind a dark garden wall.` -> `They stood behind a dark garden fence.` (veya A2 çekirdek sözcük `fence` gates.py ile kontrol et; `fence` core'u bozarsa B1/B2/C1'de `garden wall` veya A2'de `wood fence` kontrol et)
4. `[B2/P8 vs C1/P10]` B2'de `two curtains`, C1'de `three drawn blinds` -> ikisini de `three` yap (`three curtains` / `three drawn blinds`).
5. `[B1/P8]` Lestrade'in ertesi akşam gelişini ekle: `Holmes wrote to Reading, and the next evening, while Lestrade was visiting us, honest Mr. Sandeford arrived carrying a bag.` (16 kelime tavanını aşma! Örn: `Holmes wrote to Reading. The next evening, Lestrade visited us, and honest Mr. Sandeford arrived.` — 15 kelime!)
