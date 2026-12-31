# Neon Apex

Game balap arcade 3D orisinal berbasis web (Vite + TypeScript + Three.js + Rapier).
Semua nama, mobil, logo, dan track dibuat sendiri.

**Status saat ini: Tahap 4 — 3 mobil AI lawan (agresif, stabil, hati-hati), posisi HUD, minimap semua mobil, layar hasil, tingkat kesulitan, rubber band, dan Time Trial — di atas Tahap 3.5 A-C (4 tipe mobil, kota malam, partikel, bloom).**

Tahap 1 (fisika mobil, kamera) dan Tahap 2 (track, checkpoint, lap, HUD) tetap utuh; fisika dan aturan lap tidak diubah.

## Menjalankan

```bash
npm install
npm run dev      # buka http://127.0.0.1:5173
npm run build    # typecheck + bundle produksi ke dist/
```

## Kontrol

| Tombol | Fungsi |
|---|---|
| W / ↑ | Gas |
| S / ↓ | Rem, lalu mundur jika mobil hampir berhenti |
| A D / ← → | Belok |
| Space | Handbrake (memicu drift) |
| Shift | Nitro (terisi dari drift) |
| 1 - 4 | Ganti tipe mobil: JDM Drift Coupe → Modern Hypercar → Classic Muscle → Rally Hatch |
| C | Ganti kamera: Chase → Kap Mesin → Dalam Kabin |
| B (tahan) | Lihat ke belakang dari kamera aktif (chase / kap mesin / kabin); lepas untuk kembali. Panel HUD kanan atas menampilkan rival terdekat di belakang: nama, posisi, jarak, dan kecepatan mendekat |
| R | Reset ke checkpoint terakhir (atau Ulang setelah finish) |
| Esc | Pause — menu jeda: Lanjutkan, Ulangi Balapan, Menu Utama, ganti Mode/Kesulitan/Mobil, Rubber band (waktu ikut berhenti) |
| F3 | Tampilkan / sembunyikan panel diagnostik (GPU, draw call, permukaan tiap roda) |

## Alur balapan

Countdown 3-2-1-GO (mobil terkunci) → 3 lap → layar FINISH (waktu total, lap terbaik, semua lap,
tombol **Ulang**). Esc menghentikan simulasi dan jam. Peringatan **SALAH ARAH** muncul jika mobil
melaju berlawanan arah lebih dari 2 detik.

## Isi Tahap 3 — permukaan

### Data (`src/world/surfaces.ts`, satu-satunya sumber nilai)

| Permukaan | Grip | Rolling | Guncangan | Label |
|---|---|---|---|---|
| Aspal | 1.00 | 1.0 | 0 | Aspal |
| Beton | 0.95 | 1.0 | 0.12 (halus) | Beton |
| Aspal basah | 0.65 | 1.1 | 0 | Basah |
| Kerikil | 0.55 | 2.0 | 0.45 (sedang) | Kerikil |
| Rumput | 0.45 | 2.5 | 0.6 (kuat) | Rumput |

`SurfaceRegistry` memetakan handle collider Rapier → jenis permukaan; collider yang tidak
terdaftar dianggap aspal.

### Deteksi & fisika per roda (`src/vehicle/Vehicle.ts`)

- Tiap fixed step, untuk setiap roda: `controller.wheelGroundObject(i)` → collider hasil raycast
  roda → `registry.get(handle)` → permukaan. Roda di udara (`wheelIsInContact = false`) → `null`.
- Grip permukaan dihaluskan eksponensial dengan τ = 0,1 s (`config.surface.gripResponseTime`),
  lalu dikalikan ke friction slip tiap roda: depan `grip.front × surfaceGrip[i]`, belakang
  `rearGrip (drift) × surfaceGrip[i]`. Kiri dan kanan bisa berbeda tanpa menyentak.
- Hambatan gelinding: drag tambahan `rollingDecel × (rolling − 1) × (1 + v / 30)` pada massa mobil.
  Aspal = 0 tambahan, sehingga fisika di aspal identik dengan Tahap 2.
- Kamera bergetar sesuai kolom guncangan × kecepatan (`src/graphics/cameraRig.ts`).
- Event `addSurfaceListener(fn)` mengirim `{ wheel, previous, current, position, speedKmh }` setiap
  roda berganti permukaan — disiapkan untuk partikel (Tahap 6) dan audio (Tahap 7).
- Telemetry berisi `surfaces[4]`, `surfaceGrips[4]`, `shake`, `rollingLoad`.

