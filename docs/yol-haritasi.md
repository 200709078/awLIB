# awLIB yol haritası

Son güncelleme: 2026-12-31. Okul kütüphanesi için barkodlu kitap takip programı.

**Durum:** 1-7. adımlar kodlandı (2026-12-30, kullanıcı onayıyla). Eski kayıtların aktarılması (8) ve web kataloğu (9)
yapılmadı; açık onay bekliyor. Okulda, gerçek okuyucu ve yazıcıyla henüz denenmedi.

## İhtiyaç (kullanıcı, 2026-12-30)

- Okul kütüphanesinde barkod okuyucu ve internetten indirilmiş ücretsiz takip programı kullanılıyor. Okul, kendine ait
  bir program istedi.
- Kütüphanede başka bir okuldan gelen kitaplar da var; bu yüzden şimdi iki ayrı program kullanılıyor. Hepsi tek
  programdan yürütülecek.
- İnternet kesildiğinde de çalışacak.
- Pardus ve Windows'ta çalışacak; web sonra eklenebilir.
- Mevcut programlardaki kayıtlar alınabilmeli.
- Yedekleme olmalı.
- Okul dışından kişiler de (veli vb.) kitap alabilmeli. Diğer okulun öğrencileri normalde almıyor, ama gelen olursa geri
  çevrilmiyor.

## Bilinenler (kullanıcı, 2026-12-30)

- Program **tek bilgisayarda** kullanılacak. Bilgisayar şu an Windows; Pardus'a geçilebilir.
- Barkod okuyucu klavye gibi çalışıyor: okuduğu kodu boş bir belgeye yazabiliyor (denendi). Özel sürücü ya da
  bağlantı kodu gerekmez.
- Kitap sayısı tahminen okul başına 500, belki 1000 (toplam 1000-2000); kesin değil.
- e-Okul ve aWa öğrenci listeleri eşit; liste ikisinden de alınabilir.

## Kararlar

- **Ad: awLIB** (kullanıcı, 2026-12-30).
- **Ödünç başlangıç değerleri:** 15 gün, kişi başına en çok 3 kitap; ayarlardan değiştirilebilir (kullanıcı, 2026-12-30).

Aşağıdaki bölümler, ekran planı ve kodlama adımları 2026-12-30'da kullanıcı tarafından onaylandı.
Onay plan içindir; kodlama her adımda ayrıca açık onayla başlar.

### Platform ve teknoloji (karar, 2026-12-30)

- Masaüstü: Electron; Windows `.exe`, Pardus `.deb`.
- TypeScript + Vite.
- Veritabanı: SQLite, bilgisayarda tek dosya. Sunucu ve internet gerekmez.
- Web ikinci aşama: önce yalnız görüntüleme (katalog arama, "kitap rafta mı?"). Ödünç ve iade masaüstünde kalır; böylece
  iki yönlü eşitleme ve çakışma sorunu doğmaz. Laravel + MySQL düşünülüyor. Veritabanı baştan buna hazır kurulur.

### Kitaplar (karar, 2026-12-30)

- Tek veritabanı; her kitabın "ait olduğu okul" alanı olur. Arama ve ödünç ortak, liste ve raporlar okula göre
  ayrılabilir.
- Aynı kitabın her kopyası ayrı izlenir.
- Mevcut barkod etiketlerinin korunması hedeflenir. İki programda aynı numara farklı kitaplara verilmiş olabilir:
  aktarmada denetlenir; çakışan barkod okutulunca program hangi kitap olduğunu sorar.

### Kitabın yeri (karar, 2026-12-30)

- Yer iki parçadır: **dolap** ve **raf** (ör. "Dolap 3 / Raf 2"). Raftaki sıra tutulmaz; kitaplar yer değiştirdikçe
  bozulur.
