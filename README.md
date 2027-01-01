# awLIB

Okul kütüphanesi takip programı: kitaplar, üyeler, ödünç ve iade. Barkod okuyucuyla çalışır, internet gerektirmez;
kayıtlar bilgisayarda durur ve her gün yedeklenir. Windows ve Pardus. mADEMatik Solutions.

## Özellikler

- **Ödünç / İade:** kitap okutulur; raftaysa ödünç verilir, ödünçteyse iade alınır. Geciken kitap ve kitap sayısı
  uyarıları (engellemez), bir kez süre uzatma, bugünkü işlemi geri alma.
- **Kitaplar:** her kopya ayrı; başka yerden geçici gelen kitaplar için "Nereden geldi" notu ve toplu geri gönderme; dolap/raf, Dewey numarası, raf sayımı; raftaki kitapları okutarak toplu kayıt
  (bilgiler Open Library'den dolar, yalnız ISBN gönderilir);
  A4 etiket kâğıdına barkod basma (Code 128).
- **Excel'den kitap alma:** boş şablon ya da eldeki liste; önizleme, dolap/raf, sorunlu satırlar ayrı dosyada.
- **Üyeler:** öğrenci ve personel (Excel'den toplu, boş şablonla; öğrencide e-Okul düzenini de okur), dışarıdan gelenler.
- **Ayırtma:** ödünçteki kitabı bekleyenler; iade alınırken program hatırlatır.
- **Üye barkodu ve sırt etiketi:** sınıf listesi ya da etiket olarak basılır; üye, adı aranmadan okutularak seçilir.
- **Web kataloğu:** öğrenciler kitapları telefondan arar; yerini, kapağını ve rafta olup olmadığını görür. Üye bilgisi gönderilmez. Duvara asmak için QR kod basılır.
- **Topluca değiştirme:** seçili kitaplara birden raf ya da Dewey numarası.
- **Gecikenler ve raporlar:** yazdırma ve Excel'e aktarma; öğrenciye verilecek gecikme notları, ilişik kesme listesi.
- **Kullanıcılar:** yönetici ve görevli; kitabı kimin verdiği ve aldığı kayıtlıdır, ekran kilidi.
- **Yedekleme:** her gün ve kapanışta, son 30 gün; ikinci yer (USB, ağ klasörü); geri yükleme.
- **Güncelleme:** internet varsa yeni sürümü bildirir, onaylanınca kurar.

## Kayıtların yeri

| Sistem | Klasör |
|---|---|
| Windows | `%APPDATA%\awLIB` |
| Pardus | `~/.config/awLIB` |

`awlib.db` kayıtlar, `yedekler/` yedeklerdir. Klasör bilgisayar kullanıcısına özeldir: program hep aynı Windows/Pardus
oturumunda açılmalı. Başka bilgisayara geçerken orada programı kurun, ilk kurulumu yapın, sonra Ayarlar → Yedekleme →
"Dosyadan geri yükle" ile yedeği yükleyin. Yedek iki sistemde de aynıdır.

## Geliştirme

Node.js 22.16 ya da üstü.

```bash
npm install
npm run electron:dev    # geliştirme (canlı yenileme)
npm run electron        # derlenmiş hâliyle
npm test                # iş kuralları (node --test)
npm run test:electron   # programı açıp baştan sona dener; geçici profil kullanır
npm run dist:linux      # .deb ve AppImage (release/)
bash scripts/icons.sh   # simgeler
```

Windows paketi Linux'ta derlenmez; GitHub Actions üretir. Yayımlamadan yalnız paket üretmek için:

```bash
gh workflow run release.yml -f yayinla=false
gh run download --name paket-Windows -D release
```

Kararlar ve sıradaki işler: [docs/yol-haritasi.md](docs/yol-haritasi.md).
