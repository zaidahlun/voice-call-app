# Voice Call App (WebRTC)

Aplikasi voice call peer-to-peer dengan WebRTC + signaling server WebSocket. Mengikuti flowchart yang diberikan (A → Z).

## Arsitektur

```
Browser A  ──ws──▶  Signaling Server  ◀──ws──  Browser B
   │                  (relay SDP/ICE)              │
   └──────── WebRTC P2P Audio (UDP) ───────────────┘
```

- **Signaling Server** (`server.js`) — Node.js + `ws`. Hanya merelay pesan: `register`, `call-offer`, `call-answer`, `call-reject`, `call-end`, `ice-candidate`. Tidak menyentuh stream audio.
- **Client** (`public/`) — UI + RTCPeerConnection. Audio P2P langsung antar browser via STUN (Google public).

## Cara menjalankan

```powershell
cd voice-call-app
npm install
npm start
```

Server berjalan di `http://localhost:3000`.

Buka URL tersebut di **2 browser tab** (atau 2 device di jaringan yang sama).

1. Tab 1 → masukkan username (atau kosongkan) → **Login**
2. Tab 2 → login juga
3. Salah satu tab klik nama user di list (atau ketik ID manual) → **Call**
4. Tab lainnya akan menerima incoming call → **Terima** atau **Tolak**
5. Kalau diterima → voice call aktif (browser akan minta izin mikrofon)

## Mapping flowchart → kode

Komentar di `public/app.js` memiliki tag `[A]`–`[Z]` yang merujuk node flowchart:

| Node | Aksi                              | Lokasi                                    |
|------|-----------------------------------|-------------------------------------------|
| A    | Start App                         | `DOMContentLoaded`                        |
| B    | Connect ke Signaling              | `connectSignaling()`                      |
| C    | Login / Get ID                    | `onLogin()` → handler `'registered'`      |
| D    | Pilih aksi                        | `screenIdle`                              |
| E    | Ambil ID Target                   | `onCallClick()`                           |
| F    | Create PeerConnection             | `createPeer()`                            |
| G    | Ambil audio dari mic              | `getLocalStream()`                        |
| H    | Create Offer                      | `pc.createOffer()`                        |
| I    | setLocalDescription (caller)      | `pc.setLocalDescription(offer)`           |
| J    | Kirim Offer                       | `sendSignal({type:'call-offer'})`         |
| K    | Incoming Call                     | `handleIncomingOffer()`                   |
| L    | Terima / Tolak                    | `onAccept()` / `onReject()`               |
| M    | End Call (reject path)            | `onReject()` → `endCall()`                |
| N    | setRemoteDescription (callee)     | dalam `onAccept()`                        |
| O    | Create Answer                     | `pc.createAnswer()`                       |
| P    | setLocalDescription (callee)      | `pc.setLocalDescription(answer)`          |
| Q    | Kirim Answer                      | `sendSignal({type:'call-answer'})`        |
| R    | Caller terima Answer              | `handleAnswer()`                          |
| S    | setRemoteDescription (caller)     | dalam `handleAnswer()`                    |
| T    | Exchange ICE Candidate            | `pc.onicecandidate` / `handleRemoteCandidate()` |
| U    | Koneksi berhasil?                 | `pc.oniceconnectionstatechange`           |
| V    | Retry / TURN                      | `handleIceFailure()`                      |
| W    | Voice Call Aktif                  | `screenInCall` + `startCallTimer()`       |
| X    | User End Call?                    | tombol `btnEnd`                           |
| Y    | Close Connection                  | `endCall()` (`pc.close()`, stop tracks)   |
| Z    | End                               | kembali ke `screenIdle`                   |

## Catatan produksi