- Dolap ve raf listesi ayarlardan tanımlanır, kitapta listeden seçilir. Zorunlu değildir; sonradan doldurulabilir.
- Yer her kopya için ayrıdır.
- Aramada kitabın yanında, iade alınınca da "Yeri: Dolap 3 / Raf 2" diye gösterilir.
- **Toplu yerleştirme:** raf seçilir, o raftaki kitaplar peş peşe okutulur; hepsinin yeri kaydedilir.
- Kitap etiketine yer bilgisi istenirse basılır (kitap taşınırsa etiket eskir; başlangıçta kapalı).
- **Raf sayımı** (ilk sürümde; kullanıcı, 2026-12-30): raf seçilir, raftaki kitaplar okutulur. Eksikler, yanlış
  raftakiler ve kayıtsız barkodlar listelenir. Ödünçteki kitap eksik sayılmaz; ödünçte göründüğü hâlde rafta çıkan
  kitap ayrıca gösterilir (iadesi işlenmemiş olabilir). Sayım kendiliğinden kayıt değiştirmez; düzeltmeyi görevli yapar.

### Üyeler (karar, 2026-12-30)

Tek üye listesi; her üyenin türü vardır:

| Tür | Kayıt | Bilgiler |
|---|---|---|
| Öğrenci | Excel'den toplu | Ad soyad, okul no, sınıf |
| Personel | Excel'den veya elle | Ad soyad, görev |
| Dışarıdan (veli, diğer okulun öğrencisi vb.) | Elle, ödünç verirken hızlıca | Ad soyad, telefon, açıklama |

- Öğrenci listesi Excel dosyasından alınır; aWa'ya canlı bağlantı kurulmaz. Liste yenilenince sınıflar güncellenir, yeni
  öğrenciler eklenir.
- Ayrılan öğrenci silinmez, pasife alınır; üzerinde kitap varsa program uyarır.
- T.C. kimlik no tutulmaz.

### Gecikme (karar, 2026-12-30)

- Her ödünçte veriliş, son teslim ve iade tarihleri saklanır; gecikme bunlardan hesaplanır, elle kayıt gerekmez.
- Ödünç verirken üyenin üzerinde süresi geçmiş kitap varsa belirgin uyarı, geçmişte geç getirdikleri varsa kısa bilgi
  gösterilir (ör. "Son 1 yılda 2 kez geç getirdi, en uzunu 12 gün").
- Program yalnız uyarır, engellemez; karar görevlinindir. Para cezası yok.
- "Gecikenler" listesi: üye, sınıf, kitap, gecikme günü; yazdırılabilir.
- Uyarı son 1 yıla bakar; eski gecikmeler öğrencinin karşısına çıkmaz.

### Kullanıcılar ve giriş (karar, 2026-12-30)

- İstek: birden çok kullanıcı eklenebilsin; istenirse kimin giriş yaptığı ve kitabı kimin verdiği kayıtlı olsun.
- Her kullanıcının adı ve parolası olur. İki yetki:
  - **Yönetici:** her şey; kullanıcı ekleme, ayarlar, geri yükleme, Excel'den alma.
  - **Görevli:** ödünç, iade, kitap ve üye ekleme/düzenleme, listeler.
- Her ödünçte veren ve iade alan kullanıcı saklanır; kitap ve üye kartındaki geçmişte görünür. Giriş ve çıkış saatleri
  de tutulur; yalnız yönetici görür.
- Giriş zorunluluğu ayarlardan kapatılabilir; o zaman işlemler kullanıcı adı olmadan kaydedilir.
- Görevli değişince "Kullanıcı değiştir"; bir süre işlem olmazsa ekran kilitlenir (süre ayarlanır).
- Ayrılan kullanıcı silinmez, pasife alınır; eski kayıtlarda adı kalır.
- Parolalar düz yazı olarak saklanmaz. Unutulursa yönetici yenisini verir; yönetici için ilk kurulumda yazdırılan bir
  kurtarma kodu olur.
- Sınır: parola programı korur, bilgisayardaki veritabanı dosyasını korumaz. Bilgisayarı öğrenciler de kullanıyorsa
  kütüphane için ayrı bir Windows/Pardus oturumu açılmalı.

