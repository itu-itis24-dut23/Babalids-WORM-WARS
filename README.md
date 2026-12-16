# Kanca Arena

Tarayıcıda çalışan, çok oyunculu 2D takım oyunu. Kancanı at, sallan, momentum kazan, haritayı patlatarak yık.
Kurulum gerektirmez: arkadaşların bir bağlantıya tıklayıp oyuna girer.

- **Kanca fiziği:** Kanca takıldığı yere seni çeker. Uzağa atarsan daha uzun süre hızlanırsın, yani daha hızlı uçarsın. İp gerildiğinde teğet hızın korunur, böylece sallanırsın. Kancadayken A/D ile sallanmayı büyütebilir, S ile ipi salabilirsin. Tuşu bırakınca kanca kopar ve momentumunla uçmaya devam edersin.
- **Solucanlar:** Her oyuncu takım renginde, çizgili bir solucan. Gövdesi başını takip eder, yere yatar, havada sallanır.
- **Yürüyerek kazma:** Toprağa doğru yürürsen (A/D, W yukarı, S aşağı) silah kullanmadan kendiliğinden tünel kazarsın. Kenardaki kayalar kazılmaz.
- **Yıkılabilir harita:** Her mermi araziden parça koparır, patlayıcılar büyük çukurlar açar. Kancanın takıldığı yer patlarsa ip kopar.
- **5 silah:** Plazma, Saçma, Roket, Bomba (seken), Raylı top. Roketle kendi ayağına ateş edip zıplayabilirsin.
- **Silah yasaklama:** Lobi yöneticisi (odaya ilk giren) Esc menüsünden istediği silahları yasaklar. En az bir silah açık kalır.
- **Takım ölüm maçı:** Ateş ve Buz takımları. Leş sınırı ve süre ayarlanabilir. Tur bitince yeni bir harita gelir.
- **2 ile 12 kişi:** Odaya girenler otomatik olarak az kişili takıma yerleşir.

## Kontroller

| Tuş | İş |
| --- | --- |
| A / D | yürü (havada da yön verir); toprağa doğru yürürsen kazar |
| W / Boşluk | zıpla; duvara yaslanıp basılı tutarsan tırman; kancadayken ipe tırman (daha hızlı çeker); tavanı kazar |
| S | aşağı kaz; kancadayken ipi sal |
| Sağ tık veya Shift (basılı tut) | kanca |
| Sol tık | ateş |
| 1–5, tekerlek, Q / E | silah değiştir |
| Tab | skor tablosu |
| Enter | sohbet |
| Esc | lobi menüsü (ayarlar, takım değiştir) |
| H | yardım satırını gizle |

## Bilgisayarında çalıştırma

[Node.js](https://nodejs.org) 18 veya daha yenisi gerekir.

```bash
npm install
npm start
```

Sonra tarayıcıda `http://localhost:3000` adresini aç. Aynı bilgisayarda iki sekme açarak iki oyuncu gibi deneyebilirsin.

Testleri çalıştırmak için: `npm test`

## Arkadaşlarla internetten oynamak

Oyunun bir sunucuda çalışması gerekir. Sunucu Türkiye'ye ya da Avrupa'ya ne kadar yakınsa ping o kadar düşük olur, bu yüzden aşağıdaki örneklerde Frankfurt seçili.

### Seçenek 1: Render (ücretsiz, en kolay)

1. Bu klasörü GitHub repona yükle.
2. [render.com](https://render.com)'da hesap aç, **New → Blueprint** de ve repoyu seç. Repodaki `render.yaml` her şeyi ayarlar (Frankfurt, ücretsiz plan).
3. Birkaç dakika sonra `https://kanca-arena-xxxx.onrender.com` gibi bir adres verir. Bu adresi arkadaşlarına gönder.

Ücretsiz planda sunucu 15 dakika kimse bağlanmazsa uyur ve ilk girişte 30–60 saniyede uyanır. Oyun sırasında uyumaz. Bu bekleme can sıkarsa aylık yaklaşık 7 dolarlık "Starter" plana geçebilirsin.

### Seçenek 2: Fly.io

```bash
fly launch --region fra   # Dockerfile'ı otomatik bulur
fly deploy
```

### Seçenek 3: Kendi VPS'in (en düşük ping)

Türkiye'de ya da Frankfurt'ta ucuz bir VPS al (Hetzner, DigitalOcean vb.), sonra:

```bash
git clone <repo-adresin> && cd kanca-arena
npm install
PORT=3000 npm start      # sürekli açık kalması için: npx pm2 start server/index.js
```

İstersen `docker build -t kanca-arena . && docker run -p 3000:3000 kanca-arena` ile de çalıştırabilirsin.

### Bir odada buluşmak

Oyuna girerken bir oda kodu yaz (örneğin `LISE`). Herkes aynı kodu yazarsa aynı odaya düşer. Oyun içindeki **Bağlantıyı kopyala** düğmesi `?oda=LISE` ile biten bir link verir; arkadaşların bu linke tıklayınca doğrudan o odaya gelir.

## GitHub'a yükleme

Klasörün içindeyken:

```bash
git init
git add .
git commit -m "Kanca Arena ilk prototip"
git branch -M main
git remote add origin https://github.com/<kullanici-adin>/<repo-adin>.git
git push -u origin main
```

`node_modules` klasörü `.gitignore` sayesinde yüklenmez; sunucu `npm install` ile kendisi kurar.

## Nasıl çalışıyor (teknik)

```
client/   tarayıcı: çizim (Canvas 2D), girdi, arayüz
server/   Node.js: HTTP + WebSocket, odalar, hasar, skor
shared/   iki tarafın ortak kodu: fizik, harita, silahlar, sabitler
test/     uçtan uca test
```

- **Otoriter sunucu:** Oyunun gerçek durumu sunucuda saniyede 60 adım hesaplanır, saniyede 30 kez oyunculara gönderilir. Hile yapmak zorlaşır.
- **Gecikme hissettirmeyen hareket:** Kendi oyuncun tarayıcında aynı fizik koduyla anında hareket eder (client prediction). Sunucudan cevap gelince fark varsa sessizce düzeltilir. Diğer oyuncular 100 ms geriden yumuşatılarak çizilir (interpolation).
- **Hafif harita senkronu:** Harita ağdan gönderilmez. Sunucu sadece bir tohum (seed) sayısı ve "şurada şu büyüklükte çukur açıldı" olaylarını yollar; her tarayıcı haritayı kendisi üretir. 12 kişilik bir odada oyuncu başına trafik yaklaşık 20–40 KB/sn'dir.
- **Her bilgisayarda çalışır:** Oyun motoru yok, tek bağımlılık sunucudaki `ws` paketi. Çizim düz Canvas 2D ile yapılır, arazi küçük bir piksel tuvaline çizilip büyütülür.

### Ayar yapmak

- Fizik (yerçekimi, kanca gücü, yürüme hızı...): `shared/constants.js`
- Silahlar (hasar, hız, patlama, bekleme süresi): `shared/weapons.js` — listeye yeni bir nesne eklemek yeni silah demektir. Silah 5'ten fazla olursa sadece 1–9 tuşları ve tekerlek ile seçilir.
- Harita üretimi: `shared/terrain.js` içindeki `generate()`

## Sıradaki adımlar için fikirler

- Bayrak kapmaca (CTF) modu
- Daha fazla silah ve silah başına mermi / şarj
- Ses efektleri
- Elle çizilmiş haritalar (PNG'den harita yükleme)
- Oda listesi ve özel oda şifresi