### Penempatan di sirkuit (`src/world/track.ts`)

- **Aspal basah**: s = 340–442 m, di lurusan start tepat sebelum tikungan pertama. Material lebih
  mengkilap + pilar biru di kedua ujung + papan "BASAH" di kedua sisi.
- **Beton**: seluruh lantai terowongan (s = 1262–1470 m), tekstur abu-abu dengan garis sambungan.
- **Kerikil**: jalan pintas di dalam hairpin, s ≈ 1483 → 1740 m (±174 m vs ±262 m lewat hairpin).
  Celah pembatas utama sekarang dihitung geometris (segmen yang beririsan dengan pita kerikil) dan
  sisi jalan pintas punya dinding sendiri, jadi bukaannya selalu pas dengan mulut jalan pintas.
  Checkpoint ke-8 dipindah ke s = 1780 m (setelah titik gabung) sehingga jalan pintas tetap
  melewati semua checkpoint.
- **Rumput**: tepi jalan di s = 560–730 dan 1950–2100; pembatas melebar keluar 4,5 m dengan
  ramp halus 24 m di kedua ujung (bay), jadi tidak ada celah sudut di transisi.
  Tanah di bawah & sekitar seluruh sirkuit adalah rumput (collider `grass`).

## Cara mengetes

### 1. Uji headless (tanpa browser)

```bash
npm test            # simtest + tracktest + surfacetest
npm run simtest     # fisika mobil di aspal (Tahap 1, angka harus sama dengan Tahap 2)
npm run tracktest   # logika lap + autopilot 3 lap + reset semua checkpoint
npm run surfacetest # jarak rem dari 100 km/jam & grip di tiap permukaan
npm run aitest      # 20 balapan AI + cek posisi + probe tabrakan (~45 dtk)
```

Hasil acuan `npm run surfacetest`:

```
surface   | 0-100 km/h | brake 100->0 dist              | brake time | speed after 12s throttle
Aspal     | 3.70s      | 7.7 m  (from 100 km/h)         | 0.67s      | 215 km/h
Beton     | 3.70s      | 8.1 m  (from 100 km/h)         | 0.67s      | 215 km/h
Basah     | 3.73s      | 11.8 m (from 100 km/h)         | 0.95s      | 213 km/h
Kerikil   | 4.20s      | 13.5 m (from 100 km/h)         | 1.03s      | 189 km/h
Rumput    | 4.50s      | 16.0 m (from 100 km/h)         | 1.25s      | 176 km/h

coasting from 100 km/h for 3 s (no throttle/brake):
  Aspal 100 -> 93 | Beton 100 -> 93 | Basah 100 -> 91 | Kerikil 100 -> 81 | Rumput 100 -> 76 km/h

split (grass left, asphalt right): surfaces=[asphalt, grass, asphalt, grass],
  grips=[1.00, 0.45, 1.00, 0.45], yawRate<=0 deg/s, minUp=1.000  (tidak berputar sendiri)
```

Jarak rem basah **11,8 m vs 7,7 m di aspal (+53%)**. Di rumput mobil melambat nyata
(coasting 100 → 76 km/jam dalam 3 dtk; top speed 12 dtk turun dari 215 ke 176 km/jam).

`npm run simtest` tetap sama dengan Tahap 2 (0–100 3,68 dtk, top 244 km/jam, drift tidak berubah) —
fisika aspal tidak tersentuh. `npm run tracktest` autopilot: lap 1:15.55 / 1:09.40 / 1:09.08
(sebelumnya 1:14.17 / 1:08.60 / 1:08.93; selisih karena autopilot tidak mengerem lebih awal di
zona basah dan melewati beton bercakupan 0,95), tanpa sentuhan pembatas.

### 2. Uji di browser (`npm run dev`)

1. **Panel F3** — baris `SURF` menampilkan permukaan + grip tiap roda, mis. `FL Basah 0.65 FR Basah 0.65`.
2. **Basah** — masuk zona basah (pilar biru + papan BASAH) lalu rem dari 100 km/jam; jarak berhenti
   jelas lebih panjang dan setir terasa lebih licin.
3. **Beton** — di terowongan panel berubah jadi `Beton 0.95` dan kamera bergetar halus.
4. **Rumput** — di tepi rumput (s 560–730 / 1950–2100) lewati bibir jalan; `Rumput 0.45`, kamera
   bergetar, laju melambat.
5. **Kerikil** — setelah checkpoint 7, potong lewat jalan kerikil di dalam hairpin; panel `Kerikil
   0.55`, lalu gabung kembali ke jalan dan lewati checkpoint 8 di s = 1780 → lap tetap sah.
