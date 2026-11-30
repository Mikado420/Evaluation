const VER = '1.11.0';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || 'null'); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } };
const STAR = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
const LOCK = '<svg class="lk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const UNLOCK = '<svg class="lk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>';
const CLOUD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z"/></svg>';
const COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>';
const shake = el => { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); };
async function flash(btn, html, ms = 1200) { const h = btn.innerHTML; btn.innerHTML = html; setTimeout(() => btn.innerHTML = h, ms); }

/* ===== サーバー ===== */
let S = null, online = false;
const ready = (async () => {
  try { S = await import(`./server.js?v=${VER}`); online = !!(await S.init()); } catch (e) { console.warn(e); online = false; }
  const av = online && S.apiVersion ? S.apiVersion() : null;
  $('#ver').textContent = `ver ${VER}` + (!online ? ' · 未接続' : av !== VER ? ` · API ${av || '旧'}` : '');
  $('#ver').classList.toggle('off', !online || av !== VER);
  $('#pubBtn').disabled = !online; tickJ();
  return online;
})();

/* ===== 画面切替 ===== */
let view = 'pack';
const TITLES = { pack: 'パック', pub: '公開', tally: '集計', judge: '評価' };
function show() {
  for (const v of ['pack', 'pub', 'tally', 'judge']) $('#' + v).hidden = view !== v;
  $$('nav button').forEach(b => b.dataset.v === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('#title').textContent = view === 'judge' && J.room ? '評価' : TITLES[view];
  $('#barPack').hidden = !(view === 'pack' && charts.length);
  $('#barPub').hidden = view !== 'pub';
  $('#barTally').hidden = view !== 'tally';
  $('#barJudge').hidden = !(view === 'judge' && J.room);
  if (location.hash.slice(1) !== view) history.replaceState(null, '', location.search + '#' + view);
  if (view === 'pub') refreshMyRooms();
  if (view === 'judge') startLobby();
}
function fromHash() { const h = location.hash.slice(1); if (TITLES[h]) view = h; show(); }
$$('nav button').forEach(b => b.onclick = () => { view = b.dataset.v; show(); scrollTo(0, 0); });
addEventListener('hashchange', fromHash);

/* ===== 01 パック ===== */
// 端末内保存（音源を含むので IndexedDB）
const IDB = {
  db: null,
  open() {
    return this.db || (this.db = new Promise((res, rej) => {
      const r = indexedDB.open('taikai', 3);
      r.onupgradeneeded = () => {
        const d = r.result, t = r.transaction;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        // ファイルはパックごと（key = パックID|パス）
        if (!d.objectStoreNames.contains('pfiles')) d.createObjectStore('pfiles', { keyPath: 'key' }).createIndex('pack', 'pack');
        // 旧形式（パック1つ）のファイルを最初のパック p0 に移す
        if (d.objectStoreNames.contains('files')) {
          const np = t.objectStore('pfiles');
          t.objectStore('files').openCursor().onsuccess = e => { const c = e.target.result; if (c) { np.put({ key: 'p0|' + c.value.path, pack: 'p0', path: c.value.path, blob: c.value.blob }); c.continue(); } else d.deleteObjectStore('files'); };
        }
      };
      r.onsuccess = () => { const d = r.result; d.onversionchange = () => d.close(); res(d); }; r.onerror = () => rej(r.error);
    }));
  },
  async tx(store, mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction(store, mode), o = fn(t.objectStore(store)); t.oncomplete = () => res(o && o.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); },
  get(k) { return this.tx('kv', 'readonly', st => st.get(k)); },
  set(k, v) { return this.tx('kv', 'readwrite', st => { st.put(v, k); }); },
  del(k) { return this.tx('kv', 'readwrite', st => { st.delete(k); }); },
  allFiles(pack) { return this.tx('pfiles', 'readonly', st => st.index('pack').getAll(pack)); },
  putFiles(pack, list) { return this.tx('pfiles', 'readwrite', st => { for (const f of list) st.put({ key: pack + '|' + f.path, pack, path: f.path, blob: new Blob([f.data]) }); }); },
  clearFiles(pack) { return this.tx('pfiles', 'readwrite', st => { st.index('pack').openKeyCursor(IDBKeyRange.only(pack)).onsuccess = e => { const c = e.target.result; if (c) { st.delete(c.primaryKey); c.continue(); } }; }); },
  delFiles(pack, paths) { return this.tx('pfiles', 'readwrite', st => { for (const p of paths) st.delete(pack + '|' + p); }); }
};
// 譜面パックの一覧。roomId は、そのパックから公開した大会
let P = { cur: 'p0', list: [{ id: 'p0', name: '譜面パック', roomId: null }] };
const curPack = () => P.list.find(x => x.id === P.cur);
const savePacks = () => IDB.set('packs', P).catch(storeErr);
const newPackId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function storeErr(e) { console.warn(e); msgs = [...msgs.filter(m => !m.startsWith('端末')), '端末に保存できませんでした（容量不足の可能性があります）']; $('#msg').innerHTML = msgs.map(m => `<div>${esc(m)}</div>`).join(''); }
let persistAsked = false;
function saveFiles(added, pack = P.cur) {
  if (!persistAsked && navigator.storage && navigator.storage.persist) { persistAsked = true; navigator.storage.persist().catch(() => {}); }
  IDB.putFiles(pack, added).catch(storeErr);
}
let seed = {}, restoring = true, metaT = null, metaFlush = null;
// パックの設定（パック名・並び順・編集内容）は少し待ってからまとめて保存。パックを切り替えるときは flushMeta で先に書く
function saveMeta() {
  if (restoring) return;
  const id = P.cur, pk = curPack(), m = {
    root: $('#root').value,
    order, edits: Object.fromEntries(charts.map(c => [c.id, { group: c.group, author: c.author, outName: c.outName || '', outDir: c.outDir || '', outAudio: c.outAudio || '' }]))
  };
  if (pk && pk.name !== m.root) { pk.name = m.root; renderPacks(); }
  clearTimeout(metaT);
  metaFlush = () => { metaFlush = null; IDB.set('packmeta:' + id, m).catch(storeErr); savePacks(); };
  metaT = setTimeout(metaFlush, 300);
}
function flushMeta() { clearTimeout(metaT); if (metaFlush) metaFlush(); }
let files = [], charts = [], order = [], msgs = [];
const AUDIO = /\.(ogg|mp3|wav|opus|flac)$/i;
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|\._|Thumbs\.db$)/;
async function addFiles(list) {
  msgs = []; const pid = P.cur, add = [];
  for (const f of list) {
    if (JUNK.test(f.name)) continue;
    const data = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name)) {
      try { const zb = f.name.replace(/\.zip$/i, ''); for (const x of await readZip(data)) if (!JUNK.test(x.path)) add.push({ path: zb + '/' + x.path, data: x.data }); }
      catch (e) { msgs.push(`${f.name}：読み込めません`); }
    } else add.push({ path: f.name, data });
  }
  saveFiles(add, pid);
  if (P.cur !== pid) return; // 読み込み中に別のパックへ切り替えた
  // 同じパスのファイルは置き換える
  const np = new Set(add.map(f => f.path)); files = [...files.filter(f => !np.has(f.path)), ...add];
  rebuild();
}
function rebuild() {
  const prev = new Map(charts.map(c => [c.id, c])), dirs = new Map();
  for (const f of files) { const i = f.path.lastIndexOf('/'), d = i < 0 ? '' : f.path.slice(0, i); if (!dirs.has(d)) dirs.set(d, []); dirs.get(d).push(f); }
  charts = [];
  for (const [d, fs] of dirs) {
    const tjas = fs.filter(f => /\.tja$/i.test(f.path)), auds = fs.filter(f => AUDIO.test(f.path));
    for (const t of tjas) {
      const name = t.path.slice(t.path.lastIndexOf('/') + 1), { text, enc } = decodeText(t.data);
      const fn = authorFromName(name.replace(/\.tja$/i, '')), title = headerVal(text, 'TITLE') || fn.title, wave = headerVal(text, 'WAVE');
      const a = auds.find(x => wave && (x.path.endsWith('/' + wave) || x.path === wave)) || auds[0], old = prev.get(t.path) || seed[t.path];
      charts.push({ id: t.path, dir: d, file: name, text, enc, group: old ? old.group : title.trim(), author: old ? old.author : fn.author,
        outName: (old && old.outName) || '', outDir: (old && old.outDir) || '', outAudio: (old && old.outAudio) || '',
        audio: a ? { name: a.path.split('/').pop(), data: a.data } : null });
    }
  }
  calcSameAudio();
  const ids = charts.map(c => c.id);
  if (ids.length !== order.length || ids.some(id => !order.includes(id))) shuffle(false);
  render();
}
function shuffle(r = true) {
  order = charts.map(c => c.id);
  const rnd = new Uint32Array(order.length); crypto.getRandomValues(rnd);
  for (let i = order.length - 1; i > 0; i--) { const j = rnd[i] % (i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  if (r) render();
}
// 全譜面が同じ曲ならフォルダ分けせず、音源1つを共有する
const isFlat = () => charts.length > 1 && new Set(charts.map(c => sjNorm(c.group.trim()))).size === 1;
const opt = () => ({ prefix: true, audioMode: 'match', audioName: '', flat: isFlat() });
const filePath = p => (p.folder ? p.folder + '/' : '');
// 音源が全譜面で同じか（重いので rebuild のときだけ比べて覚えておく）
let audioSame = true;
function calcSameAudio() {
  const a = [...new Set(charts.filter(c => c.audio).map(c => c.audio.data))];
  audioSame = a.every(d => d.length === a[0].length && (d === a[0] || d.every((x, i) => x === a[0][i])));
}
const sameAudio = () => audioSame;
function render() {
  const plan = makePlan(charts, order, opt()), n = charts.length, g = new Set(plan.map(p => p.chart.group.trim())).size, has = n > 0;
  $('#drop').classList.toggle('mini', has); $('#clear').hidden = !has && P.list.length < 2 && !(curPack() || {}).roomId; $('#packBody').hidden = !has;
  $('#addBtn').firstChild.textContent = has ? '追加' : 'ファイル';
  if (has && isFlat() && !sameAudio()) msgs = [...msgs.filter(m => !m.startsWith('音源')), '音源が譜面ごとに異なります。1曲目の音源を共有します'];
  else msgs = msgs.filter(m => !m.startsWith('音源'));
  if (view === 'pack') $('#barPack').hidden = !has;
  $('#dropT').innerHTML = has ? `<span class="cnt">${n}</span>譜面 <span class="cnt">${g}</span>曲` : 'TJA・音源・ZIP';
  $('#msg').innerHTML = msgs.map(m => `<div>${esc(m)}</div>`).join('');
  $('#list').innerHTML = plan.map(p => { const c = p.chart, ed = editId === p.id; return `<div class="it${ed ? ' edit' : ''}" data-row="${esc(p.id)}">
    <div class="no">${p.n}</div>
    ${p.label ? `<span class="lab">${p.label}</span>` : '<span class="lab x"></span>'}
    ${ed ? `<div class="ed"><input type="text" data-g="${esc(p.id)}" value="${esc(c.group)}" aria-label="曲名"><input type="text" data-a="${esc(p.id)}" value="${esc(c.author)}" placeholder="作成者" aria-label="作成者"><div class="er"><small>${esc((c.dir ? c.dir + '/' : '') + c.file)}</small><button class="del${delArm === p.id ? ' arm' : ''}" data-del="${esc(p.id)}">${delArm === p.id ? 'もう一度押して削除' : '削除'}</button></div></div>`
      : `<div class="t"><b>${esc(c.group)}</b><small>${esc(c.author || '作成者なし')} ・ ${c.audio ? '♪ ' + esc(p.audioName) : '<span class="bad">音源なし</span>'}</small></div>`}
    <button class="vw" data-view="${esc(p.id)}">TJA</button>
  </div>`; }).join('');
  if (pv === 'files') renderTree(plan);
  ['dlZip', 'toPub', 'shuffle'].forEach(id => $('#' + id).disabled = !has);
  saveMeta();
}
/* 中身の確認 */
let editId = null, delArm = null, delT = null;
// 譜面の削除：.tja と、同じフォルダで他に使われていない音源を消す
function removeChart(id) {
  const c = charts.find(x => x.id === id); if (!c) return;
  const inDir = f => { const i = f.path.lastIndexOf('/'); return (i < 0 ? '' : f.path.slice(0, i)) === c.dir; };
  const others = charts.filter(x => x.id !== id && x.dir === c.dir);
  const gone = files.filter(f => f.path === id || (!others.length && inDir(f))).map(f => f.path);
  files = files.filter(f => !gone.includes(f.path));
  order = order.filter(x => x !== id); editId = null; delArm = null;
  IDB.delFiles(P.cur, gone).catch(storeErr);
  rebuild();
}
$('#list').addEventListener('click', e => {
  const d = e.target.closest('[data-del]');
  if (d) {
    if (delArm === d.dataset.del) { clearTimeout(delT); removeChart(d.dataset.del); return; }
    delArm = d.dataset.del; render(); clearTimeout(delT); delT = setTimeout(() => { delArm = null; render(); }, 3000); return;
  }
  if (e.target.closest('input,button')) return;
  const r = e.target.closest('[data-row]'); if (!r) return;
  editId = editId === r.dataset.row ? null : r.dataset.row; render();
  if (editId) { const f = $(`#list [data-g="${CSS.escape(editId)}"]`); if (f) f.focus(); }
});
let pv = 'order', sheetId = null, sheetMode = 'out';
const kb = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const outText = p => transformTja(p.chart.text, { title: p.display, wave: p.audioName, dropSub: false });
// ファイル一覧：フォルダ・音源は押すとその場で名前を変更、.tja は中身のシートを開く（名前変更・編集・削除はシートで）
let ren = null; // { k: 'd' | 'a', id }
function renderTree(plan) {
  const root = rootName(); let total = 0, count = 0, html = '';
  const isRen = (k, id) => ren && ren.k === k && ren.id === id;
  const renRow = (cls, k, p, pre, val, ph) => `<div class="tr ${cls} ren">${pre ? `<small>${esc(pre)}</small>` : ''}<input type="text" data-rnin="${k}" data-id="${esc(p.id)}" value="${esc(val)}" placeholder="${esc(ph)}" aria-label="名前" autocomplete="off" spellcheck="false"></div>`;
  const audRow = (p, n) => isRen('a', p.id) ? renRow('fl au', 'a', p, '', p.audioName, p.autoAudio)
    : `<button class="tr fl au" data-rn="a" data-id="${esc(p.id)}"><span>${esc(p.audioName)}</span><small>${kb(n)}</small></button>`;
  const tjaRow = (p, t) => `<button class="tr fl" data-view="${esc(p.id)}"><span>${esc(p.base)}.tja</span><small>${kb(t)}</small></button>`;
  if (plan.length && plan[0].folder === '') {
    for (const p of plan) { const t = encodeSJIS(outText(p)).length; total += t; count++; html += tjaRow(p, t); }
    const a = plan.find(p => p.chart.audio);
    if (a) { const n = a.chart.audio.data.length; total += n; count++; html += audRow(a, n); }
  } else {
    html = plan.map(p => {
      const t = encodeSJIS(outText(p)).length, n = p.chart.audio ? p.chart.audio.data.length : 0;
      total += t + n; count += p.chart.audio ? 2 : 1;
      return (isRen('d', p.id) ? renRow('fd', 'd', p, p.pre, p.dirBase, p.autoDir) : `<button class="tr fd" data-rn="d" data-id="${esc(p.id)}"><span>${esc(p.folder)}/</span></button>`)
        + tjaRow(p, t) + (p.chart.audio ? audRow(p, n) : '');
    }).join('');
  }
  $('#tree').innerHTML = `<div class="tr rt"><span>${esc(root)}/</span><small>${count}ファイル・${kb(total)}</small></div>${html}`;
}
// 名前の変更。空欄か自動の名前と同じなら、自動に戻す
function rename(k, id, v) {
  const c = charts.find(x => x.id === id), p = makePlan(charts, order, opt()).find(x => x.id === id); if (!c || !p) return;
  v = String(v || '').trim();
  if (k === 't') { v = v.replace(/\.tja$/i, '').trim(); c.outName = !v || safeName(sjNorm(v)) === p.autoBase ? '' : v; }
  else if (k === 'd') c.outDir = !v || safeName(sjNorm(v)) === p.autoDir ? '' : v;
  else if (k === 'a') {
    const ext = p.autoAudio.slice(p.autoAudio.lastIndexOf('.')), val = !v || audioOutName(v, ext) === p.autoAudio ? '' : v;
    // フォルダ分けしないパックは音源1つを共有するので、全譜面に同じ名前を付ける
    for (const x of isFlat() ? charts : [c]) x.outAudio = val;
  }
  render(); if (sheetId) drawSheet();
}
$('#tree').addEventListener('click', e => {
  const b = e.target.closest('[data-rn]'); if (!b) return;
  ren = { k: b.dataset.rn, id: b.dataset.id }; render();
  const i = $('#tree input[data-rnin]'); if (i) { i.focus(); i.select(); }
});
$('#tree').addEventListener('keydown', e => {
  if (!e.target.matches('input[data-rnin]')) return;
  if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
  else if (e.key === 'Escape') { ren = null; render(); }
});
$('#tree').addEventListener('focusout', e => {
  if (!ren || !e.target.matches('input[data-rnin]')) return;
  const r = ren; ren = null; rename(r.k, r.id, e.target.value);
});
$$('#packBody .ttl button.t').forEach(b => b.onclick = () => { pv = b.dataset.p; $$('#packBody .ttl button.t').forEach(x => x.setAttribute('aria-pressed', x === b)); $('#list').hidden = pv !== 'order'; $('#tree').hidden = pv !== 'files'; render(); });
let shEdit = false, shOrig = '', shDelArm = false, shDelT = null;
function openSheet(id) { sheetId = id; shEdit = false; shDelReset(); $('#sheet').hidden = false; document.body.style.overflow = 'hidden'; drawSheet(); }
// 閉じるときは編集中の内容を保存する（取消は「取消」ボタン）
function closeSheet(keep = true) {
  if (sheetId && shEdit && keep && $('#shTa').value !== shOrig) saveTja(sheetId, $('#shTa').value);
  sheetId = null; shEdit = false; shDelReset(); $('#sheet').hidden = true; document.body.style.overflow = '';
}
function drawSheet() {
  const p = makePlan(charts, order, opt()).find(x => x.id === sheetId); if (!p) return closeSheet(false);
  const src = shEdit || sheetMode === 'src';
  $('#shT').textContent = src ? (p.chart.dir ? p.chart.dir + '/' : '') + p.chart.file : `${filePath(p)}${p.base}.tja`;
  $$('#shSeg button').forEach(x => x.setAttribute('aria-pressed', x.dataset.s === sheetMode));
  if (document.activeElement !== $('#shName')) $('#shName').value = p.base;
  $('#shName').placeholder = p.autoBase;
  $('#shSeg').hidden = shEdit; $('#shB').hidden = shEdit; $('#shTa').hidden = !shEdit; $('#shCancel').hidden = !shEdit;
  $('#shEdit').textContent = shEdit ? '保存' : '編集'; $('#shEdit').classList.toggle('arm', shEdit);
  $('#shE').textContent = shEdit ? 'TITLE・WAVE・MAKERは出力で置換' : sheetMode === 'out' ? 'Shift_JIS' : p.chart.enc;
  if (shEdit) return;
  const lines = (sheetMode === 'out' ? outText(p) : p.chart.text).split(/\r?\n/);
  $('#shB').innerHTML = lines.map((l, i) => `<span class="ln">${i + 1}</span>${esc(l) || ' '}`).join('\n');
}
// 元の TJA を書き換える（改行コード・文字コードは元に合わせる）。音源の対応付けは WAVE: で取り直す
function saveTja(id, text) {
  const c = charts.find(x => x.id === id), f = files.find(x => x.path === id); if (!c || !f) return;
  if (c.text.includes('\r\n')) text = text.replace(/\r?\n/g, '\r\n');
  f.data = encodeText(text, c.enc);
  IDB.putFiles(P.cur, [f]).catch(storeErr);
  rebuild();
}
function shDelReset() { shDelArm = false; clearTimeout(shDelT); const b = $('#shDel'); b.classList.remove('arm'); b.textContent = '削除'; }
document.addEventListener('click', e => { const v = e.target.closest('[data-view]'); if (v) openSheet(v.dataset.view); });
$$('#shSeg button').forEach(b => b.onclick = () => { sheetMode = b.dataset.s; drawSheet(); });
$('#shEdit').onclick = () => {
  if (!shEdit) {
    const c = charts.find(x => x.id === sheetId); if (!c) return;
    shEdit = true; shOrig = c.text.replace(/\r\n/g, '\n'); $('#shTa').value = shOrig; drawSheet(); $('#shTa').focus(); $('#shTa').setSelectionRange(0, 0); $('#shTa').scrollTop = 0;
    return;
  }
  if ($('#shTa').value !== shOrig) saveTja(sheetId, $('#shTa').value);
  shEdit = false; drawSheet(); flash($('#shEdit'), '✓ 保存');
};
$('#shCancel').onclick = () => { shEdit = false; drawSheet(); };
$('#shName').addEventListener('change', e => { if (sheetId) rename('t', sheetId, e.target.value); });
$('#shName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
$('#shDel').onclick = () => {
  if (!sheetId) return;
  if (!shDelArm) { shDelArm = true; const b = $('#shDel'); b.classList.add('arm'); b.textContent = 'もう一度押して削除'; shDelT = setTimeout(shDelReset, 3000); return; }
  const id = sheetId; closeSheet(false); removeChart(id);
};
$('#shX').onclick = () => closeSheet();
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
addEventListener('keydown', e => { if (e.key === 'Escape' && sheetId) closeSheet(); });
$('#list').addEventListener('change', e => { const g = e.target.dataset.g; if (g) { charts.find(x => x.id === g).group = e.target.value; render(); } });
$('#list').addEventListener('input', e => { const a = e.target.dataset.a; if (a) { charts.find(x => x.id === a).author = e.target.value; saveMeta(); } });
$('#root').addEventListener('input', saveMeta);
$('#fFiles').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
/* 譜面パックの切り替え（大会ごとに分ける） */
function renderPacks() {
  $('#packs').innerHTML = P.list.map(pk => `<button class="chip" data-pk="${esc(pk.id)}" aria-pressed="${pk.id === P.cur}"${pk.roomId ? ' title="公開済みの大会あり"' : ''}>${pk.roomId ? CLOUD : ''}${esc(pk.name || '無題')}</button>`).join('')
    + '<button class="chip dash" data-pk="">＋ 新しいパック</button>';
}
async function loadPack(id) {
  restoring = true; files = []; charts = []; order = []; msgs = []; seed = {}; editId = null; delArm = null; ren = null; render();
  try {
    const [recs, m] = await Promise.all([IDB.allFiles(id), IDB.get('packmeta:' + id)]);
    const f = await Promise.all((recs || []).map(async r => ({ path: r.path, data: new Uint8Array(await r.blob.arrayBuffer()) })));
    if (P.cur !== id) return; // 読み込み中にまた切り替えた
    $('#root').value = (m && m.root) ?? (curPack() || {}).name ?? '譜面パック';
    files = f; seed = (m && m.edits) || {}; order = (m && m.order) || []; rebuild(); seed = {};
    restoring = false; // 読めなかったときは、保存済みの設定を上書きしないよう保存を止めたままにする
  } catch (e) { storeErr(e); }
  if (P.cur !== id) return;
  render(); renderPacks();
}
async function switchPack(id, { fromRoom = false } = {}) {
  if (id === P.cur || !P.list.some(x => x.id === id)) return;
  flushMeta(); closeSheet(false); clrReset();
  // 空のパック（ファイルなし・大会なし）は、離れるときに片付ける
  const old = curPack();
  if (old && !files.length && !old.roomId) { P.list = P.list.filter(x => x !== old); IDB.del('packmeta:' + old.id).catch(() => {}); }
  P.cur = id; savePacks(); renderPacks();
  await loadPack(id);
  // パックに結び付いた大会があれば、公開画面もその大会にする
  const pk = curPack();
  if (!fromRoom && pk && pk.roomId && pk.roomId !== H.roomId && online) selectRoom(pk.roomId);
}
function newPack() {
  const names = new Set(P.list.map(x => x.name)); let name = '譜面パック', k = 2;
  while (names.has(name)) name = '譜面パック' + k++;
  const pk = { id: newPackId(), name, roomId: null };
  P.list.push(pk); switchPack(pk.id);
}
// パックの削除：2回押しで確定。公開済みの大会は消えない
async function deletePack() {
  const pk = curPack(); if (!pk) return;
  flushMeta(); closeSheet(false);
  IDB.clearFiles(pk.id).catch(storeErr); IDB.del('packmeta:' + pk.id).catch(() => {});
  P.list = P.list.filter(x => x !== pk);
  if (!P.list.length) P.list.push({ id: newPackId(), name: '譜面パック', roomId: null });
  P.cur = null; files = [];
  await switchPack(P.list[0].id);
}
$('#packs').addEventListener('click', e => {
  const b = e.target.closest('[data-pk]'); if (!b) return;
  if (b.dataset.pk) return switchPack(b.dataset.pk);
  if (!files.length && !(curPack() || {}).roomId) return; // 今のパックが空ならそれを使う
  newPack();
});
let clrArm = false, clrT = null;
const CLR_HTML = $('#clear').innerHTML;
function clrReset() { clrArm = false; clearTimeout(clrT); const b = $('#clear'); b.classList.remove('arm'); b.innerHTML = CLR_HTML; }
$('#clear').onclick = () => {
  if (!clrArm) { clrArm = true; const b = $('#clear'); b.classList.add('arm'); b.textContent = 'パックを削除'; clrT = setTimeout(clrReset, 3000); return; }
  clrReset(); deletePack();
};
$('#shuffle').onclick = () => shuffle();
const dz = $('#drop');
['dragenter', 'dragover'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.add('on'); }));
['dragleave', 'drop'].forEach(t => dz.addEventListener(t, () => dz.classList.remove('on')));
dz.addEventListener('drop', e => { e.preventDefault(); addFiles([...e.dataTransfer.files]); });

function save(name, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text); }
  catch (e) { const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select(); try { document.execCommand('copy'); } catch (_) {} ta.remove(); }
  if (btn) flash(btn, '✓');
}
const rootName = () => safeName($('#root').value || '譜面パック');
const mapping = () => makePlan(charts, order, opt()).map(p => ({ order: p.n, label: p.label, title: p.display, author: p.chart.author, source: (p.chart.dir ? p.chart.dir + '/' : '') + p.chart.file }));
const songLine = m => `${m.title}${m.author ? ' / ' + m.author : ''}`;
function fillSongs() { $('#songs').value = mapping().map(songLine).join('\n'); saveH(); }
$('#dlZip').onclick = () => {
  const root = rootName(), out = []; let shared = false;
  for (const p of makePlan(charts, order, opt())) {
    out.push({ path: `${root}/${filePath(p)}${p.base}.tja`, data: encodeSJIS(outText(p)) });
    if (p.chart.audio && !(p.folder === '' && shared)) { out.push({ path: `${root}/${filePath(p)}${p.audioName}`, data: p.chart.audio.data }); if (p.folder === '') shared = true; }
  }
  fillSongs();
  save(root + '.zip', new Blob(makeZip(out), { type: 'application/zip' }));
};
$('#toPub').onclick = async () => {
  // パックごとに大会を1つ持つ。公開済みならその大会を更新、まだなら新しい大会として開く
  const pk = curPack(), key = a => a.map(s => s.name).sort().join('\n');
  const linked = new Set(P.list.filter(x => x !== pk && x.roomId).map(x => x.roomId));
  let ok = false;
  if (pk.roomId) {
    ok = pk.roomId === H.roomId || (online && await selectRoom(pk.roomId));
    if (!ok && online) { pk.roomId = null; savePacks(); renderPacks(); } // 大会が消えていた
  } else if (H.roomId && !linked.has(H.roomId) && key(mapping().map(m => ({ name: m.title }))) === key(parseSongs(H.songs))) {
    // 旧版で公開した大会（曲目が同じ）は、このパックの大会にする
    pk.roomId = H.roomId; savePacks(); renderPacks(); ok = true;
  }
  if (!ok) { if (H.roomId) newRoom(); H.packFor = pk.id; }
  fillSongs(); if (!$('#pName').value.trim()) $('#pName').value = $('#root').value; saveH(); view = 'pub'; show();
};

