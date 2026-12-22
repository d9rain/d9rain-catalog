(() => {
  'use strict';

  // ---------- окружение ----------
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const inTg = !!(tg && tg.initData);
  const DEMO = window.__DEMO__ || null; // предпросмотр без сервера
  const PHOTO_BASE = window.__PHOTO_BASE__ || 'photos/';
  const $ = (id) => document.getElementById(id);
  const tgAtLeast = (v) => !!(inTg && tg.isVersionAtLeast && tg.isVersionAtLeast(v));

  const state = {
    items: [], byId: new Map(), info: { text: '', links: [] }, admin: false, categories: [],
    config: { seller: '', channel: '', bot: null },
    q: '', cats: new Set(), sizes: new Set(), sort: 'new', fav: new Set(), cart: new Set(),
    tab: 'catalog', scroll: {}, adminFilter: 'available', adminQ: '',
    orders: [], ordersError: '', orderFilter: 'active', orderGroup: 'orders', orderQ: '', orderDraft: null,
    users: [], usersError: '', usersQ: '',
  };

  const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'One Size'];
  const sizeRank = (s) => {
    const i = SIZE_ORDER.indexOf(s);
    if (i >= 0) return i;
    if (s[0] === 'W') return 100 + parseFloat(s.slice(1));
    if (s.startsWith('EU ')) return 200 + parseFloat(s.slice(3));
    return 400;
  };
  const STATUS_LABEL = { available: 'В продаже', sold: 'Продано', hidden: 'Скрыто' };
  const FUNKO = (window.D9Parse && window.D9Parse.FUNKO) || 'Funko Pop';

  // ---------- мелкие помощники ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null) continue;
      if (k.startsWith('aria-')) { el.setAttribute(k, String(v)); continue; }
      if (v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  const svg = (d, extra) => `<svg viewBox="0 0 24 24" aria-hidden="true">${extra || ''}<path d="${d}"/></svg>`;
  const HEART = svg('M12 20.5 4.6 13a4.9 4.9 0 0 1 7-6.9l.4.4.4-.4a4.9 4.9 0 0 1 7 6.9z');
  const CHEVRON = svg('m9 6 6 6-6 6');
  const BACK = svg('m14 6-6 6 6 6');
  const CLOSE = svg('M6 6l12 12M18 6 6 18');

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е');
  const photoUrl = (p) => (/^(data:|https?:)/.test(p) ? p : typeof localPhotos !== 'undefined' && localPhotos.has(p) ? localPhotos.get(p) : PHOTO_BASE + String(p).split('/').map(encodeURIComponent).join('/'));
  const money = (n) => Number(n).toLocaleString('ru-RU') + ' ₽';
  function priceHtml(it) {
    if (!it.price) return '<small>Цена по запросу</small>';
    return (it.priceFrom ? '<small>от </small>' : '') + esc(money(it.price));
  }
  function plural(n, one, few, many) {
    const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
  }
  // ссылки и @упоминания в тексте
  function linkify(text) {
    // без lookbehind: его нет в старых iOS
    return esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,!?)])|(^|[^\w\/.])(?:@([a-zA-Z]\w{3,31})|(t\.me\/[\w\/+?=%-]+))/g, (m, url, pre, user, tme) => {
      if (url) return `<a href="${url}" data-ext target="_blank" rel="noopener">${url}</a>`;
      const href = user ? 'https://t.me/' + user : 'https://' + tme;
      return `${pre}<a href="${href}" data-ext target="_blank" rel="noopener">${user ? '@' + user : tme}</a>`;
    });
  }
  function openLink(url) {
    if (inTg && /^https?:\/\/t\.me\//i.test(url) && tg.openTelegramLink) tg.openTelegramLink(url);
    else if (inTg && tg.openLink) tg.openLink(url);
    else window.open(url, '_blank', 'noopener');
  }
  function haptic(kind) {
    try {
      if (!tgAtLeast('6.1')) return;
      if (kind === 'ok' || kind === 'error') tg.HapticFeedback.notificationOccurred(kind === 'ok' ? 'success' : 'error');
      else tg.HapticFeedback.impactOccurred('light');
    } catch (e) { /* не критично */ }
  }
  let toastTimer;
  function toast(text, isError) {
    const el = $('toast');
    el.textContent = text;
    el.classList.toggle('is-error', !!isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 4500 : 2200);
  }
  function confirmBox(text) {
    return new Promise((resolve) => {
      if (tgAtLeast('6.2') && tg.showConfirm) tg.showConfirm(text, resolve);
      else resolve(window.confirm(text));
    });
  }

  // ---------- данные: всё лежит в репозитории GitHub ----------
  // Покупатели читают data/catalog.json с GitHub Pages. Владелец вводит свой ключ GitHub,
  // и правки сохраняются прямо в репозиторий через GitHub API — без своего сервера.
  const GH_API = window.__GH_API__ || 'https://api.github.com';
  const TOKEN_KEY = 'd9_token';
  let ghToken = '';
  function repoPath() {
    if (state.config.repo) return state.config.repo;
    const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
    if (!m) return '';
    return m[1] + '/' + (location.pathname.split('/').filter(Boolean)[0] || m[1] + '.github.io');
  }
  const b64encode = (str) => { const b = new TextEncoder().encode(str); let out = ''; for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(out); };
  const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  async function gh(method, path, body, token, repo) {
    const res = await fetch(`${GH_API}/repos/${repo || repoPath()}${path}`, {
      method, cache: 'no-store',
      headers: Object.assign({ Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + (token || ghToken) }, body ? { 'content-type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(res.status === 401 ? 'Ключ не подошёл или истёк — введите новый.'
        : res.status === 403 || res.status === 404 ? 'У ключа нет доступа к этим данным.' : 'Ошибка: ' + (data.message || res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }
  async function readCatalog() {
    const file = await gh('GET', '/contents/data/catalog.json');
    return { data: JSON.parse(b64decode(file.content)), sha: file.sha };
  }
  // читает свежий каталог, применяет правку и записывает; если его успели изменить — повторяет
  async function mutate(message, fn) {
    for (let attempt = 0; ; attempt++) {
      const { data, sha } = await readCatalog();
      const result = fn(data);
      try {
        await gh('PUT', '/contents/data/catalog.json', { message, content: b64encode(JSON.stringify(data, null, 0)), sha });
        applyCatalog(data);
        return result;
      } catch (e) {
        if ((e.status !== 409 && e.status !== 422) || attempt >= 3) throw e;
      }
    }
  }
  async function putFile(path, base64, message) {
    await gh('PUT', '/contents/' + path.split('/').map(encodeURIComponent).join('/'), { message, content: base64 });
  }
  const nowSec = () => Math.floor(Date.now() / 1000);
  const rid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const findItem = (data, id) => { const it = data.items.find((i) => String(i.id) === String(id)); if (!it) throw new Error('Вещь не найдена — возможно, её уже удалили.'); return it; };
  function applyFields(item, body) {
    let changed = false;
    const set = (k, v) => { if (JSON.stringify(item[k]) !== JSON.stringify(v)) { item[k] = v; changed = true; } };
    const str = (v, max) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max);
    if ('title' in body) set('title', str(body.title, 200) || 'Без названия');
    if ('category' in body) set('category', str(body.category, 40) || 'Другое');
    if ('size' in body) set('size', str(body.size, 200));
    if ('condition' in body) set('condition', str(body.condition, 300));
    if ('description' in body) set('description', str(body.description, 4000));
    if ('price' in body) { const n = parseInt(String(body.price).replace(/\D/g, ''), 10); set('price', n > 0 ? n : null); }
    if ('priceFrom' in body) set('priceFrom', !!body.priceFrom);
    if (('size' in body || 'category' in body) && window.D9Parse) item.sizes = window.D9Parse.normalizeSizes(item.size, item.category);
    if (body.status && STATUS_LABEL[body.status]) item.status = body.status;
    if (Array.isArray(body.photoOrder)) {
      const order = body.photoOrder.map(String);
      item.photos.sort((a, b) => { const ia = order.indexOf(String(a.id)), ib = order.indexOf(String(b.id)); return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib); });
    }
    if (changed && item.source === 'channel') item.manual = true; // правки поста больше не перезапишут текст
    item.updated = nowSec();
  }
  const api = {
    createItem: (body) => mutate('Новая вещь: ' + (body.title || 'без названия'), (data) => {
      const item = { id: rid('n'), source: 'manual', status: 'hidden', title: '', category: 'Другое', size: '', sizes: [], condition: '', price: null, priceFrom: false, description: '', tags: [], photos: [], date: nowSec(), updated: nowSec() };
      applyFields(item, body);
      data.items.push(item);
      return item.id;
    }),
    patchItem: (id, body) => mutate('Правка: ' + (body.title || id), (data) => { applyFields(findItem(data, id), body); }),
    deleteItem: (id) => mutate('Удалена вещь ' + id, (data) => { data.items.splice(data.items.indexOf(findItem(data, id)), 1); }),
    async addPhoto(id, ph) {
      const pid = rid('u');
      const rel = `items/${id}/${pid}`;
      await putFile(`photos/${rel}.jpg`, ph.full, 'Фото');
      await putFile(`photos/${rel}_t.jpg`, ph.thumb, 'Миниатюра');
      localPhotos.set(rel + '.jpg', 'data:image/jpeg;base64,' + ph.full).set(rel + '_t.jpg', 'data:image/jpeg;base64,' + ph.thumb);
      await mutate('Добавлено фото', (data) => { findItem(data, id).photos.push({ id: pid, f: rel + '.jpg', t: rel + '_t.jpg', w: ph.w, h: ph.h }); });
    },
    deletePhoto: (id, pid) => mutate('Удалено фото', (data) => {
      const it = findItem(data, id);
      const i = it.photos.findIndex((p) => String(p.id) === String(pid));
      if (i < 0) return;
      const [p] = it.photos.splice(i, 1);
      if (it.source === 'channel' && typeof p.id === 'number') (it.removedPhotos = it.removedPhotos || []).push(p.id);
    }),
    saveInfo: (info) => mutate('Текст вкладки «Инфо»', (data) => { data.info = info; }),
  };
  // только что загруженные фото показываем из памяти: на сайте они появятся через минуту-две
  const localPhotos = new Map();
  function applyCatalog(data) {
    state.items = data.items.map((i) => {
      // Распознаём прежние посты до первой синхронизации, не меняя ручные правки.
      const item = { ...i, id: String(i.id) };
      if (item.source === 'channel' && !item.manual && window.D9Parse &&
          window.D9Parse.detectCategory(item.title, item.tags || []) === FUNKO) item.category = FUNKO;
      if (item.category === FUNKO) item.sizes = [];
      return item;
    });
    state.byId = new Map(state.items.map((i) => [i.id, i]));
    state.info = data.info || { text: '', links: [] };
    state.categories = [...new Set([...(data.categories || []), FUNKO])];
    state.config = Object.assign(state.config, data.config);
  }
  function storedToken() {
    return new Promise((resolve) => {
      let local = '';
      try { local = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { /* нет доступа */ }
      const cs = cloud();
      if (local || !cs) return resolve(local);
      cs.getItem(TOKEN_KEY, (err, v) => resolve(err ? '' : v || ''));
    });
  }
  function storeToken(token) {
    try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* нет доступа */ }
    const cs = cloud();
    if (cs) { if (token) cs.setItem(TOKEN_KEY, token); else cs.removeItem(TOKEN_KEY); }
  }
  async function signIn(token) {
    const repo = await gh('GET', '', null, token);
    if (!repo.permissions || !repo.permissions.push) throw new Error('У ключа нет права на сохранение правок.');
    ghToken = token;
    storeToken(token);
    state.admin = true;
    applyCatalog((await readCatalog()).data); // владелец всегда видит самую свежую версию
    loadOrders().then(() => { if (state.admin) renderAdmin(); });
  }
  function signOut() { ghToken = ''; storeToken(''); state.admin = false; }

  // ---------- избранное ----------
  const FAV_KEY = 'd9_fav';
  const cloud = () => (tgAtLeast('6.9') && tg.CloudStorage ? tg.CloudStorage : null);
  function loadFav() {
    try { state.fav = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]').map(String)); } catch (e) { state.fav = new Set(); }
    const cs = cloud();
    if (!cs) return;
    cs.getItem(FAV_KEY, (err, value) => {
      if (err || !value) return;
      try { state.fav = new Set(JSON.parse(value).map(String)); } catch (e) { return; }
      refreshFavUi();
    });
  }
  function saveFav() {
    const value = JSON.stringify([...state.fav].slice(-300));
    try { localStorage.setItem(FAV_KEY, value); } catch (e) { /* приватный режим */ }
    const cs = cloud();
    if (cs) cs.setItem(FAV_KEY, value);
  }
  function toggleFav(id, btn) {
    id = String(id);
    if (state.fav.has(id)) state.fav.delete(id); else state.fav.add(id);
    saveFav();
    haptic();
    if (btn && state.fav.has(id)) { btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop'); }
    refreshFavUi();
  }
  function refreshFavUi() {
    document.querySelectorAll('[data-fav]').forEach((b) => {
      const on = state.fav.has(b.dataset.fav);
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-label', on ? 'Убрать из избранного' : 'В избранное');
    });
    const n = [...state.fav].filter((id) => state.byId.has(id)).length;
    $('fav-badge').hidden = !n;
    $('fav-badge').textContent = n;
    if (state.tab === 'fav') renderFav();
  }

  // ---------- корзина ----------
  // набор вещей, которые покупатель хочет купить; отправляется продавцу одним сообщением
  const CART_KEY = 'd9_cart';
  function loadCart() {
    try { state.cart = new Set(JSON.parse(localStorage.getItem(CART_KEY) || '[]').map(String)); } catch (e) { state.cart = new Set(); }
    const cs = cloud();
    if (!cs) return;
    cs.getItem(CART_KEY, (err, value) => {
      if (err || !value) return;
      try { state.cart = new Set(JSON.parse(value).map(String)); } catch (e) { return; }
      refreshCartUi();
    });
  }
  function saveCart() {
    const value = JSON.stringify([...state.cart].slice(-100));
    try { localStorage.setItem(CART_KEY, value); } catch (e) { /* приватный режим */ }
    const cs = cloud();
    if (cs) cs.setItem(CART_KEY, value);
  }
  function cartItems() {
    return [...state.cart].map((id) => state.byId.get(id)).filter((i) => i && i.status === 'available');
  }
  function toggleCart(id) {
    id = String(id);
    const had = state.cart.has(id);
    if (had) state.cart.delete(id); else state.cart.add(id);
    saveCart();
    haptic();
    toast(had ? 'Убрал из корзины' : 'Добавил в корзину');
    refreshCartUi();
  }
  function refreshCartUi() {
    document.querySelectorAll('[data-cart]').forEach((b) => {
      const on = state.cart.has(b.dataset.cart);
      b.setAttribute('aria-pressed', on);
      const label = b.querySelector('span');
      if (label) label.textContent = on ? '✓ В корзине' : 'В корзину';
    });
    const n = cartItems().length;
    $('cart-badge').hidden = !n;
    $('cart-badge').textContent = n;
    if (state.tab === 'cart') renderCart();
  }
  function cartText() {
    const list = cartItems();
    const shown = list.slice(0, 10);
    const lines = [];
    shown.forEach((it, n) => {
      const size = sizeLabel(it) ? ' (' + sizeLabel(it) + ')' : '';
      const price = it.price ? money(it.price) : 'цена по запросу';
      lines.push(`${n + 1}. ${it.title}${size} — ${price}`);
      const link = postUrl(it);
      if (link) lines.push('   ' + link);
    });
    if (list.length > shown.length) lines.push(`…и ещё ${list.length - shown.length}`);
    const total = list.reduce((s, i) => s + (i.price || 0), 0);
    let text = 'Здравствуйте! Хочу купить:\n' + lines.join('\n');
    if (total) text += '\n\nИтого: ' + money(total);
    return text;
  }
  function renderCart() {
    const list = cartItems();
    $('cart-empty').hidden = list.length > 0;
    $('cart-bar').hidden = !list.length;
    const total = list.reduce((s, i) => s + (i.price || 0), 0);
    $('cart-total').textContent = total ? money(total) : '';
    $('cart-list').replaceChildren(...list.map((it) => h('div', { class: 'cart-row' },
      h('a', { class: 'cart-link', href: '#item/' + it.id },
        h('div', { class: 'row-img' }, thumbImg(it)),
        h('div', { class: 'row-main' },
          h('div', { class: 'row-title' }, it.title),
          h('div', { class: 'row-sub' }, [it.price ? money(it.price) : 'цена по запросу', sizeLabel(it)].filter(Boolean).join(', ')))),
      h('button', { class: 'cart-del', type: 'button', 'aria-label': 'Убрать из корзины', onclick: () => toggleCart(it.id) }, '×'))));
  }

  // ---------- заказы под заказ ----------
  // Данные лежат в ОТДЕЛЬНОМ ПРИВАТНОМ репозитории: каталог публичный, имена покупателей там видеть нельзя.
  const ORDERS_REPO = 'd9rain/d9rain-orders';
  const ORDERS_FILE = 'data/orders.json';
  const ORDER_STATUS = [['ordered', 'Заказан'], ['bought', 'Выкуплен'], ['shipping', 'Едет'], ['stock', 'У меня'], ['done', 'Отдан'], ['canceled', 'Отменён']];
  const ORDER_LABEL = {};
  ORDER_STATUS.forEach((s) => { ORDER_LABEL[s[0]] = s[1]; });
  const isOrderActive = (o) => o.status !== 'done' && o.status !== 'canceled';
  const orderDebt = (o) => Math.max(0, (o.price || 0) - (o.paid || 0));
  const daysAgo = (ts) => Math.max(0, Math.floor((nowSec() - (ts || nowSec())) / 86400));
  const daysText = (n) => (n === 0 ? 'сегодня' : n + ' ' + plural(n, 'день', 'дня', 'дней'));

  async function readOrdersFile() {
    try {
      const r = await gh('GET', '/contents/' + ORDERS_FILE, null, null, ORDERS_REPO);
      const data = r && r.content ? JSON.parse(b64decode(r.content)) : { orders: [] };
      if (!Array.isArray(data.orders)) data.orders = [];
      return { data, sha: r && r.sha };
    } catch (e) {
      if (e.status === 404) return { data: { orders: [] }, sha: null };
      throw e;
    }
  }
  function ordersErrorText(e) {
    if (e && (e.status === 404 || e.status === 403)) {
      return 'Нет доступа к данным заказов. Проверьте, что в настройках обновлений добавлен ключ ORDERS_TOKEN с правом записи.';
    }
    return (e && e.message) || 'Не удалось загрузить заказы.';
  }
  async function loadOrders() {
    if (!state.admin) return [];
    try {
      const { data } = await readOrdersFile();
      state.orders = data.orders;
      state.ordersError = '';
    } catch (e) {
      state.orders = [];
      state.ordersError = ordersErrorText(e);
    }
    return state.orders;
  }
  async function mutateOrders(message, fn) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const { data, sha } = await readOrdersFile();
      const result = fn(data);
      const body = { message, content: b64encode(JSON.stringify(data)) };
      if (sha) body.sha = sha;
      try {
        await gh('PUT', '/contents/' + ORDERS_FILE, body, null, ORDERS_REPO);
        state.orders = data.orders;
        state.ordersError = '';
        return result;
      } catch (e) {
        if (e.status !== 409 && e.status !== 422) throw e;
      }
    }
    throw new Error('Не удалось сохранить заказы — попробуйте ещё раз');
  }
  async function putOrderPhoto(id, base64) {
    await gh('PUT', '/contents/photos/' + encodeURIComponent(id) + '.jpg', { message: 'Фото заказа ' + id, content: base64 }, null, ORDERS_REPO);
    return 'photos/' + id + '.jpg';
  }
  const orderPhotos = new Map();
  async function orderPhotoUrl(path) {
    if (orderPhotos.has(path)) return orderPhotos.get(path);
    try {
      const r = await gh('GET', '/contents/' + path.split('/').map(encodeURIComponent).join('/'), null, null, ORDERS_REPO);
      const url = 'data:image/jpeg;base64,' + String((r && r.content) || '').replace(/\s/g, '');
      orderPhotos.set(path, url);
      return url;
    } catch (e) { return ''; }
  }
  function orderThumb(o) {
    const box = h('div', { class: 'ord-photo' });
    const linked = o.itemId ? state.byId.get(String(o.itemId)) : null;
    if (linked) {
      const img = thumbImg(linked);
      if (img) box.append(img);
    } else if (o.photo) {
      const img = h('img', { alt: '', loading: 'lazy' });
      orderPhotoUrl(o.photo).then((u) => { if (u) img.src = u; });
      box.append(img);
    }
    return box;
  }
  function orderRow(o, hideBuyer) {
    const debt = orderDebt(o);
    const st = ORDER_LABEL[o.status] ? o.status : 'ordered';
    return h('a', { class: 'ord-row', href: '#order/' + o.id },
      orderThumb(o),
      h('div', { class: 'ord-main' },
        hideBuyer ? null : h('div', { class: 'ord-buyer' }, o.buyer || 'Без имени',
          o.username ? h('span', { class: 'ord-user' }, ' @' + o.username) : null),
        h('div', { class: hideBuyer ? 'ord-buyer' : 'ord-title' }, o.title || 'Без названия'),
        h('div', { class: 'ord-meta' },
          [o.price ? money(o.price) : 'без цены', o.size || '', debt ? 'долг ' + money(debt) : ''].filter(Boolean).join(' · '))),
      h('div', { class: 'ord-side' },
        h('span', { class: 'ord-status st-' + st }, ORDER_LABEL[st]),
        h('span', { class: 'ord-days' }, daysText(daysAgo(o.date)))));
  }

  function renderOrders() {
    const root = $('orders-sheet');
    const q = norm(state.orderQ);
    let list = state.orders.slice();
    if (state.orderFilter === 'active') list = list.filter(isOrderActive);
    else if (state.orderFilter === 'done') list = list.filter((o) => o.status === 'done');
    if (q) list = list.filter((o) => norm([o.buyer, o.username, o.title].join(' ')).indexOf(q) >= 0);
    list.sort((a, b) => (b.date || 0) - (a.date || 0));

    const search = h('input', { type: 'search', placeholder: 'Ник или вещь', value: state.orderQ, 'aria-label': 'Поиск по заказам' });
    search.addEventListener('input', () => { state.orderQ = search.value; renderOrders(); });

    const seg = (key, items) => h('div', { class: 'seg' }, items.map(([val, label]) =>
      h('button', { type: 'button', 'aria-pressed': state[key] === val, onclick: () => { state[key] = val; renderOrders(); } }, label)));

    let body;
    if (state.ordersError) {
      body = h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, 'Заказы недоступны'),
        h('p', {}, state.ordersError),
        h('button', { class: 'btn btn-quiet', type: 'button', onclick: (e) => { e.currentTarget.disabled = true; loadOrders().then(renderOrders); } }, 'Проверить снова'));
    } else if (!list.length) {
      body = h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, state.orders.length ? 'Ничего не найдено' : 'Заказов пока нет'),
        h('p', {}, state.orders.length ? 'Измените фильтр или поиск.' : 'Нажмите «+ Заказ», чтобы записать первый.'));
    } else if (state.orderGroup === 'people') {
      const groups = [];
      const map = new Map();
      list.forEach((o) => {
        const key = norm(o.username || o.buyer || 'без имени');
        if (!map.has(key)) { map.set(key, []); groups.push(map.get(key)); }
        map.get(key).push(o);
      });
      body = h('div', { class: 'ord-groups' }, groups.map((orders) => {
        const head = orders[0];
        const sum = orders.reduce((s, o) => s + (o.price || 0), 0);
        const debt = orders.reduce((s, o) => s + orderDebt(o), 0);
        return h('section', { class: 'ord-group' },
          h('div', { class: 'ord-group-head' },
            h('b', {}, head.buyer || 'Без имени'),
            head.username ? h('span', { class: 'ord-user' }, '@' + head.username) : null,
            h('span', { class: 'ord-group-sum' }, money(sum) + (debt ? ' · долг ' + money(debt) : ''))),
          ...orders.map((o) => orderRow(o, true)));
      }));
    } else {
      body = h('div', { class: 'ord-list' }, list.map(orderRow));
    }

    root.replaceChildren(
      h('div', { class: 'sheet-head no-back' },
        h('h1', {}, 'Заказы'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Закрыть', html: CLOSE, onclick: goBack })),
      h('div', { class: 'sheet-inner orders-inner' },
        h('label', { class: 'search' }, h('span', { html: svg('m20 20-3.6-3.6', '<circle cx="11" cy="11" r="7"/>') }), search),
        seg('orderFilter', [['active', 'Активные'], ['done', 'Отданные'], ['all', 'Все']]),
        seg('orderGroup', [['orders', 'По заказам'], ['people', 'По людям']]),
        body),
      h('div', { class: 'sheet-foot' },
        h('button', { class: 'btn', type: 'button', onclick: () => { state.orderDraft = null; location.hash = '#order/new'; } }, '+ Заказ')));
    root.scrollTop = 0;
  }

  function renderOrderEditor(id) {
    const root = $('order-sheet');
    const isNew = id === 'new';
    const src = isNew ? null : state.orders.find((o) => String(o.id) === String(id));
    if (!isNew && !src) {
      root.replaceChildren(h('div', { class: 'sheet-inner form' }, h('p', {}, 'Заказ не найден.')));
      return;
    }
    const d = isNew
      ? Object.assign({ id: null, buyer: '', username: '', title: '', size: '', price: null, paid: 0, status: 'ordered', note: '', itemId: '', photo: '' }, state.orderDraft || {})
      : JSON.parse(JSON.stringify(src));
    state.orderDraft = null;

    const f = {
      buyer: h('input', { type: 'text', value: d.buyer || '', placeholder: 'Как зовут в Telegram', maxlength: 80 }),
      username: h('input', { type: 'text', value: d.username || '', placeholder: 'd9drain (без @)', autocapitalize: 'off', spellcheck: 'false', maxlength: 40 }),
      title: h('input', { type: 'text', value: d.title || '', placeholder: 'Худи Vetements', maxlength: 200 }),
      size: h('input', { type: 'text', value: d.size || '', placeholder: 'L', maxlength: 100 }),
      price: h('input', { type: 'text', inputmode: 'numeric', value: d.price || '', placeholder: '45000' }),
      paid: h('input', { type: 'text', inputmode: 'numeric', value: d.paid || '', placeholder: '0' }),
      note: h('textarea', { placeholder: 'Сроки, пожелания, что уточнить', maxlength: 2000 }),
    };
    f.note.value = d.note || '';

    const debtLine = h('div', { class: 'field-hint ord-debt' });
    const refreshDebt = () => {
      const price = parseInt(String(f.price.value).replace(/\D/g, ''), 10) || 0;
      const paid = parseInt(String(f.paid.value).replace(/\D/g, ''), 10) || 0;
      debtLine.textContent = price
        ? (paid >= price ? 'Оплачено полностью' : 'Долг: ' + money(price - paid))
        : 'Укажите цену, чтобы видеть долг';
    };
    f.price.addEventListener('input', refreshDebt);
    f.paid.addEventListener('input', refreshDebt);
    refreshDebt();

    const segStatus = h('div', { class: 'fchips' });
    const drawStatus = () => {
      segStatus.replaceChildren(...ORDER_STATUS.map(([val, label]) =>
        h('button', { class: 'fchip', type: 'button', 'aria-pressed': d.status === val, onclick: () => { d.status = val; drawStatus(); } }, label)));
    };
    drawStatus();

    let photoBase64 = '';
    const photoBox = h('div', { class: 'ph' });
    const drawPhoto = () => {
      photoBox.replaceChildren();
      const linked = d.itemId ? state.byId.get(String(d.itemId)) : null;
      if (photoBase64) photoBox.append(h('img', { src: 'data:image/jpeg;base64,' + photoBase64, alt: '' }));
      else if (linked && thumbImg(linked)) photoBox.append(thumbImg(linked));
      else if (d.photo) {
        const img = h('img', { alt: '' });
        orderPhotoUrl(d.photo).then((u) => { if (u) img.src = u; });
        photoBox.append(img);
      }
    };
    drawPhoto();

    const fileInput = h('input', { type: 'file', accept: 'image/*' });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        const img = await loadImage(file);
        photoBase64 = shrink(img, 700, 0.72).data;
        d.itemId = '';
        drawPhoto();
      } catch (e) { toast(e.message, true); }
    });

    const saveBtn = h('button', { class: 'btn', type: 'button', onclick: save }, 'Сохранить');
    async function save() {
      saveBtn.disabled = true;
      try {
        const price = parseInt(String(f.price.value).replace(/\D/g, ''), 10) || 0;
        const paid = parseInt(String(f.paid.value).replace(/\D/g, ''), 10) || 0;
        const body = {
          buyer: f.buyer.value.trim(), username: f.username.value.trim().replace(/^@/, ''),
          title: f.title.value.trim(), size: f.size.value.trim(),
          price, paid, status: d.status || 'ordered',
          note: f.note.value.trim(), itemId: d.itemId || '',
        };
        if (!body.title) { toast('Укажите вещь', true); f.title.focus(); saveBtn.disabled = false; return; }
        const oid = d.id || rid('o');
        body.photo = photoBase64 ? await putOrderPhoto(oid, photoBase64) : (d.photo || '');
        if (d.id) {
          await mutateOrders('Правка заказа: ' + (body.title || body.buyer), (data) => {
            const o = data.orders.find((x) => String(x.id) === String(d.id));
            if (o) Object.assign(o, body, { updated: nowSec() });
          });
        } else {
          await mutateOrders('Новый заказ: ' + (body.title || body.buyer), (data) => {
            data.orders.push(Object.assign({ id: oid, date: nowSec(), updated: nowSec() }, body));
          });
        }
        haptic('ok');
        toast('Заказ сохранён');
        goBack();
      } catch (e) { toast(ordersErrorText(e), true); haptic('error'); }
      saveBtn.disabled = false;
    }

    async function remove() {
      if (!(await confirmBox('Удалить этот заказ?'))) return;
      try {
        await mutateOrders('Удалён заказ ' + (d.title || d.buyer || d.id), (data) => {
          const i = data.orders.findIndex((x) => String(x.id) === String(d.id));
          if (i >= 0) data.orders.splice(i, 1);
        });
        toast('Заказ удалён');
        goBack();
      } catch (e) { toast(ordersErrorText(e), true); }
    }

    const field = (label, control, hint) => h('label', { class: 'field' }, h('span', {}, label), control, hint ? h('div', { class: 'field-hint' }, hint) : null);

    root.replaceChildren(h('div', { class: 'sheet-inner form' },
      backBtn(),
      h('h1', {}, isNew ? 'Новый заказ' : 'Заказ'),
      h('div', { class: 'ord-photo-edit' },
        photoBox,
        h('div', {},
          h('label', { class: 'btn btn-quiet', style: 'display:inline-flex;min-height:44px;padding:0 16px;' }, fileInput, 'Загрузить фото'),
          h('div', { class: 'ord-photo-hint' }, d.itemId ? 'Фото берётся из каталога' : 'Своё фото, если вещи нет в каталоге'))),
      h('div', { class: 'field' }, h('span', {}, 'Статус'), segStatus),
      field('Покупатель', f.buyer, 'Имя, как в переписке'),
      field('Ник в Telegram', f.username, 'Без @ — чтобы быстро написать'),
      field('Вещь', f.title),
      field('Размер', f.size),
      field('Цена, ₽', f.price),
      field('Предоплата, ₽', f.paid),
      debtLine,
      field('Заметка', f.note),
      d.username ? h('div', {}, ext({ class: 'post-link' }, 'https://t.me/' + d.username, 'Написать @' + d.username)) : null,
      isNew ? null : h('div', { class: 'form-foot' }, h('button', { class: 'btn btn-danger', type: 'button', onclick: remove }, 'Удалить заказ')),
      h('div', { class: 'item-bar' }, saveBtn)));
    root.scrollTop = 0;
  }

  // ---------- пользователи бота ----------
  // Список ведёт синхронизация: она записывает каждого, кто написал боту (у неё есть BOT_TOKEN).
  const USERS_FILE = 'data/users.json';
  async function loadUsers() {
    if (!state.admin) return [];
    try {
      const r = await gh('GET', '/contents/' + USERS_FILE, null, null, ORDERS_REPO);
      const data = r && r.content ? JSON.parse(b64decode(r.content)) : { users: [] };
      state.users = Array.isArray(data.users) ? data.users : [];
      state.usersError = '';
    } catch (e) {
      state.users = [];
      state.usersError = (e && (e.status === 404 || e.status === 403))
        ? 'Файл с пользователями ещё не создан. Он появится после ближайшей синхронизации — проверьте, что в Actions добавлен секрет ORDERS_TOKEN.'
        : ordersErrorText(e);
    }
    return state.users;
  }
  const fmtDay = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '');
  function renderUsers() {
    const root = $('users-sheet');
    const q = norm(state.usersQ);
    const list = state.users
      .filter((u) => !q || norm([u.name, u.username].join(' ')).indexOf(q) >= 0)
      .slice()
      .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

    const search = h('input', { type: 'search', placeholder: 'Имя или ник', value: state.usersQ, 'aria-label': 'Поиск по пользователям' });
    search.addEventListener('input', () => { state.usersQ = search.value; renderUsers(); });

    let body;
    if (state.usersError) {
      body = h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, 'Список недоступен'),
        h('p', {}, state.usersError),
        h('button', { class: 'btn btn-quiet', type: 'button', onclick: (e) => { e.currentTarget.disabled = true; loadUsers().then(renderUsers); } }, 'Проверить снова'));
    } else if (!list.length) {
      body = h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, 'Пока никого'),
        h('p', {}, 'Сюда попадают те, кто написал боту. Список обновится после следующей синхронизации.'));
    } else {
      body = h('div', { class: 'usr-list' }, list.map((u) => {
        const initial = String(u.name || u.username || '?').trim().charAt(0).toUpperCase();
        const inner = [
          h('span', { class: 'usr-ava' }, initial),
          h('div', { class: 'usr-main' },
            h('div', { class: 'usr-name' }, u.name || (u.username ? '@' + u.username : 'Без имени'),
              u.name && u.username ? h('span', { class: 'usr-user' }, ' @' + u.username) : null),
            h('div', { class: 'usr-meta' },
              [u.firstSeen ? 'пришёл ' + fmtDay(u.firstSeen) : '',
                u.count ? u.count + ' ' + plural(u.count, 'сообщение', 'сообщения', 'сообщений') : ''].filter(Boolean).join(' · '))),
        ];
        return u.username
          ? h('a', { class: 'usr-row', href: 'https://t.me/' + u.username, 'data-ext': '1' }, ...inner)
          : h('div', { class: 'usr-row' }, ...inner);
      }));
    }

    root.replaceChildren(
      h('div', { class: 'sheet-head no-back' },
        h('h1', {}, 'Пользователи' + (state.users.length ? ' · ' + state.users.length : '')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Закрыть', html: CLOSE, onclick: goBack })),
      h('div', { class: 'sheet-inner orders-inner' },
        h('label', { class: 'search' }, h('span', { html: svg('m20 20-3.6-3.6', '<circle cx="11" cy="11" r="7"/>') }), search),
        body,
        h('div', { class: 'usr-note' }, 'Здесь только те, кто писал боту. Открытия каталога по кнопке Telegram боту не сообщает — таких людей он не видит.')));
    root.scrollTop = 0;
  }

  // ---------- пост в канале ----------
  // своей ссылки на сайт не отправляем: кнопка открывает сам пост, оттуда штатная «Пересылка»
  function postUrl(it) {
    return it.msgId && state.config.channel ? `https://t.me/${state.config.channel}/${it.msgId}` : '';
  }

  // ---------- карточки ----------
  function sizeLabel(it) { return it.sizes && it.sizes.length ? it.sizes.join(' ') : ''; }
  function thumbImg(it) {
    const p = it.photos[0];
    if (!p) return null;
    const img = h('img', { src: photoUrl(p.t || p.f), alt: '', loading: 'lazy', decoding: 'async' });
    if (p.t && p.t !== p.f) img.addEventListener('error', () => { img.src = photoUrl(p.f); }, { once: true });
    return img;
  }
  function card(it) {
    const label = sizeLabel(it);
    return h('article', { class: 'card' + (it.status !== 'available' ? ' is-sold' : '') },
      h('a', { class: 'card-link', href: '#item/' + it.id },
        h('div', { class: 'card-photo' }, thumbImg(it)),
        h('div', { class: 'card-body' },
          h('h3', { class: 'card-title' }, it.title),
          h('div', { class: 'card-meta' },
            h('span', { class: 'price', html: priceHtml(it) }),
            label ? h('span', { class: 'tag' }, label) : null))),
      it.status !== 'available' ? h('span', { class: 'sold-mark' }, it.status === 'sold' ? 'Продано' : 'Скрыто') : null,
      h('button', { class: 'heart', type: 'button', 'data-fav': it.id, 'aria-pressed': state.fav.has(it.id),
        'aria-label': state.fav.has(it.id) ? 'Убрать из избранного' : 'В избранное', html: HEART, onclick: (e) => toggleFav(it.id, e.currentTarget) }));
  }

  // ---------- каталог ----------
  const available = () => state.items.filter((i) => i.status === 'available');
  function matchesQuery(it, query) {
    if (!query) return true;
    const alias = it.category === FUNKO ? 'фанко поп функо поп funkopop' : '';
    const hay = it._hay || (it._hay = norm([it.title, it.category, it.size, (it.sizes || []).join(' '),
      (it.tags || []).join(' '), it.description, alias].join(' ')));
    return norm(query).split(/\s+/).every((w) => hay.includes(w));
  }
  function matches(it, skip) {
    if (skip !== 'cat' && state.cats.size && !state.cats.has(it.category)) return false;
    if (skip !== 'size' && state.sizes.size && !(it.sizes || []).some((s) => state.sizes.has(s))) return false;
    return matchesQuery(it, state.q);
  }
  function sortItems(list, sort) {
    if (sort === 'cheap') return list.sort((a, b) => (a.price || Infinity) - (b.price || Infinity) || b.date - a.date);
    if (sort === 'dear') return list.sort((a, b) => (b.price || 0) - (a.price || 0) || b.date - a.date);
    return list.sort((a, b) => b.date - a.date);
  }
  // короткие подписи для ленты: длинные названия категорий не влезают в один ряд
  const SHORT_CAT = {
    'Футболки': 'Футболки', 'Худи и зипки': 'Худи и зипки', 'Головные уборы': 'Головные уборы', 'Лонгсливы': 'Лонгсливы',
    'Обувь': 'Обувь', 'Аксессуары': 'Аксессуары', 'Штаны': 'Штаны', 'Верхняя одежда': 'Верхняя одежда', 'Винил': 'Винил', 'Другое': 'Другое',
  };
  const shortCat = (c) => SHORT_CAT[c] || c;
  // размеры группируем по формату записи, а не по типу вещи: штаны бывают и W, и L/XL
  function sizeGroups(list) {
    return [
      ['Буквы и One Size', list.filter((s) => !/^(EU |W\d)/.test(s) && !/^\d+\s+\d+\/\d+/.test(s))],
      ['Головные уборы', list.filter((s) => /^\d+\s+\d+\/\d+/.test(s))],
      ['Обувь (EU)', list.filter((s) => s.startsWith('EU '))],
      ['Поясной размер (W)', list.filter((s) => /^W\d/.test(s))],
    ].filter((g) => g[1].length);
  }
  function categoriesOf(all) {
    const list = state.categories.filter((c) => all.some((i) => i.category === c));
    all.forEach((i) => { if (!list.includes(i.category)) list.push(i.category); });
    return list;
  }
  function popularCats(all) {
    const n = {};
    all.forEach((i) => { n[i.category] = (n[i.category] || 0) + 1; });
    return categoriesOf(all).slice().sort((a, b) => (n[b] || 0) - (n[a] || 0)).slice(0, 3);
  }

  function renderFilters() {
    const all = available();
    const counts = {};
    all.forEach((i) => { counts[i.category] = (counts[i.category] || 0) + 1; });
    const cats = categoriesOf(all).slice().sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
    const pop = popularCats(all);

    // лента в шапке: «Все», три ходовые категории и «Ещё»
    const shown = pop.slice();
    [...state.cats].reverse().forEach((c) => { if (!shown.includes(c)) shown.unshift(c); });
    $('cats').replaceChildren(
      h('button', { class: 'cat', type: 'button', 'aria-pressed': !state.cats.size, onclick: clearCats }, 'Все'),
      ...shown.map((c) => h('button', { class: 'cat', type: 'button', 'aria-pressed': state.cats.has(c), onclick: () => toggleCat(c) }, shortCat(c))),
      h('button', { class: 'cat cat-more', type: 'button', onclick: () => openSheet('filters') }, 'Ещё'));

    // шторка «Тип вещи»
    $('sheet-cats').replaceChildren(
      h('button', { class: 'fchip', type: 'button', 'aria-pressed': !state.cats.size, onclick: clearCats }, 'Все'),
      ...cats.map((c) => h('button', { class: 'fchip', type: 'button', 'aria-pressed': state.cats.has(c), onclick: () => toggleCat(c) }, c)));

    // экран размера
    const sizes = new Set();
    all.filter((i) => matches(i, 'size')).forEach((i) => (i.sizes || []).forEach((s) => sizes.add(s)));
    state.sizes.forEach((s) => sizes.add(s));
    const sorted = [...sizes].sort((a, b) => sizeRank(a) - sizeRank(b) || a.localeCompare(b));
    $('sizes-list').replaceChildren(...sizeGroups(sorted).map(([label, list]) => h('div', { class: 'sgroup' },
      h('div', { class: 'sgroup-t' }, label),
      h('div', { class: 'stags' }, list.map((s) => h('button', { class: 'tag', type: 'button', 'aria-pressed': state.sizes.has(s), onclick: () => toggleSize(s) }, s))))));

    // сводка в строке «Размер» и счётчик на плашке
    const chosen = [...state.sizes].sort((a, b) => sizeRank(a) - sizeRank(b));
    const sum = $('size-sum');
    sum.textContent = chosen.length ? chosen.join(', ') : 'любой';
    sum.classList.toggle('is-on', chosen.length > 0);

    const active = state.cats.size + state.sizes.size;
    $('fcount').hidden = !active;
    $('fcount').textContent = active;
    $('open-filters').classList.toggle('is-on', active > 0);

    // чипы выбранного под шапкой
    const chips = [];
    [...state.cats].forEach((c) => chips.push(h('button', { class: 'fx', type: 'button', onclick: () => toggleCat(c) }, shortCat(c), h('b', {}, '×'))));
    chosen.forEach((s) => chips.push(h('button', { class: 'fx', type: 'button', onclick: () => toggleSize(s) }, s, h('b', {}, '×'))));
    $('active').replaceChildren(...chips);
  }
  function toggleCat(c) { if (state.cats.has(c)) state.cats.delete(c); else state.cats.add(c); haptic(); renderCatalog(); }
  function clearCats() { state.cats.clear(); haptic(); renderCatalog(); }
  function toggleSize(s) { if (state.sizes.has(s)) state.sizes.delete(s); else state.sizes.add(s); haptic(); renderCatalog(); }
  function resetFilters() {
    state.q = ''; state.cats.clear(); state.sizes.clear();
    $('q').value = ''; $('q-clear').hidden = true;
    renderCatalog();
  }
  function renderCatalog() {
    renderFilters();
    const list = sortItems(available().filter((i) => matches(i)), state.sort);
    $('grid').replaceChildren(...list.map(card));
    const filtered = !!(state.q || state.cats.size || state.sizes.size);
    const countText = list.length + ' ' + plural(list.length, 'вещь', 'вещи', 'вещей');
    $('count').textContent = countText;
    $('cta-count').textContent = countText;
    $('size-count').textContent = countText;
    $('reset').hidden = !filtered;
    $('empty').hidden = list.length > 0;
    $('grid').hidden = !list.length;
  }

  // Отдельный поиск и сортировка. Размеры и фильтры одежды здесь не действуют.
  function renderFunko() {
    const stock = available().filter((i) => i.category === FUNKO);
    const query = $('funko-q').value.trim().replace(/[#№]\s*(?=\d)/g, '');
    const list = sortItems(stock.filter((it) => matchesQuery(it, query)), $('funko-sort').value);
    $('funko-add').hidden = !state.admin;
    $('funko-tools').hidden = !stock.length;
    $('funko-clear').hidden = !$('funko-q').value;
    $('funko-count').textContent = list.length + ' ' + plural(list.length, 'позиция', 'позиции', 'позиций');
    $('funko-grid').replaceChildren(...list.map(card));
    $('funko-grid').hidden = !list.length;
    $('funko-no-results').hidden = !stock.length || !!list.length;
    $('funko-empty').hidden = !!stock.length;
    $('funko-ask').hidden = !state.config.seller;
    $('funko-ask').href = sellerUrl('Здравствуйте! Подскажите, когда ожидается поступление Funko Pop?');
  }

  function renderFav() {
    const list = [...state.fav].reverse().map((id) => state.byId.get(id)).filter((i) => i && (i.status !== 'hidden' || state.admin));
    $('fav-grid').replaceChildren(...list.map(card));
    $('fav-empty').hidden = list.length > 0;
  }

  // ---------- инфо ----------
  // внешняя ссылка: в Telegram открывается через его API, в обычном браузере — в новой вкладке
  function ext(attrs, url, ...kids) {
    return h('a', Object.assign({ href: url, 'data-ext': true, target: '_blank', rel: 'noopener' }, attrs), ...kids);
  }
  function sellerUrl(text) {
    const base = 'https://t.me/' + state.config.seller;
    return text ? base + '?text=' + encodeURIComponent(text) : base;
  }
  function renderInfo() {
    const blocks = [];
    let lead = null;
    for (const raw of String(state.info.text || '').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#')) blocks.push(h('h2', {}, line.replace(/^#+\s*/, '')));
      else if (!blocks.length && !lead) lead = h('p', { class: 'info-lead', html: linkify(line) });
      else blocks.push(h('p', { html: linkify(line) }));
    }
    const links = (state.info.links || []).map((l) => ext({}, l.url, h('span', {}, l.label), h('span', { html: CHEVRON })));
    $('view-info').replaceChildren(h('div', { class: 'info' },
      h('div', { class: 'info-head' },
        h('span', { class: 'ava ava-lg', html: '<b>D9</b><img src="avatar.jpg" alt="" onerror="this.remove()">' }),
        h('div', {}, h('h1', { class: 'wordmark' }, 'D9rain'),
          state.config.channel ? h('div', { class: 'info-sub' }, '@' + state.config.channel) : null)),
      lead,
      state.config.seller ? ext({ class: 'btn btn-block' }, sellerUrl(), 'Написать @' + state.config.seller) : null,
      h('div', { class: 'sparkle', 'aria-hidden': 'true' }, '✦ ✧ ✦'),
      h('div', { class: 'info-text' }, blocks),
      links.length ? h('div', { class: 'links' }, links) : null,
      DEMO ? null : (state.admin
        ? h('div', { class: 'owner' }, h('button', { class: 'link-btn', type: 'button', onclick: () => { signOut(); afterAuthChange(); toast('Вы вышли из управления'); } }, 'Выйти из управления'))
        : null)));
  }
  function afterAuthChange() {
    document.querySelector('#tabbar [data-tab="admin"]').hidden = !state.admin;
    afterDataChange();
    renderInfo();
  }
  function renderOwnerLogin() {
    const root = $('editor');
    const input = h('input', { type: 'text', placeholder: 'вставьте ключ', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const btn = h('button', { class: 'btn', type: 'button' }, 'Войти');
    btn.addEventListener('click', async () => {
      const token = input.value.trim();
      if (!token) { input.focus(); return; }
      btn.disabled = true;
      try {
        await signIn(token);
        afterAuthChange();
        toast('Готово, вкладка «Управление» открыта');
        history.replaceState(null, '', '#admin');
        route();
      } catch (e) { toast(e.message, true); }
      btn.disabled = false;
    });
    root.replaceChildren(h('div', { class: 'sheet-inner form' },
      backBtn(),
      h('h1', {}, 'Доступ владельца'),
      h('label', { class: 'field' }, h('span', {}, 'Ключ доступа'), input,
        h('div', { class: 'field-hint' }, 'Служебный ключ владельца. Хранится только на ваших устройствах и нужен, чтобы сохранять правки в каталоге.')),
      h('div', { class: 'item-bar' }, btn)));
  }

  // ---------- карточка вещи ----------
  function orderText(it) {
    const parts = [it.title];
    if (it.size) parts.push('размер ' + (sizeLabel(it) || it.size));
    if (it.price) parts.push((it.priceFrom ? 'от ' : '') + money(it.price));
    let text = 'Здравствуйте! Интересует: ' + parts.join(', ');
    if (it.msgId && state.config.channel) text += `\nhttps://t.me/${state.config.channel}/${it.msgId}`;
    return text;
  }
  function renderItem(id) {
    const it = state.byId.get(String(id));
    const root = $('item');
    if (!it || (it.status === 'hidden' && !state.admin)) {
      root.replaceChildren(h('div', { class: 'sheet-inner' }, backBtn(),
        h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, 'Вещь не найдена'), h('p', {}, 'Возможно, её уже продали.'), h('a', { class: 'btn btn-quiet', href: '#' }, 'Перейти в каталог'))));
      return;
    }
    const photos = it.photos;
    const first = photos[0];
    const ratio = first && first.w && first.h ? Math.min(1.25, Math.max(0.75, first.w / first.h)) : 0.75;
    const counter = h('span', { class: 'counter' }, '1 / ' + photos.length);
    const track = h('div', { class: 'gallery-track' }, photos.map((p, n) => {
      const img = h('img', { src: photoUrl(n === 0 && p.t ? p.t : p.f), alt: n === 0 ? it.title : '', loading: n < 2 ? 'eager' : 'lazy', decoding: 'async' });
      if (n === 0 && p.t && p.t !== p.f) { // сначала лёгкая обложка, затем полное фото
        const full = new Image();
        full.onload = () => { img.src = full.src; };
        full.src = photoUrl(p.f);
      }
      return h('div', { class: 'slide', style: `aspect-ratio:${ratio}` }, img);
    }));
    track.addEventListener('scroll', () => {
      const n = Math.round(track.scrollLeft / Math.max(1, track.clientWidth)) + 1;
      counter.textContent = Math.min(photos.length, Math.max(1, n)) + ' / ' + photos.length;
    }, { passive: true });
    const step = (d) => track.scrollBy({ left: d * track.clientWidth, behavior: 'smooth' });
    const sold = it.status !== 'available';
    const specs = [['Размер', it.size], ['Состояние', it.condition]].filter((r) => r[1]);
    const post = postUrl(it);
    const inCart = state.cart.has(it.id);
    const cartBtn = h('button', {
      class: 'btn btn-quiet', type: 'button', 'data-cart': it.id, 'aria-pressed': inCart,
      onclick: () => toggleCart(it.id),
    }, h('span', {}, inCart ? '✓ В корзине' : 'В корзину'));

    root.replaceChildren(h('div', { class: 'sheet-inner' },
      backBtn(),
      photos.length ? h('div', { class: 'gallery' }, track,
        photos.length > 1 ? [counter,
          h('button', { class: 'gallery-nav prev', type: 'button', 'aria-label': 'Предыдущее фото', html: BACK, onclick: () => step(-1) }),
          h('button', { class: 'gallery-nav next', type: 'button', 'aria-label': 'Следующее фото', html: CHEVRON, onclick: () => step(1) })] : null) : null,
      h('div', { class: 'item-body' },
        h('h1', { class: 'item-title' }, it.title),
        h('div', { class: 'item-price-row' },
          h('span', { class: 'price-lg', html: priceHtml(it) }),
          (it.sizes || []).map((s) => h('span', { class: 'tag' }, s))),
        sold ? h('p', { class: 'sold-note' }, it.status === 'sold' ? 'Эта вещь уже продана.' : 'Вещь скрыта из каталога — её видите только вы.') : null,
        specs.length ? h('dl', { class: 'specs' }, specs.map((r) => h('div', {}, h('dt', {}, r[0]), h('dd', {}, r[1])))) : null,
        it.description ? h('p', { class: 'desc', html: linkify(it.description) }) : null,
        post ? ext({ class: 'post-link' }, post, 'Открыть пост в канале') : null,
        state.admin ? h('div', {},
          h('a', { class: 'post-link', href: '#edit/' + it.id }, 'Редактировать вещь'),
          h('button', {
            class: 'post-link', type: 'button', style: 'margin-left:16px',
            onclick: () => {
              state.orderDraft = { itemId: it.id, title: it.title, size: sizeLabel(it), price: it.price || 0 };
              location.hash = '#order/new';
            },
          }, 'Записать в заказы')) : null),
      h('div', { class: 'item-bar' },
        h('button', { class: 'heart-lg', type: 'button', 'data-fav': it.id, 'aria-pressed': state.fav.has(it.id), 'aria-label': state.fav.has(it.id) ? 'Убрать из избранного' : 'В избранное', html: HEART, onclick: (e) => toggleFav(it.id, e.currentTarget) }),
        sold && it.status === 'sold'
          ? ext({ class: 'btn btn-quiet' }, sellerUrl(), 'Спросить о похожих')
          : [sold ? null : cartBtn, ext({ class: 'btn' }, sellerUrl(orderText(it)), 'Написать')])));
    root.scrollTop = 0;
  }
  function backBtn() { return h('button', { class: 'back', type: 'button', 'aria-label': 'Назад', html: BACK, onclick: goBack }); }
  function goBack() {
    const hash = location.hash.replace(/^#/, '');
    if (hash === 'sizes') return backToFilters();
    if (hash === 'filters') return closeSheets();
    if (hash.indexOf('order/') === 0) { if (state.depth > 1) { state.depth--; history.back(); } else location.replace('#orders'); return; }
    if (hash === 'orders' || hash === 'users') return backToAdmin();
    if (history.length > 1 && state.depth > 0) history.back(); else location.hash = '';
  }
  function backToAdmin() {
    state.depth = 0;
    history.replaceState(null, '', state.admin ? '#admin' : location.pathname + location.search);
    route();
  }

  // ---------- шторки фильтров ----------
  function openSheet(name) {
    if (location.hash === '#' + name) return;
    state.depth++;
    location.hash = '#' + name;
  }
  function closeSheets() {
    state.depth = 0;
    history.replaceState(null, '', location.pathname + location.search);
    route();
  }
  function backToFilters() {
    if (state.depth > 1) { state.depth--; history.back(); }
    else location.replace('#filters');
  }
  function resetFilterSheet() { state.cats.clear(); state.sizes.clear(); renderCatalog(); }

  // ---------- управление ----------
  function renderAdmin() {
    const counts = { available: 0, sold: 0, hidden: 0 };
    state.items.forEach((i) => { counts[i.status] = (counts[i.status] || 0) + 1; });
    const seg = [['available', 'В продаже'], ['sold', 'Продано'], ['hidden', 'Скрыто'], ['all', 'Все']].map(([k, label]) =>
      h('button', { type: 'button', 'aria-pressed': state.adminFilter === k, onclick: () => { state.adminFilter = k; renderAdmin(); } },
        label + (k === 'all' ? '' : ' ' + counts[k])));
    const search = h('input', { type: 'search', placeholder: 'Найти вещь по названию', value: state.adminQ, 'aria-label': 'Поиск', autocomplete: 'off' });
    const list = () => {
      const q = norm(state.adminQ);
      return state.items.filter((i) => (state.adminFilter === 'all' || i.status === state.adminFilter) && (!q || norm(i.title).includes(q))).sort((a, b) => b.date - a.date);
    };
    const rows = h('div', { class: 'rows' });
    search.addEventListener('input', () => { state.adminQ = search.value; renderAdminRows(rows, list()); });
    renderAdminRows(rows, list());
    $('view-admin').replaceChildren(h('div', { class: 'admin' },
      h('h1', { class: 'page-title' }, 'Управление'),
      h('div', { class: 'admin-actions' },
        h('a', { class: 'btn', href: '#edit/new' }, 'Добавить вещь'),
        h('a', { class: 'btn btn-quiet', href: '#editinfo' }, 'Текст «Инфо»')),
      h('div', { class: 'admin-actions' },
        h('a', { class: 'btn btn-quiet', href: '#orders' }, 'Заказы под заказ'),
        h('a', { class: 'btn btn-quiet', href: '#users' }, 'Пользователи')),
      h('label', { class: 'search' }, h('span', { html: svg('m20 20-3.6-3.6', '<circle cx="11" cy="11" r="7"/>') }), search),
      h('div', { class: 'seg' }, seg),
      rows));
  }
  function renderAdminRows(rows, list) {
    rows.replaceChildren(...(list.length ? list.map((it) => h('a', { class: 'row', href: '#edit/' + it.id },
      h('div', { class: 'row-img' }, thumbImg(it)),
      h('div', { class: 'row-main' },
        h('div', { class: 'row-title' }, it.title || 'Без названия'),
        h('div', { class: 'row-sub' }, [it.price ? money(it.price) : 'без цены', sizeLabel(it)].filter(Boolean).join(', '))),
      h('span', { class: 'status ' + it.status }, STATUS_LABEL[it.status])))
      : [h('div', { class: 'empty' }, h('p', {}, 'Здесь пока ничего нет.'))]));
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Не удалось прочитать фото')); };
      img.src = url;
    });
  }
  function shrink(img, max, quality) {
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { data: c.toDataURL('image/jpeg', quality).split(',')[1], w: c.width, h: c.height };
  }

  let editing = null; // {item, isNew}
  function renderEditor(id) {
    const root = $('editor');
    const isNew = id === 'new';
    const src = isNew ? null : state.byId.get(String(id));
    if (!isNew && !src) { root.replaceChildren(h('div', { class: 'sheet-inner form' }, backBtn(), h('p', {}, 'Вещь не найдена.'))); return; }
    const item = isNew
      ? { id: null, status: 'available', title: '', category: state.tab === 'funko' ? FUNKO : 'Футболки', size: '', condition: '', price: null, priceFrom: false, description: '', photos: [] }
      : JSON.parse(JSON.stringify(src));
    editing = { item, isNew };

    const f = {
      title: h('input', { type: 'text', value: item.title, maxlength: 200, placeholder: 'Футболка Bladee Cold Visions' }),
      price: h('input', { type: 'text', inputmode: 'numeric', value: item.price || '', placeholder: '9000' }),
      priceFrom: h('input', { type: 'checkbox', checked: item.priceFrom }),
      category: h('select', {}, [...new Set([...state.categories, item.category])].map((c) => h('option', { value: c, selected: c === item.category }, c))),
      size: h('input', { type: 'text', value: item.size, maxlength: 200, placeholder: 'L, 2XL, 12us 46eu, O/S' }),
      condition: h('input', { type: 'text', value: item.condition, maxlength: 300, placeholder: '9/10' }),
      description: h('textarea', { maxlength: 4000, placeholder: 'Замеры, особенности, комплект' }),
    };
    f.description.value = item.description;
    const values = () => ({
      title: f.title.value, price: f.price.value.replace(/[^\d]/g, ''), priceFrom: f.priceFrom.checked, category: f.category.value,
      size: f.size.value, condition: f.condition.value, description: f.description.value, status: item.status,
    });

    // новая вещь создаётся на сервере скрытой при первом действии (фото или сохранение)
    async function ensureCreated() {
      if (item.id) return;
      item.id = await api.createItem(Object.assign(values(), { status: 'hidden' }));
    }

    const photosBox = h('div', { class: 'photos' });
    function drawPhotos(busy) {
      const tiles = item.photos.map((p, n) => {
        const img = h('img', { src: photoUrl(p.t || p.f), alt: '', loading: 'lazy' });
        if (p.t && p.t !== p.f) img.addEventListener('error', () => { img.src = photoUrl(p.f); }, { once: true });
        return h('div', { class: 'ph' }, img,
          n === 0 ? h('span', { class: 'ph-cover' }, 'Обложка') : null,
          h('div', { class: 'ph-tools' },
            h('button', { type: 'button', disabled: n === 0, 'aria-label': 'Сдвинуть влево', onclick: () => movePhoto(n, -1) }, '←'),
            h('button', { type: 'button', disabled: n === item.photos.length - 1, 'aria-label': 'Сдвинуть вправо', onclick: () => movePhoto(n, 1) }, '→'),
            h('button', { type: 'button', 'aria-label': 'Удалить фото', onclick: () => deletePhoto(p) }, '×')));
      });
      for (let i = 0; i < (busy || 0); i++) tiles.push(h('div', { class: 'ph is-busy' }, 'Загрузка…'));
      const input = h('input', { type: 'file', accept: 'image/*', multiple: true });
      input.addEventListener('change', () => addPhotos([...input.files]));
      tiles.push(h('label', { class: 'ph ph-add' }, input, h('span', {}, h('b', {}, '+'), 'Добавить фото')));
      photosBox.replaceChildren(...tiles);
    }
    async function addPhotos(files) {
      if (!files.length) return;
      try {
        await ensureCreated();
        for (let i = 0; i < files.length; i++) {
          drawPhotos(files.length - i);
          const img = await loadImage(files[i]);
          const full = shrink(img, 1600, 0.86);
          const thumb = shrink(img, 560, 0.76);
          await api.addPhoto(item.id, { full: full.data, thumb: thumb.data, w: full.w, h: full.h });
          item.photos = JSON.parse(JSON.stringify(state.byId.get(item.id).photos));
        }
        haptic('ok');
      } catch (e) { toast(e.message, true); haptic('error'); }
      drawPhotos();
      afterDataChange();
    }
    async function movePhoto(n, d) {
      const arr = item.photos;
      [arr[n], arr[n + d]] = [arr[n + d], arr[n]];
      drawPhotos();
      try {
        await api.patchItem(item.id, { photoOrder: arr.map((p) => p.id) });
        afterDataChange();
      } catch (e) { toast(e.message, true); }
    }
    async function deletePhoto(p) {
      if (!(await confirmBox('Удалить это фото?'))) return;
      try {
        await api.deletePhoto(item.id, p.id);
        item.photos = JSON.parse(JSON.stringify(state.byId.get(item.id).photos));
        drawPhotos();
        afterDataChange();
      } catch (e) { toast(e.message, true); }
    }

    const seg = h('div', { class: 'seg' });
    function drawStatus() {
      seg.replaceChildren(...['available', 'sold', 'hidden'].map((s) =>
        h('button', { type: 'button', 'aria-pressed': item.status === s, onclick: () => { item.status = s; drawStatus(); } }, STATUS_LABEL[s])));
    }
    const saveBtn = h('button', { class: 'btn', type: 'button', onclick: save }, 'Сохранить');
    async function save() {
      if (!f.title.value.trim()) { toast('Укажите название', true); f.title.focus(); return; }
      saveBtn.disabled = true;
      try {
        await ensureCreated();
        await api.patchItem(item.id, values());
        haptic('ok');
        toast('Сохранено. На сайте обновится через 1–2 минуты');
        afterDataChange();
        goBack();
      } catch (e) { toast(e.message, true); haptic('error'); }
      saveBtn.disabled = false;
    }
    async function remove() {
      if (!(await confirmBox(`Удалить «${item.title || 'вещь'}» из каталога насовсем? Пост в канале останется.`))) return;
      try {
        if (item.id) {
          await api.deleteItem(item.id);
        }
        toast('Удалено');
        afterDataChange();
        goBack();
      } catch (e) { toast(e.message, true); }
    }

    drawPhotos();
    drawStatus();
    const field = (label, control, hint) => h('label', { class: 'field' }, h('span', {}, label), control, hint ? h('div', { class: 'field-hint' }, hint) : null);
    const sizeField = field('Размер', f.size, 'Пишите как в посте — фильтр по размерам соберётся сам.');
    const heading = h('h1', {}, 'Редактирование');
    function updateCategoryFields() {
      const figure = f.category.value === FUNKO;
      if (isNew) heading.textContent = figure ? 'Новая фигурка' : 'Новая вещь';
      sizeField.hidden = figure && !f.size.value.trim();
      f.title.placeholder = figure ? 'Funko Pop! BoJack Horseman #228' : 'Футболка Bladee Cold Visions';
      f.price.placeholder = figure ? '2500' : '9000';
      f.description.placeholder = figure ? 'Серия, издание, состояние коробки' : 'Замеры, особенности, комплект';
    }
    f.category.addEventListener('change', updateCategoryFields);
    updateCategoryFields();
    root.replaceChildren(h('div', { class: 'sheet-inner form' },
      backBtn(),
      heading,
      photosBox,
      h('div', { class: 'field' }, h('span', {}, 'Статус'), seg),
      field('Название', f.title),
      field('Цена, ₽', f.price),
      h('label', { class: 'check' }, f.priceFrom, 'Показывать как «от …» (несколько вариантов)'),
      field('Категория', f.category),
      sizeField,
      field('Состояние', f.condition),
      field('Описание', f.description),
      src && src.msgId ? h('p', { class: 'field-hint' }, src.manual
        ? 'Текст этой вещи правили вручную, поэтому правки поста в канале его не изменят. Хэштеги #ВНАЛИЧИИ и #ПРОДАНО продолжают работать.'
        : 'Вещь связана с постом в канале: правки поста и хэштеги #ВНАЛИЧИИ / #ПРОДАНО подтягиваются сами, раз в 15–30 минут.') : null,
      isNew ? null : h('div', { class: 'form-foot' }, h('button', { class: 'btn btn-danger', type: 'button', onclick: remove }, 'Удалить вещь')),
      h('div', { class: 'item-bar' }, saveBtn)));
    root.scrollTop = 0;
  }

  function renderInfoEditor() {
    const root = $('editor');
    const text = h('textarea', { maxlength: 8000, style: 'min-height:320px' });
    text.value = state.info.text || '';
    const links = h('textarea', { maxlength: 4000, style: 'min-height:130px' });
    links.value = (state.info.links || []).map((l) => `${l.label} | ${l.url}`).join('\n');
    const saveBtn = h('button', { class: 'btn', type: 'button' }, 'Сохранить');
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        const parsed = links.value.split('\n').map((l) => l.split('|')).filter((p) => p.length >= 2)
          .map((p) => ({ label: p[0].trim(), url: p.slice(1).join('|').trim() }));
        await api.saveInfo({ text: text.value.replace(/\r/g, '').trim(), links: parsed.filter((l) => l.label && /^https?:\/\//i.test(l.url)) });
        renderInfo();
        toast('Сохранено');
        goBack();
      } catch (e) { toast(e.message, true); }
      saveBtn.disabled = false;
    });
    root.replaceChildren(h('div', { class: 'sheet-inner form' },
      backBtn(),
      h('h1', {}, 'Вкладка «Инфо»'),
      h('label', { class: 'field' }, h('span', {}, 'Текст'), text,
        h('div', { class: 'field-hint' }, 'Первая строка — крупный вводный текст. Строка, которая начинается с #, станет заголовком. Ссылки и @имена станут кликабельными.')),
      h('label', { class: 'field' }, h('span', {}, 'Кнопки-ссылки'), links,
        h('div', { class: 'field-hint' }, 'По одной на строку: Название | https://ссылка')),
      h('div', { class: 'item-bar' }, saveBtn)));
    root.scrollTop = 0;
  }

  function afterDataChange() {
    state.items.forEach((i) => { delete i._hay; });
    renderCatalog();
    if (state.tab === 'funko') renderFunko();
    refreshFavUi();
    refreshCartUi();
    if (state.admin) renderAdmin();
  }

  // ---------- навигация ----------
  state.depth = 0;
  function route() {
    // страховка: если какой-то экран не отрисовался, показываем сообщение, а не пустой чёрный экран
    try { routeScreen(); } catch (e) {
      console.error('Экран не открылся:', e);
      toast('Не удалось открыть экран. Обновите страницу.', true);
    }
  }

  function routeScreen() {
    const hash = location.hash.replace(/^#/, '');
    const [name, arg] = hash.split('/');
    const isSheet = name === 'filters' || name === 'sizes';
    const isOrders = name === 'orders' || name === 'order';
    const isUsers = name === 'users';
    const overlay = name === 'item' ? 'item' : isSheet ? 'filters' : isOrders ? 'orders' : isUsers ? 'users'
      : name === 'owner' && !state.admin && !DEMO ? 'editor' : (name === 'edit' || name === 'editinfo') && state.admin ? 'editor' : null;
    $('item').hidden = overlay !== 'item';
    $('editor').hidden = overlay !== 'editor';
    $('filters-sheet').hidden = name !== 'filters';
    $('sizes-sheet').hidden = name !== 'sizes';
    $('orders-sheet').hidden = name !== 'orders';
    $('order-sheet').hidden = name !== 'order';
    $('users-sheet').hidden = name !== 'users';
    document.body.style.overflow = overlay ? 'hidden' : '';
    $('tabbar').hidden = !!overlay;
    if (inTg && tg.BackButton) { if (overlay) tg.BackButton.show(); else tg.BackButton.hide(); }

    if (overlay === 'filters') return; // содержимое шторок уже отрисовано в renderFilters()
    if (overlay === 'orders') return name === 'orders' ? renderOrders() : renderOrderEditor(arg);
    if (overlay === 'users') { renderUsers(); loadUsers().then(renderUsers); return; }
    if (overlay === 'item') return renderItem(arg);
    if (overlay === 'editor') return name === 'owner' ? renderOwnerLogin() : name === 'editinfo' ? renderInfoEditor() : renderEditor(arg);

    state.depth = 0;
    const tab = ['funko', 'fav', 'cart', 'info'].includes(name) ? name : name === 'admin' && state.admin ? 'admin' : 'catalog';
    if (tab !== state.tab) {
      state.scroll[state.tab] = window.scrollY;
      state.tab = tab;
      ['catalog', 'funko', 'fav', 'cart', 'info', 'admin'].forEach((t) => { $('view-' + t).hidden = t !== tab; });
      if (tab === 'funko') renderFunko();
      if (tab === 'fav') renderFav();
      if (tab === 'cart') renderCart();
      window.scrollTo(0, state.scroll[tab] || 0);
    }
    document.querySelectorAll('#tabbar a').forEach((a) => {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  function bind() {
    window.addEventListener('hashchange', route);
    // вкладки не копят историю, а карточки и формы — копят, чтобы «Назад» их закрывал
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a');
      if (!a) return;
      if (a.hasAttribute('data-ext')) { if (inTg) { e.preventDefault(); openLink(a.href); } return; }
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('#')) return;
      e.preventDefault();
      const isOverlay = /^#(item|edit|owner|order)/.test(href);
      const onOverlay = /^#(item|edit|owner|order)/.test(location.hash);
      if (isOverlay && !onOverlay) { state.depth++; location.hash = href; }
      else { history.replaceState(null, '', href || location.pathname + location.search); if (!isOverlay) state.depth = 0; route(); }
      if (a.dataset.tab && a.dataset.tab === state.tab && !isOverlay) window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    if (inTg && tg.BackButton) tg.BackButton.onClick(goBack);

    // плашки и шторки фильтров
    $('open-filters').addEventListener('click', () => openSheet('filters'));
    $('open-sizes').addEventListener('click', () => openSheet('sizes'));
    $('close-filters').addEventListener('click', closeSheets);
    $('done-filters').addEventListener('click', closeSheets);
    $('close-sizes').addEventListener('click', closeSheets);
    $('back-filters').addEventListener('click', backToFilters);
    $('done-sizes').addEventListener('click', backToFilters);
    $('reset-sheet').addEventListener('click', resetFilterSheet);
    $('reset-sizes').addEventListener('click', () => { state.sizes.clear(); renderCatalog(); });
    $('cart-send').addEventListener('click', () => openLink(sellerUrl(cartText())));

    const funkoQ = $('funko-q');
    $('funko-sort').replaceChildren(...Array.from($('sort').options, (o) => o.cloneNode(true)));
    $('funko-sort').addEventListener('change', renderFunko);
    funkoQ.addEventListener('input', renderFunko);
    funkoQ.addEventListener('keydown', (e) => { if (e.key === 'Enter') funkoQ.blur(); });
    const clearFunko = () => { funkoQ.value = ''; renderFunko(); };
    $('funko-clear').addEventListener('click', () => { clearFunko(); funkoQ.focus(); });
    $('funko-reset').addEventListener('click', clearFunko);

    // скрытый вход владельца: пять быстрых нажатий по логотипу в шапке каталога
    const logo = document.querySelector('#view-catalog .wordmark');
    if (logo) {
      let taps = 0;
      let tapTimer = 0;
      logo.addEventListener('click', () => {
        taps++;
        clearTimeout(tapTimer);
        tapTimer = setTimeout(() => { taps = 0; }, 1500);
        if (taps >= 5) {
          taps = 0;
          clearTimeout(tapTimer);
          haptic();
          location.hash = state.admin ? '#admin' : '#owner';
        }
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && /^#(filters|sizes)/.test(location.hash)) goBack();
    });

    const q = $('q');
    let t;
    q.addEventListener('input', () => {
      $('q-clear').hidden = !q.value;
      clearTimeout(t);
      t = setTimeout(() => { state.q = q.value.trim(); renderCatalog(); }, 120);
    });
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') q.blur(); });
    $('q-clear').addEventListener('click', () => { q.value = ''; state.q = ''; $('q-clear').hidden = true; renderCatalog(); q.focus(); });
    $('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderCatalog(); });
    $('reset').addEventListener('click', resetFilters);
    $('empty-reset').addEventListener('click', resetFilters);
  }

  async function boot() {
    document.body.classList.toggle('in-tg', inTg);
    if (tg) {
      try {
        tg.ready();
        tg.expand();
        // шапка и фон Telegram — в цвет приложения
        if (tgAtLeast('6.1')) { tg.setHeaderColor('#050507'); tg.setBackgroundColor('#050507'); }
        if (tgAtLeast('7.10') && tg.setBottomBarColor) tg.setBottomBarColor('#0a0b0f');
        if (tgAtLeast('7.7') && tg.disableVerticalSwipes) tg.disableVerticalSwipes(); // чтобы листание галереи не сворачивало окно
      } catch (e) { /* вне Telegram */ }
    }
    bind();
    let data;
    try {
      data = DEMO || await (await fetch('data/catalog.json?v=' + Math.floor(Date.now() / 60000), { cache: 'no-store' })).json();
    } catch (e) {
      $('boot').textContent = 'Не удалось загрузить каталог. Проверьте интернет и откройте приложение ещё раз.';
      return;
    }
    applyCatalog(data);
    if (!DEMO) {
      const token = await storedToken();
      if (token) { try { await signIn(token); } catch (e) { if (e.status === 401) storeToken(''); } }
    }
    document.querySelector('#tabbar [data-tab="admin"]').hidden = !state.admin;

    loadFav();
    loadCart();
    renderCatalog();
    renderInfo();
    if (state.admin) renderAdmin();
    refreshFavUi();
    refreshCartUi();

    // ссылка вида t.me/бот?startapp=item_123 сразу открывает вещь
    const start = (inTg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || new URLSearchParams(location.search).get('tgWebAppStartParam') || '';
    const m = start.match(/^item_(\w+)$/);
    if (m && !/^#item/.test(location.hash)) history.replaceState(null, '', '#item/' + m[1]);
    if (start === 'funko' && !/^#item/.test(location.hash)) history.replaceState(null, '', '#funko');
    route();
    $('boot').hidden = true;
  }

  // если что-то пошло не так, не оставляем посетителя на вечной заставке: показываем причину и кнопку обновления
  function bootError() {
    const el = $('boot');
    el.hidden = false;
    el.replaceChildren(h('div', { class: 'boot-err' },
      h('p', { class: 'boot-title' }, 'Не удалось открыть каталог'),
      h('p', {}, 'Скорее всего в браузере осталась старая версия приложения. Обновите страницу.'),
      h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Обновить')));
  }
  boot().catch((e) => { console.error('Каталог не запустился:', e); bootError(); });
})();