6. **Kiri/kanan beda** — jalan dengan setengah roda di rumput dan setengah di aspal; mobil
   tertarik ringan ke sisi bercakupan tinggi, tidak berputar.

### 3. Uji otomatis browser (opsional, butuh Chrome lokal)

- `npx tsx scripts/barriertest.ts` — sweep 848 tabrakan (42 lokasi x 8 arah x 42 m/s) memastikan
  mobil tidak bisa menembus/keluar pembatas di titik mana pun (hasil: 0 lolos).
- `node scripts/cars4.mjs` — foto ke-4 tipe mobil (3/4 belakang + samping) ke `.scratch/`.

- `node scripts/smoke-race.mjs` — alur balapan Tahap 2 (countdown, pause, reset, checkpoint, hasil).
- `node scripts/smoke-surface.mjs` — teleport ke basah / terowongan / rumput / kerikil dan cek
  telemetry + panel F3, screenshot ke `.scratch/`.
- `node scripts/fps-res.mjs`, `node scripts/fps-measure.mjs` — FPS & diagnostik.

## Tahap 3.5 — model mobil, lingkungan, partikel

Fisika (`src/vehicle/*`), checkpoint, dan aturan lap tidak berubah; semua perubahan ada di lapisan
tampilan (`src/graphics/*`, `src/world/environment.ts`, `src/ui/hud.ts`).

### A. 4 tipe mobil (`src/graphics/glbCars.ts` + `carModels.ts`)

Mobil memakai model 3D yang diunduh di folder `assets/` (disajikan dari root situs lewat
`publicDir: 'assets'` di `vite.config.ts`):

| Tombol | Tipe | File GLB |
|---|---|---|
| 1 | AMG C 63 DTM | `2017_mercedes-benz_c_63_amg_dtm.glb` |
| 2 | AMG GT Black Series | `2021_mercedes-benz_amg_gt_black_series.glb` |
| 3 | AMG GT3 | `2020_mercedes-benz_amg_gt3.glb` |
| 4 | Silver Lightning | `2011_mercedes-benz_silver_lightning_concept.glb` |

- `glbCars.ts` memuat GLB lewat `GLTFLoader`, mencari node roda (nama mengandung wheel/tyre/rim),
  mengelompokkannya ke 4 sudut, lalu menormalkan model ke rig fisika: wheelbase 2,64 m (z ±1,32),
  track 1,68 m (x ±0,84), ban menyentuh tanah di y = 0, +Z depan. Tiap roda dipindah ke pivot
  sendiri (`pivot.attach`) supaya ikut berputar & berbelok dari controller fisika.
- Interior (nama `interior`/`_int_`) disembunyikan karena kamera kokpit memakai overlay sendiri;
  material `transmission` diganti transparansi biasa (menghindari pass render tambahan); mesh bodi
  digabung per material jadi satu mesh (draw call turun dari 579 ke ~244, 2,85 jt → 1,54 jt triangle).
- GLB dimuat async: selama menunggu (atau kalau gagal) yang tampil adalah model prosedural di
  `carModels.ts` (fallback), jadi game tetap jalan walau file belum selesai diunduh.
- Untuk siluet/roda darurat model prosedural tetap punya rumah roda sungguhan (hull dipotong
  lingkaran di 4 titik roda + liner gelap) dan kompresi suspensi visual dibatasi 5 cm.
- Aset lain di `assets/` (`2026_mercedes_w17.glb`, `mercedes-benz_slk_55_amg_2012.glb`,
  `old_rusty_car.glb`, `stylized_car.glb`) belum dipakai: W17 tanpa nama roda, SLK rig-nya rumit,
  `old_rusty_car` tanpa roda, `stylized_car` rodanya cuma 2 bidang.
- Lampu: `SpotLight` depan + underglow neon tetap dari rig prosedural; lampu rem memakai material
  prosedural (nyala saat mengerem / deselerasi > 4,5 m/s², padam di bawah 2,5 m/s²).

### B. Lingkungan kota malam (`src/world/environment.ts`)

- **Aspal basah PBR**: tekstur 512x1024 (butiran, bekas ban, garis tepi solid, garis putus tengah)
  + peta kekasaran dengan genangan; zona basah memakai metalness/refleksi lebih tinggi.
- **Kerb merah-putih** di kedua tepi jalan (satu kotak per 1,3 m).
- **Guardrail** logam dua batang di garis pembatas + ratusan tiang (instanced) + **rambu chevron**
  di sisi luar tikungan.
