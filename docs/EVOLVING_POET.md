# UCU BEDEN — güvenli üretim ve gelişen hafıza

4 Aralık 2026. Bu değişiklikler yeni üretimlere uygulanır. Mevcut şiirler, rüyalar, yaşlar, kaynak şiirler, kapaklar ve yıllık raporlar yeniden yazılmadı. İlk incelemenin ölçümleri [ana raporda](REVIEW-2026-12-04.md).

## Üretimin tamamlanması

Her yeni şiir/rüya için data/generation_runs/DATE-KIND.json tutulur.

| Aşama | Anlamı |
|---|---|
| provisional | Servis hatası, mock sonuç veya güvenlik reddi. Public arşive ve yaş/hafızaya girmez. |
| generated | Kabul edilen metin ve ona ait önceki state, yaşam, kaynak ve analiz snapshot'ı kalıcı journal'a yazıldı. |
| memory_committed | Public metin, ilgili yaşam kaydı, state, izler ve dönem raporu tamamlandı. |
| complete | Metin/hafıza işlemi bitti. Görsel üretim bundan sonra ayrıca denenebilir. |

Yeni işlemden önce bekleyen generated ve memory_committed kayıtlar tarih sırasıyla tamamlanır. Model tekrar çağrılmaz; journal'daki kabul edilmiş metin kullanılır. Sayaçlar ve recall kayıtları arşivden yeniden hesaplanır; körlemesine artırılmaz.

Şiir yazıldıktan sonra, hafıza güncellenirken veya aşama dosyası yazılmadan önce kesinti olursa tekrar çalıştırmak aynı sonuca ulaşır. On ikinci günün raporu hafıza türetilmeden önce oluşturulur; dönem sınırındaki tekrar da aynı sonucu verir.

Metinler yayımlandıktan sonra değişmezdir. --force yalnız yayımlanmamış denemelerde kullanılabilir. Yeni bir şiiri daha yeni bir yayımlanmış şiirin öncesine eklemek ayrı bir göç işlemi gerektirir. Eksik geçmiş rüya, tamamlanmış kaynak şiirinden üretilebilir; daha sonraki şiirlerin kelime, karakter veya ruh hali bilgisi o rüyaya taşınmaz.

Yeni üretimden önce state'in yaşı, gün sayısı ve son tarihi şiir arşiviyle karşılaştırılır. Dolu arşivde kaybolmuş/uyumsuz state, yaşın sıfırdan başlamasına yol açmaz: işlem açık hata verir.

## Dosyalar ve başarısız denemeler

JSON ve metin dosyaları geçici dosya, fsync ve atomik rename ile yazılır. Okuma fallback'i yalnız bulunmayan dosya içindir. Bozuk JSON, yanlış state şeması, izin ve dizin hataları görünür hata olur.

Tek yazıcı kilidi, sabah/rüya/toparlanma işlemlerinin ortak state'i aynı anda değiştirmesini engeller. Aynı makinedeki ölü PID kilidi güvenle geri alınabilir. Okunamayan veya başka makineye ait kilit kendiliğinden çalınmaz.

Yeni mock/reddedilmiş deneme ayrıca data/provisional/KIND/DATE.json altında saklanır. Aynı tarih için sonraki olağan koşu tekrar dener; yeni yaş, hafıza izi veya recall üretmez. Sonraki tarih yayımlandıysa eski başarısız şiir otomatik olarak geçmişe eklenmez. Tarihsel mock kayıtların yaşı ve metni değiştirilmez.

GitHub iş akışları hata sonrasında da yeni journal'ları commit etmeyi dener. Dosyalar stage edildikten sonra fark kontrolü yapılır; yalnız yeni oluşturulan dosyalar da yakalanır. Sabah ve rüya aynı concurrency kuyruğunu kullanır; sırası gelen koşu eski tetikleme snapshot'ı yerine dalın güncel halini checkout eder. Başarısız üretim deploy edilmez. Toparlanma, journal'ın diskte veya Git commit'inde korunmasına dayanır.

## Yayın kararı

publicationPolicy.ts, metin yayını ve yeni görsellerin onarımı için ortak kararı verir.

**Yayını durduran durumlar:** mock/eksik metin, başarısız veya eksik dil doğrulaması, ham kaynak sızıntısı, tam genetik dize kopyası ve model/persona açıklaması. Başlık ve gövdenin yanında günlük ruh hali, rüya sonrası ruh hali, simgeler ve hafıza mutasyonları da denetlenir.

