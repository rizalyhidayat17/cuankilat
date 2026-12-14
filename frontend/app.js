// ===================== GLOBAL STATE =====================
const state = {
  token: localStorage.getItem('ck_token') || '',
  user: null,
  videoTokenCost: 10,
  faces: [],
  products: [],
  voices: [],
  packages: [],
  videos: [],
  selectedFaceId: null,
  selectedProductId: null,
  currentAudioUrl: '',
  currentProject: null,
  geminiEnabled: false,
  veoEnabled: false,
  // Canvas & Veo player state
  isPlaying: false,
  animFrameId: null,
  audioEl: new Audio(),
  faceImgObj: null,
  productImgObj: null,
  compositeImgObj: null,
  veoMp4Url: '',
  veoPollTimer: null,
  playStartTime: 0,
  fallbackDurationMs: 10000,
};

// ===================== UTILITIES =====================
function toast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  const colors = {
    success: 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200',
    error: 'bg-rose-950/95 border-rose-500/40 text-rose-200',
    info: 'bg-slate-900/95 border-indigo-500/40 text-indigo-100',
  };
  el.className = `px-4 py-3 rounded-xl border text-xs font-semibold shadow-xl backdrop-blur-md transition-all ${colors[type] || colors.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 250);
  }, 3600);
}

function formatRupiah(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

function formatDate(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso + (iso.endsWith('Z') ? '' : 'Z')).toLocaleString('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  } catch {
    return iso;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(path, options = {}) {
  const headers = options.headers || {};
  if (state.token) {
    headers['Authorization'] = `Bearer ${state.token}`;
  }
  if (!(options.body instanceof FormData) && options.body && typeof options.body === 'object') {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Error ${res.status}`);
  }
  return data;
}

// ===================== AUTH FLOW =====================
function switchAuthTab(tab) {
  const loginForm = document.getElementById('login-form');
  const regForm = document.getElementById('register-form');
  const btnLogin = document.getElementById('tab-login-btn');
  const btnReg = document.getElementById('tab-register-btn');
  if (tab === 'login') {
    loginForm.classList.remove('hidden');
    regForm.classList.add('hidden');
    btnLogin.className = 'flex-1 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 text-white transition';
    btnReg.className = 'flex-1 py-2.5 rounded-xl text-sm font-semibold text-slate-400 hover:text-white transition';
  } else {
    loginForm.classList.add('hidden');
    regForm.classList.remove('hidden');
    btnReg.className = 'flex-1 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 text-white transition';
    btnLogin.className = 'flex-1 py-2.5 rounded-xl text-sm font-semibold text-slate-400 hover:text-white transition';
  }
}

async function quickLogin(email, password) {
  document.getElementById('login-email').value = email;
  document.getElementById('login-password').value = password;
  switchAuthTab('login');
  await performLogin(email, password);
}

async function performLogin(email, password) {
  try {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    state.token = res.access_token;
    state.user = res.user;
    localStorage.setItem('ck_token', state.token);
    toast(`Selamat datang, ${res.user.name}!`, 'success');
    await bootApp();
  } catch (err) {
    toast(err.message, 'error');
  }
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await performLogin(
    document.getElementById('login-email').value,
    document.getElementById('login-password').value
  );
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: {
        name: document.getElementById('reg-name').value,
        business_name: document.getElementById('reg-business').value,
        email: document.getElementById('reg-email').value,
        password: document.getElementById('reg-password').value,
      },
    });
    state.token = res.access_token;
    state.user = res.user;
    localStorage.setItem('ck_token', state.token);
    toast('Registrasi berhasil! Silakan ajukan langganan token ke Admin.', 'success');
    await bootApp();
  } catch (err) {
    toast(err.message, 'error');
  }
});

function logout() {
  stopVideoPlayback();
  state.token = '';
  state.user = null;
  localStorage.removeItem('ck_token');
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('auth-view').classList.remove('hidden');
  toast('Anda telah keluar.', 'info');
}

// ===================== APP BOOT & NAVIGATION =====================
async function bootApp() {
  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
    state.videoTokenCost = me.video_token_cost || 10;
    state.geminiEnabled = Boolean(me.gemini_enabled);
    state.veoEnabled = Boolean(me.veo_enabled);
  } catch {
    localStorage.removeItem('ck_token');
    state.token = '';
    document.getElementById('auth-view').classList.remove('hidden');
    document.getElementById('app-view').classList.add('hidden');
    return;
  }

  document.getElementById('auth-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');

  updateHeaderUser();

  const adminNav = document.getElementById('admin-nav-group');
  if (state.user.role === 'admin') {
    adminNav.classList.remove('hidden');
  } else {
    adminNav.classList.add('hidden');
  }

  await loadStudioAssets();
  navigate(state.user.role === 'admin' ? 'admin-overview' : 'studio');
  lucide.createIcons();
}

function updateHeaderUser() {
  if (!state.user) return;
  document.getElementById('nav-user-name').textContent = state.user.name;
  document.getElementById('nav-user-role').textContent = state.user.role === 'admin' ? 'ADMIN' : 'CREATOR';
  document.getElementById('nav-token-balance').textContent = state.user.token_balance;

  const warning = document.getElementById('studio-token-warning');
  if (state.user.token_balance < state.videoTokenCost) {
    warning.classList.remove('hidden');
  } else {
    warning.classList.add('hidden');
  }

  const gBadge = document.getElementById('studio-gemini-badge');
  const gText = document.getElementById('studio-gemini-badge-text');
  if (gBadge && gText) {
    if (state.geminiEnabled) {
      gBadge.className = 'p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-200 flex items-center justify-between gap-2';
      gText.innerHTML = state.veoEnabled
        ? '✨ <strong>Google Gemini + Veo Aktif</strong> — Foto orang memegang produk & video gerak realistis!'
        : '✨ <strong>Google Gemini Nano Banana Aktif</strong> — Foto realistis orang memegang produk!';
    } else {
      gBadge.className = 'p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 flex items-center justify-between gap-2';
      gText.innerHTML = state.user.role === 'admin'
        ? '⚙️ <strong>Mode Canvas</strong> — Pasang <code>GEMINI_API_KEY</code> di <button onclick="navigate(\'admin-overview\')" class="underline font-bold">Ringkasan Admin</button> agar orang benar-benar memegang produk.'
        : 'ℹ️ Mode Preview Standar (Admin dapat mengaktifkan Google Gemini API untuk mode realistis memegang produk).';
    }
  }
}

async function navigate(pageId) {
  document.querySelectorAll('.page-section').forEach((el) => el.classList.add('hidden'));
  const target = document.getElementById(`page-${pageId}`);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === pageId);
  });

  if (pageId === 'studio') {
    await loadStudioAssets();
    drawPreviewFrame(0);
  } else if (pageId === 'videos') {
    await loadVideos();
  } else if (pageId === 'subscription') {
    await loadSubscriptionPage();
  } else if (pageId === 'guide') {
    selectGuideStep('c3');
  } else if (pageId === 'admin-overview') {
    await loadAdminOverview();
  } else if (pageId === 'admin-faces') {
    await loadAdminFaces();
  } else if (pageId === 'admin-products') {
    await loadAdminProducts();
  } else if (pageId === 'admin-dubbing') {
    await loadAdminDubbing();
  } else if (pageId === 'admin-subs') {
    await loadAdminSubscriptionsAndUsers();
  } else if (pageId === 'admin-users') {
    await loadAdminUserManagement();
  }

  lucide.createIcons();
}

// ===================== CREATOR STUDIO =====================
async function loadStudioAssets() {
  const [facesRes, prodRes, voicesRes] = await Promise.all([
    api('/api/assets/faces'),
    api('/api/assets/products'),
    api('/api/assets/voices'),
  ]);
  state.faces = facesRes.items || [];
  state.products = prodRes.items || [];
  state.voices = voicesRes.items || [];

  if (!state.selectedFaceId && state.faces.length) state.selectedFaceId = state.faces[0].id;
  if (!state.selectedProductId && state.products.length) state.selectedProductId = state.products[0].id;

  renderStudioFaces();
  renderStudioProducts();
  renderStudioVoices();
  preloadSelectedImages();
}

function renderStudioFaces() {
  const grid = document.getElementById('studio-face-grid');
  if (!state.faces.length) {
    grid.innerHTML = `<p class="col-span-3 text-xs text-slate-400">Belum ada foto wajah AI. Admin dapat menguploadnya di menu Admin.</p>`;
    return;
  }
  grid.innerHTML = state.faces.map((f) => {
    const selected = f.id === state.selectedFaceId;
    return `
      <div onclick="selectFace(${f.id})" class="asset-card rounded-xl bg-slate-900/90 p-2 ${selected ? 'selected' : ''}">
        <img src="${f.image_url}" alt="${escapeHtml(f.name)}" class="w-full h-28 object-cover rounded-lg mb-2 bg-slate-800" />
        <p class="text-xs font-bold truncate">${escapeHtml(f.name)}</p>
        <p class="text-[11px] text-slate-400 truncate">${escapeHtml(f.style)}</p>
      </div>
    `;
  }).join('');
  const current = state.faces.find((x) => x.id === state.selectedFaceId);
  document.getElementById('selected-face-label').textContent = current ? current.name : 'Belum dipilih';
}