- **Lampu jalan** 7,6 m dengan kepala lampu menyala di kedua sisi, tiap 44 m; 4 `PointLight`
  hangat selalu dipindah ke lampu terdekat mobil.
- **Gedung berjendela menyala**: tekstur jendela prosedural (jendela hangat & kebiruan acak),
  3 varian digabung jadi 3 draw call untuk gedung tepi jalan (`MeshLambertMaterial` + emissive)
  dan 3 draw call untuk skyline jauh (unlit). Sebagian gedung punya **billboard neon**.
- **Overpass** (2 jembatan) di atas lurusan start, lengkap dengan pagar, pilar, dan papan hijau.
- **Environment map malam** prosedural (gradasi langit + glow horizon + titik lampu) menggantikan
  `RoomEnvironment` yang putih, jadi refleksi di aspal basah terlihat sebagai lampu kota.
- **Bloom** `UnrealBloomPass` (strength 0,34 · radius 0,42 · threshold 0,95) dirender pada 60%
  resolusi lewat `EffectComposer` + `OutputPass`; emissive neon, lampu, dan lampu rem ikut berpendar.

### C. Partikel (`src/graphics/effects.ts`)

- **Asap ban** dari titik kontak kedua roda belakang saat drift / selip tinggi / rem keras;
  warnanya ikut permukaan (asap abu kebiruan di aspal, debu coklat di kerikil, hijau di rumput).
- **Bekas ban** (instanced, 360 segmen) di aspal saat roda belakang selip.
- **Api nitro** dari posisi knalpot tiap mobil (`visual.exhausts`) saat Shift ditekan — biru-putih
  ke oranye, additive blending.
- Keduanya memakai shader `Points` kustom (satu draw call per sistem) dengan tekstur radial lembut.

### Perbaikan bug

- **Mobil loncat di garis start / tengah balapan** — penyebab sebenarnya: sensor checkpoint berupa
  collider Rapier, dan raycast roda `DynamicRayCastVehicleController` menganggap sensor itu sebagai
  tanah, sehingga suspensi mendorong mobil ke atas (terukur sampai y = 2,7 m pada 43 km/jam).
  Checkpoint sekarang murni geometris (`createCheckpoints(track).crossing(prev, next)` — bidang
  gerbang + batas lebar), tanpa collider apa pun.
- **Mobil bisa keluar dari lajur balap** — tiga sumber: (1) celah pembatas hairpin salah sisi
  (di luar, bukan di dalam) selebar 34 m; (2) transisi bahu rumput membuat lompatan garis pembatas
  setinggi 4,5 m yang meninggalkan celah sudut; (3) jalan kerikil tanpa dinding. Sekarang celah
  utama dihitung dari geometri jalan pintas, dinding kerikil menutup sampai bertemu pembatas utama,
  dan bay rumput memakai ramp halus. Ditambah jaring pengaman: bila mobil tetap terlempar keluar
  > 1 detik, mobil otomatis dikembalikan ke checkpoint terakhir dengan pemberitahuan
  "Kembali ke lintasan". Sweep `scripts/barriertest.ts`: 848 tabrakan, 0 lolos.

Screenshot: `node scripts/shot-car.mjs` (5 sudut), `node scripts/cars4.mjs` (4 tipe mobil) dan
`node scripts/smoke-car.mjs` / `smoke-drift.mjs` (berkendara).

## Isi Tahap 1 & 2 (ringkas)

- `src/vehicle/config.ts` — semua parameter fisika; `src/vehicle/Vehicle.ts` — wrapper
  `DynamicRayCastVehicleController` (steering peka kecepatan, drift handbrake + yaw assist,
  downforce/drag, anti-terbalik, nitro, telemetri).
- `src/world/track.ts` — sirkuit 2.528 m dari `CatmullRomCurve3`: lurusan start ±450 m, lompatan
  crest 1,7 m, S-chicane, terowongan 208 m, hairpin R≈36 m, tikungan kiri kompleks, 4 slot grid,
  pembatas box collider, garis finish. `TrackData.samples` (s, pos, tangent, right, curvature) +
  `sampleAtDistance`/`progressAt`/`nearestSampleIndex` siap untuk AI Tahap 4.
- `src/world/checkpoints.ts` — 12 sensor collider; `src/core/raceState.ts` — fase, timer, urutan
  checkpoint (tidak bisa curang), salah arah; `src/ui/hud.ts` — lap/waktu/lap terbaik, speedometer,
  minimap, countdown, banner SALAH ARAH, layar hasil.