### Etiket basma (karar, 2026-12-30)

- Barkodu olmayan kitaba program numara verir; kayıtlı barkodlarla çakışmadığı denetlenir.
- Numara yalnız rakamdan oluşur: okuyucu klavye gibi yazdığı için harfler Türkçe klavyede bozulabilir (ör. I/ı).
- Barkod türü Code 128. Etikette okul adı, kitap adı, barkod ve altında numarası bulunur.
- Okuldaki yazıcı normal A4 yazıcı (kullanıcı, 2026-12-30). A4 etiket kâğıdına toplu basılır; etiket ölçüsü seçilir, yarım kalan kâğıtta kaçıncı etiketten
  başlanacağı belirtilir.
- Yıpranan etiket aynı numarayla yeniden basılabilir.

### Yedekleme (karar, 2026-12-30)

- Her gün otomatik yedek; son 30 yedek saklanır.
- USB bellek gibi ikinci bir yere kopya.
- Tek düğmeyle geri yükleme; öncesinde mevcut durum da yedeklenir.
- Yedek dosyası Windows ve Pardus'ta aynıdır; Pardus'a geçiş yedek alıp geri yükleyerek yapılır.
- Yedekler kişisel veri içerir. İnternete yedekleme ayrıca kararlaştırılacak.

### Tek okul (karar, 2026-12-31; kodlandı)

Bu bölüm, belgenin öteki yerlerindeki iki okullu ifadelerin yerine geçer.

- İstek: program ikinci okul hiç yokmuş gibi çalışsın. İlk açılışta kitapları olan öteki okul sorulmasın; bu kitaplar 3-5 ay sonra geri gidecek. Okulun adını kitap
  kaydederken not gibi bir alana yazmak yeterli.
- Okul seçimi, okul süzgeçleri ve Ayarlar'daki okul listesi kalktı; okulun adı yalnız etiketler için durur. Her kopyada isteğe bağlı "Nereden geldi" alanı
  olur; boşsa kitap bizimdir. Alan kitapta değil kopyada durur, çünkü aynı kitap iki okulda da bulunabilir.
- Barkod: aynı numara, yalnız "Nereden geldi" bilgisi farklıysa iki kitapta olabilir; okutunca görevli seçer.
- İade günü için "Başka yerden gelenler" listesi (Kitaplar ekranında, yalnız böyle kitap varken görünür): yazdırma,
  Excel, toplu "geri gönderildi" işareti ve geri alma. Ödünçteki ve kayıp kitaplar işaretlenmez. Geri giden kitap
  listelerden ve barkod aramasından çıkar, geçmişi kalır.
- 0.1.0 ile oluşturulmuş kayıtlar açılışta kendiliğinden dönüşür: ikinci okulun kitaplarında okul adı "Nereden geldi"ye yazılır.
- Simge: kitabın ortadaki katlama çizgisi kalktı, LIB ortalandı (kullanıcı isteği).

### İnternetten güncelleme (karar, 2026-12-30)

- İnternet varsa açılışta yeni sürüm denetlenir; "Yeni sürüm var" denir, görevli onaylayınca indirilip kurulur. İnternet
  yoksa program sormadan çalışmayı sürdürür. Güncellemeden önce otomatik yedek alınır.
- Yazıldı (`electron/updater.ts`): GitHub'daki son sürüme bakar, paketi `SHA256SUMS.txt` ile doğrular. Bunun
  için depo 2026-12-31'de herkese açıldı ve 0.1.0 yayımlandı (kullanıcı onayı); depo yeniden gizlenirse güncelleme durur.

### Eski kayıtların aktarılması (karar, 2026-12-30)

Ayrı bir adımdır; programa başlamaya engel değildir. Kitaplar, üyeler ve **o an ödünçte olanlar** alınır. Kolaydan zora
yollar:

1. Programın Excel/CSV dışa aktarması
2. Programın veritabanı ya da yedek dosyası (Access, SQLite, Firebird vb.)
3. Rapor veya yazdırma çıktısı (PDF)

