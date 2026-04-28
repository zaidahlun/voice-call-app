/**
 * WebRTC Voice Call — Client
 * Mengikuti flowchart: A → B → C → D → ... → Z
 *
 * Mapping flowchart ke fungsi:
 *   A: Start App                  → DOMContentLoaded
 *   B: Connect to Signaling       → connectSignaling()
 *   C: User Login / Get ID        → onLogin() / on 'registered'
 *   D: Pilih aksi                 → showScreen('idle')
 *   E: Ambil ID Target            → onCallClick()
 *   F: Create PeerConnection      → createPeer()
 *   G: Ambil Audio dari Mic       → getLocalStream()
 *   H: Create Offer               → pc.createOffer()
 *   I: Set Local Description      → pc.setLocalDescription(offer)
 *   J: Kirim Offer                → ws.send({type:'call-offer'})
 *   K: User B menerima            → onSignalMessage 'call-offer'
 *   L: Terima atau Tolak          → btnAccept / btnReject
 *   M: End Call (reject path)     → endCall('rejected')
 *   N: Set Remote Description (B) → pc.setRemoteDescription(offer)
 *   O: Create Answer              → pc.createAnswer()
 *   P: Set Local Description (B)  → pc.setLocalDescription(answer)
 *   Q: Kirim Answer               → ws.send({type:'call-answer'})
 *   R: User A terima Answer       → onSignalMessage 'call-answer'
 *   S: Set Remote Description (A) → pc.setRemoteDescription(answer)
 *   T: Exchange ICE Candidate     → pc.onicecandidate / onSignalMessage 'ice-candidate'
 *   U: Koneksi berhasil?          → pc.oniceconnectionstatechange
 *   V: Retry / TURN               → handleIceFailure()
 *   W: Voice Call Aktif           → showScreen('inCall')
 *   X: User End Call?             → btnEnd
 *   Y: Close Connection           → endCall()
 *   Z: End                        → kembali ke idle
 */