**Estetik uyarılar:** yakın dönem kelime/kalıp tekrarı, ev/yer yüzeylerinin aşırı görünmesi ve başlık biçimi. Önce yeniden denenir; deneme sınırında bunlar açıklanmış uyarıyla kabul edilebilir. Güvenlik reddi bu yolla kabul edilemez.

Modelden yarım/bozuk JSON gelirse bu metin şiir diye yayımlanmaz. Metin çağrılarında geçici bağlantı, yanıt gövdesi kesintisi, rate limit ve 5xx sınırlı biçimde yeniden denenir. Kota/billing hatası tekrar edilmez.

Eski kayıtlar topluca yeniden sınıflandırılmaz. Eski görsel için --reviewed, yalnız açık estetik uyarıyı ve tek tarih/türü kapsar; güvenlik kontrolünü geçersiz kılmaz.

## Özgül anılar

Kabul edilen şiire analysis.episode eklenir:

- Bir olay/ilişki yorumu.
- En fazla üç somut imge.
- Metin açık bırakıyorsa bir çözülmemiş gerilim.
- Kanıt varsa bir dil denemesi.

Her alan özgün şiirdeki tam alıntıya ve karakter aralığına bağlıdır. Kaynak dosya referansı ve metnin SHA-256 özeti tutulur. Yorumlar interpretation: true; somut imge parçaları ayrı kayıtlardır. Kanıt alıntıları sonraki yaratıcı prompta taşınmaz.

Kaynakta bulunmayan kişi, yer veya olay ekleyen; kanıt alıntısı uyuşmayan; tam şiir/genetik dize kopyalayan; kaynak/dil güvenliğini geçemeyen çıkarım kullanılmaz. Doğrulama yapısal ve sözcükseldir; kusursuz anlam çözümlemesi iddiası taşımaz.

Çıkarım, kabul edilen gerçek şiir başına ek bir küçük model isteği kullanır. En fazla iki deneme, deneme başına 20 saniye ve 900 çıktı tokenı sınırı vardır. OPENAI_EPISODE_MODEL, tanımlıysa bu model seçimini değiştirir; aksi halde OPENAI_MODEL veya mevcut varsayılan kullanılır.

Servis/çıkarım başarısızsa deterministik sonuç doğrudan metindeki kelime ve ilişkilerden oluşturulur. Desteklenmeyen alanlar boş kalır. İmge bulma artık 36 kelimelik tam eşleşme listesine bağlı değildir; Türkçe çekimler için muhafazakâr karşılaştırma ve metindeki yeni sözcükler kullanılır.

Yeni şiir izleri genel ruh hali açıklaması yerine özgül yorumdan beslenir. Açık gerilim ve dil denemesi ayrıca iz olabilir. Eski kayıtların özgün metni ve legacy iz kimliği korunur.

## Hatırlama, unutma ve basınç

times_recalled tarihsel toplam olarak kalır. recall_dates, hangi üretim günlerinde gerçekten prompta girdiğini gösterir. Şiirde en fazla dört, rüyada üç doğrulanmış kısa iz kullanılır; kaydedilen ID'ler aynı seçimi izler.

overexposed artık ömür boyu dört çağrı kuralı değildir. Son yedi gündeki tekrarlar değerlendirilir; süre geçince iz yeniden kullanılabilir. Eski imge silinmez, yeniden yorumlanabilir.

Aktif hafıza basıncı arşivdeki dosya sayısından hesaplanmaz. Yakınlık, son çağrıyla yeniden etkinleşme, duygusal ağırlık ve açık gerilim dikkate alınır. En fazla 12 etkin katkı, kaynak başına sınır ve aynı içerik için tekrar azaltma uygulanır. Bin eski, etkinleşmemiş iz eklemek bugünkü basıncı artırmaz.

## Ruh hali ve karakterin sürmesi

state.character_evolution, özgün kabul edilmiş şiir/rüya kayıtlarından deterministik olarak türetilir:

1. **Anlık ruh hali:** bugünkü hava, dış etkiler, beden ve etkin hafıza.
2. **Birkaç günlük zemin:** yakın geçmişin azalan ağırlıklı ruh hali; tek başına bugünün duygusunu belirlemez.
3. **Yavaş yazma tercihleri:** üretim dönemlerinde ölçülen örüntülerden küçük değişimler.

