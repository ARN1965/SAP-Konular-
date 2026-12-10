# PS Planlayıcı

SAP PS tarzı proje planlama aracı: **WBS ağacı + Gantt**, task'lara **kaynak (personel) ataması**, **masraf planlaması**, **maliyet özeti** ve **Excel içe/dışa aktarım** (`PS-Tasarım.xlsx` düzeninde). Arayüz Türkçedir. Sunucu veya kurulum gerektirmez; veriler yalnızca sizin bilgisayarınızdaki tarayıcıda saklanır.

## Çalıştırma (kurulum yok)

1. Bu klasördeki **`Baslat.bat`** dosyasına çift tıklayın  
   (ya da doğrudan **`PS-Planlayici.html`** dosyasını Chrome / Edge ile açın).
2. Uygulama, ekteki örnek projeyle (`PS-Tasarım.xlsx`) açılır; örnek proje **01.01.2027**'de başlayacak şekilde kaydırılmış gelir (tüm tarihler ve aylık dağılımlar 2027'ye ötelenmiştir; tutarlar aynıdır). Kendi projeniz için **Dosya / Excel → Boş proje oluştur**.

> `PS-Planlayici.html` tek dosyadır; e-postayla veya USB ile başka bilgisayara kopyalayıp aynı şekilde açabilirsiniz.

## Özellikler

| Sekme | Ne yapılır |
| --- | --- |
| **Plan (WBS + Gantt)** | WBS ekle/sil/yeniden adlandır, girinti/çıkıntı, sürükle-bırak ile taşı; WBS kodu otomatik (`Kodları otomatik yap`) veya elle. Task: başlangıç, süre (iş günü), tip (İşçilik/Masraf), ilerleme %. Gantt: gün/hafta/ay ölçeği, barı sürükleyerek **taşı**, kenarından çekerek **süreyi değiştir**, barın uçlarındaki daireleri başka bara sürükleyerek **bağımlılık (FS/SS/FF/SF)** kur (ayrıntı: *Bağımlılıklar* bölümü); WBS özet çubukları otomatik hesaplanır. **⬇ PDF indir** planı (tablo + Gantt) tek sayfaya sığdırılmış PDF olarak indirir (*Planı PDF olarak indirme* bölümü). |
| **Detay paneli** | Seçili WBS/task için kaynak ataması (Work saat), masraf satırları ve öncül task'lar. |
| **Kaynaklar** | İşçilik türleri (P1/P2/P3…, saatlik ücret, para birimi), personel listesi, aylık/haftalık **kaynak yükü** (aşırı yükleme kırmızı). |
| **Masraflar** | Excel gibi düzenlenebilir/yapıştırılabilir masraf tablosu: WBS/task tarihleri, miktar × birim fiyat veya tutar, eşit/ön-arka yüklü/çan/S-eğrisi/özel yüzde/elle aylık dağıtım, para birimi bazında toplamlar. **Bütçe onayı** seçimi (Tümü / Yalnız onaylı / Yalnız onaysız) satırları ve toplamları süzer; satırın onayı bağlı olduğu task'ın Bütçe durumundan gelir, seçim projeye göre hatırlanır. Süzgeç altında görünmez kalacak bir satır eklenir/taşınırsa süzgeç otomatik "Tümü"ne alınır ve bilgi verilir. Masraf çeşidi kataloğu (kod + ad). |
| **Timesheet** | Personelin planlandığı WBS+task'lara **günlük saat girişi**; aylık kilit, yönetici özeti, SAP CATS'e uygun Excel (aşağıya bakın). |
| **Aylara dağıtım** | Her kalem için: task süresine göre, seçilen aralığa **eşit** veya **elle** aylık tutar girişi. |
| **Gelirler** | **Milestone (ödeme) gelirleri**: WBS/task altına ad, tarih, tutar, para birimi, durum (Planlı / Fatura kesildi / Tahsil edildi) ve sözleşme tutarına % ile girilir; WBS × ay gelir özet tablosu, gelir–maliyet karşılaştırması (aylık ve kümülatif gelir, maliyet, kâr/marj, nakit akışı) ve grafik (aşağıya bakın). |
| **Maliyet özeti** | **Görünüm** seçimi (TRY göster / planlanan para biriminden göster; Tümü / Yalnız onaylı / Yalnız onaysız; **Faz** çoklu seçim), TRY/USD/EUR kurları, WBS bazında roll-up, Faz kırılımı, işçilik–masraf kırılımı, aylık maliyet grafiği ve tablosu, plan–dağıtım farkı. |
| **PS tablosu** | Excel düzeninde **tam düzenlenebilir** tablo (aşağıya bakın). |
| **Dosya / Excel** | Excel'e aktar / Excel'den içe aktar, **proje JSON** kaydet/aç, boş proje, örnek projeyi yükle, proje ayarları (**Proje başlangıcı**: tarihi değiştirince tüm task tarihleri, aylık dağılımlar, timesheet kayıtları ve kilitleri, tatiller aynı farkla kayar; süreler, bağımlılıklar/gecikmeler ve tutarlar aynen kalır; Geri al ile dönülebilir). |

Geri al / Yinele düğmeleri üst çubuktadır. Her değişiklik otomatik kaydedilir.

## Manuel satır ekleme ve düzenleme
Tek veri modeli vardır: aşağıdaki ekranların hepsi aynı veriyi düzenler; değişiklik Plan, Gantt, Kaynaklar, Masraflar, Maliyet özeti ve Excel çıktısına anında yansır.