Aktarma bitip doğrulanana kadar eski iki program silinmez ve düzenli yedekleri alınır. Gerçek kayıt dosyaları hiçbir
depoya konmaz.

## Ekran planı (karar, 2026-12-30)

Solda menü, sağda seçilen ekran. Program **Ödünç / İade** ekranıyla açılır; günlük işin çoğu burada biter.

### 1. Ödünç / İade (ana ekran)

- Üstte tek kutu; imleç hep orada bekler. Kitap barkodu okutulur; okuyucu yoksa barkod ya da kitap adı yazılır.
- **Kitap raftaysa:** kitap bilgisi çıkar, üye seçilir (okul no ya da ad yazarak), son teslim tarihi gösterilir,
  "Ödünç ver". Aynı üyeye peş peşe kitap okutulabilir.
- **Kitap ödünçteyse:** kimde olduğu ve varsa gecikme günü gösterilir, "İade al".
- **Barkod kayıtlı değilse:** "Yeni kitap ekle" önerilir; barkod hazır yazılı gelir.
- **Barkod iki kitapta varsa** (biri başka yerden gelmişse): iki kitap yan yana gösterilir, görevli seçer.
- Üye bulunamazsa aynı yerden hızlı üye kaydı açılır (dışarıdan gelenler için).
- Gecikme ve kitap sayısı uyarıları burada çıkar; engellemez.
- Altta bugünkü işlemler; yanlış işlem "Geri al" ile düzeltilir.

### 2. Kitaplar

- Liste: ad, yazar, barkod, raf, durum (rafta / ödünçte / kayıp / ayrılmış). Arama; duruma ve yere göre süzme.
- Kitap kartı: bilgiler, kopyalar, ödünç geçmişi.
- Alanlar: ad, yazar, yayınevi, basım yılı, ISBN, tür, yer (dolap / raf), nereden geldi, barkod, not. Zorunlu olan: ad (barkod boşsa program verir).
- Ödünç geçmişi olan kitap silinmez; "kayıp" ya da "ayrılmış" yapılır.
- Seçilen kitaplar için "Etiket bas".
- "Toplu yerleştirme" ve "Raf sayımı" buradan açılır.

### 3. Üyeler

- Liste: ad soyad, tür, okul no, sınıf, üzerindeki kitap sayısı. Arama; türe ve sınıfa göre süzme.
- Üye kartı: bilgiler, üzerindeki kitaplar, geçmiş, gecikme özeti.
- "Excel'den al": eklenecek, güncellenecek ve pasife alınacak öğrenciler önce gösterilir, onaylanınca uygulanır.

### 4. Gecikenler

- Üye, sınıf, kitap, son teslim, gecikme günü. Sınıfa göre süzme, yazdırma.

### 5. Raporlar

- Kitap listesi ve sayılar, ödünçteki kitaplar, en çok okunan kitaplar, en çok okuyan öğrenciler ve sınıflar.
- Yazdırma ve Excel'e aktarma.

### 6. Ayarlar

- Ödünç süresi, en çok kitap sayısı, okulun adı, dolap ve raf listesi.
- Yedekleme: ikinci yedek yeri, "Şimdi yedekle", "Yedekten geri yükle", son yedeğin tarihi.
- Kullanıcılar: ekleme, yetki, parola yenileme, pasife alma (yalnız yönetici).
- Hakkında penceresi (aile kuralı).

### Kodlarken eklenen istekler (kullanıcı, 2026-12-30)

- Program büyütülmüş pencerede çalışır; bilgisayarın görev çubuğu hep görünür. F11 de tam ekran yapmaz, büyütür/küçültür.
- Menüde her ekranın yanında kısayolu yazar: F1 Ödünç / İade, F2 Kitaplar, F3 Üyeler, F4 Gecikenler, F5 Raporlar,
  F6 Ayarlar, Ctrl+L Kilitle.

### Kodlarken verilen küçük kararlar (2026-12-30; kullanıcı isterse değişir)