- `src/graphics/carMesh.ts`, `src/graphics/cameraRig.ts` — mobil prosedural PBR, 3 mode kamera, FOV nitro.

## Catatan teknis & batasan

- `DynamicRayCastVehicleController` (Rapier 0.21): `controller.setIndexForwardAxis = 2` (setter),
  axle semua roda `(-1, 0, 0)`; `resetForces`/`resetTorques` tiap langkah sebelum downforce/drag.
- Pixel ratio dibatasi 1,5. Setelah lingkungan + bloom: 126 draw call / 56 rb triangle pada
  1920×1080; terukur 46–56 FPS di Chrome headless (AMD Radeon Graphics, D3D11) ketika mesin juga
  menjalankan jendela Chrome lain — belum diukur ulang di mesin yang sepi.
- Belum ada: menu/garage/save (Tahap 5), SSR/SSAO/motion blur/probe (sisa
  Tahap 6), audio (Tahap 7).


## Tahap 4 — AI lawan

### Mobil lawan (`src/ai/AiDriver.ts`, `src/ai/braking.ts`, `src/ai/standings.ts`)

- 3 AI (Vortex agresif merah, Nova stabil hijau, Sentinel hati-hati oranye) memakai `Vehicle` dan fisika
  yang sama dengan pemain; AI hanya menghasilkan input gas/rem/setir/nitro tiap fixed step, tanpa
  teleport/rel. Model mengikuti mobil pemain (`1`–`4`) dengan warna berbeda.
- Start dari 4 slot grid: AI di slot 0–2, pemain di slot 3 (paling belakang).
- **Racing line** dari `TrackData.samples`: kelengkungan dihaluskan (±8 sampel), offset ke dalam
  tikungan, dibatasi 2,2 m dari tepi.
- **Kecepatan target** dari kelengkungan (`v = sqrt(aLat / k)`), grip permukaan tiap sampel
  (`SURFACES[range.surface].grip`), dan **deselerasi rem terukur** — `measureBrakeDecel()` mengukur
  rem penuh dengan simulasi fisika di lintasan datar saat start (50,94 m/s² di aspal), lalu profil
  kecepatan dirambatkan mundur agar AI mengerem sebelum tikungan.
- **Menyalip/menghindari**: mobil di depan dalam 20 m satu jalur → pindah sisi (±2,8 m dari mobil
  itu) dan menyesuaikan kecepatan bila terlalu dekat; di tikungan rapat AI antre di belakang.
- **Tiga gaya** (pace / grip tikungan / fraksi rem / peluang salah kecil): agresif 1,05 / 1,06 / 34%,
  stabil 1,00 / 1,00 / 30%, hati-hati 0,94 / 0,93 / 24%. Kesalahan kecil ±0,5–1,1 dtk: setir goyah,
  angkat gas, atau tap rem. Jalan pintas kerikil hanya AI agresif (peluang 50% per lap, hanya bila
  tidak ada mobil dalam 18 m) mengikuti `track.shortcut.curve` dengan grip kerikil 0,55.
- **Keadilan**: tiap AI punya `RaceState` sendiri; checkpoint hanya sah lewat `checkpoints.crossing` +
  `passCheckpoint` dengan aturan sama. Reset ke `lastCheckpoint` tercatat bila macet > 3 dtk,
  terbalik > 1,2 dtk, atau kelewatan gerbang checkpoint.
- **Rubber band**: `rubberBandFactor(gap, panjangTrack, 0.05)` = maksimal ±5% kecepatan/tenaga AI;
  checkbox di panel kanan atas untuk mematikan.

### Balapan (`src/core/Game.ts`, `src/ui/hud.ts`)

- HUD **POSISI x/4** dari checkpoint yang sudah dilalui × jarak segmen + jarak sejak checkpoint
  terakhir (mobil satu lap di depan selalu unggul; yang finish diurutkan menurut waktu total).
- Minimap menggambar semua mobil (titik warna AI + panah pemain).
- Layar hasil berisi tabel urutan, waktu total, lap terbaik; baris pemain disorot; baris AI yang belum
  finish "berjalan…" dan diperbarui.
- Panel kanan atas: **Mode** (Balapan / Time Trial), **Kesulitan** (Mudah/Normal/Sulit), **Rubber
  band**. Ganti mode/kesulitan = mulai ulang. Time Trial menghapus AI dan menyembunyikan POSISI.