- **Plan sekmesi:** bir task veya WBS seçip **+ Personel satırı** (kaynak, Work saat; ücret kaynaktan gelir, satırda değiştirilebilir) ya da **+ Masraf satırı** (masraf çeşidi, tanım, miktar, ÖB, birim fiyat, para birimi, aylık dağılım) ekleyin. Satırlar task'ın altında girintili görünür (▾/▸ ile aç/kapat, **Alt satırlar** düğmesiyle tümünü gizle), hücrede düzenlenir, ↑/↓ ile veya sürükleyerek taşınır, silinir.
- **PS tablosu sekmesi:** tüm hücreler (Tanımı, Malzeme Tanımı, Taks Tipi, Task Süre, Work, Masraf Çeşidi, İşçilik Türü, Para Birimi, Miktar, ÖB, Birim Fiyat ve aylık sütunlar) doğrudan düzenlenir. **+ WBS**, **+ İşçilik task'ı**, **+ Masraf task'ı**, **+ Personel satırı**, **+ Masraf satırı** düğmeleri yeni satırı **seçili satırın altına** ekler; satır başındaki ▲ ▼ 🗑 ile taşınır/silinir; **+ Önceki ay / + Ay ekle** ile aylık sütun eklenir.
  - **Gezinme:** Enter / Shift+Enter aşağı/yukarı, Tab / Shift+Tab sağa/sola, ok tuşları (metin hücresinde imleç uçtayken yatay) ile Excel gibi dolaşın.
  - **Excel'den yapıştırma:** Excel'de blok seçip kopyalayın, tabloda başlangıç hücresine tıklayıp Ctrl+V yapın; çok satır/sütunlu blok tek adımda yazılır (Ctrl+Z ile tek seferde geri alınır). Sayılar `1.500,50` ve `1,500.50` biçimlerinde okunur; kaynak adı, işçilik türü kodu, para birimi gibi metinler eşleştirilir; düzenlenemeyen (sabit) hücreler atlanır.
  - Aylık hücreyi elle girmek satırın dağıtımını "elle girilen"e çevirir; plan tutarıyla fark varsa ⚠ görünür.
  - Notlar: Task tipi sadece task satırında, GÜN/Saat ölçü birimleri sabittir. İşçilik Türü kaynağa bağlıdır: değiştirirseniz o personelin tüm satırları etkilenir. WBS kodunu elle yazarsanız sabitlenir, boşaltırsanız otomatik olur.
  - Ctrl+Z / Ctrl+Y hücre dışındayken (veya hücrede yazı yazmadıysanız) üst çubuktaki Geri al/Yinele ile aynı çalışır.
- **Detay paneli** (Plan sekmesi) ve **Masraflar** sekmesi de masraf satırı ekleme/düzenleme sunar.

## Masraf planlama (Masraflar sekmesi)
Excel gibi çalışan düzenlenebilir bir tablodur (PS tablosuyla aynı gezinme/yapıştırma altyapısı):

- **Gezinme:** Enter/Tab/ok tuşları; Ctrl+Z / Ctrl+Y geri al/yinele. **+ Masraf satırı**, ▲ ▼ 🗑 ile ekle/taşı/sil.
- **Excel'den yapıştırma:** bir hücreye tıklayıp Ctrl+V. Sütun sırası: `WBS/Task | Başlangıç | Bitiş | Masraf adı | Malzeme | Masraf çeşidi | Miktar | ÖB | Birim fiyat | PB | Tutar | Dağıtım yöntemi | (Eğri) | (Dağıtılan) | (Fark) | aylar…`. WBS sütunu WBS kodu, "kod ad", ad veya "kod › task" olabilir; eşleşmeyen WBS için uyarı verilir. Tablonun sonunu aşan satırlar için yeni masraf satırı açılır. Başlangıç/bitiş sütunları salt okunurdur (yapıştırmada yok sayılır). Aylık tutar yapıştırılıp tutar boşsa tutar aylıkların toplamı olur.
- **Tarihler:** her satırda bağlı olduğu WBS/task'ın başlangıç–bitişi görünür (WBS tarihleri alt task'lardan hesaplanır).
- **Tutar:** miktar × birim fiyat ya da doğrudan **Tutar** hücresi (birim fiyat buna göre hesaplanır).
- **Dağıtım yöntemi (satır bazında; üstteki araç çubuğundan seçili satırlara toplu):** *Eşit* (task/WBS tarihleri), *Eşit (seçili aralık)*, **Ön yüklü**, **Arka yüklü**, **Çan eğrisi**, **S-eğrisi**, **Özel yüzdeler**, **Elle**. Tutar, tarih aralığı ya da yöntem değişince aylara otomatik dağıtılır; yuvarlama farkı son aya eklenir, toplam tutarla kuruşu kuruşuna eşit kalır. Elle girilmiş satırlar otomatik yeniden dağıtılmaz (uyarı verilir).
- **Periyodik (abonelik) ödeme — yalnız masraf satırlarında:** yıllık lisans/abonelik gibi masraflar için *Periyodik (abonelik)* yöntemini seçin (Plan ▸ Dağıtım sütunu, Masraflar sekmesi, toplu "Yöntemi uygula" ya da 📅 dağıtım editörü). Editörde periyot (1 / 3 / 6 / 12 ay ya da "Başka…" ile serbest N ay), ilk ödeme ayı (varsayılan: task/WBS başlangıç ayı; tarih değişince izler), bitiş (task/WBS bitişine kadar ya da **sabit ödeme sayısı**) ve **Tek seferlik** düğmesi vardır. **Tutar yorumu:** *miktar × birim fiyat = HER ÖDEMENİN tutarı*; toplam = ödeme sayısı × her ödeme (ör. yıllık 10.000 USD lisans, 36 aylık task → 3 ödeme = 30.000 USD). Ekranda "Her ödeme: X · Ödeme sayısı: N · Toplam: Y" olarak gösterilir; Tutar sütununa toplamı yazarsanız birim fiyat ödeme sayısına bölünür. Her ödeme, yapıldığı ayın kuruyla çevrilir (aylık kur tablosu varsa). Task tarihleri değişince/kaydırılınca ödeme ayları takip eder. Excel'de aylık sütunlara ödemeler yazılır, *Dağıtım* sayfasına periyot/ödeme sayısı eklenir ve içe aktarmada yöntem geri kazanılır; JSON'da eski dosyalar etkilenmez.
- **Özel yüzdeler:** yöntem hücresinin yanındaki düğmeyle açılan pencerede ay bazında % ağırlık girilir (toplam %100 kontrolü, "%100'e oranla", çan/S/ön/arka eğrisinden doldurma). Toplam %100 değilse satırda ⚠ görünür ve oranlanarak dağıtılır.
- **Toplamlar:** satır toplamı ve plan tutarı farkı, para birimi bazında sütun toplamları; her satırda küçük **eğri önizlemesi**.
- **Excel/JSON:** yöntem ve ağırlıklar JSON'da ve Excel'deki `Dağıtım` sayfasında saklanır (gidiş-dönüşte korunur). Eski dosyalardaki eşit/elle dağılımlar aynen çalışır; Excel'deki aylık değerler eğriyle uyuşmuyorsa dosyadaki değerler korunur (uyarı verilir).

