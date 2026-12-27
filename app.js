const $ = id => document.getElementById(id);
const MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.13/model/';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const uid = () => crypto.randomUUID();
const deviceId = load('deviceId', null) || uid(); save('deviceId', deviceId);
let config = load('config', null), pin = '', busy = false, ready = false;
const say = t => $('msg').textContent = t;

async function api(body) {
  const res = await fetch(API_URL, { method: 'POST', body: JSON.stringify({ deviceId, ...body }), signal: AbortSignal.timeout(30000) });
  return res.json();
}
// admin के अलावा बाकी phone को 24 घंटे में एक बार online permission चाहिए
const usable = () => config && (config.role === 'ADMIN' || (Date.now() - config.at < 864e5 && new Date(config.at).toDateString() === new Date().toDateString()));

async function refresh() {
  try {
    const r = await api({ action: 'config' });
    if (r.ok) { if (String(r.walls) !== String(config?.walls)) refCache = null; config = { ...r, at: Date.now() }; save('config', config); }
    else if (r.blocked) {
      config = null; localStorage.removeItem('config'); // face data हटाओ
      if (!load('registered', false)) {
        const name = prompt('इस phone का नाम लिखें (जैसे Kiosk 1)');
        if (name) { await api({ action: 'register', name }); save('registered', true); }
      }
      say(r.error);
    }
  } catch { /* offline: पुराना config चलेगा */ }
  const list = (config?.staff || []).map(s => new Option(s.name));
  $('leaveName').replaceChildren(...list);
  $('adminBtn').hidden = !!config && config.role !== 'ADMIN';
  status();
}
function status() {
  const n = load('queue', []).length;
  $('net').textContent = (navigator.onLine ? 'Online' : 'Offline') + (n ? ` | ${n} बाकी` : '');
}
async function flush() {
  const q = load('queue', []);
  if (!q.length) return;
  try {
    const r = await api({ action: 'sync', now: Date.now(), entries: q });
    if (r.ok) save('queue', load('queue', []).filter(e => !r.done.includes(e.id)));
  } catch { save('queue', load('queue', []).map(e => ({ ...e, offline: true }))); }
  status();
}