function renderStudioProducts() {
  const grid = document.getElementById('studio-product-grid');
  if (!state.products.length) {
    grid.innerHTML = `<p class="col-span-3 text-xs text-slate-400">Belum ada foto produk. Admin dapat menguploadnya di menu Admin.</p>`;
    return;
  }
  grid.innerHTML = state.products.map((p) => {
    const selected = p.id === state.selectedProductId;
    return `
      <div onclick="selectProduct(${p.id})" class="asset-card rounded-xl bg-slate-900/90 p-2 ${selected ? 'selected' : ''}">
        <img src="${p.image_url}" alt="${escapeHtml(p.name)}" class="w-full h-28 object-cover rounded-lg mb-2 bg-slate-800" />
        <p class="text-xs font-bold truncate">${escapeHtml(p.name)}</p>
        <p class="text-[11px] text-pink-300 font-semibold truncate">${escapeHtml(p.price_label || p.category)}</p>
      </div>
    `;
  }).join('');
  const current = state.products.find((x) => x.id === state.selectedProductId);
  document.getElementById('selected-product-label').textContent = current ? current.name : 'Belum dipilih';
  if (current && !document.getElementById('studio-title').value) {
    document.getElementById('studio-title').value = `Iklan ${current.name}`;
  }
}

function renderStudioVoices() {
  const sel = document.getElementById('studio-voice');
  sel.innerHTML = state.voices.map((v) =>
    `<option value="${escapeHtml(v.code)}">${escapeHtml(v.name)} (${escapeHtml(v.language)})</option>`
  ).join('');
}

function selectFace(id) {
  state.selectedFaceId = id;
  renderStudioFaces();
  preloadSelectedImages();
}

function selectProduct(id) {
  state.selectedProductId = id;
  renderStudioProducts();
  const prod = state.products.find((x) => x.id === id);
  if (prod) {
    document.getElementById('studio-title').value = `Iklan ${prod.name}`;
  }
  preloadSelectedImages();
}

function sanitizeAutoProductName(filename) {
  const base = (filename || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  // Ignore generic camera / WhatsApp / screenshot filenames
  if (/^(whatsapp\s*image|img|dsc|pxl|screenshot|photo|image|vid|wa)\b/i.test(base)) {
    return '';
  }
  return base;
}

// ===================== USER DIRECT UPLOAD & AUTO-GENERATE =====================
function previewQuickFile(kind) {
  const input = document.getElementById(kind === 'face' ? 'quick-face-file' : 'quick-product-file');
  const preview = document.getElementById(kind === 'face' ? 'quick-face-preview' : 'quick-product-preview');
  const placeholder = document.getElementById(kind === 'face' ? 'quick-face-placeholder' : 'quick-product-placeholder');
  const filenameEl = document.getElementById(kind === 'face' ? 'quick-face-filename' : 'quick-product-filename');
  const file = input?.files?.[0];
  if (!file) return;

  filenameEl.textContent = file.name;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const dataUrl = ev.target.result;
    preview.src = dataUrl;
    preview.classList.remove('hidden');
    placeholder.classList.add('hidden');

    // Clear previous composite when picking new raw photos
    state.compositeImgObj = null;
    resetVeoPlayerView();

    // Immediately show in live canvas preview
    const img = new Image();
    img.onload = () => {
      if (kind === 'face') state.faceImgObj = img;
      else state.productImgObj = img;
      drawPreviewFrame(0);
    };
    img.src = dataUrl;
  };
  reader.readAsDataURL(file);

  // Suggest product name from filename only if it's a meaningful name (not WhatsApp Image...)
  if (kind === 'product') {
    const nameInput = document.getElementById('quick-product-name');
    if (nameInput && !nameInput.value.trim()) {
      const cleanName = sanitizeAutoProductName(file.name);
      if (cleanName) nameInput.value = cleanName;
    }
  }
}

async function uploadSingleStudioAsset(kind, inputEl) {
  const file = inputEl?.files?.[0];
  if (!file) return;
  try {
    toast(kind === 'face' ? 'Mengupload foto wajah Anda...' : 'Mengupload foto produk Anda...', 'info');
    const fd = new FormData();
    fd.append('image', file);
    const cleanName = sanitizeAutoProductName(file.name);
    if (kind === 'face') {
      fd.append('name', cleanName || 'Foto Wajah Saya');
      const res = await api('/api/studio/upload-face', { method: 'POST', body: fd });
      await loadStudioAssets();
      selectFace(res.item.id);
      toast('Foto wajah Anda berhasil diupload & dipilih!', 'success');
    } else {
      fd.append('name', cleanName || 'Produk Unggulan');
      const res = await api('/api/studio/upload-product', { method: 'POST', body: fd });
      await loadStudioAssets();
      selectProduct(res.item.id);
      toast('Foto produk Anda berhasil diupload & dipilih!', 'success');
    }
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    inputEl.value = '';
  }
}

async function uploadAndAutoGenerate() {
  const faceFile = document.getElementById('quick-face-file')?.files?.[0];
  const prodFile = document.getElementById('quick-product-file')?.files?.[0];
  const autoGen = document.getElementById('quick-auto-generate')?.checked;

  if (!faceFile && !prodFile) {
    toast('Pilih minimal 1 foto (Foto Wajah atau Foto Produk) terlebih dahulu.', 'error');
    return;
  }

  const btn = document.getElementById('btn-quick-upload-generate');
  const origHtml = btn.innerHTML;
  btn.disabled = true;

  try {
    let newFaceId = state.selectedFaceId;
    let newProductId = state.selectedProductId;
    let prodName = document.getElementById('quick-product-name').value.trim();
    const prodPrice = document.getElementById('quick-product-price').value.trim();
    const prodUsp = document.getElementById('quick-product-usp').value.trim();

    if (faceFile) {
      btn.innerHTML = '1/3 Mengupload Foto Wajah...';
      const fdFace = new FormData();
      fdFace.append('image', faceFile);
      fdFace.append('name', sanitizeAutoProductName(faceFile.name) || 'Presenter Saya');
      const faceRes = await api('/api/studio/upload-face', { method: 'POST', body: fdFace });
      newFaceId = faceRes.item.id;
    }

    if (prodFile) {
      btn.innerHTML = '2/3 Mengupload Foto Produk...';
      if (!prodName) {
        prodName = sanitizeAutoProductName(prodFile.name) || 'Produk Unggulan';
      }
      const fdProd = new FormData();
      fdProd.append('image', prodFile);
      fdProd.append('name', prodName);
      fdProd.append('price_label', prodPrice);
      fdProd.append('usp', prodUsp);
      const prodRes = await api('/api/studio/upload-product', { method: 'POST', body: fdProd });
      newProductId = prodRes.item.id;
    }

    await loadStudioAssets();
    if (newFaceId) selectFace(newFaceId);
    if (newProductId) selectProduct(newProductId);

    // Always auto-generate persuasive affiliate script for the uploaded product
    btn.innerHTML = '3/3 Membuat Naskah & AI Dubbing...';
    const scriptRes = await api('/api/studio/generate-script', {
      method: 'POST',
      body: {
        product_id: state.selectedProductId,
        product_name: prodName,
        price_label: prodPrice,
        usp: prodUsp,
        tone: document.getElementById('studio-tone').value,
        cta_text: document.getElementById('studio-cta').value,
      },
    });
    document.getElementById('studio-script').value = scriptRes.script;
    const activeProd = state.products.find((p) => p.id === state.selectedProductId);
    document.getElementById('studio-title').value = `Iklan ${prodName || activeProd?.name || 'Produk AI'}`;
    drawPreviewFrame(0);

    // Clear file inputs so they don't accidentally re-upload
    document.getElementById('quick-face-file').value = '';
    document.getElementById('quick-product-file').value = '';

    if (autoGen) {
      toast('Foto berhasil diupload! Otomatis merender video & AI Dubbing...', 'info');
      await generateVideo();
    } else {
      toast('Foto & naskah AI siap! Anda bisa edit naskah lalu klik Generate Video.', 'success');
    }
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
    lucide.createIcons();
  }
}

function preloadSelectedImages() {
  const face = state.faces.find((x) => x.id === state.selectedFaceId);
  const prod = state.products.find((x) => x.id === state.selectedProductId);

  if (face) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { state.faceImgObj = img; drawPreviewFrame(0); };
    img.src = face.image_url;
  }
  if (prod) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { state.productImgObj = img; drawPreviewFrame(0); };
    img.src = prod.image_url;
  }
}