Önceki rüyanın mood_after alanındaki desteklenen duygu işaretleri küçük bir ertesi gün etkisi üretebilir. Etki yaklaşık iki puanla sınırlıdır, zamanla azalır ve yedi günden eski rüyadan sürdürülmez. Aynı günün veya gelecek tarihli rüyanın bilgisi sabah üretimine sızmaz. “Rahatsızım” rahatlama, “isteksizim” istek sayılmaz; belirsiz olumsuz ifadede etki çıkarmamak tercih edilir.

Açık meseleler yalnız kanıtlı unresolved_tension alanından doğar. Boş/genel çapa kalıcı niyet yaratmaz. Aynı nesne/eylem yeniden görülürse mesele sürer; metinde açık ve olumlu bir tamamlanmış eylem varsa kapanabilir. Soru, olumsuzluk ve “öyle sandım” kapanış sayılmaz.

En fazla üç açık mesele yaratıcı bağlama alınır; odak deterministik olarak döner. Yorum ve tamamlanma kanıtı özgün şiire bağlı kalır. Yeni biyografi veya yapılmamış ziyaretler rastgele eklenmez.

## Her 12 üretimde üslup değerlendirmesi

Bir kabul edilmiş gün bir üretim ayıdır; 12 ay bir yıldır. Tarihsel yaş etiketleri korunur. Dönemler son 12 dosyayı körlemesine almak yerine ilgili yaş aralığı ve tarih sınırıyla seçilir.

Ölçülenler: dize uzunluğu ve dağılımı, duyguyu açık adlandırma, kanıtlı imge tekrarı ve imge kapsamı. Yeterli güvenilir metin yoksa tercih değiştirilmez.

Her dönemde en fazla iki tercih değişir; tek değişim en fazla 0,06'dır, toplam tercih 0,2–0,8 aralığında kalır. Bunlar estetik başarı puanı değildir; sonraki dönem için küçük yazma denemeleridir. Hazır çocuk/ergen/olgun evreleri kullanılmaz; yaşlandıkça otomatik artan şefkat kaldırılmıştır.

Prompta bütün state veya sayılar gönderilmez: birkaç kısa nitel ipucu gider. Şiir gerektiğinde tek dize veya kısa parça olabilir; teknik hata sonucu boş metin yayımlanamaz.

## Kullanım

    npm run generate:today -- --date=2026-12-05
    npm run generate:dream -- --date=2026-12-05
    npm run catchup:dreams
    npm run backfill:visuals -- --dry-run --limit=4

Tarihler gerçek YYYY-MM-DD takvim tarihi olmalıdır. Yanlış, eksik veya yinelenen flag reddedilir.

Sabah koşuları 08:07/09:07/10:07, rüya koşuları 08:37/09:37/10:37 Europe/Istanbul saatlerindedir. Telafi, yeni lifecycle'ın son üç takvim günündeki eksik rüyalarını en fazla üç kayıtla sınırlar; ilk rüya saatinden önce bugünkü rüyayı başlatmaz.

## Doğrulama

    npm run typecheck
    npm run test:memory-safety
    npm run test:creative-memory
    npm run test:episodic-memory
    npm run test:character
    npm run test:publication
    npm run test:lifecycle
    npm run test:journey
    npm run test:visuals
    npm run test:visual-references
    npm run build

Testler geçici dizinler ve sahte servis yanıtları kullanır; gerçek arşivi değiştirmez ve API kredisi tüketmez. Kesinti sınırları, yıl sınırı tekrarları, geç rüya, yanlış/eksik state, gerçek recall güncellemesi, kaynak/dil/genetik güvenliği, Türkçe sözcük sınırları, kanıt eşleşmesi ve karakterin tarihsel nedenselliği sınanır.

Journey testi gerçek sabah ve rüya girişlerini 13 gün çalıştırır: 13 şiir, 13 rüya, bir başarısız provisional deneme ve tamamlanan 26 işlemin tekrarı. Yaşın 13 ayda kalması, gönderilen hafıza ID'leriyle recall hesabının eşleşmesi, açık meselenin kanıtla kapanması, rüyanın ertesi günkü ruh haline etkisi ve 12 günlük değerlendirmenin 13. prompta ulaşması doğrulanır. Edebi kalite ve otomatik görsel kalitesi uzun dönem canlı üretimle ayrıca değerlendirilmelidir.
