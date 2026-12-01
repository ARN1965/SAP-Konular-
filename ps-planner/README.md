# PS Planlayıcı

SAP PS tarzı proje planlama aracı: **WBS ağacı + Gantt**, task'lara **kaynak (personel) ataması**, **masraf planlaması**, **maliyet özeti** ve **Excel içe/dışa aktarım** (`PS-Tasarım.xlsx` düzeninde). Arayüz Türkçedir. Sunucu veya kurulum gerektirmez; veriler yalnızca sizin bilgisayarınızdaki tarayıcıda saklanır.

## Çalıştırma (kurulum yok)

1. Bu klasördeki **`Baslat.bat`** dosyasına çift tıklayın  
   (ya da doğrudan **`PS-Planlayici.html`** dosyasını Chrome / Edge ile açın).
2. Uygulama, ekteki örnek projeyle (`PS-Tasarım.xlsx`) açılır. Kendi projeniz için **Dosya / Excel → Boş proje oluştur**.

> `PS-Planlayici.html` tek dosyadır; e-postayla veya USB ile başka bilgisayara kopyalayıp aynı şekilde açabilirsiniz.

## Özellikler

| Sekme | Ne yapılır |
| --- | --- |
| **Plan (WBS + Gantt)** | WBS ekle/sil/yeniden adlandır, girinti/çıkıntı, sürükle-bırak ile taşı; WBS kodu otomatik (`Kodları otomatik yap`) veya elle. Task: başlangıç, süre (iş günü), tip (İşçilik/Masraf), ilerleme %. Gantt: gün/hafta/ay ölçeği, barı sürükleyerek **taşı**, kenarından çekerek **süreyi değiştir**, barın sağındaki daireyi başka bara sürükleyerek **bağımlılık (Bitişte Başla)** kur; WBS özet çubukları otomatik hesaplanır. |
| **Detay paneli** | Seçili WBS/task için kaynak ataması (Work saat), masraf satırları ve öncül task'lar. |
| **Kaynaklar** | İşçilik türleri (P1/P2/P3…, saatlik ücret, para birimi), personel listesi, aylık/haftalık **kaynak yükü** (aşırı yükleme kırmızı). |
| **Masraflar** | Masraf çeşidi (kod + ad), masraf satırları: miktar × birim fiyat, ölçü birimi, para birimi. |
| **Aylara dağıtım** | Her kalem için: task süresine göre, seçilen aralığa **eşit** veya **elle** aylık tutar girişi. |
| **Maliyet özeti** | TRY/USD/EUR kurları, WBS bazında roll-up, işçilik–masraf kırılımı, aylık maliyet grafiği ve tablosu, plan–dağıtım farkı. |
| **PS tablosu** | Excel düzeninde **tam düzenlenebilir** tablo (aşağıya bakın). |
| **Dosya / Excel** | Excel'e aktar / Excel'den içe aktar, **proje JSON** kaydet/aç, boş proje, örnek projeyi yükle, proje ayarları. |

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

## Ekranı büyütme / yeniden boyutlandırma
Plan sekmesinde alan pencere yüksekliğini doldurur ve her şey sürükleyerek ayarlanabilir. Ayarlar tarayıcıda saklanır; **çift tıklama** ilgili ayarı varsayılana döndürür.
- **Yatay ayırıcı (WBS ↔ Gantt):** tablonun sağ kenarındaki çubuğu sürükleyin.
- **Sütun genişlikleri:** başlıktaki sütun sınırlarını sürükleyin (sınıra çift tıklayınca o sütun sıfırlanır).
- **Dikey ayırıcı (plan ↔ detay paneli):** aradaki çubuğu yukarı/aşağı sürükleyin; plan alanını büyütmek için detayı küçültün veya **Detay paneli** düğmesiyle tamamen gizleyin.
- **⤢ Tam ekran:** başlığı ve sekmeleri gizleyip planı tüm pencereye yayar; **Esc** veya aynı düğme ile çıkılır (tam ekranda ↶/↷ geri al/yinele düğmeleri araç çubuğundadır).
- Araç çubuğu dar pencerede alt satıra sarılır. Kaynak yükü ve PS tablosu bölümlerinde tablo alanı sağ alt köşesinden dikey olarak büyütülebilir.

## Excel düzeni

Dışa aktarılan ilk sayfa ekteki dosyayla aynı sütunlara sahiptir:

`WBS | Tanımı | Malzeme Tanımı | Taks Tipi | Task Süre | ÖB | Work | ÖB | Masraf Çeşidi | İşçilik Türü | Para Birimi | Miktar | ÖB | Birim Fiyat | aylık sütunlar…`

- İşçilik satırı: **Work (saat) × saatlik ücret**; masraf satırı: **Miktar × Birim fiyat**.
- Dışa aktarılan dosyada ayrıca `Plan` (tarih/süre/ilerleme), `Bağımlılıklar`, `İşçilik Türleri`, `Kaynaklar`, `Masraf Çeşitleri` ve `Ayarlar` sayfaları bulunur; böylece dosya **tam gidiş-dönüş** yapar. SAP'tan gelen dosyada bu sayfalar yoksa task tarihleri aylık dağılımdan tahmin edilir.
- Örnekte üç kaynak satırının (Personel3, 7, 8) aylık toplamı plan tutarıyla uyuşmuyor; uygulama aylık değerleri Excel'deki gibi korur ve uyarır (Maliyet özetinde "Fark" sütunu).

## Önemli notlar

- **Kurlar örnek değerdir** (1 USD = 35 TRY, 1 EUR = 38 TRY). *Maliyet özeti → Para birimi ve kurlar* bölümünden kendi kurunuzu girin. Excel'e aktarılan tutarlar para birimi bazında kalır, kur yalnızca özet ekranlarında kullanılır.
- Veri tarayıcının yerel deposunda (localStorage) durur. Tarayıcı verisini temizlerseniz kaybolur; düzenli olarak **Excel'e aktar** veya **Projeyi kaydet (.json)** ile yedek alın.
- Aynı bilgisayarda farklı tarayıcı/profil farklı veri görür.

## Geliştiriciler için

Node.js 20+ gerekir (yalnızca geliştirme için; kullanıcıların Node'a ihtiyacı yoktur).

```bash
npm install
npm run dev        # geliştirme sunucusu
npm test           # birim testleri (maliyet, aylık dağıtım, ağaç, bağımlılık, Excel gidiş-dönüş)
npm run build      # tip kontrolü + tek dosyalık derleme (dist/index.html) ve PS-Planlayici.html güncellemesi
```

Teknoloji: Vite + React + TypeScript, Excel için [SheetJS](https://sheetjs.com) 0.20.3 (`xlsx`), Gantt özel olarak yazılmıştır. Kaynak kod `src/` altındadır (`lib/` iş mantığı, `components/` arayüz); örnek dosya `src/sample/PS-Tasarim.xlsx`.