## Timesheet (günlük saat girişi)

- **Personel girişi:** personel ve ayı seçin; satırlar o personelin plandaki işçilik satırlarının bağlı olduğu **WBS + task**'lar, sütunlar ayın günleridir (hafta sonu gri). Hücreye o gün harcanan saati yazın; Enter/Tab/ok tuşlarıyla gezinin, Excel'den çok hücreli yapıştırın. Geri al/Yinele ve otomatik kayıt çalışır.
- **Plan dışı iş:** "Plan dışı iş" listesinden planında olmayan bir task seçip ekleyin; satır **Plan dışı** rozetiyle işaretlenir. Task tarih aralığı dışına girilen saat sarı çerçeveyle uyarılır (engellenmez).
- **Toplamlar:** satır, gün ve ay toplamları; planlanan (Work/aylık dağılım) ile gerçekleşen, kalan saat ve % tamamlanma. Gün toplamı personelin günlük kapasitesini aşarsa sarı, **günlük limiti** (varsayılan 12 sa, ayarlanabilir) aşarsa kırmızı olur ve uyarı verilir. Gün başlığına tıklayarak o günü **resmi tatil** işaretleyebilirsiniz. Seçili hücre için not girilebilir.
- **Gönder/Kilitle – Kilidi aç:** kilitli ay (personel bazında) salt-okunurdur; "Kilidi aç" ile yeniden düzenlenir.
- **Günlük 8 saat önerisi:** her planlı task'ın aktif iş günlerine (hafta sonu/tatil hariç) **soluk italik** hücrelerle günlük 8 saat önerilir. Öneri, task başlangıcından itibaren her iş gününe 8 saat koyarak task'a atanan **toplam Work** (örn. 150 sa = 18 gün × 8 + 6) dolana kadar sürekli takvimden gelir; aylık plan dağılımı bunu sınırlamaz, ay değiştirince o ayın günleri aynı takvimden gösterilir. Aynı gün birden çok task varsa gün toplamı 8'i aşmaz; önce başlangıcı erken olan task'a verilir, kalan kapasite sonrakine kayar. Girdiğiniz gerçek saatler kalan Work'ten düşülür, boş günler yeniden önerilir. Task bitişine kadar Work tamamlanamıyorsa ekranda "kalan plan saati" uyarısı çıkar. Ay seçici ilk açılışta (bugün planlı bir aralıktaysa o ay, değilse) personelin ilk planlı task ayıyla açılır. Önerilen hücreyi **düzenleyip yazdığınız an gerçek giriş olur** (öneriyi istemiyorsanız 0 yazın). Araç çubuğunda: **Saat/gün** (varsayılan 8; projeyle kaydedilir), **Plana göre doldur** (soluk önerileri gerçek girişe çevirir; mevcut girişleri korur, onaylarsanız ayı plana göre yeniden doldurur), **Önerileri temizle/göster**. Kilitli ayda doldurma yapılmaz ve öneri gösterilmez. Öneriler kaydedilmediği için toplamlara ve gerçekleşen maliyete **karışmaz**.
- **Timesheet'ten yeni WBS/task:** "+ Yeni WBS / task" ile mevcut bir WBS'in altına task (isteğe bağlı olarak önce yeni WBS; kod otomatik), başlangıç/bitiş ve ad girilir. Task tipi İşçilik'tir, seçili personele atanır (plan saati = iş günü × saat/gün) ve planın tek veri modeline eklenir: Plan, Gantt, PS tablosu ve Maliyet'te görünür, Timesheet'te hemen girilebilir satır olur ve **Timesheet'ten eklendi** rozeti taşır.
- **Yönetici özeti:** tüm personel × task için ay toplamı, planlanan/gerçekleşen saat, % ve gerçekleşen maliyet; kilit durumu.
- **SAP CATS dışa aktarımı:** "Excel'e aktar" düz liste üretir: Personel, WBS, Task, Tarih, Saat (+ işçilik türü, not, plan dışı).
- **Gerçekleşen maliyet** = saat × personelin saatlik ücreti (satırda ücret elle değiştirilmişse o ücret), kurlarla dönüştürülür. **Maliyet özeti**ndeki "Planlanan vs Gerçekleşen — işçilik" bölümü WBS bazında (roll-up), aylık grafik ve tabloyla sapmayı gösterir; planın %10'undan fazla sapma ⚠ ile işaretlenir.
- **Excel/JSON:** kayıtlar projede saklanır; Excel'de `Timesheet` (personel, WBS, task, tarih, saat, işçilik türü, not, plan dışı) ve `Timesheet Ayarları` (kilitler, tatiller, günlük limit, saat/gün) sayfalarıyla gidiş-dönüş yapar; Timesheet'ten eklenen task'lar `Plan` sayfasının `Kaynak` sütununda "Timesheet" olarak korunur. Timesheet'i olmayan eski dosyalar aynen açılır.

## Bağımlılıklar, satır tarihleri ve WBS tarihleri

**Dört bağımlılık türü + gecikme/öne alma (gün):**

| Tür | Anlamı | Ardıl task'ın tarihi |
|---|---|---|
| **FS** Bitişte Başla | öncül bitince ardıl başlar | başlangıç ≥ öncül bitişinden sonraki iş günü + gecikme |
| **SS** Başlangıçta Başla | ikisi birlikte başlar | başlangıç ≥ öncül başlangıcı + gecikme |
| **FF** Bitişte Bit | ikisi birlikte biter | bitiş ≥ öncül bitişi + gecikme |
| **SF** Başlangıçta Bit | öncül başlayınca ardıl biter | bitiş ≥ öncül başlangıcı + gecikme |

Gecikme negatif olursa (örn. -2) öne alma (lead) demektir. **Bağımlılıkları otomatik uygula** açıkken ardıl task yalnızca gerekirse ileri itilir (hiç geri çekilmez); kapalıyken kural ihlali olan oklar **kırmızı kesikli** çizilir.