/* ===== 02 公開 ===== */
const H = Object.assign({ roomId: null, name: '', pass: '', songs: '', open: true, pubPass: null, scMap: {}, startAt: null, endAt: null }, store('taikai-host') || {});
// 採点者は大会ごとに保存（旧形式 scorers から移行）
if (!H.scMap) H.scMap = {};
if (H.scorers) { if (H.scorers.length) H.scMap[H.roomId || ''] = H.scorers; delete H.scorers; }
const toLocal = ms => { if (!ms) return ''; const d = new Date(ms), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const fromLocal = v => { if (!v) return null; const t = new Date(v).getTime(); return isFinite(t) ? t : null; };
function tbShow() {
  for (const [id, box] of [['pStart', 'tbStart'], ['pEnd', 'tbEnd']]) {
    const t = fromLocal($('#' + id).value), b = $('#' + box);
    b.classList.toggle('e', !t); b.querySelector('b').textContent = t ? `${new Date(t).getMonth() + 1}/${new Date(t).getDate()} ${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}` : 'なし';
    b.querySelector('button').hidden = !t;
  }
  $('#songN').textContent = parseSongs($('#songs').value).length || '';
}
function setTimes() { $('#pStart').value = toLocal(H.startAt); $('#pEnd').value = toLocal(H.endAt); tbShow(); }
$('#pName').value = H.name; $('#pPass').value = H.pass; $('#songs').value = H.songs; $('#pOpen').checked = H.open; setTimes();
function saveH() { Object.assign(H, { name: $('#pName').value, pass: $('#pPass').value, songs: $('#songs').value, open: $('#pOpen').checked, startAt: fromLocal($('#pStart').value), endAt: fromLocal($('#pEnd').value) }); store('taikai-host', H); updPubBtn(); tbShow(); }
['#pName', '#pPass', '#songs', '#pStart', '#pEnd'].forEach(s => $(s).addEventListener('input', saveH));
$$('[data-clr]').forEach(b => b.onclick = () => { $('#' + b.dataset.clr).value = ''; saveH(); });
function updPubBtn() { $('#pubBtn').textContent = H.roomId ? '更新' : '公開'; $('#pDel').hidden = !H.roomId; }
let myList = [];
function unlinkRooms(gone) { let ch = false; for (const pk of P.list) if (pk.roomId && gone(pk.roomId)) { pk.roomId = null; ch = true; } if (ch) { savePacks(); renderPacks(); render(); } }
async function refreshMyRooms() {
  if (!(await ready)) { $('#myRooms').innerHTML = ''; return; }
  try {
    myList = await S.myRooms();
    const ids = new Set(myList.map(r => r.id)); let gone = false;
    for (const k of Object.keys(H.scMap)) if (k && k !== H.roomId && !ids.has(k)) { delete H.scMap[k]; gone = true; }
    if (gone) store('taikai-host', H);
    unlinkRooms(x => !ids.has(x)); // 消えた大会とのつながりを外す
  } catch (e) { myList = []; }
  $('#myRooms').innerHTML = myList.map(r => `<button class="chip" data-r="${esc(r.id)}" aria-pressed="${r.id === H.roomId}">${r.open ? '<i class="d"></i>' : ''}${esc(r.name || '無題')}</button>`).join('')
    + `<button class="chip dash" data-r="" aria-pressed="${!H.roomId}">＋ 新しい大会</button>`;
}
$('#myRooms').addEventListener('click', async e => {
  const b = e.target.closest('[data-r]'); if (!b) return;
  const id = b.dataset.r;
  if (!id) { if (!H.roomId) return; $('#songs').value = ''; newRoom(); return; }
  // 大会を選んだら、その大会のパックにも切り替える
  if (await selectRoom(id)) { const pk = P.list.find(x => x.roomId === id); if (pk && pk.id !== P.cur) switchPack(pk.id, { fromRoom: true }); }
});
async function selectRoom(id) {
  const r = await S.loadRoom(id); if (!r) return false;
  const authors = r.authors || [];
  Object.assign(H, { roomId: id, name: r.name || '', pass: r.pass || '', open: !!r.open, pubPass: r.pass || '', startAt: r.startAt || null, endAt: r.endAt || null, packFor: null }); setTimes();
  H.songs = (r.titles || []).map((t, i) => t + (authors[i] ? ' / ' + authors[i] : '')).join('\n');
  H.pubSongs = (r.titles || []).map((t, i) => ({ name: t, author: authors[i] || '' }));
  $('#pName').value = H.name; $('#pPass').value = H.pass; $('#songs').value = H.songs; $('#pOpen').checked = H.open;
  pDelReset(); saveH(); loadSc(); watch(); refreshMyRooms();
  return true;
}
// 新しい大会（未公開）の状態にする。曲目は呼び出し側で決める
function newRoom() {
  Object.assign(H, { roomId: null, name: '', pass: '', open: true, pubPass: null, startAt: null, endAt: null, pubSongs: null, packFor: null });
  $('#pName').value = ''; $('#pPass').value = ''; $('#pOpen').checked = true; setTimes();
  delete H.scMap['']; saveH(); loadSc(); watch(); refreshMyRooms();
}
// 大会の削除（開催中でも可）：2回押しで確定。届いた採点もサーバーから消える
let pDelArm = false, pDelT = null;
function pDelReset() { pDelArm = false; clearTimeout(pDelT); $('#pDel').classList.remove('arm'); $('#pDel').textContent = 'この大会を削除'; }
$('#pDel').onclick = async () => {
  if (!H.roomId) return;
  if (!pDelArm) {
    pDelArm = true; const b = $('#pDel'); b.classList.add('arm');
    b.textContent = subs.length ? `採点${subs.length}件も消えます。もう一度押して削除` : 'もう一度押して削除';
    pDelT = setTimeout(pDelReset, 3000); return;
  }
  const id = H.roomId; pDelReset(); $('#pDel').disabled = true;
  try {
    await S.deleteRoom(id);
    unlinkRooms(x => x === id);
    delete H.scMap[id]; $('#songs').value = ''; newRoom();
  } catch (er) { console.error(er); flash($('#pDel'), '削除できませんでした', 1600); }
  $('#pDel').disabled = false;
};
// 主催者の引き継ぎ（鍵の書き出し・読み込み）
$('#tkShow').onclick = async () => { if (!(await ready)) return; $('#tkCode').value = S.getToken(); $('#tkCode').hidden = false; $('#tkCopy').hidden = false; $('#tkCode').select(); };
$('#tkCopy').onclick = e => copy($('#tkCode').value, e.currentTarget);
$('#tkLoad').onclick = async e => {
  const v = $('#tkIn').value.trim(), btn = e.currentTarget;
  if (!(await ready) || !v) { shake($('#tkIn')); return; }
  if (v === S.getToken()) { flash(btn, '同じコードです', 1400); return; }
  if (!S.setToken(v)) { shake($('#tkIn')); flash(btn, 'コードが違います', 1400); return; }
  // 別の主催者になるので、端末の大会選択と集計データを初期化
  store('taikai-host', null); location.reload();
};
$('#pOpen').addEventListener('change', async () => {
  saveH();
  if (H.roomId && await ready) { try { await S.setOpen(H.roomId, H.open); refreshMyRooms(); } catch (e) { $('#pOpen').checked = !H.open; saveH(); } }
});
$('#pubBtn').onclick = async e => {
  const btn = e.currentTarget, songs = parseSongs($('#songs').value);
  if (!$('#pName').value.trim()) { shake($('#pName')); $('#pName').focus(); return; }
  if (!songs.length) { shake($('#songs')); $('#songs').focus(); return; }
  saveH();
  if (H.startAt && H.endAt && H.endAt <= H.startAt) { shake($('#pEnd')); return; }
  btn.disabled = true;
  try {
    const wasNew = !H.roomId;
    const res = await S.publish({ roomId: H.roomId, name: $('#pName').value.trim(), pass: $('#pPass').value.trim(), titles: songs.map(s => s.name), authors: songs.map(s => s.author), open: $('#pOpen').checked, startAt: H.startAt, endAt: H.endAt });
    H.roomId = res.id;
    // 「公開へ」から作った大会は、そのパックに結び付ける
    if (wasNew && H.packFor) { const pk = P.list.find(x => x.id === H.packFor); if (pk) { pk.roomId = res.id; savePacks(); renderPacks(); render(); } H.packFor = null; }
    if (wasNew && H.scMap['']) { H.scMap[H.roomId] = H.scMap['']; delete H.scMap['']; }
    // 手入力の採点も、曲目の並べ替え・追加・削除に合わせて行を並べ直す（届いた採点はサーバー側で並べ直し済み）
    if (!wasNew && H.pubSongs) {
      const m = matchSongs(H.pubSongs, songs);
      if (m.length !== H.pubSongs.length || m.some((j, i) => j !== i)) {
        scorers = scorers.map(sc => { if (sc.uid) return sc; const L = sc.text.split(/\r?\n/); return { ...sc, text: m.map(j => j >= 0 ? (L[j] ?? '') : '').join('\n').replace(/\n+$/, '') }; });
        saveSc(); renderSc();
      }
    }
    H.pubSongs = songs; H.pubPass = $('#pPass').value.trim(); saveH(); watch(); refreshMyRooms();
    flash(btn, res.moved ? `✓ 更新（採点${res.moved}件を並べ直し）` : '✓ 公開済み', res.moved ? 2400 : 1600);
  } catch (er) { console.error(er); flash(btn, er.message === 'busy' ? '少し待ってから' : '失敗しました', 1600); }
  btn.disabled = false;
};

/* 提出の受信 */
let unsub = null, subs = [], watchGen = 0;
// 大会を切り替えたら前の受信は止め、遅れて届いた前の大会の採点は捨てる（別の大会の集計に混ざらないように）
async function watch() {
  const g = ++watchGen, room = H.roomId;
  if (unsub) { unsub(); unsub = null; }
  subs = []; renderSubs();
  if (!room || H.pubPass == null || !(await ready) || g !== watchGen) return;
  const off = await S.watchSubs(room, H.pubPass, list => { if (g !== watchGen || H.roomId !== room) return; subs = list; renderSubs(); syncScorers(); });
  if (g !== watchGen) off(); else unsub = off;
}
function renderSubs() {
  $('#subN').textContent = subs.length;
  $('#who').innerHTML = subs.map(s => `<span>${esc(s.name)}</span>`).join('');
}
const subText = s => (s.scores || []).map(x => x == null || x.v == null || x.v === '' ? '自譜面' : x.v + (x.fav ? '○' : '')).join('\n');
function syncScorers() {
  const manual = scorers.filter(s => !s.uid);
  scorers = [...subs.map(s => ({ uid: s.uid, name: s.name, text: subText(s) })), ...manual];
  renderSc(); saveSc();
}

/* ===== 03 集計 ===== */
let scorers = (H.scMap[H.roomId || ''] || []).slice();
function saveSc() { if (scorers.length) H.scMap[H.roomId || ''] = scorers; else delete H.scMap[H.roomId || '']; store('taikai-host', H); }
function loadSc() { scorers = (H.scMap[H.roomId || ''] || []).slice(); renderSc(); $('#resWrap').hidden = true; $('#copyAll').disabled = true; }
function renderSc() {
  const n = parseSongs($('#songs').value).length;
  $('#scs').innerHTML = scorers.map((sc, i) => { const c = parseScoreLines(sc.text).vals.filter(Boolean).length; return `<button class="chip" data-s="${i}">${sc.uid ? CLOUD : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>'}${esc(sc.name || '無名')}<span style="font-family:var(--num);opacity:.7">${c}/${n}</span></button>`; }).join('')
    + '<button class="chip dash" id="addSc" aria-label="採点者を追加">＋</button>';
}
let scIdx = null;
function openSc(i) {
  scIdx = i; const sc = scorers[i], ro = !!sc.uid;
  $('#scT').textContent = ro ? '提出された採点' : '手入力の採点';
  $('#scName').value = sc.name; $('#scText').value = sc.text; $('#scName').readOnly = ro; $('#scText').readOnly = ro; $('#scDel').hidden = ro;
  $('#scSheet').hidden = false; document.body.style.overflow = 'hidden';
  if (!ro && !sc.text) $('#scText').focus();
}
function closeSc() { scIdx = null; $('#scSheet').hidden = true; document.body.style.overflow = ''; renderSc(); }
$('#scs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'addSc') { scorers.push({ name: `採点者${scorers.filter(s => !s.uid).length + 1}`, text: '' }); saveSc(); openSc(scorers.length - 1); }
  else if (b.dataset.s != null) openSc(+b.dataset.s);
});
$('#scName').addEventListener('input', e => { if (scIdx != null && !scorers[scIdx].uid) { scorers[scIdx].name = e.target.value; saveSc(); } });
$('#scText').addEventListener('input', e => { if (scIdx != null && !scorers[scIdx].uid) { scorers[scIdx].text = e.target.value; saveSc(); } });
$('#scDel').onclick = () => { if (scIdx != null) { scorers.splice(scIdx, 1); saveSc(); } closeSc(); };
$('#scX').onclick = closeSc;
$('#scSheet').addEventListener('click', e => { if (e.target.id === 'scSheet') closeSc(); });
let lastText = '';
$('#run').onclick = () => {
  const songs = parseSongs($('#songs').value);
  if (!songs.length) { view = 'pub'; show(); shake($('#songs')); return; }
  if (!scorers.length) { shake($('#scs')); return; }
  const { rows, warns } = aggregate(songs, scorers), S = summarize(rows), texts = rows.map(r => formatRow(r, S)), sumText = formatSummary(S);
  lastText = [sumText, ...texts].join('\n\n');
  const tg = x => x ? `<i class="tg2">${x}</i>` : '';
  $('#warns').innerHTML = warns.map(w => `<div>${esc(w)}</div>`).join('');
  $('#out').innerHTML = `<div class="sum"><div>全体平均<b>${fmt3(S.mean)}</b></div><div>標準偏差平均<b>${fmt3(S.sdMean)}</b></div><div>総お気に入り<b>${S.favTotal}</b></div><button class="btn cp" data-c="sum" aria-label="コピー">${COPY}</button></div>` + rows.map((r, k) => { const T = tags(r, S); return `<div class="cd${r.rank === 1 ? ' top' : ''}">
    <div class="rk">${r.rank}</div>
    <h3>${esc(r.name)}</h3>
    <div class="au">${esc(r.author || '')}</div>
    <button class="btn cp" data-c="${k}" aria-label="コピー">${COPY}</button>
    <div class="st"><div>平均<b>${fmt3(r.mean)}</b></div><div>お気に入り<b>${r.favs}</b>${tg(T.favs)}</div><div>標準偏差<b>${fmt3(r.sd)}</b>${tg(T.sd)}</div><div>MAX<b>${r.maxes}</b>${tg(T.maxes)}</div></div>
    <div class="sv">${[...r.ents].sort((a, b) => b.v - a.v).map(e => `<span class="${e.fav ? 'f ' : ''}${e.max ? 'm' : ''}">${esc(e.v)}${e.fav ? '<i class="fs">★</i>' : ''}</span>`).join('')}</div>
  </div>`; }).join('');
  $$('#out [data-c]').forEach(b => b.onclick = () => copy(b.dataset.c === 'sum' ? sumText : texts[b.dataset.c], b));
  $('#resWrap').hidden = false; $('#copyAll').disabled = false;
  $('#resWrap').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
};
$('#copyAll').onclick = e => copy(lastText, e.currentTarget);