function grabBg() {
  const c = document.createElement('canvas'); c.width = BG_W; c.height = BG_H;
  const x = c.getContext('2d'); x.drawImage($('cam'), 0, 0, BG_W, BG_H);
  const px = x.getImageData(0, 0, BG_W, BG_H).data, gray = [];
  for (let i = 0; i < px.length; i += 4) gray.push(0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2]);
  return gray.map(Math.round);
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const views = () => (config?.walls || []).map(w => Array.from(atob(w), c => c.charCodeAt(0)));
let refCache = null, backMode = false;
const refs = () => refCache ||= views().flatMap(variants);
async function openCamera(facingMode) {
  $('cam').srcObject?.getTracks().forEach(t => t.stop());
  $('cam').srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 } } });
}
async function setBack(on) {
  await openCamera(on ? { exact: 'environment' } : 'user');
  backMode = on; document.body.classList.toggle('back', on);
  $('bgBtn').textContent = on ? '📸 Photo लें' : 'यह angle save करें (5 तक)';
}
const mins = t => { const p = t.split(':'); return +p[0] * 60 + +p[1]; };
// बड़ा message और बड़े बटन। समय पूरा होने पर null
function choose(title, text, buttons, seconds = 60) {
  return new Promise(done => {
    $('popTitle').textContent = title; $('popText').textContent = text;
    let timer;
    const close = v => { clearTimeout(timer); $('pop').hidden = true; done(v); };
    $('popBtns').replaceChildren(...buttons.map(t => {
      const b = document.createElement('button'); b.textContent = t; b.onclick = () => close(t); return b;
    }));
    $('pop').hidden = false;
    timer = setTimeout(() => close(null), seconds * 1000);
  });
}
function metres(a, set) {
  const k = Math.PI / 180;
  const h = Math.sin((a.lat - set.OfficeLat) * k / 2) ** 2 + Math.cos(a.lat * k) * Math.cos(set.OfficeLat * k) * Math.sin((a.lng - set.OfficeLng) * k / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}
// आज की entry: Sheet से, और offline हो तो इसी phone के record से
async function todayRecord(name) {
  const day = new Date().toDateString(), local = load('seen', {});
  const mine = local.day === day ? local[name] || {} : {};
  try { const r = await api({ action: 'today', name }); if (r.ok) return { in: r.in || mine.in, out: r.out || mine.out }; } catch {}
  return mine;
}
function remember(name, type, time) {
  const day = new Date().toDateString(); let s = load('seen', {});
  if (s.day !== day) s = { day };
  s[name] = { ...s[name], [type === 'IN' ? 'in' : 'out']: time }; save('seen', s);
}
const getLoc = () => new Promise(done => navigator.geolocation.getCurrentPosition(
  p => done({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
  () => done(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }));
async function faceNow() {
  if (backMode) throw new Error('पहले Photo लें या Admin बंद करें।');
  if (!ready) throw new Error('Camera अभी तैयार नहीं है।');
  const opt = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 });
  let all = [];
  for (let i = 0; i < 8 && all.length !== 1; i++) {
    all = await faceapi.detectAllFaces($('cam'), opt).withFaceLandmarks().withFaceDescriptors();
    if (all.length !== 1) await wait(250);
  }
  if (all.length !== 1) throw new Error(all.length ? 'Camera में एक ही व्यक्ति रहे।' : 'चेहरा नहीं मिला। चेहरा गोल घेरे में रखें और रोशनी सामने से लें।');
  const v = $('cam'), b = all[0].detection.box;
  return { face: Array.from(all[0].descriptor), bg: edges(grabBg()),
    box: { x: b.x / v.videoWidth, y: b.y / v.videoHeight, w: b.width / v.videoWidth, h: b.height / v.videoHeight } };
}
async function checkWall(shot) {
  if (!views().length) throw new Error('पहले Admin से इस phone का Background save कराएँ।');
  if (refs().some(ref => bgScore(ref, shot.bg, shot.box) >= BG_MIN)) return;
  if (config.role !== 'ADMIN') throw new Error('Office की दीवार नहीं मिली। तय जगह पर खड़े होकर दोबारा scan करें।');
  const p = prompt('Office की दीवार नहीं मिली। Admin PIN से अनुमति दें, या Cancel करें');
  if (!p) throw new Error('तय जगह पर खड़े होकर दोबारा कोशिश करें।');
  const r = await api({ action: 'checkPin', pin: p });
  if (!r.ok) throw new Error(r.error);
}
function match(face) {
  const r = config.staff.map(s => ({ name: s.name, d: Math.hypot(...s.face.map((v, i) => v - face[i])) })).sort((a, b) => a.d - b.d);
  // दूरी कम = ज़्यादा मिलता चेहरा। दो लोग बहुत पास हों तो reject
  return r[0] && r[0].d < 0.5 && (!r[1] || r[1].d - r[0].d > 0.05) ? r[0].name : null;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  try { await fn(); } catch (e) { say(e.message); }
  busy = false;
}
const scan = () => run(async () => {
  if (!usable()) { await refresh(); if (!usable()) throw new Error('Permission check के लिए internet चालू करें।'); }
  say('पहचान रहे हैं…');
  const shot = await faceNow();
  const name = match(shot.face);
  if (!name) throw new Error('पहचान नहीं हुई। दोबारा कोशिश करें।');
  await checkWall(shot);
  // time उसी पल का जब scan हुआ
  const ts = Date.now(), time = new Date(ts).toTimeString().slice(0, 5), set = config.settings;
  say(`${name}: जाँच रहे हैं…`);
  const loc = await getLoc();
  if (config.role !== 'ADMIN' && set.OfficeLat && (!loc || metres(loc, set) - loc.acc > +(set.RadiusM || 150)))
    throw new Error(loc ? 'आप office से बाहर हैं, attendance नहीं लगेगी।' : 'Location नहीं मिली। GPS चालू करके दोबारा scan करें।');
  const rec = await todayRecord(name);
  let type = 'IN', reason = '';
  if (!rec.in) {
    if (rec.out || new Date(ts).getHours() >= 12) {
      const a = await choose(name, `अभी ${time} बजे हैं और आज की In entry नहीं है। आप आ रहे हैं या जा रहे हैं?`, ['आ रहा हूँ', 'जा रहा हूँ', 'रद्द करें']);
      if (a !== 'आ रहा हूँ' && a !== 'जा रहा हूँ') return say('कुछ save नहीं हुआ।');
      if (a === 'जा रहा हूँ') type = 'OUT';
    }
  } else {
    const a = await choose(name, `आपका In ${rec.in} पर save है${rec.out ? `, Out ${rec.out} पर` : ''}। क्या आप अभी जा रहे हैं?`, ['हाँ, जा रहा हूँ', 'नहीं, गलती से scan हुआ']);
    if (a !== 'हाँ, जा रहा हूँ') return say('कुछ नहीं बदला।');
    type = 'OUT';
  }
  if (type === 'OUT' && set.OutTime && mins(time) < mins(set.OutTime)) {
    reason = await choose('⚠️ अभी छुट्टी का समय नहीं हुआ', `${name}, छुट्टी ${set.OutTime} बजे है। कारण चुनें और office में सूचना देकर जाएँ।`,
      ['तबीयत खराब', 'घर का काम', 'School का काम', 'अन्य कारण', 'रद्द करें'], 90);
    if (!reason || reason === 'रद्द करें') return say('कुछ save नहीं हुआ।');
  }
  save('queue', [...load('queue', []), { id: uid(), name, type, ts, loc, reason, offline: !navigator.onLine }]);
  remember(name, type, time);
  say(`${name}: ${type} ${time} ✓`);
  flush();
  const late = type === 'IN' && set.InTime ? mins(time) - mins(set.InTime) : 0;
  if (late > +(set.GraceMin || 0))
    await choose('⚠️ आप देर से आए हैं', `${name}, In ${time} save हो गया है, पर आप ${late} minute late हैं। कृपया समय पर आएँ।`, ['ठीक है'], 15);
  else await choose(`✓ ${type} ${time}`, `${name}, आपकी attendance save हो गई।`, ['ठीक है'], 4);
});
async function admin(body) {
  const r = await api({ pin, ...body });
  if (!r.ok) throw new Error(r.error);
  return r;
}
const dayNow = () => new Date().toLocaleDateString('en-CA');
function el(tag, text) { const e = document.createElement(tag); e.textContent = text; return e; }
function button(text, fn) { const b = el('button', text); b.onclick = () => run(fn); return b; }
// Office Staff list: हर staff, उसका phone, Activate / Deactivate
async function showDevices() {
  const r = await admin({ action: 'devices' });
  const phones = r.devices.filter(d => d[3] !== 'ADMIN');
  const free = phones.filter(d => !d[2]);
  const set = async (d, owner, active, validUntil) => {
    await admin({ action: 'setDevice', target: d[0], owner, active, validUntil });
    await showDevices(); say('Save हो गया ✓');
  };
  $('devs').replaceChildren(...r.staff.filter(String).map(name => {
    const box = el('div', ''); box.className = 'dev';
    const mine = phones.filter(d => d[2] === name);
    if (!mine.length) {
      box.append(el('div', `${name}: 📵 Phone जुड़ा नहीं`));
      if (free.length) {
        const pick = el('select', ''); pick.append(...free.map(d => new Option(d[1], d[0])));
        box.append(pick, button('Phone जोड़ें', () => set(free.find(d => d[0] === pick.value), name, false, '')));
      }
    }
    mine.forEach(d => {
      const on = d[4] === 'YES' && (!d[5] || d[5] >= dayNow());
      box.append(el('div', `${name} (${d[1]}): ${on ? '🟢 Active' + (d[5] ? ' · ' + d[5] + ' तक' : '') : '⚪ बंद'}`));
      box.append(on ? button('Deactivate', () => set(d, name, false, '')) : button('Activate', async () => {
        const a = await choose(name, 'कब तक authority देनी है?', ['आज के लिए', 'तारीख तक', 'जब तक मैं बंद न करूँ', 'रद्द करें']);
        if (!a || a === 'रद्द करें') return;
        let until = a === 'आज के लिए' ? dayNow() : '';
        if (a === 'तारीख तक') {
          $('popDate').value = dayNow(); $('popDate').min = dayNow(); $('popDate').hidden = false;
          const ok = await choose(name, 'आखिरी तारीख चुनें', ['ठीक है', 'रद्द करें']);
          $('popDate').hidden = true;
          until = $('popDate').value;
          if (ok !== 'ठीक है' || !until || until < dayNow()) return say('कुछ नहीं बदला।');
        }
        await set(d, name, true, until);
      }));
      const unlink = button('Phone हटाएँ', () => set(d, '', false, '')); unlink.className = 'line';
      box.append(unlink);
    });
    return box;
  }));
  if (free.length) $('devs').append(el('p', 'बिना नाम वाले phone: ' + free.map(d => d[1]).join(', ')));
}
$('scanBtn').onclick = scan;
$('adminBtn').onclick = () => run(async () => {
  pin = prompt('Admin PIN') || '';
  await admin({ action: 'checkPin' });
  $('admin').hidden = false; document.body.classList.add('adm'); scrollTo(0, 0); await showDevices(); say('Admin खुला है।');
});
$('closeBtn').onclick = async () => { if (backMode) await setBack(false); pin = ''; $('admin').hidden = true; document.body.classList.remove('adm'); say('तैयार'); };
$('enrollBtn').onclick = () => run(async () => {
  if (!$('name').value.trim() || !$('consent').checked) throw new Error('नाम लिखें और सहमति पर tick करें।');
  const shots = [];
  for (let i = 1; i <= 3; i++) { say(`Sample ${i}/3: सामने देखें`); await wait(900); shots.push((await faceNow()).face); }
  const face = shots[0].map((_, i) => (shots[0][i] + shots[1][i] + shots[2][i]) / 3);
  await admin({ action: 'enroll', name: $('name').value, consent: true, face });
  await refresh(); say('Staff save हो गया ✓'); $('name').value = ''; $('consent').checked = false;
});
// background खाली (बिना किसी व्यक्ति के) save होता है
$('bgBtn').onclick = () => run(async () => {
  if (views().length >= 5) throw new Error('5 angle save हो चुके हैं। पहले सब हटाएँ।');
  if (!ready) throw new Error('Camera अभी तैयार नहीं है।');
  if (!backMode) {
    try { await setBack(true); } catch { await setBack(false); throw new Error('Back camera नहीं खुला।'); }
    return say('Back camera को दीवार की तरफ़ करें, फिर "Photo लें" दबाएँ।');
  }
  const gray = grabBg(), e = edges(gray);
  if (bgScore(e, e) < BG_MIN) throw new Error('दीवार बहुत सादी या अंधेरी है। दोबारा रखें।');
  await setBack(false);
  await admin({ action: 'addWall', image: btoa(String.fromCharCode(...gray)) });
  await refresh(); say(`Angle ${config.walls.length}/5 save हो गया ✓ (सब phones के लिए)`);
});
$('bgClear').onclick = () => run(async () => {
  await admin({ action: 'clearWall' }); await refresh(); say('सब angle हट गए। नए save करें।');
});
$('officeBtn').onclick = () => run(async () => {
  say('Office की location ले रहे हैं…');
  const loc = await getLoc();
  if (!loc) throw new Error('Location नहीं मिली। Phone का GPS चालू करें।');
  await admin({ action: 'setOffice', ...loc }); say(`Office location save हुई (±${Math.round(loc.acc)} m) ✓`);
});
$('leaveBtn').onclick = () => run(async () => {
  await admin({ action: 'leave', name: $('leaveName').value }); await refresh(); say('Leave लग गई।');
});

(async () => {
  setInterval(() => $('clock').textContent = new Date().toTimeString().slice(0, 5), 1000);
  addEventListener('online', () => { flush(); refresh(); }); addEventListener('offline', status);
  setInterval(() => { flush(); refresh(); }, 60000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  navigator.storage?.persist?.();
  await refresh(); flush();
  try {
    await Promise.all(['tinyFaceDetector', 'faceLandmark68Net', 'faceRecognitionNet'].map(n => faceapi.nets[n].loadFromUri(MODELS)));
    await openCamera('user');
    ready = true;
    if (config) say('तैयार। Scan दबाएँ।');
  } catch (e) { say('Camera या face model नहीं खुला: ' + e.message); }
})();
