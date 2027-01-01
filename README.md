# Neon Apex

Game balap arcade 3D berbasis web yang berjalan di browser: **Vite + TypeScript + Three.js + Rapier**.
Kamu balapan melawan 3 mobil AI (atau pemain kedua di mode 1 VS 1) di 16 sirkuit GLB dengan
variasi waktu (siang / senja / malam), fisika kendaraan penuh, nitro, drift, kamera kabin, dan HUD
lengkap.

Semua kode, desain sirkuit, nama, dan UI dibuat sendiri. Model mobil dan peta memakai aset GLB
pihak ketiga — lihat bagian [Lisensi & disclaimer aset](#lisensi--disclaimer-aset).

## Fitur

- **Fisika kendaraan** — `DynamicRayCastVehicleController` (Rapier): setir peka kecepatan, drift
  handbrake, downforce, drag, anti-terbalik, nitro, suspensi dan lompatan landai.
- **8 mobil GLB** — Silver Lightning Concept, C 63 AMG DTM, AMG GT3, AMG GT Black Series, W17, SLK 55
  AMG, Old Rusty, Stylized Street. Roda berputar dan berbelok sesuai kecepatan serta radius ban asli.
- **16 sirkuit** — Alpine Village, Arctic Outpost, Coastal Highway, Desert Canyon, Dragon Citadel,
  Dragon's Hoard, Harbor Terminal, Isekai Battlefield, Kyoto Old Town, Gunung Pass, Pantai Lengkap,
  Quarry Labyrinth, Rainforest Circuit, Skyreach Sanctum, Sunken Dam, Times Square. Masing-masing
  punya checkpoint, rintangan/hazard, jumlah lap, dan preset pencahayaan sendiri.
- **Mode** — Balapan melawan AI (3 tingkat kesulitan, rubber band opsional), Time Trial, dan
  1 VS 1 Versus (split screen, kontrol P1 & P2 bisa diatur ulang).
- **Kamera** — 4 mode: Chase (dinamis mengikuti kecepatan/nitro), Chase Dekat, Kap Mesin, dan
  Kokpit Pengendara; tahan `B` untuk lihat ke belakang. Panel HUD kanan atas menampilkan rival
  terdekat di belakang.
- **Tampilan** — bloom, environment map per tema, kabut, lampu jalan, partikel asap ban, bekas ban,
  api nitro, efek kecepatan, dan kamera bergetar sesuai permukaan.
- **Audio** — musik dan SFX mesin, dapat dimatikan dari pause menu atau tombol `M`.

## Menjalankan

Butuh Node.js 20 atau lebih baru dan npm.

```bash
npm install
npm run dev      # buka http://127.0.0.1:5173
npm run build    # typecheck (tsc --noEmit) + bundle produksi ke dist/
npm run preview  # menyajikan hasil build
```

Aset GLB disajikan dari folder `assets/` melalui `publicDir: 'assets'` di `vite.config.ts`, jadi
folder itu harus ada saat build/deploy. Untuk host statis, unggah isi `dist/` bersama folder `assets/`.

## Kontrol

Kontrol dapat diubah di menu **✎ Customize Kontrol** (tersimpan otomatis di browser).
Di mode 1 VS 1 kamu harus mengatur kontrol P1 dan P2 terlebih dahulu sebelum memilih mobil.

| Tombol | Fungsi |
|---|---|
| `↑` / `↓` / `←` / `→` | Gas / rem dan mundur / setir kiri / setir kanan (skema default) |
| `W` `A` `S` `D` | Gas / kiri / rem / kanan (skema P1 di mode 1 VS 1) |
| `Space` | Handbrake / drift (P2: `/`) |
| `Shift` | Nitro — terisi dari drift (P2: `Shift Kanan`) |
| `R` | Reset ke checkpoint terakhir (P2: `Ctrl Kanan`) |
| `C` | Ganti kamera: Chase → Chase Dekat → Kap Mesin → Kokpit Pengendara (P2: `V`) |
| `B` (tahan) | Lihat ke belakang dari kamera aktif |
| `N` | Ganti peta saat balapan |
| `M` | Suara on / off |
| `P` | Mode Promo |
| `Esc` | Pause — lanjutkan, ulangi, menu utama, ganti mode/kesulitan/mobil, rubber band |
| `F3` | Panel diagnostik (GPU, draw call, permukaan tiap roda, FPS) |

Di menu: `←` `→` memilih, `Enter` konfirmasi, `1`–`8` memilih mobil, `Esc` kembali.

## Alur permainan

Menu utama → pilih mode → pilih mobil → pilih peta → pilih kesulitan → countdown 3-2-1-GO →
balapan sesuai jumlah lap → layar hasil (urutan, waktu total, lap terbaik, tombol Ulang).
Peringatan **SALAH ARAH** muncul bila mobil melaju berlawanan arah, dan mobil otomatis dikembalikan
ke checkpoint terakhir ("Kembali ke lintasan") bila keluar sirkuit terlalu lama.

### Permukaan & fisika

Nilai permukaan ada di `src/world/surfaces.ts` (satu-satunya sumber): aspal (grip 1.00),
beton (0.95), aspal basah (0.65), kerikil (0.55), rumput (0.45). Grip dipakai per roda dengan
perataan eksponensial, dan tiap permukaan punya hambatan gelinding serta guncangan kamera sendiri.

### AI lawan

`src/ai/AiDriver.ts` memakai `Vehicle` yang sama dengan pemain tanpa teleport: racing line dari
kelengkungan lintasan, kecepatan target berdasarkan grip permukaan dan deselerasi rem terukur,
menyalip/menghindari, serta tiga gaya (agresif, stabil, hati-hati).

## Struktur proyek

```
index.html            halaman game
maps-demo.html        demo lingkungan peta (3D showcase)
assets/cars/          8 model mobil GLB
assets/cars/maps/     16 peta GLB + json_py/config pendukung
src/core/             Game loop, input, kontrol, state balapan
src/vehicle/          Fisika kendaraan (Vehicle.ts, config.ts)
src/world/            Lintasan, permukaan, peta GLB, tema, hazard
src/graphics/         Model mobil, kamera, efek, bloom, kabin
src/ai/               Pengemudi AI, pengereman, klasemen
src/ui/               Menu, HUD, garage, preview
src/audio/            Musik & SFX
scripts/              Test headless (tsx) dan smoke test browser (playwright-core)
```

## Tes

```bash
npm test                # rangkaian test headless: fisika, lintasan, permukaan, nitro,
                        # landai, gain, hazard, checkpoint, jump, regresi
npm run simtest         # fisika mobil di aspal
npm run tracktest       # logika lap + autopilot
npm run aitest          # simulasi 20 balapan AI
npm run build           # typecheck + build produksi
```

Smoke test browser (butuh Chrome lokal dan dev server berjalan):

```bash
node scripts/smoke-race.mjs
node scripts/smoke-ai.mjs
node scripts/smoke-surface.mjs
```

## Lisensi & disclaimer aset

- **Kode game** di repositori ini adalah karya sendiri.
- **Model mobil GLB** (`assets/cars/cars/`) dan **peta GLB** (`assets/cars/maps/`) adalah aset
  pihak ketiga yang diunduh dari sumber publik dan **digunakan hanya untuk keperluan
  non-komersial** (proyek hobi/demo/riset). Masing-masing aset tetap milik pembuatnya dan tunduk
  pada lisensi aslinya.
- Nama merek, logo, dan desain mobil yang muncul (Mercedes-Benz, AMG, Skyline/Silver Lightning,
  dan lainnya) adalah merek dagang pemilik masing-masing dan **tidak berafiliasi, disponsori, atau
  didukung** oleh pembuat game ini. Penggunaan di sini murni referensi visual untuk demo
  non-komersial.
- Jika kamu ingin memakai proyek ini secara komersial, **ganti** model mobil dan peta dengan aset
  yang lisensinya mengizinkan penggunaan komersial, atau dapatkan izin dari pemilik aset.
- Jika kamu adalah pemilik aset dan ingin asetmu dihapus, buka issue di repositori ini dan aset
  akan diturunkan.

Game ini tidak berafiliasi dengan game balap mana pun yang sudah ada.