- **STUN saja tidak cukup** untuk NAT yang ketat (symmetric NAT, beberapa jaringan kantor / 4G). Tambahkan **TURN server** di array `ICE_SERVERS` (`public/app.js`):
  ```js
  { urls: 'turn:your.turn.host:3478', username: '...', credential: '...' }
  ```
  Anda bisa pakai [coturn](https://github.com/coturn/coturn) self-hosted atau layanan seperti Twilio/Xirsys.
- **HTTPS wajib** kalau diakses dari domain non-localhost (browser akan menolak `getUserMedia` di HTTP).
- Signaling server saat ini in-memory — tidak persistent, tidak ada auth. Untuk produksi tambahkan auth (JWT/session) dan storage.

## Testing di 2 device beda

Jalankan server di laptop, akses dari HP (sama Wi-Fi):

```powershell
# cek IP laptop
ipconfig
# misal IPv4: 192.168.1.10
```

Buka `http://192.168.1.10:3000` di HP. Catatan: HP modern butuh HTTPS untuk akses mic — gunakan tunneling `ngrok http 3000` agar dapat URL HTTPS publik.

## Struktur file

```
voice-call-app/
├── server.js              # Signaling server (Node + ws)
├── package.json
├── README.md
└── public/
    ├── index.html         # UI + meta PWA + register service worker
    ├── style.css          # Styling
    ├── app.js             # WebRTC client logic + Wake Lock mobile
    ├── manifest.json      # PWA manifest
    ├── sw.js              # Service worker (offline shell cache)
    └── icons/
        └── icon.svg       # Ikon aplikasi (gradient biru-ungu)
```

---

## 🌐 Deploy ke publik (gratis, tanpa ngrok)

App sudah deploy-ready: pakai `process.env.PORT`, ada `render.yaml`, ada `.gitignore`. Tinggal push ke GitHub lalu hubungkan ke salah satu hosting di bawah.

### 🏆 Render.com (rekomendasi — paling simpel)

**Free tier**: HTTPS otomatis, WebSocket disupport, auto-deploy dari Git. Kekurangan: spin-down setelah 15 menit idle (request pertama lambat ~30 detik), cukup untuk testing.

**Langkah:**

1. **Push code ke GitHub** (sekali setup):
   ```powershell
   cd voice-call-app
   git init
   git add .
   git commit -m "Initial voice call app"
   git branch -M main
   # buat repo kosong di github.com dulu, lalu:
   git remote add origin https://github.com/USERNAME/voice-call-app.git
   git push -u origin main
   ```

2. **Daftar di [render.com](https://render.com)** (login pakai GitHub).

3. Klik **New** → **Blueprint** → pilih repo Anda. Render akan baca `render.yaml` dan setup otomatis.
   *Atau cara manual:* New → Web Service → connect repo → Build: `npm install`, Start: `node server.js`.

4. Tunggu build (~2 menit). Anda dapat URL `https://voice-call-app-xxxx.onrender.com` — **HTTPS dan siap install di HP**.

### Railway.app

Free trial $5 kredit/bulan (cukup untuk hobby). Tidak ada cold start.

```powershell
npm i -g @railway/cli
railway login
railway init
railway up
```

Atau via web: railway.app → New Project → Deploy from GitHub Repo.

### Fly.io

Free tier permanen 3 mesin kecil. Butuh CLI.

```powershell
# install flyctl dari https://fly.io/docs/hands-on/install-flyctl/
fly auth signup
fly launch    # auto-detect Node, generate fly.toml
fly deploy
```

Anda dapat URL `https://app-name.fly.dev`.

### Catatan untuk semua platform

- **HTTPS otomatis** — tidak perlu konfigurasi sertifikat
- **WebSocket bekerja** — code di `app.js` sudah pakai `wss://` saat HTTPS
- **Port** — semua platform inject `process.env.PORT`, sudah dihandle
- **Tidak butuh perubahan kode** — push, deploy, selesai

---

## 📱 Cara jadi aplikasi mobile

### Opsi 1: PWA (sudah aktif!)

Aplikasi ini **sudah PWA-ready**. Setelah deploy ke salah satu hosting di atas:

1. Buka URL `https://...` di Chrome (Android) atau Safari (iOS)
2. Tap menu → **Add to Home Screen** / **Install App**
3. Ikon muncul di home screen, jalan fullscreen tanpa browser bar

Fitur PWA yang sudah ada:
- ✅ `manifest.json` dengan ikon SVG gradient
- ✅ Service worker — cache shell untuk loading instan
- ✅ Standalone mode (tanpa browser UI)
- ✅ **Wake Lock API** — layar HP tidak mati saat call aktif
- ✅ Theme color yang sinkron dengan native UI

### Opsi 2: Capacitor (APK Android asli)

Bungkus app jadi APK:

```powershell
cd voice-call-app
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap init "Voice Call" com.example.voicecall --web-dir=public
npx cap add android
npx cap sync
npx cap open android
```

Buka project di Android Studio → **Run** → APK terpasang ke HP.

**Modifikasi yang dibutuhkan untuk Capacitor:**
- Edit `public/app.js`: ganti `${location.host}` jadi alamat signaling server publik (HP tidak punya `localhost` ke server Anda)
  ```js
  ws = new WebSocket('wss://your-signaling-server.com');
  ```
- Tambah permission mikrofon di `android/app/src/main/AndroidManifest.xml`:
  ```xml
  <uses-permission android:name="android.permission.RECORD_AUDIO" />
  <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
  <uses-permission android:name="android.permission.INTERNET" />
  ```

### Opsi 3: Native (React Native / Flutter)

Rewrite UI pakai `react-native-webrtc` atau `flutter_webrtc`. Performa terbaik tapi butuh waktu jauh lebih lama. Tidak direkomendasikan kecuali butuh fitur native dalam.

---

## ⚠️ Wajib untuk mobile production

| Hal | Kenapa | Solusi |
|-----|--------|--------|
| **HTTPS** | Browser blok `getUserMedia` di HTTP non-localhost | Deploy ke hosting HTTPS atau pakai ngrok |
| **TURN server** | STUN saja gagal di NAT seluler ketat | Self-host coturn atau pakai Twilio/Xirsys |
| **Audio echo cancellation** | Speaker phone HP feedback ke mic | Sudah aktif di `getUserMedia` constraint |
| **Background call** | Browser pause WebRTC saat tab background | Untuk background audio penuh, butuh native (Capacitor + foreground service) |