/* ===== 評価モード ===== */
const pad = n => String(n).padStart(2, '0');
const fmtAt = ms => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtLeft = ms => { const t = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), x = t % 60; return h >= 24 ? `${Math.floor(h / 24)}日 ${h % 24}時間` : `${h ? h + ':' : ''}${pad(m)}:${pad(x)}`; };
function seenRoom(id) { const s = store('taikai-seen') || {}; s[id] = Date.now(); store('taikai-seen', s); }
(function pruneLocal() {
  try {
    const seen = store('taikai-seen') || {}, now = Date.now(), old = now - 90 * 86400000;
    for (let i = 0; i < localStorage.length; i++) { const m = localStorage.key(i).match(/^taikai-(?:j|pass)-(.+)$/); if (m && !(m[1] in seen)) seen[m[1]] = now; }
    for (const id of Object.keys(seen)) if (seen[id] < old) { localStorage.removeItem('taikai-j-' + id); localStorage.removeItem('taikai-pass-' + id); delete seen[id]; }
    store('taikai-seen', seen);
  } catch (e) {}
})();
const J = { room: null, key: null, titles: [], sc: [], sent: false, editing: false, startAt: null, endAt: null, skew: 0 };
$('#jName').value = store('taikai-jname') || '';
let lobbyOff = null, openRooms = [], openId = null, lobbySkew = 0;
async function startLobby() {
  if (lobbyOff || !(await ready)) { if (!online) $('#openRooms').innerHTML = '<div class="empty">未接続</div>'; return; }
  lobbyOff = S.watchOpenRooms(list => { openRooms = list; if (list[0] && list[0].now) lobbySkew = list[0].now - Date.now(); renderLobby(); });
}
function roomWhen(r, skew) {
  const now = Date.now() + skew;
  if (r.startAt && now < r.startAt) return `<span class="when wait">${fmtAt(r.startAt)} 開始</span>`;
  if (r.endAt) return `<span class="when">${fmtAt(r.endAt)} 締切</span>`;
  return '';
}
function renderLobby() {
  const focused = document.activeElement && document.activeElement.name === 'p' ? document.activeElement.value : null;
  $('#openRooms').innerHTML = openRooms.length ? openRooms.map(r => `<div class="rc">
    <button data-o="${esc(r.id)}"><span class="nm"><h3>${esc(r.name || '無題')}</h3>${roomWhen(r, lobbySkew)}</span><span class="c">${r.count || 0}<small>曲</small></span>${r.hasPass ? (store('taikai-pass-' + r.id) ? UNLOCK : LOCK) : '<span></span>'}</button>
    ${r.hasPass && openId === r.id ? `<form data-p="${esc(r.id)}"><input type="text" name="p" placeholder="あいことば" aria-label="あいことば" autocomplete="off"><button class="btn ink">入る</button></form>` : ''}
  </div>`).join('') : '<div class="empty">公開中の大会はありません</div>';
  const f = $('#openRooms form'); if (f) { if (focused != null) f.p.value = focused; f.p.focus(); }
}
$('#openRooms').addEventListener('click', e => {
  const b = e.target.closest('[data-o]'); if (!b) return;
  const r = openRooms.find(x => x.id === b.dataset.o); if (!r) return;
  if (!r.hasPass) return join(r, '');
  const saved = store('taikai-pass-' + r.id);
  if (saved && openId !== r.id) return join(r, saved).then(ok => { if (!ok) { store('taikai-pass-' + r.id, ''); openId = r.id; renderLobby(); } });
  openId = openId === r.id ? null : r.id; renderLobby();
});
$('#openRooms').addEventListener('submit', e => {
  e.preventDefault();
  const r = openRooms.find(x => x.id === e.target.dataset.p); if (r) join(r, e.target.p.value, e.target);
});
async function join(r, pass, form) {
  let res = null;
  try { res = await S.enter(r.id, pass); } catch (er) { res = null; }
  if (!res) { if (form) { form.p.classList.add('ng'); shake(form); form.p.select(); } return false; }
  if (r.hasPass) store('taikai-pass-' + r.id, pass);
  // 途中入力の下書き（旧形式は配列）
  let draft = store('taikai-j-' + r.id); if (Array.isArray(draft)) draft = { sc: draft, dirty: !res.mine };
  // 下書きを保存したあとで曲目が変わっていたら、曲IDで並べ直す
  if (draft && draft.sc && draft.ids && res.ids && draft.ids.join() !== res.ids.join()) { const at = new Map(draft.ids.map((id, i) => [id, draft.sc[i]])); draft.sc = res.ids.map(id => at.get(id) || {}); }
  seenRoom(r.id);
  Object.assign(J, { room: r, key: res.key, titles: res.titles, ids: res.ids, sent: !!res.mine, editing: false, startAt: res.startAt || null, endAt: res.endAt || null, skew: res.now ? res.now - Date.now() : 0 });
  J.sc = res.mine ? res.mine.scores.map(x => ({ v: x.v == null ? '' : String(x.v), fav: !!x.fav })) : [];
  if (draft && draft.sc && (draft.dirty || !res.mine)) { J.sc = draft.sc; if (res.mine && draft.dirty) J.editing = true; }
  if (res.mine) $('#jName').value = res.mine.name;
  if (lobbyOff) { lobbyOff(); lobbyOff = null; }
  $('#lobby').hidden = true; $('#jroom').hidden = false; $('#jTitle').textContent = r.name || '無題'; scrollTo(0, 0);
  $('#roster').textContent = (res.roster || []).join(' ・ ');
  $('#rosterWrap').hidden = !(res.roster || []).length;
  renderJ(); show();
  return true;
}
$('#jBack').onclick = () => { J.room = null; $('#lobby').hidden = false; $('#jroom').hidden = true; openId = null; show(); };
function renderJ() {
  $('#jl').innerHTML = J.titles.map((t, i) => { const s = J.sc[i] || {}; return `<div class="jr" data-i="${i}">
    <div class="no">${i + 1}</div><div class="tg">MAX</div>
    <div class="tt">${esc(t)}</div>
    <input type="text" inputmode="decimal" enterkeyhint="next" data-j="${i}" placeholder="自譜面" value="${esc(s.v ?? '')}" aria-label="${i + 1}曲目の点数">
    <button class="fv" data-f="${i}" aria-pressed="${!!s.fav}" aria-label="お気に入り">${STAR}</button>
  </div>`; }).join('');
  updJ(); tickJ();
}
const numOf = v => { const s = String(v ?? '').normalize('NFKC').trim(); return s !== '' && isFinite(Number(s)) ? Number(s) : null; };
const phase = () => { const now = Date.now() + J.skew; return J.startAt && now < J.startAt ? 'wait' : J.endAt && now >= J.endAt ? 'end' : 'open'; };
const locked = () => phase() === 'end' || (J.sent && !J.editing);
function updJ(dirty) {
  const nums = J.titles.map((_, i) => numOf(J.sc[i] && J.sc[i].v)), vals = nums.filter(x => x != null);
  const mx = vals.length ? Math.max(...vals) : null;
  $$('#jl .jr').forEach(r => r.classList.toggle('mx', mx != null && nums[r.dataset.i] === mx));
  $('#jProg').innerHTML = `<b>${vals.length}</b>/${J.titles.length}`;
  if (J.room && dirty) store('taikai-j-' + J.room.id, { sc: J.sc, ids: J.ids, dirty: true, at: Date.now() });
}
let sending = false;
function tickJ() {
  if (!J.room) return;
  const ph = phase(), lk = locked(), now = Date.now() + J.skew, b = $('#jSend');
  $('#jroom').classList.toggle('locked', lk);
  $$('#jl input').forEach(x => x.readOnly = lk); $$('#jl .fv').forEach(x => x.disabled = lk); $('#jName').readOnly = lk;
  $('#jTime').textContent = ph === 'wait' ? `開始まで ${fmtLeft(J.startAt - now)}` : ph === 'open' && J.endAt ? `締切まで ${fmtLeft(J.endAt - now)}` : '';
  if (sending) return;
  b.className = 'btn ' + (ph === 'open' && lk ? '' : 'pri');
  b.disabled = !online || ph !== 'open';
  b.textContent = ph === 'wait' ? '開始前' : ph === 'end' ? '締切' : lk ? '修正' : J.sent ? '更新' : '送信';
}
setInterval(tickJ, 1000);
$('#jl').addEventListener('input', e => { const i = e.target.dataset.j; if (i != null) { J.sc[i] = { ...(J.sc[i] || {}), v: e.target.value }; updJ(true); } });
$('#jl').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.j != null) { e.preventDefault(); const nx = $(`#jl [data-j="${+e.target.dataset.j + 1}"]`); nx ? nx.focus() : e.target.blur(); } });
$('#jl').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b || locked()) return; const i = b.dataset.f; J.sc[i] = { ...(J.sc[i] || {}), fav: !(J.sc[i] && J.sc[i].fav) }; b.setAttribute('aria-pressed', J.sc[i].fav); updJ(true); });
$('#jName').addEventListener('input', () => store('taikai-jname', $('#jName').value));
const ERR = { 'not-yet': '開始前です', ended: '締切済み', closed: '受付終了', pass: 'あいことば変更', busy: '少し待ってから' };
$('#jSend').onclick = async e => {
  const btn = e.currentTarget;
  if (locked()) { J.editing = true; tickJ(); const f = $('#jl input'); if (f) f.focus(); return; }
  const name = $('#jName').value.trim();
  if (!name) { shake($('#jName')); $('#jName').focus(); return; }
  const bad = J.titles.findIndex((_, i) => { const v = J.sc[i] && String(J.sc[i].v ?? '').trim(); return v && !/^[-ー]$/.test(v) && numOf(v) == null; });
  if (bad >= 0) { const el = $(`#jl [data-j="${bad}"]`); shake(el); el.focus(); return; }
  const scores = J.titles.map((_, i) => { const s = J.sc[i] || {}; return { v: numOf(s.v), fav: !!s.fav }; });
  sending = true; btn.disabled = true;
  try { await S.submit(J.room.id, J.key, name, scores, J.ids); J.sent = true; J.editing = false; store('taikai-j-' + J.room.id, { sc: J.sc, ids: J.ids, dirty: false, at: Date.now() }); btn.textContent = '✓ 送信済み'; btn.className = 'btn done'; await new Promise(r => setTimeout(r, 1400)); }
  catch (er) { if (er.message === 'ended' || er.message === 'closed') { J.endAt = Date.now() + J.skew; J.editing = false; } if (er.message === 'pass') store('taikai-pass-' + J.room.id, ''); btn.textContent = ERR[er.message] || '送信できませんでした'; await new Promise(r => setTimeout(r, 1600)); }
  sending = false; tickJ();
};

async function restorePack() {
  try {
    const saved = await IDB.get('packs');
    if (saved && saved.list && saved.list.length) P = saved;
    else {
      // 旧形式（パック1つ）からの移行：ファイルは IDB の更新時に p0 へ移してある
      const m = await IDB.get('packmeta');
      P = { cur: 'p0', list: [{ id: 'p0', name: (m && m.root) || '譜面パック', roomId: null }] };
      if (m) { await IDB.set('packmeta:p0', m); IDB.del('packmeta').catch(() => {}); }
      await IDB.set('packs', P);
    }
    if (!curPack()) P.cur = P.list[0].id;
  } catch (e) { storeErr(e); }
  renderPacks();
  await loadPack(P.cur);
}
renderSc(); render(); updPubBtn(); fromHash(); watch(); restorePack();
