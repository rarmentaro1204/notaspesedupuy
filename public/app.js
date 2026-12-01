(() => {
const CATEGORIES = ['Trasporti', 'Carburante', 'Pedaggi', 'Taxi', 'Parcheggio', 'Hotel', 'Pasti', 'Altro'];
const PAYMENTS = ['Carta Aziendale', 'Carta Personale', 'Contanti', 'Bonifico'];
const MAX_ROWS = 15;   // righe del modulo (14-28)
const REASONS = ['Fattura', 'Pagamento senza scontrino'];   // giustificativo quando non c'è la foto

const $app = document.getElementById('app'), $who = document.getElementById('who'), $title = document.getElementById('title');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const eur = n => Number(n || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const dIt = iso => iso ? iso.split('-').reverse().join('/') : '';
const val = id => document.getElementById(id).value;
const toast = m => { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 4000); };
const num = v => { if (v === '' || v == null) return null; const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(Date.parse(s));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ls = { get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: k => { try { localStorage.removeItem(k); } catch {} } };

// ================= comunicazione col server =================
class AuthError extends Error {}
async function api(path, { method = 'GET', body, raw } = {}) {
  let r;
  try {
    r = await fetch('api' + path, { method, headers: { Authorization: 'Bearer ' + ls.get('ns_token'), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('Connessione assente: riprova quando hai rete'); }
  if (r.status === 401) { ls.del('ns_token'); throw new AuthError((await r.json().catch(() => ({}))).error || 'Accesso scaduto'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Errore ${r.status}`);
  if (raw) return r;
  return r.status === 204 ? null : r.json();
}
const photos = new Map();
const getPhoto = async e => {
  if (!e.has_photo) return null;
  if (!photos.has(e.id)) photos.set(e.id, await (await api(`/expenses/${e.id}/photo`, { raw: true })).blob());
  return photos.get(e.id);
};
// ogni schermata passa da qui: se l'accesso è scaduto si torna al codice
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { if (e instanceof AuthError) return viewLogin(e.message); throw e; } };

// ================= viste =================
function setHeader(title, back) {
  $title.innerHTML = back ? `<button class="link" style="color:#fff;font-size:18px" id="back">← ${esc(title)}</button>` : esc(title);
  if (back) document.getElementById('back').onclick = back;
  $who.innerHTML = ls.get('ns_name') && !back ? `<span class="who-name">${esc(ls.get('ns_name'))}</span><button id="out">Esci</button>` : '';
  const o = document.getElementById('out'); if (o) o.onclick = () => { if (confirm('Uscire? Le note spese restano salvate: per rientrare serve il tuo codice.')) { ls.del('ns_token'); viewLogin(); } };
}
// Barra azioni in basso: pulsante principale + (facoltativo) pulsante secondario
const fab = (label, fn, extras = []) => {
  const bar = document.createElement('div'); bar.className = 'fabbar';
  const b = document.createElement('button'); b.className = 'btn fab'; b.textContent = label; b.onclick = fn; bar.append(b);
  for (const extra of extras) { const x = document.createElement('button'); x.className = 'btn sec fabsec'; x.id = extra.id; x.textContent = extra.label; x.onclick = extra.fn; bar.append(x); }
  $app.append(bar);
};
const thumb = e => e.has_photo ? `<img alt="Scontrino" id="img${e.id}">` : '<div class="noimg">Senza foto</div>';
const reasonBadge = e => e.has_photo ? '' : `<br><span class="badge warn">${esc(e.reason || 'Senza foto')}</span>`;
const total = t => t.expenses.reduce((s, e) => s + e.amount, 0);

// ================= accesso =================
// Login Microsoft (Entra ID): flusso "authorization code + PKCE" per app a pagina singola. Il server controlla poi la firma del token.
let cfg = null;
const loadCfg = async () => cfg ??= await fetch('api/config').then(r => r.json()).catch(() => ({ microsoft: null }));
const msRedirect = () => location.origin + location.pathname.replace(/index\.html$/, '');
const rand = n => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = async v => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function msStart() {
  const m = (await loadCfg()).microsoft;
  const st = { verifier: rand(48), state: rand(24), nonce: rand(24), redirect: msRedirect() };
  try { sessionStorage.setItem('ns_ms', JSON.stringify(st)); } catch { throw new Error('Il browser non permette l\'accesso: disattiva la navigazione privata'); }
  const u = new URL(`https://login.microsoftonline.com/${m.tenantId}/oauth2/v2.0/authorize`);
  u.search = new URLSearchParams({ client_id: m.clientId, response_type: 'code', redirect_uri: st.redirect, response_mode: 'query', scope: 'openid profile email',
    state: st.state, nonce: st.nonce, code_challenge: await sha256(st.verifier), code_challenge_method: 'S256', prompt: 'select_account' });
  location.assign(u);
}
// Al ritorno da Microsoft la pagina si riapre con ?code=…&state=…: scambia il codice con il token e lo porta al nostro server.
async function msCallback() {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return null;
  let saved = null; try { saved = JSON.parse(sessionStorage.getItem('ns_ms') || 'null'); sessionStorage.removeItem('ns_ms'); } catch {}
  history.replaceState(null, '', (saved && saved.redirect) || msRedirect());   // toglie il codice dall'indirizzo
  if (!saved || saved.state !== q.get('state')) throw new Error('Accesso Microsoft interrotto: riprova.');
  if (q.has('error')) throw new Error(q.get('error_description') || q.get('error'));
  const m = (await loadCfg()).microsoft;
  const tr = await fetch(`https://login.microsoftonline.com/${m.tenantId}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: m.clientId, grant_type: 'authorization_code', code: q.get('code'), redirect_uri: saved.redirect, code_verifier: saved.verifier, scope: 'openid profile email' }) })
    .catch(() => { throw new Error('Connessione assente'); });
  const tj = await tr.json().catch(() => ({}));
  if (!tr.ok || !tj.id_token) {
    const d = tj.error_description || '';
    throw new Error(/AADSTS9002326|AADSTS50194|redirect/i.test(d) ? 'Configurazione Microsoft da correggere: l\'app deve essere registrata come "Single-page application" con questo indirizzo come Redirect URI.' : (d.split('\r\n')[0] || 'Accesso Microsoft non riuscito'));
  }
  const r = await fetch('api/login/microsoft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id_token: tj.id_token, nonce: saved.nonce }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Errore ' + r.status);
  return j;
}

function viewLogin(msg) {
  setHeader('Nota Spese');
  $app.innerHTML = `<div class="login"><img class="logo" src="icon-192.png" alt=""><h2>Note spese di trasferta</h2>
    ${msg ? `<p style="color:var(--err)" role="alert">${esc(msg)}</p>` : ''}
    <div id="msbox"></div>
    <p class="mut" id="codehint">Inserisci il tuo codice personale.</p>
    <input id="code" type="password" autocomplete="off" autocapitalize="off" inputmode="text" placeholder="Codice">
    <div class="actions" style="margin-top:14px"><button class="btn" id="go">Entra</button></div></div>`;
  const go = async () => {
    const b = document.getElementById('go'); b.disabled = true;
    try {
      const r = await (await fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: val('code').trim() }) }).catch(() => { throw new Error('Connessione assente'); }));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Errore ' + r.status);
      ls.set('ns_token', j.token); ls.set('ns_name', j.name); viewDashboard();
    } catch (e) { toast(e.message); b.disabled = false; }
  };
  document.getElementById('go').onclick = go;
  document.getElementById('code').onkeydown = e => { if (e.key === 'Enter') go(); };
  // pulsante Microsoft: compare solo se l'amministratore IT ha configurato l'app (AZURE_CLIENT_ID / AZURE_TENANT_ID)
  loadCfg().then(c => {
    if (!c.microsoft || !document.getElementById('msbox')) return;
    document.getElementById('msbox').innerHTML = `<button class="btn ms" id="msgo"><svg width="20" height="20" viewBox="0 0 21 21" aria-hidden="true"><rect width="10" height="10" fill="#f25022"/><rect x="11" width="10" height="10" fill="#7fba00"/><rect y="11" width="10" height="10" fill="#00a4ef"/><rect x="11" y="11" width="10" height="10" fill="#ffb900"/></svg>Accedi con Microsoft</button><div class="or"><span>oppure</span></div>`;
    document.getElementById('codehint').textContent = 'Usa il tuo codice personale.';
    document.getElementById('msgo').onclick = async ev => { ev.target.disabled = true; try { await msStart(); } catch (e) { toast(e.message); ev.target.disabled = false; } };
  });
}

const viewDashboard = guard(async () => {
  setHeader('Le mie note spese');
  $app.innerHTML = '<div class="empty">Caricamento…</div>';
  let trips;
  try { trips = await api('/trips'); } catch (e) { if (e instanceof AuthError) throw e; $app.innerHTML = `<div class="empty">${esc(e.message)}<br><button class="link" id="retry">Riprova</button></div>`; document.getElementById('retry').onclick = viewDashboard; return; }
  const hello = `<div class="hello">Ciao, ${esc(ls.get('ns_name'))}</div>`;
  $app.innerHTML = hello + (trips.length ? '<div class="cards" id="trips"></div>' : '<div class="empty">Nessuna nota spese.<br>Creane una con il pulsante qui sotto.</div>');
  for (const t of trips) {
    const c = document.createElement('div'); c.className = 'card click';
    c.innerHTML = `<div class="row"><span class="big">${esc(t.destination)}</span><span class="badge ${t.status === 'closed' ? 'closed' : ''}">${t.status === 'closed' ? 'Chiusa' : 'In corso'}</span></div>
      <div class="mut">${dIt(t.date_from)} → ${dIt(t.date_to)}${t.client ? ' · ' + esc(t.client) : ''}</div>
      <div class="row" style="margin-top:10px"><span class="mut">${t.n_expenses} giustificativi</span><span class="money">${eur(t.total)}</span></div>`;
    c.onclick = () => viewTrip(t.id);
    document.getElementById('trips').append(c);
  }
  fab('+ Nuova nota spese', viewNewTrip);
});

function tripForm(t = {}) {
  return `<label>Luogo della trasferta *</label><input id="f_dest" value="${esc(t.destination)}" placeholder="es. Monaco di Baviera" autocomplete="off">
    <label>Cliente / Evento</label><input id="f_client" value="${esc(t.client)}" placeholder="es. Fiera Productronica" autocomplete="off">
    <div class="grid2"><div><label>Dal *</label><input id="f_from" type="date" value="${esc(t.date_from)}"></div><div><label>Al *</label><input id="f_to" type="date" value="${esc(t.date_to)}"></div></div>`;
}
const readTripForm = () => ({ destination: val('f_dest'), client: val('f_client'), date_from: val('f_from'), date_to: val('f_to') });

function viewNewTrip() {
  setHeader('Nuova nota spese', viewDashboard);
  $app.innerHTML = `<div class="card narrow">${tripForm({ date_from: today(), date_to: today() })}<div class="actions" style="margin-top:16px"><button class="btn" id="save">Crea nota spese</button></div></div>`;
  document.getElementById('save').onclick = guard(async ev => {
    ev.target.disabled = true;
    try { const t = await api('/trips', { method: 'POST', body: readTripForm() }); viewTrip(t.id); }
    catch (e) { if (e instanceof AuthError) throw e; toast(e.message); ev.target.disabled = false; }
  });
}

const viewTrip = guard(async id => {
  setHeader('Trasferta', viewDashboard);
  $app.innerHTML = '<div class="empty">Caricamento…</div>';
  let t;
  try { t = await api('/trips/' + id); } catch (e) { if (e instanceof AuthError) throw e; toast(e.message); return viewDashboard(); }
  const open = t.status === 'open';
  $app.innerHTML = `<div class="split">
    <div class="card summary"><div class="row"><span class="big">${esc(t.destination)}</span><span class="badge ${open ? '' : 'closed'}">${open ? 'In corso' : 'Chiusa'}</span></div>
      <div class="mut">${dIt(t.date_from)} → ${dIt(t.date_to)}${t.client ? ' · ' + esc(t.client) : ''}</div>
      <div class="row" style="margin-top:12px"><span class="mut">Totale spese · ${t.expenses.length}/${MAX_ROWS} righe</span><span class="money big">${eur(total(t))}</span></div>
      ${open ? '<button class="link" id="edit">Modifica dati trasferta</button>' : ''}</div>
    <div class="list" id="explist"></div><div class="tools" id="tools"></div></div>`;
  const list = document.getElementById('explist'), tools = document.getElementById('tools');
  if (!t.expenses.length) list.innerHTML = '<div class="empty">Nessun giustificativo.<br>Fotografa il primo scontrino.</div>';
  for (const e of t.expenses) {
    const c = document.createElement('div'); c.className = 'card exp';
    c.innerHTML = `${thumb(e)}<div><div class="t">${esc(e.description || e.category)}</div>
      <div class="mut">${dIt(e.date)} · ${esc(e.category)} · ${esc(e.payment)}${e.notes ? '<br>' + esc(e.notes) : ''}${reasonBadge(e)}</div></div>
      <div class="amt"><span class="money">${eur(e.amount)}</span>${open ? `<button class="link del" data-del="${e.id}">Elimina</button>` : ''}</div>`;
    list.append(c);
    if (open) { c.classList.add('click'); c.onclick = ev => { if (ev.target.closest('[data-del], img')) return; editReceipt(t, e); }; }
    getPhoto(e).then(b => { const i = document.getElementById('img' + e.id); if (i && b) { i.src = URL.createObjectURL(b); i.onclick = () => showPhoto(b); } }).catch(() => {});
  }
  $app.querySelectorAll('[data-del]').forEach(b => b.onclick = guard(async () => {
    if (!confirm('Eliminare questa spesa e la sua foto?')) return;
    try { await api('/expenses/' + b.dataset.del, { method: 'DELETE' }); viewTrip(id); } catch (e) { if (e instanceof AuthError) throw e; toast(e.message); }
  }));
  if (open) {
    document.getElementById('edit').onclick = () => editTrip(t);
    tools.innerHTML = `<div class="card"><b>Rimborso chilometrico</b> <span class="mut">(facoltativo)</span>
      <div class="grid2" style="margin-top:10px"><div><label>Tariffa €/Km</label><input id="km_rate" inputmode="decimal" value="${t.km_rate ?? ''}"></div>
      <div><label>Km percorsi</label><input id="km" inputmode="decimal" value="${t.km ?? ''}"></div></div></div>
      <div class="actions"><button class="btn sec" id="close" ${t.expenses.length ? '' : 'disabled'}>Chiudi trasferta e genera Excel</button><button class="btn danger" id="del">Elimina nota spese</button></div>`;
    document.getElementById('close').onclick = guard(async ev => {
      const kr = num(val('km_rate')), km = num(val('km'));
      if ([kr, km].some(v => v != null && !(v >= 0))) return toast('Km o tariffa non validi');
      ev.target.disabled = true;
      try { await api('/trips/' + id, { method: 'PATCH', body: { km_rate: kr, km } }); await api(`/trips/${id}/close`, { method: 'POST' }); viewTrip(id); }
      catch (e) { if (e instanceof AuthError) throw e; toast(e.message); ev.target.disabled = false; }
    });
    document.getElementById('del').onclick = guard(async () => {
      if (!confirm("Eliminare l'intera nota spese?")) return;
      try { await api('/trips/' + id, { method: 'DELETE' }); viewDashboard(); } catch (e) { if (e instanceof AuthError) throw e; toast(e.message); }
    });
    fab('+  Aggiungi giustificativo', () => addReceipt(t, 'camera'), [
      { id: 'gallery', label: 'Dalla galleria', fn: () => addReceipt(t, 'gallery') },   // foto già scattata o file salvato sul dispositivo
      { id: 'nophoto', label: 'Senza foto', fn: () => addReceipt(t, 'none') }]);
  } else {
    tools.innerHTML = `<div class="card mut">Trasferta chiusa: l'amministrazione la vede già. Scarica l'Excel, controllalo, modificalo se serve e firmalo.</div>
      <div class="actions"><button class="btn" id="xl">⬇ Scarica Excel</button><button class="btn" id="zp">⬇ Scarica foto scontrini (ZIP)</button><button class="btn sec" id="reopen">Riapri trasferta</button></div>`;
    const run = (bid, fn) => document.getElementById(bid).onclick = guard(async ev => {
      ev.target.disabled = true; try { await fn(); } catch (e) { if (e instanceof AuthError) throw e; toast('Errore: ' + e.message); } ev.target.disabled = false;
    });
    run('xl', async () => NS.deliver(await NS.buildExcel(t), `Nota_Spese_${NS.baseName(t)}.xlsx`));
    run('zp', async () => NS.deliver(await NS.buildZip(t, getPhoto), `Scontrini_${NS.baseName(t)}.zip`));
    run('reopen', async () => { await api(`/trips/${id}/reopen`, { method: 'POST' }); viewTrip(id); });
  }
});

function showPhoto(b) {
  const el = document.createElement('div'); el.className = 'sheet viewer';
  el.innerHTML = `<button class="link" id="c">← Chiudi</button><img src="${URL.createObjectURL(b)}" alt="Scontrino">`;
  const close = () => { el.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey); document.body.append(el);
  el.querySelector('#c').onclick = close; el.onclick = e => { if (e.target === el) close(); };
}

function editTrip(t) {
  setHeader('Modifica trasferta', () => viewTrip(t.id));
  $app.innerHTML = `<div class="card narrow">${tripForm(t)}<div class="actions" style="margin-top:16px"><button class="btn" id="save">Salva</button></div></div>`;
  document.getElementById('save').onclick = guard(async () => {
    try { await api('/trips/' + t.id, { method: 'PATCH', body: readTripForm() }); viewTrip(t.id); } catch (e) { if (e instanceof AuthError) throw e; toast(e.message); }
  });
}

// ================= aggiungi giustificativo: fotocamera → dati a mano =================
// mode: 'camera' = apre la fotocamera · 'gallery' = sceglie una foto/immagine già presente sul dispositivo · 'none' = nessuna foto
function addReceipt(t, mode = 'camera') {
  if (t.expenses.length >= MAX_ROWS) return toast(`Il modulo ha spazio per ${MAX_ROWS} spese: apri una nuova nota spese.`);
  if (mode === 'none') return receiptSheet(t, null);   // fattura o pagamento senza scontrino: nessuna foto
  pickPhoto(mode, p => receiptSheet(t, p));
}
// Sceglie/scatta una foto e la comprime; poi chiama cb({blob, dataUrl})
function pickPhoto(mode, cb) {
  // L'input deve stare nella pagina: su iPhone (soprattutto dalla home) un input non agganciato viene eliminato prima che arrivi la foto.
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*';
  if (mode === 'camera') inp.setAttribute('capture', 'environment');   // fotocamera posteriore; senza "capture" si apre la galleria / i file
  inp.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;width:1px;height:1px';
  document.body.append(inp);
  inp.addEventListener('change', async () => {
    const f = inp.files[0]; inp.remove();
    if (!f) return;
    try { cb(await shrink(f)); } catch (e) { toast('Immagine non leggibile: ' + e.message + '. Sono ammesse foto/immagini (JPG, PNG); per un PDF usa «Senza foto» → Fattura.'); }
  });
  inp.addEventListener('cancel', () => inp.remove());
  inp.click();
}
async function loadImage(file) {
  try { const b = await createImageBitmap(file, { imageOrientation: 'from-image' }); return { src: b, w: b.width, h: b.height }; } catch {}
  const url = URL.createObjectURL(file); const img = new Image(); img.src = url;
  try { await img.decode(); } catch { throw new Error('formato immagine non supportato'); }
  URL.revokeObjectURL(url); return { src: img, w: img.naturalWidth, h: img.naturalHeight };
}
// ridimensiona (max 1600px) e comprime: scontrino leggibile, ~300 KB, entra nei limiti del server. Restituisce {blob, dataUrl}
async function shrink(file, max = 1600) {
  const im = await loadImage(file);
  const k = Math.min(1, max / Math.max(im.w, im.h));
  const c = document.createElement('canvas'); c.width = Math.round(im.w * k); c.height = Math.round(im.h * k);
  c.getContext('2d').drawImage(im.src, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL('image/jpeg', 0.82);
  if (!dataUrl.startsWith('data:image/jpeg')) throw new Error('compressione fallita');
  return { dataUrl, blob: await (await fetch(dataUrl)).blob() };
}

// Apre una spesa già salvata: dati modificabili e foto caricata visibile (tocca per ingrandirla)
const editReceipt = guard(async (t, e) => {
  let blob = null;
  try { blob = await getPhoto(e); } catch (err) { if (err instanceof AuthError) throw err; toast('Foto non caricata: ' + err.message); }
  receiptSheet(t, blob ? { blob } : null, e);
});

function receiptSheet(t, photo, exp) {
  const s = exp ? { category: exp.category, reason: exp.reason || null, payment: exp.payment } : { category: null, reason: null, payment: PAYMENTS.includes(ls.get('ns_lastpay')) ? ls.get('ns_lastpay') : null };
  const d0 = exp ? exp.date : today() >= t.date_from && today() <= t.date_to ? today() : t.date_from;
  const title = exp ? 'Modifica giustificativo' : photo ? 'Nuovo giustificativo' : 'Spesa senza foto', okLabel = exp ? 'Salva modifiche' : photo ? 'Salva giustificativo' : 'Salva spesa';
  const el = document.createElement('div'); el.className = 'sheet';
  el.innerHTML = `<div class="dlg" role="dialog" aria-modal="true" aria-label="${title}">
    <div class="dlg-head"><b class="big">${title}</b><button class="link" id="x">Annulla</button></div>
    <div class="dlg-body">
      <div class="dlg-photo" id="photoarea"></div>
      <div class="dlg-form">
        <label>Tipologia di spesa *</label>
        <div class="chips">${CATEGORIES.map(c => `<button type="button" class="chip${c === s.category ? ' on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>
        <div class="grid2"><div><label>Data *</label><input id="r_date" type="date" value="${d0}"></div>
          <div><label>Importo € *</label><input id="r_amt" inputmode="decimal" placeholder="0,00" value="${exp ? Number(exp.amount).toFixed(2).replace('.', ',') : ''}"></div></div>
        <label>Metodo di pagamento *</label>
        <div class="chips">${PAYMENTS.map(p => `<button type="button" class="chip${p === s.payment ? ' on' : ''}" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div>
        <label>Descrizione</label><input id="r_desc" autocomplete="off" placeholder="es. Pranzo con cliente" value="${esc(exp?.description)}">
        <label>Note</label><input id="r_notes" autocomplete="off" placeholder="es. importo originale 45 CHF" value="${esc(exp?.notes)}">
      </div>
    </div>
    <div class="dlg-foot"><button class="btn" id="ok" disabled>${okLabel}</button></div></div>`;
  document.body.append(el);
  const q = id => el.querySelector('#' + id);
  let cur = photo;   // foto attuale della spesa: {blob} (già salvata) · {blob, dataUrl} (nuova) · null (senza foto)
  const photoArea = () => {
    const pv = cur ? `<img class="preview" id="pv" src="${URL.createObjectURL(cur.blob)}" alt="Scontrino"><div class="mut">Tocca la foto per ingrandirla</div>`
      : `<div class="card"><label>Giustificativo *</label>
          <div class="chips wide">${REASONS.map(r => `<button type="button" class="chip${r === s.reason ? ' on' : ''}" data-r="${esc(r)}">${esc(r)}</button>`).join('')}</div>
          <div class="mut" style="margin-top:10px">Per spese senza foto dello scontrino: questa scelta comparirà nella colonna «Giustificativo» dell'Excel.</div></div>`;
    const tools = !exp ? '' : `<div class="chips" style="margin-top:10px"><button type="button" class="chip" id="ph_cam">${cur ? 'Nuova foto' : 'Scatta foto'}</button><button type="button" class="chip" id="ph_gal">Dalla galleria</button>${cur ? '<button type="button" class="chip" id="ph_del">Rimuovi foto</button>' : ''}</div>`;
    q('photoarea').innerHTML = pv + tools;
    if (cur) q('pv').onclick = () => showPhoto(cur.blob);
    el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { s.reason = b.dataset.r; el.querySelectorAll('[data-r]').forEach(x => x.classList.toggle('on', x === b)); refresh(); });
    if (exp) {
      const set = p => { cur = p; photoArea(); refresh(); };
      q('ph_cam').onclick = () => pickPhoto('camera', set); q('ph_gal').onclick = () => pickPhoto('gallery', set);
      if (cur) q('ph_del').onclick = () => { if (confirm('Togliere la foto da questa spesa? Dovrai indicare il giustificativo (fattura o pagamento senza scontrino).')) set(null); };
    }
  };
  const refresh = () => { q('ok').disabled = !((cur || s.reason) && s.category && s.payment && q('r_date').value && num(q('r_amt').value) > 0); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.viewer')) closeSheet(); };
  const closeSheet = () => { el.remove(); document.removeEventListener('keydown', onKey); };
  document.addEventListener('keydown', onKey);
  q('x').onclick = closeSheet;
  el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { s.category = b.dataset.c; el.querySelectorAll('[data-c]').forEach(x => x.classList.toggle('on', x === b)); refresh(); });
  el.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { s.payment = b.dataset.p; el.querySelectorAll('[data-p]').forEach(x => x.classList.toggle('on', x === b)); refresh(); });
  ['r_date', 'r_amt'].forEach(i => q(i).oninput = refresh);
  photoArea(); refresh();

  q('ok').onclick = async () => {
    q('ok').disabled = true;
    try {
      const date = q('r_date').value, amount = num(q('r_amt').value);
      if (!isDate(date)) throw new Error('Data non valida');
      if (!(amount > 0) || amount > 100000) throw new Error('Importo non valido');
      if ((date < t.date_from || date > t.date_to) && !confirm(`La data (${dIt(date)}) è fuori dal periodo della trasferta. Salvare lo stesso?`)) { q('ok').disabled = false; return; }
      q('ok').textContent = 'Salvataggio…';
      const body = { date, category: s.category, payment: s.payment, amount, description: q('r_desc').value, notes: q('r_notes').value };
      if (exp) {
        if (cur?.dataUrl) body.photo = cur.dataUrl;                                  // foto nuova (sostituisce o aggiunge)
        else if (!cur) { body.reason = s.reason; if (exp.has_photo) body.remove_photo = true; }   // senza foto: giustificativo
        await api('/expenses/' + exp.id, { method: 'PATCH', body }); photos.delete(exp.id);
      }
      else await api(`/trips/${t.id}/expenses`, { method: 'POST', body: { ...body, ...(photo ? { photo: photo.dataUrl } : { reason: s.reason }) } });
      ls.set('ns_lastpay', s.payment); closeSheet(); viewTrip(t.id);
    } catch (err) {
      if (err instanceof AuthError) { closeSheet(); return viewLogin(err.message); }   // la foto non va persa: dopo il codice si rifà lo scatto
      toast(err.message); q('ok').disabled = false; q('ok').textContent = okLabel;
    }
  };
}

// ================= avvio =================
(async () => {
  let msg;
  try { const r = await msCallback(); if (r) { ls.set('ns_token', r.token); ls.set('ns_name', r.name); return viewDashboard(); } }
  catch (e) { msg = e.message; }
  ls.get('ns_token') ? viewDashboard() : viewLogin(msg);
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