Üç yerden kurulur/düzenlenir (hepsi aynı veriyi yazar):
- **Gantt'ta görsel:** task barının üzerine gelince iki uçta daire çıkar — **sağ daire** bitişten (FS/FF), **sol daire** başlangıçtan (SS/SF) bağlar. Daireyi başka bir barın **sol yarısına** (hedef başlangıç) ya da **sağ yarısına** (hedef bitiş) sürükleyip bırakın; tür kaynak ucu + hedef yarısından belirlenir, hedef bar bırakılacak uçta vurgulanır. Okun üzerine tıklayınca açılan pencerede **türü ve gecikmeyi değiştirebilir veya silebilirsiniz**. Ok uçları türe göre doğru kenarlara bağlanır.
- **Plan tablosu → Öncül sütunu:** hücreye tıklayın (örn. `3FS; 7SS+2`; sayı satır numarasıdır), açılan pencerede mevcut öncüllerin tür/gecikmesini düzenleyin; yeni öncül için **Öncül task seç…**, tür ve gecikmeyi belirleyip **Ekle**'ye basın (seçim yapılmadan Ekle pasiftir). **Tamam**, Esc veya dışarı tıklama pencereyi kapatır; pencere ekrana sığacak şekilde konumlanır ve kaydırılabilir.
- **Detay paneli → Bağımlılıklar:** öncül listesi (tür/gecikme/sil) ve **Ardıl task'lar** listesi.
- **Alt satırlar Gantt'ta bar olarak görünür:** `Alt satırlar` açıkken task'ın altındaki **Personel (işçilik)** satırları tablodaki satırlarıyla hizalı, task barından daha ince ve açık renkli bar olarak çizilir; etiketi `kaynak adı · Work saat`tir. Bar bağlı olduğu task'ın başlangıç–bitişini **miras alır** (salt okunur; sürüklenince hiçbir tarih değişmez, tarih için task barını sürükleyin). Timesheet'te gerçekleşen saat varsa barın içi **gerçekleşen/plan %** kadar koyu dolar (tooltip'te saat ve %). **Masraf** satırları kesikli sarı bar olarak `ad · tutar` etiketiyle gösterilir; aylık dağılımda tutar olan her ay için barın üzerinde ◆ işaretleyici durur (tooltip: ay ve tutar). `Alt satırlar` kapatılınca ya da bağlı WBS daraltılınca bu barlar da gizlenir; bağımlılık okları yalnızca task barlarındadır. Bara tıklamak tablodaki satırı seçer.

**Döngü koruması:** döngü oluşturacak ya da aynı iki task arasında zaten bağımlılık olan bağlantı reddedilir ve uyarı gösterilir.

**Satırlar task'ın tarihlerini izler:** İşçilik (Personel) ve Masraf satırlarının kendi tarihi yoktur; bağlı oldukları task'ın başlangıç/bitişini kullanır (Plan'da 📅 ile, PS tablosunda salt-okunur Başlangıç/Bitiş sütunlarıyla gösterilir). Task tarihi elle, sürükleyerek ya da bağımlılıkla değişince **"Eşit" dağılımlı satırların aylık tutarları yeni tarih aralığına göre otomatik yeniden dağıtılır**. Elle girilmiş aylık değerler korunur; task aralığı dışında kalan tutar varsa satırda ⚠ uyarı çıkar.

**WBS tarihleri aşağıdan yukarıya hesaplanır:** WBS başlangıcı = altındaki task/WBS'lerin en erken başlangıcı, bitişi = en geç bitişi (tüm seviyelere yukarı doğru); süre buna göre gösterilir. WBS tarihleri elle düzenlenmez; Plan tablosunda, Gantt özet çubuklarında, PS tablosunda ve Detay panelinde görünür.

**Uyumluluk:** eski proje/JSON dosyaları ve bağımlılık türü olmayan Excel dosyaları açıldığında bağımlılıklar FS (gecikme 0) kabul edilir. Excel'in `Bağımlılıklar` sayfasında 6. sütun `Tür (FS/SS/FF/SF)` ile `Gecikme (gün)` korunur.
## Ekranı büyütme / yeniden boyutlandırma
Plan sekmesinde alan pencere yüksekliğini doldurur ve her şey sürükleyerek ayarlanabilir. Ayarlar tarayıcıda saklanır; **çift tıklama** ilgili ayarı varsayılana döndürür.
- **Yatay ayırıcı (WBS ↔ Gantt):** tablonun sağ kenarındaki çubuğu sürükleyin.
- **Sütun genişlikleri:** başlıktaki sütun sınırlarını sürükleyin (sınıra çift tıklayınca o sütun sıfırlanır).
- **Dikey ayırıcı (plan ↔ detay paneli):** aradaki çubuğu yukarı/aşağı sürükleyin; plan alanını büyütmek için detayı küçültün veya **Detay paneli** düğmesiyle tamamen gizleyin.
- **⤢ Tam ekran:** başlığı ve sekmeleri gizleyip planı tüm pencereye yayar; **Esc** veya aynı düğme ile çıkılır (tam ekranda ↶/↷ geri al/yinele düğmeleri araç çubuğundadır).
- Araç çubuğu dar pencerede alt satıra sarılır. Kaynak yükü ve PS tablosu bölümlerinde tablo alanı sağ alt köşesinden dikey olarak büyütülebilir.

## Planı PDF olarak indirme (WBS + Gantt)
Plan sekmesinde araç çubuğundaki **⬇ PDF indir** düğmesi bir seçenek penceresi açar; **⬇ PDF indir** ile dosya tek tıkla iner (`<proje adı>-plan-<yyyy-aa-gg>.pdf`). Sunucu/internet gerekmez; PDF tarayıcıda üretilir, yazı tipi dosyaya gömülür (ş ğ ı İ ö ü ç doğru çıkar), çıktı vektördür (yakınlaştırınca bulanıklaşmaz, metin seçilip aranabilir).
- **Tek sayfaya sığdır (varsayılan):** görünen tüm satırlar + tablo sütunları + projenin tüm zaman aralığı tek sayfaya sığar; ölçek otomatik hesaplanır. Sayfa boyutu *Otomatik* ise okunaklı (≥ 6,5 pt) olan en küçük boyut seçilir: A4 → A3 → A2 → A1; yön (yatay/dikey) en büyük yazıyı verecek şekilde seçilir (60+ satırda genelde dikey A2/A1 çıkar). Sabit boyut (A4/A3/A2/A1) seçerseniz ve yazı çok küçülürse pencerede ⚠ okunabilirlik uyarısı görünür.
- **Çok sayfaya böl:** gerçek boyutta basar; satırlar ve zaman blokları ortadan kesilmez, tablo ile Gantt aynı satır hizasındadır, başlık/tablo her sayfada tekrarlanır, "Sayfa i / N" ve kapsanan satır/tarih aralığı alt bilgide yazılır.
- **Seçenekler:** zaman ölçeği (otomatik/Gün/Hafta/Ay), sütunlar (No, WBS/Task, Tip, Başlangıç, Süre, Bitiş, %, Öncül, Onay, **Bütçe tutarı**, Faz), bağımlılık okları (FS/SS/FF/SF, ihlal kırmızı kesikli), onaysız (turuncu) renkler, başlık, isteğe bağlı tarih aralığı. Mevcut sütun filtreleri ve **Alt satırlar** görünümü PDF'e aynen yansır; seçimler hatırlanır. Üstte başlık, tarih ve sürüm; altta renk açıklaması bulunur.
- **Bütçe tutarı:** işçilik ve masraf satırlarının planlanan tutarı **satırın kendi para biriminde** yazılır (örn. `46.000 USD`, `450.000 TRY`); farklı para birimleri toplanmaz — WBS/task satırlarında alt kalemler PB başına ayrı gösterilir (örn. `815.000 TRY + 7.000 USD`). İsterseniz penceredeki **Bütçe tutarı** seçiminden tutarları ana para birimine (aylık kur tahminiyle çevrilmiş) alabilirsiniz. «Onay» sütunu Onaylı/Onaysız/Kısmen bütçe durumunu gösterir.
- **Lisans:** gömülü yazı tipi *Carlito* (SIL Open Font License 1.1) alt kümesidir (yalnız Latin + Türkçe karakterler, ≈ 80 KB). ₺ simgesi bu yazı tipinde olmadığından PDF'te "TL" yazılır.

## Plan tablosu sütunları (Öncül yalnız öncül)

**Öncül** sütunu yalnızca bağımlılıkları (öncül task, tür, gecikme) gösterir/düzenler. Personel ve masraf satırlarına ait alanlar kendi sütunlarında, Öncül'ün sağındadır (sıra: WBS/Task, Tip, Başlangıç, Süre, Bitiş, %, Öncül, Kod/Tür, Work, Miktar, ÖB, Birim fiyat, PB, Tutar, Dağıtım, İşlem):

| Sütun | Personel satırı | Masraf satırı | Milestone | WBS / task |
|---|---|---|---|---|
| Kod / Tür | işçilik türü (P1/P2/P3) | masraf çeşidi (düzenlenebilir) | durum | — |
| Work (sa) | Work saati | — | — | — |
| Miktar / ÖB | — | miktar / ölçü birimi | — | — |
| Birim fiyat | saatlik ücret | birim fiyat | — | — |
| PB | para birimi | para birimi (seçilir) | para birimi | ana para birimi |
| Tutar | planlanan tutar | planlanan tutar | tutar | alt satırlar dahil toplam (soluk) |
| Dağıtım | yöntem listesi + mini grafik + takvim düğmesi | yöntem listesi + mini grafik + takvim düğmesi | — | — |
| İşlem | sil | sil | sil | — |

- Satır içi düzenleme, dağılım düğmesi ve silme aynen çalışır; Süre/Bitiş/% hizası korunur (task altı satırlar tarihi task'tan alır).
- **Sütunlar ▾** menüsünden her yeni sütun göster/gizlenir (**Tümünü göster/gizle**); başlıklardan sürükleyerek genişlik ayarlanır. Tüm sütunlar **her pencere genişliğinde varsayılan olarak açıktır** (otomatik gizleme yok).
- **Gantt her zaman görünür:** tablo bölümü sınırlı genişlikte (varsayılan ≈ %58) kalır ve **kendi içinde yatay kaydırılır** (başlıktaki kaydırma çubuğu / Shift+tekerlek); WBS/Task sütunu kaydırırken sabit kalır. Gantt en az ~300 px görünür kalır. Tablo ile Gantt arasındaki ayırıcıyı sürükleyerek oranı değiştirebilir (çift tık: varsayılan), daha çok sütun görmek için **Sütunlar ▾** menüsünden sütun gizleyebilirsiniz. Ayırıcı tercihi `plan-pane-w` altında saklanır; eski "kapalı sütun" tercihi (plan-col-vis) yok sayılır, yani sütunlar yeniden açık gelir.
- **Dağıtım** sütunu (masraf ve personel satırları): açılır listeden Eşit (task/WBS), Eşit (seçili aralık), Ön yüklü, Arka yüklü, Çan, S-eğrisi, Özel %, Elle seçilir (masraf satırlarında ayrıca **Periyodik (abonelik)**); seçince aylık dağılım yeniden hesaplanır (Elle/Özel için editör açılır). Yanındaki mini grafik aylık dağılımı gösterir, 📅 düğmesi dağıtım takvimini açar. Başlıktaki ▼ ile yönteme göre filtrelenir.
- Eski sütun genişlik tercihi (plan-cols2) otomatik taşınır; Öncül sütunu varsayılan genişliğe döner.

## Sütun başlıklarından filtreleme (Excel otomatik filtresi gibi)

Plan tablosunda **WBS / Task, Tip, Başlangıç, Süre, Bitiş, %, Öncül, Kod / Tür, Work, PB ve Tutar** başlıklarının yanında küçük bir **▼** simgesi vardır (sütun sınırını sürükleme alanından ayrıdır; çift tıklama/boyutlandırma aynen çalışır). Tıklayınca menü açılır:

- **Tip**: onay kutuları — WBS, İşçilik task'ı, Masraf task'ı, Personel satırı, Masraf satırı, Milestone.
- **Masraf task'ına doğrudan giriş:** Plan'da "+ Masraf task'ı" ile eklenen, henüz masraf satırı olmayan task'ın kendi satırında Kod/Tür, Miktar, ÖB, Birim fiyat, PB, Tutar ve Dağıtım hücreleri düzenlenebilir görünür; ilk girişte masraf satırı arka planda oluşur ama **ayrı bir alt satır olarak gösterilmez** (task ile aynı adlı tek masraf satırı task satırında birleşik görünür, task adı değişince satır adı da değişir). Tarihler her zaman bağlı olduğu task'tan (WBS altı satırda WBS'ten, ↺ ile geri dönülebilir) gelir ve task tarihi değişince aylık dağıtım takip eder. İkinci bir kalem için detay panelindeki **+ Masraf satırı** kullanılır; o zaman alt satırlar ayrı görünür. TRY projelerinde tanımsız USD/EUR kuru varsayılan olarak 51/38 gelir (Maliyet özeti'nden değiştirilebilir).
- **WBS / Task**: metin içerir (ad, kod, malzeme, personel); ayrıca personel listesi ve "⚠ yalnız uyarısı olanlar".
- **Kod / Tür**: işçilik türü (P1/P2/P3) onay kutuları + masraf çeşidi içerir. **PB**: para birimi onay kutuları. **Work / Tutar**: en az–en çok.
- **Başlangıç / Bitiş**: tarih aralığı (≥ / ≤). **Süre / %**: en az–en çok. **Öncül**: Hepsi / var / yok.
- Filtreli sütun başlığı mavi vurgulanır; araç çubuğunda **aktif filtre sayısı** ve **Filtreleri temizle** düğmesi bulunur. Menü Esc / dışarı tıklama / **Tamam** ile kapanır.
- Birden çok sütun filtresi **VE** ile birleşir. Eşleşen satırların üst WBS'leri bağlam için gösterilir (filtre sırasında daraltma yok sayılır, alt satırlar görünür). **Gantt aynı filtrelenmiş satırları** gösterir.
- Güvenlik: filtre aktifken satır **taşıma/girinti/sürükleme devre dışıdır** (gizli satırların sırası bozulmasın); ekleme ve silme çalışır (yeni satır filtreye uymuyorsa bilgi verilir). Filtre yalnız görünümdür, veriyi değiştirmez ve kaydedilmez.

## WBS altındaki doğrudan masraf satırları

"Yurtiçi Seyahat Giderleri" gibi doğrudan WBS altındaki masraf satırları Plan tablosunda **Tip = Masraf** gösterir ve bir *masraf task'ı* gibi davranır: başlangıç, süre ve bitiş düzenlenebilir (varsayılan olarak WBS aralığı gösterilir; değiştirince satır kendi aralığını kazanır, **↺** ile WBS aralığına döner). Aylık dağılım bu aralığa göre yapılır; elle girilen aylar aralık dışındaysa ⚠ uyarısı çıkar. Task altındaki satırlar tarihini task'tan alır (salt okunur). Excel'de bu tarihler `Satır Tarihleri` sayfasında saklanır; sayfa yoksa (SAP dosyası) tarih aylık dağılımdan türetilir. Proje kaydırılınca bu tarihler de kayar; PS tablosunda tarihler salt okunurdur (Plan'da düzenleyin).

## Gelirler (milestone)

- **Gelirler sekmesi:** ◆ Milestone listesi (WBS/task, ad, tarih, tutar, para birimi, **% sözleşme**, durum, TRY karşılığı) doğrudan düzenlenir; **◆ Milestone ekle** yeni satırı Plan'da seçili WBS/task'ın (yoksa *Finansman* WBS'inin) altına ekler. Yüzdeyi değiştirmek tutarı sözleşme tutarına göre hesaplar. Sözleşme tutarı varsayılan olarak milestone toplamıdır, istenirse elle girilir. Altta WBS × ay gelir tablosu (para birimi bazında + kurla TRY), toplam gelir/maliyet/kâr/marj, duruma göre tutarlar ve gelir–maliyet grafiği/tablosu bulunur. Maliyet (işçilik + masraf aylık dağılımı) kurlarla TRY'ye çevrilir; gelir maliyet toplamlarına **karışmaz**.
- **Plan ve PS tablosu:** milestone satırları WBS'in altında ◆ simgesiyle görünür; Gantt'ta tarihine ◆ işareti konur (durumuna göre renk, sürüklenmez; tarih satırdan düzenlenir). Plan'da **+ Milestone**, PS tablosunda **+ Milestone / Gelir** düğmeleri seçili satırın altına ekler. PS tablosunda tutarı başka bir ayın sütununa yazarsanız milestone o ayın ilk iş gününe taşınır; tarihi gg.aa.yyyy olarak da yapıştırabilirsiniz. WBS'e bağlı milestone, WBS tarih aralığını da genişletir.
- **Excel:** Taks Tipi = Milestone satırları (tutar, para birimi ve tutarın bulunduğu ay sütunu) içe aktarılır; tarih ay sütunundan türetilir (ayın ilk iş günü). Dışa aktarımda aynı satırlar yazılır; ayrıca Gelirler (tam tarih, durum) sayfası ve Ayarlarda Sözleşme tutarı bulunur, böylece gidiş-dönüş tam olur. Yeni örnek dosyadaki gibi 14. sütundan sonra bir **Toplam** sütunu (O) da yazılır; eski düzendeki (ay sütunları hemen sonra başlayan) dosyalar da açılır. Proje başlangıcı kaydırılınca milestone tarihleri de aynı farkla kayar.

## Kur tahmini ve aylık kurlar

**Maliyet özeti → Görünüm** (sayfanın üstünde; seçim projeye göre hatırlanır):

- **Para birimi:** *TRY göster* — her ayın tutarı o ayın kur tahminiyle TRY'ye çevrilip toplanır (kullanılan kur sayfada not olarak yazılır; ana para birimi TRY değilse kurlar TRY'ye göre yeniden ifade edilir). *Planlanan para biriminden göster* — hiçbir çevrim yapılmaz; her para birimi için ayrı KPI, WBS roll-up ve aylık tablo gösterilir (para birimleri asla toplanmaz).
- **Bütçe onayı:** *Tümü / Yalnız onaylı / Yalnız onaysız (turuncu)* — KPI'lar, WBS roll-up, aylık grafik ve tablo seçime göre süzülür; onaylı + onaysız = tümü.
- **Kur dökümü:** TRY görünümünde sayfada "Kur dökümü" tablosu (PB → planlanan tutar × ortalama kur = TRY karşılığı) bulunur; WBS roll-up satırlarının İşçilik/Masraf/Toplam hücrelerinin üzerine gelince (ⓘ) o satırın dökümü görünür. Örn. 46.000 USD + 6.300 EUR, sabit 51/38 kurla = 2.346.000 + 239.400 = **2.585.400 TRY** (aylık kur tahmini yükseliyorsa daha yüksek). Planlanan PB görünümündeki her tablo yalnız o para biriminin kalemlerini çevrilmeden gösterir; TRY karşılığı için "TRY göster" seçilir.
- **Faz süzgeci (MS Project'ten gelen FAZ I / FAZ II …):** Faz alanı olan projelerde (ör. TBS) Görünüm'ün altında dinamik bir **Faz** çubuğu çıkar: proje verisindeki faz değerlerinden otomatik üretilir (yeni faz değeri girilince kendiliğinden listeye eklenir), çoklu seçilir ("yalnız" bağlantısı tek fazı seçer, "Tümü" süzgeci kaldırır). Faz, onay ve para birimi seçimleriyle **birlikte (VE)** uygulanır: KPI'lar, Faz kırılımı, WBS roll-up (seçili fazlarda tutarı olmayan WBS satırları gizlenir, **Faz** sütunu WBS'teki fazları gösterir), kur dökümü ve aylık grafik/tablo. Tablo başlıklarındaki **▼** ile de Faz seçilebilir; WBS/Tanım ▼ metin süzgeci yalnız satırları daraltır, toplamları değiştirmez. **Faz kırılımı** tablosu Faz × (İşçilik, Masraf, Toplam) özetini verir. Seçimler projeye göre hatırlanır; Excel dışa aktarımı süzgeci "Görünüm" sayfasında yazar ve "Faz kırılımı" sayfası ekler. Faz verisi olmayan projelerde (SAP örneği) faz çubuğu görünmez.
- **⬇ Bu görünümü Excel'e aktar:** seçili görünümü (her para birimi için ayrı "Maliyet …" sayfası ve "Görünüm" bilgi sayfası) ayrı bir .xlsx olarak indirir. Tam proje dışa aktarımı **Dosya / Excel** sekmesindedir.

**Maliyet özeti** sekmesindeki "Kur tahmini ve aylık kurlar" bölümü, tek sabit kur yerine **her proje ayı için ayrı kur** kullanmanızı sağlar. Maliyet özeti, Gelirler, kâr/nakit akışı ve Timesheet gerçekleşen maliyeti dahil tüm TRY çevirmeleri **ilgili ayın kuruyla** yapılır.

- **Kur tahmini**: para birimi başına Başlangıç kuru, Başlangıç ayı, Yıllık artış % ve Yöntem girilir, **Tahmini üret** ile aylık tablo oluşur.
  - *Bileşik* (varsayılan): aylık oran = (1 + yıllık %)^(1/12) − 1 (%17 için yaklaşık %1,31/ay); yıllık artış aylara eşit bölünür. *Doğrusal*: her ay başlangıç kurunun yıllık %/12'si eklenir.
  - **Yıla göre yıllık artış %**: 2027, 2028... için ayrı oran girilebilir (varsayılan her yıl aynı oran; 2028 de %17 ile devam eder). Tablo, projenin tüm aylarını (2028 dahil) kapsar.
- **Örnek proje**: USD başlangıç **51**, yıllık **%17 bileşik**, başlangıç ayı = proje başlangıcı (Oca-2027, ilk ay kuru 51). "Şu an 51" bilgisi bugünü ifade ettiği için ilk proje ayına uygulanmıştır; başlangıç kuru/ayı alanlarından değiştirebilirsiniz. Tahmin kullanıcı varsayımıdır; EUR gibi diğer para birimleri için kullanıcı verisi yoktur, sabit kurla ("Sabit kur · varsayım" rozeti) kalır ve aynı araçla tahmin üretilebilir.
- **Aylık kur tablosu**: her hücre elle düzenlenebilir, Excel'den (para birimi satırı × ay sütunları) çok hücreli yapıştırılabilir (Tab/Enter/ok tuşları, Ctrl+Z/Y). Başlangıç öncesi aylar başlangıç kurunda, tablo sonrası aylar son ay değerinde tutulur. "Sabit kura dön" tabloyu siler.
- **Gelirler** sekmesi üstünde kur varsayımı ("USD/TRY: 51 (01/2027) → … · %17/yıl bileşik") ve **kur etkisi** (aylık kurla hesaplanan gelir/maliyet/kâr ile ilk ayın sabit kuruyla hesaplananın farkı) görünür.
- Tablo olmayan eski dosyalar eski sabit kurla aynen çalışır. Proje başlangıcını kaydırınca kur ayları da kayar. Ana para birimi değişince tablo yeniden hesaplanır (tahmin parametreleri silinir).
- **Excel/JSON**: "Kurlar" sayfası (Para Birimi | Ay | Kur) ve Ayarlar sayfasındaki "Kur tahmini <PB>" satırları (parametreler) gidiş-dönüşte korunur.

## Çoklu proje ve MS Project (TBS) içe aktarma

- **Projeler** sekmesi: birden fazla proje tutulur (aç, çoğalt, yeniden adlandır, sil, içe aktar, yeni boş proje). Üstteki **proje listesinden** de seçilir; her proje ayrı otomatik kaydedilir, seçili proje hatırlanır. Doğrudan bağlantı: adres çubuğuna `#proje=Proje Adı` eklenir (satırdaki **Bağlantı** düğmesi kopyalar). Eski tek proje kaybolmadan "ilk proje" olarak taşınır. İlk açılışta **TBS Dijitalleşme Projesi-V2** hazır yüklü gelir.
- **MS Project XML (.xml / MSPDI)** Projeler sekmesine sürükle-bırak ile **yeni proje** olarak içe aktarılır (tarayıcıda, kurulumsuz). MS Project'te *Dosya → Farklı Kaydet → XML Biçimi*.
- **.mpp** doğrudan tarayıcıda okunamaz. İki yol: (1) MS Project'te XML olarak kaydedip yükleyin; (2) `tools/mpp/mpp-donustur.bat` dosyasının üzerine .mpp'yi sürükleyin (ilk çalışmada taşınabilir Java + MPXJ indirir, ~2 dk, internet gerekir); yanında oluşan .xml'i yükleyin. Bu araç, .mpp'deki **turuncu çubuk biçimini** de XML'e işler.
- Korunanlar: görev hiyerarşisi (özet görev → WBS, alt görev → task), WBS kodu, tarihler, süre, % tamamlanma, milestone (◆), **tüm bağımlılıklar** (öncül/ardıl, FS/SS/FF/SF, gecikme/öne alma gün olarak), kısıtlar, kaynaklar ve atamalar (**Work = efor saat**, ücret 0; atanmamış efor "Atanmamış" satırında), **Faz** (FAZ I–IV).
- **Gantt**: bağımlılıklar MS Project gibi dirsekli oklarla çizilir (**Oklar** düğmesiyle aç/kapat; bir task seçilince öncül/ardılları mavi vurgulanır; tarih çakışması kırmızı kesikli), **Sığdır** tüm projeyi ekrana sığdırır, özet çubuklar ayrı renktedir.
- **Turuncu = bütçesi onaylanmayan**: task'ın **Bütçe** sütunu/filtresi, **Onaysız yap / Onaylı yap** düğmeleri (çoklu seçimle) ile işaretlenir. Turuncu bilgi MSPDI XML'inde bulunmaz (yalnız .mpp çubuk biçiminde); bu yüzden: XML'de **Flag1** (veya takma adı "Bütçe/Onay" içeren bir Flag) = Evet ise otomatik onaysız yorumlanır; yoksa aynı başlıklı bir proje listede varsa (TBS) işaret oradan taşınır; aksi halde Bütçe sütunundan işaretleyin. TBS'de **17 görev** onaysızdır: 10'u çubuk stiliyle açıkça turuncu (UID 48, 49, 59, 90–95, 103), 7'si MS Project'in varsayılan (turuncu) görev çubuğunu taşıyor (UID 70, 71, 99, 100, 133–135; kullanıcı onayladı). `mpp-donustur.bat` aynı kuralı uygular: özel (mavi) çubuk stili verilmemiş normal alt görevler turuncu sayılır; kalın yazılı grup satırları sayılmaz. **Maliyet özeti**nde Work/maliyetin onaylı–onaysız ayrımı görünür; Bütçe ve Faz Excel/JSON'a yazılır.
- **Toplu ücret** (Kaynaklar sekmesi): kaynak bazında saatlik ücreti bir kez girin, tüm Work satırlarına yansır.

## Excel düzeni

Dışa aktarılan ilk sayfa ekteki dosyayla aynı sütunlara sahiptir:

`WBS | Tanımı | Malzeme Tanımı | Taks Tipi | Task Süre | ÖB | Work | ÖB | Masraf Çeşidi | İşçilik Türü | Para Birimi | Miktar | ÖB | Birim Fiyat | Toplam | aylık sütunlar…`

- İşçilik satırı: **Work (saat) × saatlik ücret**; masraf satırı: **Miktar × Birim fiyat**.
- Dışa aktarılan dosyada ayrıca `Plan` (tarih/süre/ilerleme), `Bağımlılıklar`, `İşçilik Türleri`, `Kaynaklar`, `Masraf Çeşitleri`, `Dağıtım` (eğri yöntemi/ağırlıkları), `Timesheet`, `Timesheet Ayarları` ve `Ayarlar` sayfaları bulunur; böylece dosya **tam gidiş-dönüş** yapar. SAP'tan gelen dosyada bu sayfalar yoksa task tarihleri aylık dağılımdan tahmin edilir.
- Bir kaynak/masraf satırının aylık toplamı plan tutarıyla uyuşmazsa uygulama aylık değerleri Excel'deki gibi korur ve uyarır (Maliyet özetinde "Fark" sütunu).

## Önemli notlar

- **Kurlar örnek değerdir** (1 USD = 35 TRY, 1 EUR = 38 TRY). *Maliyet özeti → Para birimi ve kurlar* bölümünden kendi kurunuzu girin. Excel'e aktarılan tutarlar para birimi bazında kalır, kur yalnızca özet ekranlarında kullanılır.
- Veri tarayıcının yerel deposunda (localStorage) durur. Tarayıcı verisini temizlerseniz kaybolur; düzenli olarak **Excel'e aktar** veya **Projeyi kaydet (.json)** ile yedek alın.
- Aynı bilgisayarda farklı tarayıcı/profil farklı veri görür.

## Geliştiriciler için

Node.js 20+ gerekir (yalnızca geliştirme için; kullanıcıların Node'a ihtiyacı yoktur).

```bash
npm install
npm run dev        # geliştirme sunucusu
npm test           # 193 birim testi (PDF çıktısı dahil; MS Project XML içe aktarma, çoklu proje, onay/turuncu, toplu ücret, dağıtım eğrileri/yuvarlama, masraf yapıştırma, maliyet, aylık dağıtım, ağaç, 4 bağımlılık türü + gecikme, döngü, satır tarihi mirası, WBS özeti, Excel/JSON gidiş-dönüş, aylık kur tahmini, sütun filtreleri, WBS altı masraf satırı tarihleri, Plan sütun modeli/filtreleri)
npm run build      # tip kontrolü + tek dosyalık derleme (dist/index.html) ve PS-Planlayici.html güncellemesi
```

Teknoloji: Vite + React + TypeScript, Excel için [SheetJS](https://sheetjs.com) 0.20.3 (`xlsx`), Gantt özel olarak yazılmıştır. Kaynak kod `src/` altındadır (`lib/` iş mantığı, `components/` arayüz); örnek dosya `src/sample/PS-Tasarim.xlsx`.