async function autoGenerateScript() {
  if (!state.selectedProductId) {
    toast('Pilih foto produk terlebih dahulu.', 'error');
    return;
  }
  try {
    const res = await api('/api/studio/generate-script', {
      method: 'POST',
      body: {
        product_id: state.selectedProductId,
        tone: document.getElementById('studio-tone').value,
        cta_text: document.getElementById('studio-cta').value,
      },
    });
    document.getElementById('studio-script').value = res.script;
    toast('Naskah iklan affiliate AI berhasil dibuat!', 'success');
    drawPreviewFrame(0);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function previewDubbing() {
  const script = document.getElementById('studio-script').value.trim();
  if (!script) {
    toast('Tulis atau buat naskah iklan terlebih dahulu.', 'error');
    return;
  }
  const btn = document.getElementById('btn-preview-dub');
  btn.disabled = true;
  btn.innerHTML = 'Memproses AI Dubbing...';
  try {
    const res = await api('/api/studio/preview-dubbing', {
      method: 'POST',
      body: {
        script,
        voice_code: document.getElementById('studio-voice').value,
      },
    });
    const audioPreview = document.getElementById('studio-audio-preview');
    if (res.audio_url) {
      state.currentAudioUrl = res.audio_url;
      audioPreview.src = res.audio_url;
      audioPreview.classList.remove('hidden');
      audioPreview.play().catch(() => {});
      toast('Audio AI Dubbing berhasil dibuat!', 'success');
    } else {
      toast('Mode offline: menggunakan suara browser.', 'info');
      speakBrowserFallback(script);
    }
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i data-lucide="volume-2" class="w-4 h-4 text-pink-400"></i> Test Suara AI Dubbing (Gratis)';
    lucide.createIcons();
  }
}

function speakBrowserFallback(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'id-ID';
  window.speechSynthesis.speak(utter);
}

async function generateVideo() {
  const title = document.getElementById('studio-title').value.trim();
  const script = document.getElementById('studio-script').value.trim();
  if (!state.selectedFaceId || !state.selectedProductId) {
    toast('Pilih Foto Wajah AI dan Foto Produk terlebih dahulu.', 'error');
    return;
  }
  if (!title || !script) {
    toast('Lengkapi judul video dan naskah iklan.', 'error');
    return;
  }

  const btn = document.getElementById('btn-generate-video');
  btn.disabled = true;
  btn.innerHTML = state.geminiEnabled
    ? 'Gemini AI: Menggabungkan Orang Memegang Produk + Dubbing...'
    : 'Merender Video & AI Dubbing...';

  resetVeoPlayerView();

  try {
    const res = await api('/api/studio/videos', {
      method: 'POST',
      body: {
        title,
        face_id: state.selectedFaceId,
        product_id: state.selectedProductId,
        voice_code: document.getElementById('studio-voice').value,
        script,
        aspect_ratio: document.getElementById('studio-aspect').value,
        cta_text: document.getElementById('studio-cta').value,
      },
    });
    state.user.token_balance = res.token_balance;
    updateHeaderUser();
    state.currentProject = res.project;
    state.currentAudioUrl = res.project.audio_url || '';

    if (state.currentAudioUrl) {
      const audioPreview = document.getElementById('studio-audio-preview');
      audioPreview.src = state.currentAudioUrl;
      audioPreview.classList.remove('hidden');
    }

    // Load photorealistic Gemini composite ("orang memegang produk") if generated!
    if (res.project.composite_image_url) {
      await new Promise((resolve) => {
        const cImg = new Image();
        cImg.crossOrigin = 'anonymous';
        cImg.onload = () => { state.compositeImgObj = cImg; resolve(); };
        cImg.onerror = () => resolve();
        cImg.src = res.project.composite_image_url;
      });
      toast('Gemini AI berhasil membuat adegan realistis orang memegang produk!', 'success');
    } else {
      state.compositeImgObj = null;
      toast('Video konten produk AI berhasil digenerate! (-10 Token)', 'success');
    }

    // If Google Veo video rendering started in background, poll for MP4 completion
    if (res.project.render_mode === 'veo_processing') {
      document.getElementById('player-status').textContent = 'Veo Rendering MP4...';
      startVeoPolling(res.project.id);
    } else {
      document.getElementById('player-status').textContent = res.project.composite_image_url ? 'Gemini Realistis Siap' : 'Siap Diputar & Export';
    }

    togglePlayVideo(true);
  } catch (err) {
    toast(err.message, 'error');
    if (err.message.toLowerCase().includes('token')) {
      navigate('subscription');
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i data-lucide="clapperboard" class="w-4 h-4"></i> Generate Video Konten AI (-10 Token)';
    lucide.createIcons();
  }
}

// ===================== CANVAS VIDEO RENDERER & WEBM EXPORTER =====================
function updateCanvasDimensions() {
  const canvas = document.getElementById('video-canvas');
  const ratio = document.getElementById('studio-aspect').value;
  if (ratio === '9:16') {
    canvas.width = 360;
    canvas.height = 640;
  } else if (ratio === '1:1') {
    canvas.width = 480;
    canvas.height = 480;
  } else {
    canvas.width = 640;
    canvas.height = 360;
  }
  drawPreviewFrame(0);
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapTextLines(ctx, text, maxWidth) {
  const words = (text || '').split(/\s+/);
  const lines = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = w;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawPreviewFrame(progress = 0) {
  const canvas = document.getElementById('video-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 1. If Gemini Nano Banana generated a REAL photorealistic "person holding product" image, draw it FULL-SCREEN!
  if (state.compositeImgObj) {
    const img = state.compositeImgObj;
    const zoom = 1.0 + Math.sin(progress * Math.PI) * 0.06;
    const swayX = state.isPlaying ? Math.sin(performance.now() / 650) * 4 : 0;
    const scale = Math.max(W / img.width, H / img.height) * zoom;
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (W - dw) / 2 + swayX, (H - dh) / 2, dw, dh);

    // Subtle bottom gradient only for subtitle & CTA legibility
    const ov = ctx.createLinearGradient(0, H * 0.55, 0, H);
    ov.addColorStop(0, 'rgba(7, 11, 20, 0.0)');
    ov.addColorStop(1, 'rgba(7, 11, 20, 0.82)');
    ctx.fillStyle = ov;
    ctx.fillRect(0, H * 0.55, W, H * 0.45);
  } else {
    // Fallback Canvas mode: Product background + Presenter PiP circle
    if (state.productImgObj) {
      const img = state.productImgObj;
      const zoom = 1.0 + progress * 0.12;
      const scale = Math.max(W / img.width, H / img.height) * zoom;
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.save();
      ctx.globalAlpha = 0.92;
      ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      ctx.restore();
    }

    const ov = ctx.createLinearGradient(0, 0, 0, H);
    ov.addColorStop(0, 'rgba(7, 11, 20, 0.55)');
    ov.addColorStop(0.45, 'rgba(7, 11, 20, 0.18)');
    ov.addColorStop(1, 'rgba(7, 11, 20, 0.88)');
    ctx.fillStyle = ov;
    ctx.fillRect(0, 0, W, H);

    const prod = state.products.find((p) => p.id === state.selectedProductId);
    if (prod) {
      ctx.save();
      drawRoundedRect(ctx, 16, 16, W - 32, 48, 14);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(prod.name.slice(0, 28), 28, 37);

      ctx.fillStyle = '#f472b6';
      ctx.font = '800 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${prod.price_label || 'Promo Spesial'} • ${prod.category}`, 28, 54);
      ctx.restore();
    }

    if (state.faceImgObj) {
      const r = Math.min(W, H) * 0.17;
      const cx = W - r - 22;
      const cy = H * 0.29;
      const pulse = state.isPlaying ? Math.sin(performance.now() / 90) * 5 : 0;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r + 6 + Math.abs(pulse), 0, Math.PI * 2);
      ctx.strokeStyle = state.isPlaying ? 'rgba(236, 72, 153, 0.85)' : 'rgba(129, 140, 248, 0.55)';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();

      const fImg = state.faceImgObj;
      const fScale = Math.max((r * 2) / fImg.width, (r * 2) / fImg.height);
      const fw = fImg.width * fScale;
      const fh = fImg.height * fScale;
      ctx.drawImage(fImg, cx - fw / 2, cy - fh / 2, fw, fh);
      ctx.restore();

      ctx.save();
      drawRoundedRect(ctx, cx - 42, cy + r - 10, 84, 20, 10);
      ctx.fillStyle = '#6366f1';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(state.isPlaying ? 'AI SPEAKING' : 'AI HOST', cx, cy + r + 3);
      ctx.restore();
    }
  }

  // 4. Dynamic Synced Subtitles
  const script = document.getElementById('studio-script').value.trim() || 'Tulis naskah iklan AI Anda di sebelah kiri...';
  const words = script.split(/\s+/);
  const chunkSize = 7;
  const totalChunks = Math.max(1, Math.ceil(words.length / chunkSize));
  const chunkIdx = Math.min(totalChunks - 1, Math.floor(progress * totalChunks));
  const activeChunk = words.slice(chunkIdx * chunkSize, (chunkIdx + 1) * chunkSize).join(' ');

  ctx.save();
  ctx.font = '800 17px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  const lines = wrapTextLines(ctx, activeChunk, W - 48);
  const boxH = lines.length * 24 + 22;
  const boxY = H - 108 - boxH;
  drawRoundedRect(ctx, 18, boxY, W - 36, boxH, 14);
  ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
  ctx.fill();

  ctx.fillStyle = '#fde047';
  lines.forEach((line, i) => {
    ctx.fillText(line, W / 2, boxY + 26 + i * 24);
  });
  ctx.restore();

  // 5. CTA Affiliate Pill at Bottom
  const cta = document.getElementById('studio-cta').value.trim() || 'Cek Keranjang Kuning Sekarang!';
  ctx.save();
  const ctaGrad = ctx.createLinearGradient(20, H - 72, W - 20, H - 24);
  ctaGrad.addColorStop(0, '#6366f1');
  ctaGrad.addColorStop(1, '#ec4899');
  drawRoundedRect(ctx, 20, H - 72, W - 40, 44, 22);
  ctx.fillStyle = ctaGrad;
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 13px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(cta.slice(0, 36), W / 2, H - 46);
  ctx.restore();

  // Progress bar
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fillRect(0, H - 5, W, 5);
  ctx.fillStyle = '#f472b6';
  ctx.fillRect(0, H - 5, W * Math.min(1, progress), 5);
}

function resetVeoPlayerView() {
  if (state.veoPollTimer) {
    clearInterval(state.veoPollTimer);
    state.veoPollTimer = null;
  }
  state.veoMp4Url = '';
  const veoEl = document.getElementById('veo-video-player');
  const canvasEl = document.getElementById('video-canvas');
  const progEl = document.getElementById('veo-progress-bar');
  const dlMp4 = document.getElementById('btn-download-mp4');
  if (veoEl) { veoEl.pause(); veoEl.src = ''; veoEl.classList.add('hidden'); }
  if (canvasEl) canvasEl.classList.remove('hidden');
  if (progEl) progEl.classList.add('hidden');
  if (dlMp4) dlMp4.classList.add('hidden');
}

function showVeoMp4Player(mp4Url) {
  state.veoMp4Url = mp4Url;
  const veoEl = document.getElementById('veo-video-player');
  const canvasEl = document.getElementById('video-canvas');
  const progEl = document.getElementById('veo-progress-bar');
  const dlMp4 = document.getElementById('btn-download-mp4');
  if (progEl) progEl.classList.add('hidden');
  if (canvasEl) canvasEl.classList.add('hidden');
  if (veoEl) {
    veoEl.src = mp4Url;
    veoEl.muted = true;
    veoEl.classList.remove('hidden');
    veoEl.play().catch(() => {});
  }
  if (dlMp4) {
    dlMp4.href = mp4Url;
    dlMp4.classList.remove('hidden');
  }
  document.getElementById('player-status').textContent = 'Google Veo MP4 Siap!';
  if (state.currentAudioUrl) {
    state.audioEl.src = state.currentAudioUrl;
    state.audioEl.play().catch(() => {});
  }
  toast('Video gerak realistis Google Veo (.mp4) selesai dirender!', 'success');
}

function startVeoPolling(videoId) {
  const progEl = document.getElementById('veo-progress-bar');
  if (progEl) progEl.classList.remove('hidden');
  if (state.veoPollTimer) clearInterval(state.veoPollTimer);

  state.veoPollTimer = setInterval(async () => {
    try {
      const res = await api(`/api/studio/videos/${videoId}/veo-status`);
      if (res.done) {
        clearInterval(state.veoPollTimer);
        state.veoPollTimer = null;
        if (res.render_mode === 'veo_ready' && res.mp4_stream_url) {
          showVeoMp4Player(res.mp4_stream_url);
        } else {
          if (progEl) progEl.classList.add('hidden');
          document.getElementById('player-status').textContent = 'Gemini Realistis Siap';
          if (res.error) toast(`Veo info: ${res.error} (tetap menggunakan mode foto realistis Gemini)`, 'info');
        }
      }
    } catch {
      clearInterval(state.veoPollTimer);
      state.veoPollTimer = null;
      if (progEl) progEl.classList.add('hidden');
    }
  }, 6000);
}

function stopVideoPlayback() {
  state.isPlaying = false;
  if (state.animFrameId) cancelAnimationFrame(state.animFrameId);
  state.audioEl.pause();
  state.audioEl.currentTime = 0;
  const veoEl = document.getElementById('veo-video-player');
  if (veoEl && !veoEl.classList.contains('hidden')) {
    veoEl.pause();
    veoEl.currentTime = 0;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  const btn = document.getElementById('btn-play-canvas');
  if (btn) btn.innerHTML = '<i data-lucide="play" class="w-4 h-4"></i> Putar Preview + Dubbing';
  lucide.createIcons();
}

function togglePlayVideo(forceStart = false) {
  if (state.isPlaying && !forceStart) {
    stopVideoPlayback();
    drawPreviewFrame(0);
    return;
  }
  stopVideoPlayback();
  state.isPlaying = true;
  const btn = document.getElementById('btn-play-canvas');
  btn.innerHTML = '<i data-lucide="square" class="w-4 h-4"></i> Stop Preview';
  lucide.createIcons();

  const veoEl = document.getElementById('veo-video-player');
  if (state.veoMp4Url && veoEl && !veoEl.classList.contains('hidden')) {
    veoEl.play().catch(() => {});
  }

  const useAudioFile = Boolean(state.currentAudioUrl);
  if (useAudioFile) {
    state.audioEl.src = state.currentAudioUrl;
    state.audioEl.crossOrigin = 'anonymous';
    state.audioEl.play().catch(() => {});
  } else {
    state.playStartTime = performance.now();
    const script = document.getElementById('studio-script').value.trim();
    if (script) speakBrowserFallback(script);
  }

  function tick() {
    if (!state.isPlaying) return;
    let progress = 0;
    if (useAudioFile && state.audioEl.duration && isFinite(state.audioEl.duration)) {
      progress = state.audioEl.currentTime / state.audioEl.duration;
      if (state.audioEl.ended) {
        stopVideoPlayback();
        drawPreviewFrame(1);
        return;
      }
    } else {
      progress = (performance.now() - state.playStartTime) / state.fallbackDurationMs;
      if (progress >= 1) {
        stopVideoPlayback();
        drawPreviewFrame(1);
        return;
      }
    }
    drawPreviewFrame(progress);
    state.animFrameId = requestAnimationFrame(tick);
  }
  state.animFrameId = requestAnimationFrame(tick);
}

async function exportCanvasVideo() {
  const canvas = document.getElementById('video-canvas');
  if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
    toast('Browser Anda belum mendukung export WebM langsung.', 'error');
    return;
  }

  toast('Merekam & mengexport video AI (.webm)... Mohon tunggu hingga selesai.', 'info');
  document.getElementById('player-status').textContent = 'Sedang Export...';

  const stream = canvas.captureStream(30);
  let audioCtx = null;
  let exportAudio = null;

  if (state.currentAudioUrl) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      exportAudio = new Audio(state.currentAudioUrl);
      exportAudio.crossOrigin = 'anonymous';
      const srcNode = audioCtx.createMediaElementSource(exportAudio);
      const destNode = audioCtx.createMediaStreamDestination();
      srcNode.connect(destNode);
      srcNode.connect(audioCtx.destination);
      destNode.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    } catch (e) {
      console.warn('Audio mux fallback:', e);
    }
  }

  const chunks = [];
  const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const titleSlug = (document.getElementById('studio-title').value || 'cuankilat-video').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    a.download = `${titleSlug}.webm`;
    a.click();
    URL.revokeObjectURL(url);
    document.getElementById('player-status').textContent = 'Export Selesai';
    toast('Video .webm berhasil didownload!', 'success');
    if (audioCtx) audioCtx.close().catch(() => {});
  };

  stopVideoPlayback();
  state.isPlaying = true;
  recorder.start();

  const startMs = performance.now();
  const durationFallback = 7000;
  if (exportAudio) {
    exportAudio.play().catch(() => {});
  }

  function recordTick() {
    let progress = 0;
    let done = false;
    if (exportAudio && exportAudio.duration && isFinite(exportAudio.duration)) {
      progress = exportAudio.currentTime / exportAudio.duration;
      done = exportAudio.ended;
    } else {
      progress = (performance.now() - startMs) / durationFallback;
      done = progress >= 1;
    }
    drawPreviewFrame(Math.min(1, progress));
    if (done) {
      state.isPlaying = false;
      recorder.stop();
      return;
    }
    requestAnimationFrame(recordTick);
  }
  requestAnimationFrame(recordTick);
}

// ===================== VIDEO GALLERY =====================
async function loadVideos() {
  const isAdmin = state.user?.role === 'admin';
  const res = await api(`/api/studio/videos${isAdmin ? '?all=true' : ''}`);
  state.videos = res.items || [];
  const container = document.getElementById('videos-list');
  if (!state.videos.length) {
    container.innerHTML = `<div class="col-span-3 glass-card rounded-2xl p-8 text-center text-sm text-slate-400">Belum ada video yang dibuat. Mulai buat video pertama Anda di AI Video Studio!</div>`;
    return;
  }
  container.innerHTML = state.videos.map((v) => `
    <div class="glass-card rounded-2xl p-4 flex flex-col justify-between gap-3">
      <div class="flex gap-3">
        <img src="${v.product_image_url || ''}" class="w-20 h-20 rounded-xl object-cover bg-slate-800 shrink-0" />
        <div class="min-w-0">
          <p class="font-bold text-sm truncate">${escapeHtml(v.title)}</p>
          <p class="text-[11px] text-slate-400">${escapeHtml(v.product_name || '-')} • ${escapeHtml(v.aspect_ratio)}</p>
          <p class="text-[11px] text-indigo-300 mt-1">Host: ${escapeHtml(v.face_name || '-')}</p>
          ${v.creator_name ? `<p class="text-[10px] text-slate-500">Creator: ${escapeHtml(v.creator_name)}</p>` : ''}
        </div>
      </div>
      <p class="text-xs text-slate-300 line-clamp-2 bg-slate-900/70 p-2.5 rounded-xl">"${escapeHtml(v.script)}"</p>
      <div class="flex items-center justify-between gap-2 pt-1">
        <button onclick="openProjectInStudio(${v.id})" class="flex-1 py-2 rounded-xl bg-indigo-600/80 hover:bg-indigo-600 text-white text-xs font-bold">
          Putar & Export
        </button>
        ${v.audio_url ? `<a href="${v.audio_url}" download class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-pink-300">MP3</a>` : ''}
        <button onclick="deleteVideo(${v.id})" class="p-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/30 text-rose-300">
          <i data-lucide="trash-2" class="w-4 h-4"></i>
        </button>
      </div>
    </div>
  `).join('');
  lucide.createIcons();
}

function openProjectInStudio(videoId) {
  const v = state.videos.find((x) => x.id === videoId);
  if (!v) return;
  state.selectedFaceId = v.face_id;
  state.selectedProductId = v.product_id;
  state.currentAudioUrl = v.audio_url || '';
  document.getElementById('studio-title').value = v.title;
  document.getElementById('studio-script').value = v.script;
  document.getElementById('studio-cta').value = v.cta_text || '';
  document.getElementById('studio-aspect').value = v.aspect_ratio || '9:16';
  updateCanvasDimensions();
  navigate('studio');
  setTimeout(() => togglePlayVideo(true), 350);
}

async function deleteVideo(videoId) {
  if (!confirm('Hapus video ini?')) return;
  await api(`/api/studio/videos/${videoId}`, { method: 'DELETE' });
  toast('Video dihapus.', 'info');
  await loadVideos();
}

// ===================== SUBSCRIPTION & TOKEN LEDGER =====================
async function loadSubscriptionPage() {
  const [pkgRes, meSub] = await Promise.all([
    api('/api/packages'),
    api('/api/subscriptions/me'),
  ]);
  state.packages = pkgRes.items || [];
  state.user.token_balance = meSub.token_balance;
  updateHeaderUser();

  const pkgGrid = document.getElementById('packages-grid');
  pkgGrid.innerHTML = state.packages.map((p) => `
    <div class="glass-card rounded-2xl p-5 flex flex-col justify-between relative border border-slate-700/70 hover:border-indigo-500/50 transition">
      ${p.badge ? `<span class="absolute top-4 right-4 text-[10px] px-2.5 py-1 rounded-full bg-pink-500/20 text-pink-300 font-bold">${escapeHtml(p.badge)}</span>` : ''}
      <div>
        <p class="text-sm font-bold text-slate-200">${escapeHtml(p.name)}</p>
        <p class="text-3xl font-extrabold gradient-text mt-2">${p.tokens} <span class="text-sm font-semibold text-slate-400">Token</span></p>
        <p class="text-lg font-bold text-white mt-1">${formatRupiah(p.price_idr)}</p>
        <p class="text-xs text-slate-400 mt-2">${escapeHtml(p.description)}</p>
      </div>
      <button onclick="openSubModal(${p.id})" class="mt-5 w-full py-2.5 rounded-xl gradient-btn text-white text-xs font-bold">
        Ajukan Langganan ke Admin
      </button>
    </div>
  `).join('');

  const reqsEl = document.getElementById('my-sub-requests');
  if (!meSub.requests.length) {
    reqsEl.innerHTML = `<p class="text-xs text-slate-400">Belum ada permintaan langganan token.</p>`;
  } else {
    reqsEl.innerHTML = meSub.requests.map((r) => {
      const badgeClass = r.status === 'approved'
        ? 'bg-emerald-500/20 text-emerald-300'
        : r.status === 'rejected'
          ? 'bg-rose-500/20 text-rose-300'
          : 'bg-amber-500/20 text-amber-300';
      return `
        <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800 flex items-center justify-between gap-2 text-xs">
          <div>
            <p class="font-bold">${escapeHtml(r.package_name)} (+${r.tokens_requested} Token)</p>
            <p class="text-[11px] text-slate-400">${formatRupiah(r.price_idr)} • ${escapeHtml(r.payment_method)}</p>
            ${r.admin_note ? `<p class="text-[11px] text-indigo-300 mt-0.5">Admin: ${escapeHtml(r.admin_note)}</p>` : ''}
          </div>
          <span class="px-2.5 py-1 rounded-full font-bold uppercase text-[10px] ${badgeClass}">${escapeHtml(r.status)}</span>
        </div>
      `;
    }).join('');
  }

  const txEl = document.getElementById('my-token-txs');
  if (!meSub.transactions.length) {
    txEl.innerHTML = `<p class="text-xs text-slate-400">Belum ada riwayat mutasi token.</p>`;
  } else {
    txEl.innerHTML = meSub.transactions.map((t) => `
      <div class="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/80 flex items-center justify-between text-xs">
        <div>
          <p class="font-semibold text-slate-200">${escapeHtml(t.description)}</p>
          <p class="text-[10px] text-slate-500">${formatDate(t.created_at)}</p>
        </div>
        <div class="text-right">
          <p class="font-extrabold ${t.amount > 0 ? 'text-emerald-400' : 'text-rose-400'}">${t.amount > 0 ? '+' : ''}${t.amount}</p>
          <p class="text-[10px] text-slate-500">Saldo: ${t.balance_after}</p>
        </div>
      </div>
    `).join('');
  }
}

function openSubModal(pkgId) {
  const pkg = state.packages.find((p) => p.id === pkgId);
  if (!pkg) return;
  document.getElementById('sub-pkg-id').value = pkg.id;
  document.getElementById('sub-modal-summary').innerHTML = `
    <p class="font-bold text-indigo-200">${escapeHtml(pkg.name)}</p>
    <p class="text-slate-300 mt-0.5">Mendapatkan <strong>${pkg.tokens} Token</strong> — Total: <strong>${formatRupiah(pkg.price_idr)}</strong></p>
  `;
  document.getElementById('sub-modal').classList.remove('hidden');
  lucide.createIcons();
}

function closeSubModal() {
  document.getElementById('sub-modal').classList.add('hidden');
}

document.getElementById('sub-request-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/subscriptions/request', {
      method: 'POST',
      body: {
        package_id: Number(document.getElementById('sub-pkg-id').value),
        payment_method: document.getElementById('sub-payment-method').value,
        payment_note: document.getElementById('sub-payment-note').value,
      },
    });
    toast(res.message, 'success');
    document.getElementById('sub-payment-note').value = '';
    closeSubModal();
    await loadSubscriptionPage();
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ===================== ADMIN DASHBOARD =====================
async function loadAdminOverview() {
  const [ov, subs, aiCfg] = await Promise.all([
    api('/api/admin/overview'),
    api('/api/admin/subscriptions?status_filter=pending'),
    api('/api/admin/ai-settings'),
  ]);
  const aiStatusEl = document.getElementById('admin-gemini-status');
  if (aiStatusEl) {
    if (aiCfg.has_key) {
      aiStatusEl.textContent = `Aktif (${aiCfg.masked_key})`;
      aiStatusEl.className = 'text-[11px] px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 font-bold';
    } else {
      aiStatusEl.textContent = 'Belum Terpasang';
      aiStatusEl.className = 'text-[11px] px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 font-bold';
    }
  }
  const enableVeoEl = document.getElementById('ai-enable-veo');
  const veoModelEl = document.getElementById('ai-veo-model');
  if (enableVeoEl) enableVeoEl.checked = Boolean(aiCfg.enable_veo);
  if (veoModelEl && aiCfg.veo_model) veoModelEl.value = aiCfg.veo_model;
  const kpis = [
    { label: 'Creator Terdaftar', val: ov.total_users, icon: 'users', color: 'text-indigo-400' },
    { label: 'Langganan Pending', val: ov.pending_subscriptions, icon: 'clock', color: 'text-amber-400' },
    { label: 'Total Video AI', val: ov.total_videos, icon: 'film', color: 'text-pink-400' },
    { label: 'Omzet Disetujui', val: formatRupiah(ov.total_revenue_idr), icon: 'wallet', color: 'text-emerald-400' },
  ];
  document.getElementById('admin-kpi-grid').innerHTML = kpis.map((k) => `
    <div class="glass-card rounded-2xl p-4">
      <div class="flex items-center justify-between mb-2">
        <span class="text-xs text-slate-400">${k.label}</span>
        <i data-lucide="${k.icon}" class="w-4 h-4 ${k.color}"></i>
      </div>
      <p class="text-2xl font-extrabold">${k.val}</p>
    </div>
  `).join('');

  const pendEl = document.getElementById('admin-overview-pending');
  if (!subs.items.length) {
    pendEl.innerHTML = `<p class="text-xs text-slate-400">Tidak ada permintaan langganan token yang menunggu saat ini.</p>`;
  } else {
    pendEl.innerHTML = subs.items.map((r) => `
      <div class="p-3 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div>
          <p class="font-bold">${escapeHtml(r.user_name)} <span class="text-slate-400 font-normal">(${escapeHtml(r.user_email)})</span></p>
          <p class="text-slate-300">Paket <strong>${escapeHtml(r.package_name)}</strong> (+${r.tokens_requested} Token) — ${formatRupiah(r.price_idr)}</p>
          <p class="text-[11px] text-slate-400">Catatan: ${escapeHtml(r.payment_note || '-')}</p>
        </div>
        <div class="flex gap-2">
          <button onclick="approveSub(${r.id})" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold">Setujui (+${r.tokens_requested})</button>
          <button onclick="rejectSub(${r.id})" class="px-3 py-2 rounded-xl bg-rose-600/80 hover:bg-rose-600 text-white font-bold">Tolak</button>
        </div>
      </div>
    `).join('');
  }
  lucide.createIcons();
}

document.getElementById('admin-ai-settings-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    toast('Memvalidasi & menyimpan pengaturan Google Gemini AI...', 'info');
    const res = await api('/api/admin/ai-settings', {
      method: 'POST',
      body: {
        gemini_api_key: document.getElementById('ai-gemini-key').value,
        enable_veo: document.getElementById('ai-enable-veo').checked,
        veo_model: document.getElementById('ai-veo-model').value,
      },
    });
    document.getElementById('ai-gemini-key').value = '';
    state.geminiEnabled = true;
    state.veoEnabled = document.getElementById('ai-enable-veo').checked;
    updateHeaderUser();
    toast(res.message, 'success');
    await loadAdminOverview();
  } catch (err) {
    toast(err.message, 'error');
  }
});

async function loadAdminFaces() {
  const res = await api('/api/assets/faces');
  state.faces = res.items || [];
  document.getElementById('admin-faces-grid').innerHTML = state.faces.map((f) => `
    <div class="glass-card rounded-2xl p-3 flex flex-col justify-between">
      <img src="${f.image_url}" class="w-full h-44 object-cover rounded-xl mb-2.5 bg-slate-800" />
      <div>
        <p class="font-bold text-sm truncate">${escapeHtml(f.name)}</p>
        <p class="text-xs text-slate-400">${escapeHtml(f.gender)} • ${escapeHtml(f.style)}</p>
      </div>
      <button onclick="deleteFace(${f.id})" class="mt-3 w-full py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 text-xs font-semibold">
        Hapus Foto Wajah
      </button>
    </div>
  `).join('');
}

document.getElementById('admin-face-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData();
  fd.append('name', document.getElementById('face-name').value);
  fd.append('gender', document.getElementById('face-gender').value);
  fd.append('style', document.getElementById('face-style').value);
  fd.append('image', document.getElementById('face-file').files[0]);
  try {
    const res = await api('/api/admin/faces', { method: 'POST', body: fd });
    toast(res.message, 'success');
    e.target.reset();
    await loadAdminFaces();
  } catch (err) {
    toast(err.message, 'error');
  }
});

async function deleteFace(id) {
  if (!confirm('Hapus foto wajah AI ini?')) return;
  await api(`/api/admin/faces/${id}`, { method: 'DELETE' });
  toast('Foto wajah dihapus.', 'info');
  await loadAdminFaces();
}

async function loadAdminProducts() {
  const res = await api('/api/assets/products');
  state.products = res.items || [];
  document.getElementById('admin-products-grid').innerHTML = state.products.map((p) => `
    <div class="glass-card rounded-2xl p-3 flex flex-col justify-between">
      <img src="${p.image_url}" class="w-full h-44 object-cover rounded-xl mb-2.5 bg-slate-800" />
      <div>
        <p class="font-bold text-sm truncate">${escapeHtml(p.name)}</p>
        <p class="text-xs text-pink-300 font-semibold">${escapeHtml(p.price_label || '-')} • ${escapeHtml(p.category)}</p>
        <p class="text-[11px] text-slate-400 line-clamp-2 mt-1">${escapeHtml(p.usp)}</p>
      </div>
      <button onclick="deleteProduct(${p.id})" class="mt-3 w-full py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 text-xs font-semibold">
        Hapus Produk
      </button>
    </div>
  `).join('');
}

document.getElementById('admin-product-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData();
  fd.append('name', document.getElementById('prod-name').value);
  fd.append('category', document.getElementById('prod-category').value);
  fd.append('price_label', document.getElementById('prod-price').value);
  fd.append('usp', document.getElementById('prod-usp').value);
  fd.append('affiliate_url', document.getElementById('prod-url').value);
  fd.append('image', document.getElementById('prod-file').files[0]);
  try {
    const res = await api('/api/admin/products', { method: 'POST', body: fd });
    toast(res.message, 'success');
    e.target.reset();
    await loadAdminProducts();
  } catch (err) {
    toast(err.message, 'error');
  }
});

async function deleteProduct(id) {
  if (!confirm('Hapus produk ini?')) return;
  await api(`/api/admin/products/${id}`, { method: 'DELETE' });
  toast('Produk dihapus.', 'info');
  await loadAdminProducts();
}

async function loadAdminDubbing() {
  const res = await api('/api/assets/voices');
  state.voices = res.items || [];
  document.getElementById('admin-voices-list').innerHTML = state.voices.map((v) => `
    <div class="glass-card rounded-2xl p-4 flex items-center justify-between gap-3">
      <div>
        <p class="font-bold text-sm">${escapeHtml(v.name)}</p>
        <p class="text-xs text-indigo-300 font-mono">${escapeHtml(v.code)} • ${escapeHtml(v.language)}</p>
        <p class="text-xs text-slate-400 mt-1">${escapeHtml(v.style)}</p>
      </div>
      <div class="flex gap-2">
        <button onclick="testAdminVoice('${escapeHtml(v.code)}')" class="px-3 py-1.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 text-xs font-semibold">
          Test
        </button>
        <button onclick="deleteVoice(${v.id})" class="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 text-xs font-semibold">
          Hapus
        </button>
      </div>
    </div>
  `).join('');
}

document.getElementById('admin-voice-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/admin/voices', {
      method: 'POST',
      body: {
        code: document.getElementById('voice-code').value,
        name: document.getElementById('voice-name').value,
        language: document.getElementById('voice-lang').value,
        style: document.getElementById('voice-style').value,
      },
    });
    toast(res.message, 'success');
    e.target.reset();
    await loadAdminDubbing();
  } catch (err) {
    toast(err.message, 'error');
  }
});

async function testAdminVoice(code) {
  toast('Membuat sample suara AI Dubbing...', 'info');
  const res = await api('/api/studio/preview-dubbing', {
    method: 'POST',
    body: {
      script: 'Halo! Ini adalah contoh suara AI Dubbing CuanKilat untuk video iklan produk dan affiliate Anda.',
      voice_code: code,
    },
  });
  if (res.audio_url) {
    new Audio(res.audio_url).play().catch(() => {});
  } else {
    speakBrowserFallback('Halo! Ini adalah contoh suara AI Dubbing CuanKilat.');
  }
}

async function deleteVoice(id) {
  if (!confirm('Hapus preset suara ini?')) return;
  await api(`/api/admin/voices/${id}`, { method: 'DELETE' });
  toast('Preset suara dihapus.', 'info');
  await loadAdminDubbing();
}

async function loadAdminSubscriptionsAndUsers() {
  const [subsRes, usersRes] = await Promise.all([
    api('/api/admin/subscriptions'),
    api('/api/admin/users'),
  ]);

  document.getElementById('admin-subs-tbody').innerHTML = subsRes.items.length
    ? subsRes.items.map((r) => {
        const badge = r.status === 'approved'
          ? 'bg-emerald-500/20 text-emerald-300'
          : r.status === 'rejected'
            ? 'bg-rose-500/20 text-rose-300'
            : 'bg-amber-500/20 text-amber-300';
        return `
          <tr>
            <td class="py-3 pr-3">
              <p class="font-bold text-slate-100">${escapeHtml(r.user_name)}</p>
              <p class="text-[11px] text-slate-400">${escapeHtml(r.user_email)}</p>
            </td>
            <td class="py-3 pr-3 font-semibold">${escapeHtml(r.package_name)}</td>
            <td class="py-3 pr-3 font-bold text-amber-300">+${r.tokens_requested}</td>
            <td class="py-3 pr-3">${formatRupiah(r.price_idr)}</td>
            <td class="py-3 pr-3 max-w-xs">
              <p class="text-slate-200">${escapeHtml(r.payment_method)}</p>
              <p class="text-[11px] text-slate-400 truncate">${escapeHtml(r.payment_note || '-')}</p>
            </td>
            <td class="py-3 pr-3">
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${badge}">${escapeHtml(r.status)}</span>
            </td>
            <td class="py-3 text-right">
              ${r.status === 'pending' ? `
                <button onclick="approveSub(${r.id})" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold mr-1">Setujui</button>
                <button onclick="rejectSub(${r.id})" class="px-2.5 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-bold">Tolak</button>
              ` : `<span class="text-slate-500 text-[11px]">${formatDate(r.reviewed_at)}</span>`}
            </td>
          </tr>
        `;
      }).join('')
    : `<tr><td colspan="7" class="py-6 text-center text-slate-400">Belum ada permintaan langganan token.</td></tr>`;

  document.getElementById('admin-users-tbody').innerHTML = usersRes.items.map((u) => `
    <tr>
      <td class="py-3 pr-3">
        <p class="font-bold text-slate-100">${escapeHtml(u.name)}</p>
        <p class="text-[11px] text-slate-400">${escapeHtml(u.email)}</p>
      </td>
      <td class="py-3 pr-3 text-slate-300">${escapeHtml(u.business_name || '-')}</td>
      <td class="py-3 pr-3"><span class="px-2 py-0.5 rounded-full bg-slate-800 uppercase text-[10px] font-bold">${escapeHtml(u.role)}</span></td>
      <td class="py-3 pr-3">${u.video_count}</td>
      <td class="py-3 pr-3 font-extrabold text-amber-300">${u.token_balance} Token</td>
      <td class="py-3 text-right">
        <div class="inline-flex items-center gap-1.5">
          <input type="number" id="grant-amt-${u.id}" value="50" class="w-20 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-right" />
          <button onclick="grantUserTokens(${u.id})" class="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold">
            + Beri Token
          </button>
        </div>
      </td>
    </tr>
  `).join('');
}

async function approveSub(reqId) {
  try {
    const res = await api(`/api/admin/subscriptions/${reqId}/approve`, {
      method: 'POST',
      body: { admin_note: 'Pembayaran terverifikasi, token aktif!' },
    });
    toast(res.message, 'success');
    await loadAdminOverview();
    await loadAdminSubscriptionsAndUsers();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function rejectSub(reqId) {
  const note = prompt('Alasan penolakan (opsional):', 'Bukti transfer belum ditemukan');
  if (note === null) return;
  try {
    const res = await api(`/api/admin/subscriptions/${reqId}/reject`, {
      method: 'POST',
      body: { admin_note: note },
    });
    toast(res.message, 'info');
    await loadAdminOverview();
    await loadAdminSubscriptionsAndUsers();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function grantUserTokens(userId) {
  const amount = Number(document.getElementById(`grant-amt-${userId}`).value);
  if (!amount) {
    toast('Masukkan jumlah token yang valid.', 'error');
    return;
  }
  try {
    const res = await api(`/api/admin/users/${userId}/grant-tokens`, {
      method: 'POST',
      body: { amount, description: 'Pemberian token langsung oleh Admin' },
    });
    toast(res.message, 'success');
    await loadAdminSubscriptionsAndUsers();
  } catch (err) {
    toast(err.message, 'error');
  }
}

document.getElementById('admin-pkg-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/admin/packages', {
      method: 'POST',
      body: {
        name: document.getElementById('pkg-name').value,
        tokens: Number(document.getElementById('pkg-tokens').value),
        price_idr: Number(document.getElementById('pkg-price').value),
        description: document.getElementById('pkg-desc').value,
      },
    });
    toast(res.message, 'success');
    e.target.reset();
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ===================== ADMIN: MANAJEMEN USER =====================
let umUsersCache = [];
let umRoleFilter = 'all';

async function loadAdminUserManagement() {
  const res = await api('/api/admin/users');
  umUsersCache = res.items || [];

  const total = umUsersCache.length;
  const admins = umUsersCache.filter((u) => u.role === 'admin').length;
  const externalUsers = umUsersCache.filter((u) => u.role !== 'admin').length;
  const activeCount = umUsersCache.filter((u) => u.is_active).length;

  const kpis = [
    { label: 'Total Semua Akun', val: total, icon: 'users', color: 'text-indigo-400' },
    { label: 'Akun Admin', val: admins, icon: 'shield-check', color: 'text-violet-400' },
    { label: 'Pihak Luar (Register)', val: externalUsers, icon: 'user-plus', color: 'text-pink-400' },
    { label: 'Akun Aktif', val: activeCount, icon: 'check-circle-2', color: 'text-emerald-400' },
  ];
  document.getElementById('um-kpi-grid').innerHTML = kpis.map((k) => `
    <div class="glass-card rounded-2xl p-4">
      <div class="flex items-center justify-between mb-2">
        <span class="text-xs text-slate-400">${k.label}</span>
        <i data-lucide="${k.icon}" class="w-4 h-4 ${k.color}"></i>
      </div>
      <p class="text-2xl font-extrabold">${k.val}</p>
    </div>
  `).join('');

  renderUserManagementTable();
  lucide.createIcons();
}

function setUmFilter(role) {
  umRoleFilter = role;
  ['all', 'admin', 'user'].forEach((r) => {
    const btn = document.getElementById(`um-filter-${r}`);
    if (!btn) return;
    if (r === role) {
      btn.className = 'px-3 py-1.5 rounded-lg font-bold bg-indigo-600 text-white transition';
    } else {
      btn.className = 'px-3 py-1.5 rounded-lg font-semibold text-slate-400 hover:text-white transition';
    }
  });
  renderUserManagementTable();
}

function isRecentlyRegistered(iso) {
  if (!iso) return false;
  try {
    const ts = new Date(iso + (iso.endsWith('Z') ? '' : 'Z')).getTime();
    return Date.now() - ts < 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

function renderUserManagementTable() {
  const q = (document.getElementById('um-search')?.value || '').trim().toLowerCase();
  const filtered = umUsersCache.filter((u) => {
    if (umRoleFilter === 'admin' && u.role !== 'admin') return false;
    if (umRoleFilter === 'user' && u.role === 'admin') return false;
    if (q) {
      const hay = `${u.name} ${u.email} ${u.business_name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const tbody = document.getElementById('um-users-tbody');
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-slate-400">Tidak ada user yang sesuai dengan filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((u) => {
    const isAdmin = u.role === 'admin';
    const isSelf = state.user && u.id === state.user.id;
    const isNew = !isAdmin && isRecentlyRegistered(u.created_at);
    const roleBadge = isAdmin
      ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 text-[10px] font-bold uppercase">ADMIN</span>`
      : `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-pink-500/20 border border-pink-400/30 text-pink-300 text-[10px] font-bold uppercase">PIHAK LUAR</span>`;
    const statusBadge = u.is_active
      ? `<span class="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">Aktif</span>`
      : `<span class="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-bold">Nonaktif</span>`;

    return `
      <tr class="hover:bg-slate-900/40 transition">
        <td class="py-3 pr-3">
          <div class="flex items-center gap-1.5 flex-wrap">
            <p class="font-bold text-slate-100">${escapeHtml(u.name)}</p>
            ${isSelf ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-slate-700 text-slate-200 font-bold">ANDA</span>` : ''}
            ${isNew ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-300 font-bold">BARU</span>` : ''}
          </div>
          <p class="text-[11px] text-slate-400">${escapeHtml(u.email)}</p>
        </td>
        <td class="py-3 pr-3">
          ${roleBadge}
          ${u.pending_subs > 0 ? `<p class="text-[10px] text-amber-300 mt-1 font-semibold">${u.pending_subs} langganan pending</p>` : ''}
        </td>
        <td class="py-3 pr-3 text-slate-300">${escapeHtml(u.business_name || '-')}</td>
        <td class="py-3 pr-3 text-slate-400 whitespace-nowrap">${formatDate(u.created_at)}</td>
        <td class="py-3 pr-3">${statusBadge}</td>
        <td class="py-3 pr-3">
          <p class="font-extrabold text-amber-300">${u.token_balance} Token</p>
          <p class="text-[10px] text-slate-400">${u.video_count} video dibuat</p>
        </td>
        <td class="py-3 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5">
            <button onclick="quickGrantFromUserMgmt(${u.id}, '${escapeHtml(u.name)}')"
              class="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-bold">+ Token</button>
            ${!isSelf ? `
              <button onclick="toggleUserRole(${u.id}, '${isAdmin ? 'user' : 'admin'}')"
                class="px-2.5 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 font-semibold">
                ${isAdmin ? 'Jadikan User' : 'Jadikan Admin'}
              </button>
              <button onclick="toggleUserStatus(${u.id}, ${u.is_active ? 'false' : 'true'})"
                class="px-2.5 py-1.5 rounded-lg ${u.is_active ? 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-300' : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300'} font-semibold">
                ${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
              </button>
            ` : `<span class="text-[10px] text-slate-500 px-2">Akun Aktif</span>`}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

async function quickGrantFromUserMgmt(userId, userName) {
  const raw = prompt(`Masukkan jumlah token untuk ditambahkan ke ${userName} (gunakan tanda minus untuk mengurangi):`, '50');
  if (raw === null) return;
  const amount = Number(raw);
  if (!amount || Number.isNaN(amount)) {
    toast('Jumlah token tidak valid.', 'error');
    return;
  }
  try {
    const res = await api(`/api/admin/users/${userId}/grant-tokens`, {
      method: 'POST',
      body: { amount, description: 'Penyesuaian token dari Manajemen User' },
    });
    toast(res.message, 'success');
    await loadAdminUserManagement();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function toggleUserRole(userId, newRole) {
  const label = newRole === 'admin' ? 'Admin' : 'Pihak Luar (Creator)';
  if (!confirm(`Ubah role user ini menjadi ${label}?`)) return;
  try {
    const res = await api(`/api/admin/users/${userId}/role`, {
      method: 'PATCH',
      body: { role: newRole },
    });
    toast(res.message, 'success');
    await loadAdminUserManagement();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function toggleUserStatus(userId, isActive) {
  const label = isActive ? 'aktifkan' : 'nonaktifkan';
  if (!confirm(`Yakin ingin meng-${label} akun ini?`)) return;
  try {
    const res = await api(`/api/admin/users/${userId}/status`, {
      method: 'PATCH',
      body: { is_active: isActive },
    });
    toast(res.message, 'info');
    await loadAdminUserManagement();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ===================== WORKFLOW GUIDE CHART =====================
const GUIDE_STEPS = {
  a1: {
    title: 'Admin 1 — Login Dashboard Admin',
    badge: 'Akses: admin@cuankilat.ai',
    desc: 'Masuk sebagai Admin untuk mengakses Ringkasan KPI, Upload Foto Wajah, Upload Foto Produk, Kelola AI Dubbing, serta Persetujuan Langganan Token.',
    targetPage: 'admin-overview',
    adminOnly: true,
  },
  a2: {
    title: 'Admin 2 — Upload Foto Wajah AI (Talent / Presenter)',
    badge: 'Menu: Upload Foto Wajah',
    desc: 'Upload foto wajah presenter atau talent affiliate (JPG/PNG/WEBP). Foto wajah yang diupload langsung tersedia di AI Video Studio.',
    targetPage: 'admin-faces',
    adminOnly: true,
  },
  a3: {
    title: 'Admin 3 — Upload Foto Produk & USP',
    badge: 'Menu: Upload Foto Produk',
    desc: 'Upload foto produk lengkap dengan harga promo, kategori, dan keunggulan (USP). USP otomatis dipakai AI untuk membuat naskah iklan persuasif.',
    targetPage: 'admin-products',
    adminOnly: true,
  },
  a4: {
    title: 'Admin 4 — Setujui Langganan Token User',
    badge: 'Menu: Langganan & Token',
    desc: 'Verifikasi permintaan paket token dari pihak luar lalu klik "Setujui" (atau tambahkan token manual) agar saldo user bertambah dan bisa render video.',
    targetPage: 'admin-subs',
    adminOnly: true,
  },
  c1: {
    title: 'Creator 1 — Registrasi Akun Pihak Luar',
    badge: 'Saldo Awal: 0 Token',
    desc: 'Pihak luar mendaftar akun baru di halaman registrasi. Saldo awal adalah 0 token sehingga tombol generate video terkunci sampai berlangganan token.',
    targetPage: 'subscription',
    adminOnly: false,
  },
  c2: {
    title: 'Creator 2 — Ajukan Langganan Token ke Admin',
    badge: 'Menu: Langganan Token',
    desc: 'Pilih paket token (Starter 50 / Pro 200 / Agency 1000), isi metode & catatan pembayaran, lalu tunggu Admin menyetujui agar token masuk ke saldo Anda.',
    targetPage: 'subscription',
    adminOnly: false,
  },
  c3: {
    title: 'Creator 3 — Susun Konten di Studio AI',
    badge: 'Menu: Buat Video AI',
    desc: 'Pilih Foto Wajah AI + Foto Produk, klik "Buat Naskah AI" sesuai gaya iklan (UGC / Hard Selling / FOMO), pilih suara AI Dubbing Indonesia, lalu klik "Test Suara" secara gratis.',
    targetPage: 'studio',
    adminOnly: false,
  },
  c4: {
    title: 'Creator 4 — Generate Video (-10 Token) & Export',
    badge: 'Biaya: 10 Token / Video',
    desc: 'Klik "Generate Video Konten AI" (-10 token), putar preview dengan suara AI Dubbing MP3 & subtitle dinamis, lalu klik "Export Video (.webm)" atau unduh MP3 di Galeri Video.',
    targetPage: 'studio',
    adminOnly: false,
  },
};

function selectGuideStep(stepId) {
  const info = GUIDE_STEPS[stepId];
  if (!info) return;

  document.querySelectorAll('.guide-node').forEach((n) => {
    n.classList.remove('border-indigo-400', 'ring-2', 'ring-indigo-500/40', 'bg-indigo-950/40');
    n.classList.add('border-slate-800', 'bg-slate-900/90');
  });
  const active = document.getElementById(`guide-node-${stepId}`);
  if (active) {
    active.classList.remove('border-slate-800', 'bg-slate-900/90');
    active.classList.add('border-indigo-400', 'ring-2', 'ring-indigo-500/40', 'bg-indigo-950/40');
  }

  const badgeEl = document.getElementById('guide-detail-badge');
  const titleEl = document.getElementById('guide-detail-title');
  const descEl = document.getElementById('guide-detail-desc');
  const btnEl = document.getElementById('guide-detail-action');
  if (badgeEl) badgeEl.textContent = info.badge;
  if (titleEl) titleEl.textContent = info.title;
  if (descEl) descEl.textContent = info.desc;
  if (btnEl) {
    const canOpen = !info.adminOnly || state.user?.role === 'admin';
    if (canOpen) {
      btnEl.classList.remove('hidden');
      btnEl.onclick = () => navigate(info.targetPage);
    } else {
      btnEl.classList.add('hidden');
    }
  }
}

function setGuideFilter(role) {
  ['all', 'admin', 'creator'].forEach((r) => {
    const b = document.getElementById(`guide-btn-${r}`);
    if (!b) return;
    if (r === role) {
      b.className = 'px-3 py-1.5 rounded-lg font-bold bg-indigo-600 text-white transition';
    } else {
      b.className = 'px-3 py-1.5 rounded-lg font-semibold text-slate-400 hover:text-white transition';
    }
  });
  document.querySelectorAll('.guide-node').forEach((n) => {
    const match = role === 'all' || n.dataset.guideRole === role;
    n.style.opacity = match ? '1' : '0.25';
  });
}

// ===================== INITIALIZE =====================
window.addEventListener('DOMContentLoaded', () => {
  lucide.createIcons();
  if (state.token) {
    bootApp();
  }
});