(() => {
  /* ============== Config ============== */
  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    // Untuk produksi tambahkan TURN:
    // { urls: 'turn:your.turn.server:3478', username: 'u', credential: 'p' },
  ];

  /* ============== State ============== */
  let ws = null;
  let myId = null;
  let pc = null;            // RTCPeerConnection
  let localStream = null;
  let remoteStream = null;
  let peerId = null;        // user yang sedang dipanggil / memanggil
  let pendingOffer = null;  // SDP offer ketika incoming
  let isMuted = false;
  let callStartTime = null;
  let timerInterval = null;
  let iceCandidateQueue = []; // candidate yang datang sebelum remoteDescription siap
  let wakeLock = null;        // Screen Wake Lock (mobile)

  /* ============== DOM ============== */
  const $ = (id) => document.getElementById(id);
  const screens = {
    login: $('screenLogin'),
    idle: $('screenIdle'),
    calling: $('screenCalling'),
    incoming: $('screenIncoming'),
    inCall: $('screenInCall'),
  };
  const signalStatus = $('signalStatus');
  const remoteAudio = $('remoteAudio');
  const toastEl = $('toast');

  /* ============== UI helpers ============== */
  function showScreen(name) {
    Object.entries(screens).forEach(([k, el]) => {
      el.classList.toggle('hidden', k !== name);
    });
  }

  function setSignalStatus(state, label) {
    signalStatus.classList.remove('connected', 'disconnected');
    if (state) signalStatus.classList.add(state);
    signalStatus.querySelector('.label').textContent = label;
  }

  function toast(msg, type = '') {
    toastEl.textContent = msg;
    toastEl.className = 'toast ' + type;
    setTimeout(() => toastEl.classList.add('hidden'), 3000);
  }

  /* ====================================================
     [A][B] Start App + Connect ke Signaling Server
     ==================================================== */
  function connectSignaling() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}`);

    ws.onopen = () => {
      setSignalStatus('connected', 'Terhubung');
      $('btnLogin').disabled = false;
    };
    ws.onclose = () => {
      setSignalStatus('disconnected', 'Terputus');
      $('btnLogin').disabled = true;
      toast('Koneksi signaling terputus', 'error');
    };
    ws.onerror = () => {
      setSignalStatus('disconnected', 'Error');
    };
    ws.onmessage = (e) => {
      try { onSignalMessage(JSON.parse(e.data)); }
      catch (err) { console.error('Bad signal msg:', err); }
    };
  }

  function sendSignal(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  /* ====================================================
     Signaling message dispatcher
     ==================================================== */
  async function onSignalMessage(msg) {
    switch (msg.type) {
      case 'registered':           // [C] berhasil login, dapat ID
        myId = msg.userId;
        $('myIdLabel').textContent = myId;
        showScreen('idle');
        toast('Login berhasil sebagai ' + myId, 'success');
        break;

      case 'user-list':
        renderUserList(msg.users);
        break;

      case 'call-offer':           // [K] Incoming call
        handleIncomingOffer(msg);
        break;

      case 'call-answer':          // [R] User A terima Answer
        await handleAnswer(msg);
        break;

      case 'call-reject':          // [M] dari sisi caller: target menolak
        toast('Panggilan ditolak', 'error');
        endCall(false);
        break;

      case 'call-end':             // [Y dari peer]: peer mengakhiri call
        toast('Panggilan diakhiri peer');
        endCall(false);
        break;

      case 'ice-candidate':        // [T] terima ICE
        await handleRemoteCandidate(msg.candidate);
        break;
    }
  }

  /* ====================================================
     [C] User Login / Get ID
     ==================================================== */
  function onLogin() {
    const username = $('inputUsername').value.trim();
    sendSignal({ type: 'register', userId: username });
  }

  /* ====================================================
     User list rendering (UX bantuan)
     ==================================================== */
  function renderUserList(list) {
    const others = list.filter((u) => u !== myId);
    $('userCount').textContent = others.length;
    const ul = $('usersList');
    ul.innerHTML = '';
    if (others.length === 0) {
      ul.innerHTML = '<li class="empty">Belum ada user lain</li>';
      return;
    }
    others.forEach((id) => {
      const li = document.createElement('li');
      li.textContent = id;
      li.title = 'Klik untuk isi field target';
      li.onclick = () => { $('inputTarget').value = id; };
      ul.appendChild(li);
    });
  }

  /* ====================================================
     [F] Create RTCPeerConnection (+ event handlers)
     ==================================================== */
  function createPeer() {
    pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

    /* [T] kirim ICE candidate ke peer via signaling */
    pc.onicecandidate = (e) => {
      if (e.candidate && peerId) {
        sendSignal({
          type: 'ice-candidate',
          to: peerId,
          candidate: e.candidate,
        });
      }
    };

    /* [U] monitor connection state */
    pc.oniceconnectionstatechange = () => {
      const s = pc.iceConnectionState;
      $('iceState').textContent = s;
      if (s === 'failed') handleIceFailure();
      if (s === 'disconnected') toast('Koneksi terputus, mencoba reconnect...', 'error');
    };
    pc.onconnectionstatechange = () => {
      $('connState').textContent = pc.connectionState;
      if (pc.connectionState === 'connected') {
        // [W] Voice Call Aktif
        showScreen('inCall');
        startCallTimer();
      }
    };

    /* Audio dari peer datang → pasang ke <audio> */
    pc.ontrack = (e) => {
      remoteStream = e.streams[0];
      remoteAudio.srcObject = remoteStream;
    };

    return pc;
  }

  /* [V] ICE failure handler */
  function handleIceFailure() {
    toast('Koneksi gagal. Butuh TURN server untuk NAT yang ketat.', 'error');
    endCall(true);
  }

  /* ====================================================
     [G] Ambil Audio dari Mic
     ==================================================== */
  async function getLocalStream() {
    if (localStream) return localStream;
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    return localStream;
  }

  /* ====================================================
     [E-J] Caller flow: ambil target, create offer, kirim
     ==================================================== */
  async function onCallClick() {
    const target = $('inputTarget').value.trim();
    if (!target) return toast('Isi ID target dulu', 'error');
    if (target === myId) return toast('Tidak bisa call diri sendiri', 'error');

    peerId = target;
    $('callingTarget').textContent = peerId;
    showScreen('calling');

    try {
      createPeer();                                // [F]
      const stream = await getLocalStream();       // [G]
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));

      const offer = await pc.createOffer();        // [H]
      await pc.setLocalDescription(offer);         // [I]
      sendSignal({                                 // [J]
        type: 'call-offer',
        to: peerId,
        sdp: pc.localDescription,
      });
      $('callingStatus').textContent = 'Menunggu jawaban...';
    } catch (err) {
      console.error(err);
      toast('Gagal memulai call: ' + err.message, 'error');
      endCall(true);
    }
  }

  /* ====================================================
     [K-L] Callee flow: incoming offer
     ==================================================== */
  function handleIncomingOffer(msg) {
    if (pc) {
      // sudah ada call lain → auto-reject
      sendSignal({ type: 'call-reject', to: msg.from });
      return;
    }
    peerId = msg.from;
    pendingOffer = msg.sdp;
    $('incomingFrom').textContent = peerId;
    showScreen('incoming');
  }

  /* [L: Tolak] [M] */
  function onReject() {
    if (peerId) sendSignal({ type: 'call-reject', to: peerId });
    pendingOffer = null;
    peerId = null;
    showScreen('idle');
  }

  /* [L: Terima] [N-Q] */
  async function onAccept() {
    if (!pendingOffer) return;
    try {
      createPeer();                                          // [F] sisi callee
      const stream = await getLocalStream();                 // [G]
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));

      await pc.setRemoteDescription(new RTCSessionDescription(pendingOffer)); // [N]
      await flushQueuedCandidates();
      const answer = await pc.createAnswer();                                 // [O]
      await pc.setLocalDescription(answer);                                   // [P]
      sendSignal({                                                            // [Q]
        type: 'call-answer',
        to: peerId,
        sdp: pc.localDescription,
      });
      pendingOffer = null;
      // tampilan inCall akan aktif setelah connection state = connected
      showScreen('inCall');
    } catch (err) {
      console.error(err);
      toast('Gagal menerima call: ' + err.message, 'error');
      endCall(true);
    }
  }

  /* ====================================================
     [R-S] Caller terima answer → set remote description
     ==================================================== */
  async function handleAnswer(msg) {
    if (!pc) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      await flushQueuedCandidates();
    } catch (err) {
      console.error('setRemoteDescription error:', err);
    }
  }

  /* ====================================================
     [T] ICE candidate dari peer
     ==================================================== */
  async function handleRemoteCandidate(cand) {
    if (!pc) return;
    if (!pc.remoteDescription || !pc.remoteDescription.type) {
      iceCandidateQueue.push(cand);
      return;
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(cand));
    } catch (err) {
      console.error('addIceCandidate error:', err);
    }
  }

  async function flushQueuedCandidates() {
    while (iceCandidateQueue.length) {
      const c = iceCandidateQueue.shift();
      try { await pc.addIceCandidate(new RTCIceCandidate(c)); }
      catch (err) { console.error('flush candidate err:', err); }
    }
  }

  /* ====================================================
     [W] Call timer
     ==================================================== */
  function startCallTimer() {
    callStartTime = Date.now();
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      const sec = Math.floor((Date.now() - callStartTime) / 1000);
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = String(sec % 60).padStart(2, '0');
      $('callTimer').textContent = `${m}:${s}`;
    }, 1000);
    $('inCallWith').textContent = peerId;
    acquireWakeLock();
  }

  /* ====================================================
     Screen Wake Lock (mobile) — cegah layar mati saat call
     ==================================================== */
  async function acquireWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (err) {
      console.warn('Wake Lock gagal:', err.message);
    }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  /* re-acquire kalau halaman kembali visible */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && pc && pc.connectionState === 'connected') {
      acquireWakeLock();
    }
  });

  /* ====================================================
     [X-Y-Z] End call & cleanup
     ==================================================== */
  function endCall(notifyPeer = true) {
    if (notifyPeer && peerId) {
      sendSignal({ type: 'call-end', to: peerId });
    }
    if (pc) { try { pc.close(); } catch {} pc = null; }
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    remoteStream = null;
    remoteAudio.srcObject = null;
    peerId = null;
    pendingOffer = null;
    iceCandidateQueue = [];
    isMuted = false;
    $('btnMute').textContent = '🎙 Mute';
    $('btnMute').classList.remove('active');
    $('callTimer').textContent = '00:00';
    $('iceState').textContent = 'new';
    $('connState').textContent = 'new';
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    releaseWakeLock();
    showScreen('idle');
  }

  /* ====================================================
     Mute toggle (UX tambahan)
     ==================================================== */
  function toggleMute() {
    if (!localStream) return;
    isMuted = !isMuted;
    localStream.getAudioTracks().forEach((t) => { t.enabled = !isMuted; });
    const btn = $('btnMute');
    btn.textContent = isMuted ? '🔇 Unmute' : '🎙 Mute';
    btn.classList.toggle('active', isMuted);
  }

  /* ====================================================
     Wire events
     ==================================================== */
  document.addEventListener('DOMContentLoaded', () => {
    // Salin ID saat klik
    $('myIdLabel').onclick = () => {
      if (!myId) return;
      navigator.clipboard?.writeText(myId);
      toast('ID disalin ke clipboard', 'success');
    };

    $('btnLogin').onclick = onLogin;
    $('inputUsername').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !$('btnLogin').disabled) onLogin();
    });

    $('btnCall').onclick = onCallClick;
    $('inputTarget').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') onCallClick();
    });

    $('btnCancel').onclick = () => endCall(true);
    $('btnReject').onclick = onReject;
    $('btnAccept').onclick = onAccept;
    $('btnEnd').onclick = () => endCall(true);
    $('btnMute').onclick = toggleMute;

    // [A][B] kick off
    showScreen('login');
    connectSignaling();
  });
})();