- Arka kapaktaki ISBN okutulunca da kitap bulunur; birden çok kopya varsa hangisi olduğu sorulur.
- Ödünçteki kitap "kayıp" yapılırsa ödünç kaydı "kayboldu" diye kapanır.
- "Geri al" yalnız o günün işlemleri içindir.
- Ödünç verdikten sonra üye seçili kalır (peş peşe kitap için); 90 saniye işlem olmazsa bırakılır.
- Dışarıdan gelen üyede telefon zorunludur.
- Excel'den almadan, geri yüklemeden ve güncellemeden önce ayrıca yedek alınır.
- Listede olmayan öğrenciler ancak görevli onaylarsa pasife alınır; liste okulun küçük bir bölümüyse kutu işaretsiz gelir.
- Giriş zorunluluğu kapatılsa da ayarlar, Excel'den alma ve geri yükleme yönetici girişi ister.
- Süre uzatma yok (açık konu).

## Kodlama adımları (karar, 2026-12-30)

Her adım kullanıcının açık onayıyla başlar; bitince denenir ve durulur.

1. **İskelet ve veritabanı:** proje kurulumu, boş pencere ve menü, tablolar (okul, kitap, kopya, üye, ödünç, kullanıcı, ayar),
   kullanıcı girişi.
   Tablolar ileride değişince eski veriyi koruyan sürüm düzeni baştan kurulur.
2. **Kitaplar:** ekleme, düzenleme, arama, iki okul ayrımı, kopyalar, dolap/raf listesi, toplu yerleştirme.
3. **Üyeler:** elle kayıt, Excel'den öğrenci listesi, pasife alma.
4. **Ödünç / İade:** barkod akışı, uyarılar, geri alma. Okuldaki okuyucuyla denenir.
5. **Yedekleme ve geri yükleme:** otomatik yedek, ikinci yer, geri yükleme. Gerçek veri girilmeden önce bitmiş olmalı.
6. **Gecikenler, raporlar, etiket ve raf sayımı:** listeler, yazdırma, Excel'e aktarma, barkod etiketi basma, sayım. Basılan etiket
   okuldaki okuyucuyla denenir.
7. **Paketler:** Windows `.exe` ve Pardus `.deb`; kütüphane bilgisayarında deneme.
8. **Eski kayıtların aktarılması:** iki programın adı ve dosya biçimi öğrenilince. Önce kopya üzerinde denenir, sayılar
   eski programlarla karşılaştırılır, sonra geçiş yapılır.
9. **Web kataloğu:** sonraki aşama; ayrıca planlanır.

8. adımın hazırlığı dosyalar gelince öne alınabilir. 1-7 ondan bağımsızdır.

## Açık konular

- [ ] Mevcut iki programın adı ve sürümü; "Dışa aktar", "Excel" ya da "Yedekle" menüleri var mı (kullanıcı sonra
  bildirecek).
- [ ] Kesin kitap sayısı (acil değil, tasarımı etkilemiyor).
- [ ] Kütüphane görevlisine sorulacak: süre uzatma var mı, gecikince ne yapılıyor?
- [ ] İnternete yedekleme isteniyor mu?
- [x] GitHub deposu (`200709078/awLIB`) herkese açıldı (2026-12-31).
- [x] İlk sürüm (0.1.0) yayımlandı (2026-12-31).
- [x] 0.1.1 (tek okul, yeni simge) 2026-12-31'de yayımlandı; Pardus'ta kurulu 0.1.0'dan program içi güncelleme çalıştı
  (kullanıcı denedi).
- [ ] Windows'ta program içi güncelleme denenecek (kurulum yolu farklı).
- [ ] Okuyucu kodu yazdıktan sonra Enter'a da basıyor mu (belgede alt satıra geçiyor mu)? İki durum da desteklenir.
- [ ] Etiket kâğıdının ölçüsü (A4 sayfada kaç etiket).
- [ ] Kütüphanede dolap ve raflar şimdi numaralı mı, kitaplar neye göre dizili?