### Hasil verifikasi (di atas main a1807cb)

- `npm run aitest` (20 balapan 4 mobil di Normal): semua AI finish 20/20; total reset AI 42 (macet;
  agresif 12, stabil 16, hati-hati 14; pemain rapi 19); pemain rapi menang 10/20; cek posisi lintas
  lap lolos; probe tabrakan aman (|vy| < 0,7 m/s).
- `npm test` (simtest + tracktest + surfacetest) dan `npm run build` hijau.
- `node scripts/smoke-ai.mjs` (Chrome headless 1280×720, AMD Radeon Graphics D3D11): FPS 58–60 dengan
  4 mobil; POSISI, minimap, toggle rubber band, ganti kesulitan, Time Trial, tabel hasil, tombol Ulang;
  tanpa error console.

### Cara mengetes manual

1. `npm run dev` → `http://127.0.0.1:5173`, pilih **Balapan / Normal / Rubber band aktif**.
2. Setelah GO, pemain di **POSISI 4/4**; AI merah/hijau/oranye di depan; minimap menampilkan 4 mobil.
3. Panel kanan atas: ganti **Mudah/Normal/Sulit** (balapan mulai ulang), matikan **Rubber band**, atau
   pilih **Time Trial** (AI hilang, POSISI disembunyikan).
4. `1`–`4` mengganti model semua mobil; selesaikan 3 lap untuk tabel hasil.
5. `npm run aitest` untuk simulasi headless; `APP_URL=http://127.0.0.1:5173/ node scripts/smoke-ai.mjs`
   untuk smoke browser.

## Tahap 5 — Model GLB asli + 4 tema peta (realisme)

### Mobil GLB (`src/graphics/glbCars.ts`, `src/graphics/carsConfig.js`, `src/ui/garage.ts`)

- 8 file `.glb` di `assets/cars/cars/` dimuat dengan `GLTFLoader` (tanpa Draco) dan dipakai sebagai mobil pemain:
  Silver Lightning Concept, C 63 AMG DTM, AMG GT3, AMG GT Black Series, Mercedes W17, SLK 55 AMG,
  Old Rusty, Stylized Street. Semua sudah diorientasikan ke +Z, diskalakan **uniform** ke target
  panjang + tinggi (`targetLength`/`targetHeight` di `carsConfig.js`; denah asli yang terlalu gepeng
  ditentukan skalanya oleh `targetHeight`), lalu ditempel ke permukaan jalan (offset `BODY_ORIGIN_HEIGHT`).
  Model skinned (SLK 55) di-clone dengan `SkeletonUtils.clone` agar bodi tetap terlihat.
- Pilih lewat tombol **Pilih Mobil** di menu utama (sebelum balapan) — klik kartu / tombol `1`–`8` / `←` `→` + `Enter`;
  model di-cache per id dan indikator "Memuat model…" muncul saat pertama kali dimuat. Saat balapan berlangsung mobil tidak bisa diganti.
- Material asli dipertahankan (tekstur + PBR), `envMapIntensity` 1.5 supaya mengkilap di lingkungan
  malam. Plane ground/shadow bawaan model di beberapa GLB disembunyikan otomatis.
- Headlight, underglow, exhaust, lampu rem tetap tersambung; fisika mobil tidak berubah
  (tetap tangga roda prosedural). Mobil AI tetap memakai `buildCarModel()` prosedural sebagai
  fallback — `createCarMesh` tidak dihapus.
- `scripts/shot-glb-maps.mjs` — screenshot 8 mobil + 4 peta (butuh dev server; argumen URL).

### 4 tema peta (`src/world/mapThemes.ts` + `src/world/environment.ts`)

- Panel **PETA** di kanan atas (atau tombol `P`) mengganti suasana peta tanpa me-restart balapan
  dan tanpa menyentuh collider/fisika: **Downtown**, **Coastal**, **Mountain**, **Desert** —
  palet langit, fog (warna + densitas), warna lampu/hemi/bulan, jumlah & tinggi gedung
  (near/far), jenis pohon (leafy / palm / pine / scrub) dan warna billboard mengikuti
  `MAPS` di `maps.js`.
- Skybox equirectangular + PMREM environment dibangun ulang per tema sehingga refleksi aspal dan
  bodi mobil ikut berubah; pohon ditanam instanced (trunk + foliage, 2 draw call per tema).
- `createNightEnvironmentTexture(theme)` dan `createCityEnvironment(track, renderer, theme)`
  tetap kompatibel tanpa argumen (default Downtown).
