import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertCircle, ArrowUpRight, BadgeCheck, Camera, ChevronDown, ChevronLeft, ChevronRight, Plus, Search, Send, ShieldCheck, SlidersHorizontal, Star, User, X } from 'lucide-react';
import './style.css';

import * as defaults from './catalog.js';

const { statuses, store } = defaults;

// Каталог приходит с сервера. До ответа показываем встроенный список.
let allProducts = [];
let products = [];
let accessories = [];
function setCatalogList(list) {
  // Аксессуары не продаём — показываем только телефоны.
  products = list.filter((p) => p.category !== 'accessory');
  allProducts = products;
  accessories = [];
}
setCatalogList([
  ...defaults.products.map((p) => ({ ...p, category: 'iphone' })),
  ...defaults.accessories.map((p) => ({ ...p, category: 'accessory' })),
]);

// Запрос к серверу. Ошибку сервера показываем как текст.
async function api(path, options = {}) {
  const response = await fetch('/api' + path, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body && JSON.stringify(options.body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'Сервер недоступен'), { status: response.status });
  return data;
}

function telegramLink(text) {
  if (store.telegram) {
    return 'https://t.me/' + store.telegram + (text ? '?text=' + encodeURIComponent(text) : '');
  }
  return text
    ? 'https://t.me/share/url?url=' + encodeURIComponent(window.location.origin) + '&text=' + encodeURIComponent(text)
    : 'https://t.me/';
}
function telegramOrderUrl(product) {
  const price = rubles.format(product.price);
  const summary = [product.condition && product.condition + ' состояние', product.battery && 'АКБ ' + product.battery].filter(Boolean).join(', ');
  const issueNote = product.issues ? ` [нюанс: ${product.issues}]` : '';
  return telegramLink(`Здравствуйте! Интересует ${product.name}${summary ? ` (${summary})` : ''}${issueNote} — ${price}`);
}
const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 });
const productPhotos = (product) => {
  if (Array.isArray(product?.photos) && product.photos.length) return product.photos;
  return product?.photo ? [product.photo] : [];
};
const productImage = (product) => productPhotos(product)[0] || null;
const productUrl = (product) => '/?product=' + product.image;
const catalogUrl = (type) => type ? '/?category=' + encodeURIComponent(type) : '/?catalog';

function buildSpecsList(product) {
  const base = [];
  if (product.category === 'iphone') base.push(['Производитель', 'Apple']);
  if (product.model) base.push(['Модель', product.model]);
  if (product.storageLabel) base.push(['Встроенная память', product.storageLabel]);
  if (product.colorName) base.push(['Цвет', product.colorName]);
  if (product.simInfo) base.push(['SIM-карты', product.simInfo]);
  const seen = new Set(base.map(([k]) => k.toLowerCase()));
  for (const row of product.specs || []) {
    if (Array.isArray(row) && row[0] && row[1] && !seen.has(row[0].toLowerCase())) {
      base.push(row);
      seen.add(row[0].toLowerCase());
    }
  }
  return base;
}

function buildAboutList(product) {
  const rows = [];
  if (product.condition) rows.push(['Состояние', product.condition]);
  if (product.bodyCondition) rows.push(['Корпус', product.bodyCondition]);
  if (product.screenCondition) rows.push(['Экран', product.screenCondition]);
  if (product.battery) rows.push(['Аккумулятор', product.battery]);
  if (product.issues) rows.push(['Проблемы / нюансы', product.issues]);
  else if (rows.length && product.category === 'iphone') rows.push(['Проблемы / нюансы', 'Без проблем']);
  return rows;
}

const activeStatuses = ['new', 'ready', 'delivering'];
const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

// Строки заказа с ценой на момент покупки.
function orderLines(order) {
  return order.items
    .map(({ image, qty, price, name, color, storage }) => {
      // Товар могли скрыть или удалить — тогда берём название из заказа.
      const product = allProducts.find((p) => p.image === image) || { image, name: name || 'Товар снят с продажи', details: '' };
      const colorInfo = color ? product.colors?.find((c) => c.name === color) || { name: color } : null;
      return { product: { ...product, price, name: storage ? product.name + ' ' + storage : product.name }, qty, color: colorInfo };
    });
}

function useLoad(load) {
  const [state, setState] = useState({ loading: true });
  const reload = () => load().then((data) => setState({ data }), (error) => setState({ error }));
  useEffect(() => { reload(); }, []);
  return [state, reload, setState];
}

function OrderCard({ order }) {
  const lines = orderLines(order);
  const total = order.total;
  const count = lines.reduce((sum, { qty }) => sum + qty, 0);
  return <article className="order">
    <details>
      <summary>
        <div className="order-main">
          <div className="order-id"><h3>Заказ {order.id}</h3><span className={'status status-' + order.status}>{statuses[order.status]}</span></div>
          <p className="muted">{dateFormat.format(new Date(order.date))}, товаров: {count}</p>
        </div>
        <div className="order-thumbs" aria-hidden="true">
          {lines.slice(0, 3).map(({ product, color }, i) => <img key={i} src={color?.photo || productImage(product)} alt="" />)}
        </div>
        <strong className="order-total">{rubles.format(total)}</strong>
        <ChevronDown className="order-chevron" size={20} aria-hidden="true" />
      </summary>
      <div className="order-details">
        <ul>{lines.map(({ product, qty, color }, i) => <li key={i}>
          <img src={color?.photo || productImage(product)} alt="" />
          <div><a href={productUrl(product, color?.id && color)}>{product.name}</a><small>{color ? color.name + ', ' : ''}{product.details}</small></div>
          <span>{qty} × {rubles.format(product.price)}</span>
        </li>)}</ul>
        <div className="order-foot">
          <p className="muted">{order.delivery}</p>
        </div>
      </div>
    </details>
  </article>;
}

function Account({ user, setUser }) {
  const [filter, setFilter] = useState('all');
  const [{ data: orders = [], loading, error }] = useLoad(() => api('/my-orders'));
  const shown = orders.filter((o) => filter === 'all' || (filter === 'active') === activeStatuses.includes(o.status));
  const spent = orders.filter((o) => o.status !== 'cancelled').reduce((sum, o) => sum + o.total, 0);
  if (loading) return <main className="wrap account"><p className="muted">Загружаем заказы…</p></main>;
  if (error) return <main className="wrap account"><p className="form-error" role="alert">Не удалось загрузить заказы: {error.message}</p></main>;
  const filters = [['all', 'Все'], ['active', 'Активные'], ['past', 'Завершённые']];
  return <main className="wrap account" aria-labelledby="account-title">
    <div className="account-head">
      <div className="account-avatar" aria-hidden="true">{user ? user.name.trim()[0].toUpperCase() : <User size={28} />}</div>
      <div>
        <h1 id="account-title">{user ? user.name : 'Мои заказы'}</h1>
        <p className="muted">Всего заказов: {orders.length}, потрачено {rubles.format(spent)}</p>
      </div>
    </div>
    {user ? <ProfileCard user={user} onChange={setUser} /> : <div className="guest-note">
      <p>Вы не вошли. Видны только заказы с этого устройства.</p>
      <a className="secondary" href="/?login">Войти</a>
      <a className="link-btn" href="/?login=register">Зарегистрироваться</a>
    </div>}
    <h2 className="orders-title">Заказы</h2>
    <div className="catalog-models account-filter" role="group" aria-label="Фильтр заказов">
      {filters.map(([key, label]) => <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
    </div>
    {shown.length
      ? <div className="orders">{shown.map((o) => <OrderCard key={o.id} order={o} />)}</div>
      : <div className="empty account-empty"><p>{orders.length ? 'В этом разделе заказов нет.' : 'Здесь появятся ваши заказы.'}</p><a className="primary" href="/#catalog">Перейти в каталог</a></div>}
  </main>;
}

// ---------- Яндекс SmartCaptcha ----------
// Ключ приходит с сервера. Если ключа нет — капча не показывается и не нужна.
let captchaConfig;
const getCaptchaKey = () => (captchaConfig ||= api('/config').then((c) => c.captchaKey || '', () => ''));
let captchaScript;
function loadCaptchaScript() {
  return (captchaScript ||= new Promise((resolve, reject) => {
    if (window.smartCaptcha) return resolve(window.smartCaptcha);
    const s = document.createElement('script');
    s.src = 'https://smartcaptcha.yandexcloud.net/captcha.js?render=onload';
    s.defer = true;
    s.onload = () => resolve(window.smartCaptcha);
    s.onerror = () => { captchaScript = null; reject(new Error('Капча не загрузилась')); };
    document.head.appendChild(s);
  }));
}

// Возвращает [виджет, токен, сброс]. Токен пустой, пока человек не прошёл проверку.
function useCaptcha() {
  const box = useRef(null);
  const widget = useRef(null);
  const [key, setKey] = useState(null);
  const [token, setToken] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => { getCaptchaKey().then(setKey); }, []);
  useEffect(() => {
    if (!key || !box.current) return;
    let alive = true;
    loadCaptchaScript().then((sc) => {
      if (!alive || !box.current || widget.current !== null) return;
      widget.current = sc.render(box.current, { sitekey: key, hl: 'ru', callback: setToken });
      sc.subscribe(widget.current, 'token-expired', () => setToken(''));
    }, () => setFailed(true));
    return () => { alive = false; };
  }, [key]);

  const reset = () => {
    setToken('');
    if (widget.current !== null) window.smartCaptcha?.reset(widget.current);
  };
  const element = key ? <div className="captcha">
    <div ref={box} />
    {failed && <p className="form-error" role="alert">Проверка «я не робот» не загрузилась. Обновите страницу.</p>}
  </div> : null;
  // Если ключа нет, считаем проверку пройденной.
  return [element, key ? token : 'off', reset];
}

// Капча отдельным блоком: сообщает токен наверх. Сброс — сменой key у компонента.
function CaptchaField({ onToken }) {
  const [element, token] = useCaptcha();
  useEffect(() => { onToken(token); }, [token]);
  return element;
}

// Вход и регистрация покупателя — одна страница с двумя вкладками.
function AuthPage({ initialMode }) {
  const [mode, setMode] = useState(initialMode === 'register' ? 'register' : 'login');
  const [form, setForm] = useState({ name: '', city: store.city, phone: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const registering = mode === 'register';
  const [captcha, captchaToken, resetCaptcha] = useCaptcha();

  function switchMode(next) {
    setMode(next);
    setError('');
    const url = new URL(window.location.href);
    url.searchParams.set('login', next === 'register' ? 'register' : '');
    window.history.replaceState(null, '', url);
  }
  async function submit(event) {
    event.preventDefault();
    if (!captchaToken) return setError('Подтвердите, что вы не робот');
    setBusy(true);
    setError('');
    try {
      await api(registering ? '/auth/register' : '/auth/login', { method: 'POST', body: { ...form, captcha: captchaToken } });
      window.location.href = '/?account';
    } catch (e) {
      setError(e.message);
      setBusy(false);
      resetCaptcha(); // токен одноразовый
    }
  }

  return <main className="auth-page">
    <div className="auth-card">
      <div className="auth-tabs" role="tablist" aria-label="Вход или регистрация">
        <button type="button" role="tab" id="tab-login" aria-selected={!registering} aria-controls="auth-form" onClick={() => switchMode('login')}>Вход</button>
        <button type="button" role="tab" id="tab-register" aria-selected={registering} aria-controls="auth-form" onClick={() => switchMode('register')}>Регистрация</button>
      </div>
      <form id="auth-form" role="tabpanel" aria-labelledby={registering ? 'tab-register' : 'tab-login'} onSubmit={submit}>
        <h1>{registering ? 'Создайте аккаунт' : 'Войдите в аккаунт'}</h1>
        <p className="muted">{registering ? 'Заказы со всех ваших устройств будут в одном месте, а имя и телефон подставятся при оформлении.' : 'Чтобы видеть свои заказы на любом устройстве.'}</p>
        {registering && <>
          <label className="field"><span>Имя</span><input required autoComplete="name" maxLength={60} value={form.name} onChange={set('name')} /></label>
          <label className="field"><span>Город</span><input autoComplete="address-level2" maxLength={60} placeholder="Не указан" value={form.city} onChange={set('city')} /></label>
        </>}
        <label className="field"><span>Телефон</span><input required type="tel" autoComplete="tel" placeholder="+7 913 000-00-00" value={form.phone} onChange={set('phone')} /></label>
        <label className="field"><span>Пароль</span>
          <input required type="password" minLength={registering ? 6 : undefined} autoComplete={registering ? 'new-password' : 'current-password'} value={form.password} onChange={set('password')} aria-describedby={registering ? 'password-hint' : undefined} />
          {registering && <small id="password-hint" className="muted">Не короче 6 символов</small>}
        </label>
        {captcha}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Подождите…' : registering ? 'Зарегистрироваться' : 'Войти'}</button>
        <p className="auth-switch muted">
          {registering ? 'Уже есть аккаунт? ' : 'Нет аккаунта? '}
          <button type="button" className="link-btn" onClick={() => switchMode(registering ? 'login' : 'register')}>{registering ? 'Войти' : 'Зарегистрироваться'}</button>
        </p>
      </form>
    </div>
  </main>;
}

// Карточка профиля в кабинете: имя, город, телефон, правка и выход.
function ProfileCard({ user, onChange }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: user.name, city: user.city || '' });
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    setError('');
    try {
      await api('/auth/me', { method: 'PATCH', body: form });
      onChange({ ...user, ...form });
      setEditing(false);
    } catch (e) { setError(e.message); }
  }
  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/';
  }

  if (editing) return <form className="profile-card" onSubmit={save}>
    <div className="field-row">
      <label className="field"><span>Имя</span><input required maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label className="field"><span>Город</span><input maxLength={60} placeholder="Не указан" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></label>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="profile-actions">
      <button type="button" className="link-btn" onClick={() => setEditing(false)}>Отмена</button>
      <button type="submit" className="primary">Сохранить</button>
    </div>
  </form>;

  return <div className="profile-card">
    <dl>
      <div><dt>Имя</dt><dd>{user.name}</dd></div>
      <div><dt>Город</dt><dd>{user.city || 'Не указан'}</dd></div>
      <div><dt>Телефон</dt><dd>{user.phone}</dd></div>
    </dl>
    <div className="profile-actions">
      <button type="button" className="link-btn" onClick={() => setEditing(true)}>Изменить</button>
      <button type="button" className="link-btn" onClick={logout}>Выйти</button>
    </div>
  </div>;
}

function AdminLogin({ onDone }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [captcha, captchaToken, resetCaptcha] = useCaptcha();
  async function submit(event) {
    event.preventDefault();
    if (!captchaToken) return setError('Подтвердите, что вы не робот');
    setBusy(true);
    setError('');
    try {
      await api('/admin/login', { method: 'POST', body: { password, captcha: captchaToken } });
      onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
      resetCaptcha();
    }
  }
  return <main className="admin admin-login-page">
    <form className="admin-login" onSubmit={submit}>
      <h1>Вход для администратора</h1>
      <label className="field">
        <span>Пароль</span>
        <input type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? 'login-error' : undefined} />
      </label>
      {captcha}
      {error && <p className="form-error" id="login-error" role="alert">{error}</p>}
      <button className="primary" type="submit" disabled={busy}>{busy ? 'Входим…' : 'Войти'}</button>
    </form>
  </main>;
}

function Admin() {
  const [auth, setAuth] = useState('checking');
  useEffect(() => {
    api('/admin/me').then(() => setAuth('in'), (e) => setAuth(e.status === 401 ? 'out' : 'error'));
  }, []);
  if (auth === 'checking') return <main className="admin"><p className="wrap muted">Проверяем доступ…</p></main>;
  if (auth === 'error') return <main className="admin"><p className="wrap form-error" role="alert">Сервер недоступен. Проверьте, что он запущен.</p></main>;
  if (auth === 'out') return <AdminLogin onDone={() => setAuth('in')} />;
  return <AdminPanel onLogout={() => setAuth('out')} />;
}

function AdminPanel({ onLogout }) {
  const [{ data: list = [], loading, error }, reload] = useLoad(() => api('/admin/products'));
  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');

  async function logout() {
    await api('/admin/logout', { method: 'POST' }).catch(() => {});
    onLogout();
  }

  return <main className="admin" aria-labelledby="admin-title">
    <div className="wrap">
      <div className="admin-head">
        <div>
          <h1 id="admin-title">Объявления магазина</h1>
          <p className="muted">Добавляйте реальные фото, состояние устройства, ёмкость АКБ, нюансы и описание — как на Авито.</p>
        </div>
        <button type="button" className="link-btn" onClick={logout}>Выйти</button>
      </div>

      {actionError && <p className="form-error" role="alert">{actionError}</p>}
      <AdminProducts
        list={list}
        loading={loading}
        error={error}
        reload={reload}
        editing={editing}
        setEditing={setEditing}
        message={message}
        setMessage={setMessage}
        actionError={actionError}
        setActionError={setActionError}
      />
    </div>
  </main>;
}

async function uploadPhoto(file) {
  if (file.size > 5 * 1024 * 1024) throw new Error('Фото больше 5 МБ. Уменьшите его и загрузите снова.');
  const response = await fetch('/api/admin/uploads', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Фото не загрузилось');
  return data;
}

const categoryNames = { iphone: 'Б/у iPhone', accessory: 'Аксессуар' };
const conditionOptions = ['Отличное', 'Хорошее', 'Удовлетворительное', 'Требует ремонта'];
const emptyProduct = {
  name: '',
  price: '',
  category: 'iphone',
  model: '',
  storageLabel: '',
  colorName: '',
  simInfo: 'nano-SIM и eSIM',
  condition: 'Хорошее',
  bodyCondition: '',
  screenCondition: '',
  battery: '',
  issues: '',
  description: '',
  photos: [],
  specs: [],
};
const specsToText = (specs) => (specs || []).map(([k, v]) => k + ': ' + v).join('\n');
const textToSpecs = (text) => text.split('\n').map((line) => {
  const i = line.indexOf(':');
  return i > 0 ? [line.slice(0, i).trim(), line.slice(i + 1).trim()] : null;
}).filter((row) => row && row[0] && row[1]);

// Форма добавления и правки объявления в стиле Авито.
function ProductForm({ initial, onSaved, onCancel }) {
  const editing = Boolean(initial.image);
  const [form, setForm] = useState({
    ...emptyProduct,
    ...initial,
    photos: productPhotos(initial),
    specsText: specsToText(initial.specs),
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  async function uploadFiles(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    setError('');
    setBusy('Загружаем фото…');
    try {
      const uploaded = [];
      for (const file of files.slice(0, Math.max(0, 10 - form.photos.length))) {
        const data = await uploadPhoto(file);
        uploaded.push(data.url);
      }
      setForm((f) => ({ ...f, photos: [...f.photos, ...uploaded].slice(0, 10) }));
    } catch (e) {
      setError(e.message);
    }
    setBusy('');
  }

  function makeMainPhoto(index) {
    setForm((f) => {
      const next = [...f.photos];
      const [picked] = next.splice(index, 1);
      return { ...f, photos: [picked, ...next] };
    });
  }

  function removePhoto(index) {
    setForm((f) => ({ ...f, photos: f.photos.filter((_, i) => i !== index) }));
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy('Сохраняем…');
    const body = {
      name: form.name,
      price: Number(form.price),
      category: form.category,
      model: form.model,
      storageLabel: form.storageLabel,
      colorName: form.colorName,
      simInfo: form.simInfo,
      condition: form.condition,
      bodyCondition: form.bodyCondition,
      screenCondition: form.screenCondition,
      battery: form.battery,
      issues: form.issues,
      description: form.description,
      photos: form.photos,
      specs: textToSpecs(form.specsText),
    };
    try {
      if (editing) await api('/admin/products/' + initial.image, { method: 'PATCH', body });
      else await api('/admin/products', { method: 'POST', body });
      onSaved(editing ? 'Объявление «' + form.name + '» сохранено' : 'Объявление «' + form.name + '» добавлено');
    } catch (e) {
      setError(e.message);
      setBusy('');
    }
  }

  return <form className="product-form" onSubmit={submit} aria-labelledby="product-form-title">
    <h2 id="product-form-title">{editing ? 'Редактировать объявление' : 'Новое объявление'}</h2>
    <div className="admin-photos-block">
      <div className="admin-photos-head">
        <div>
          <strong>Реальные фото устройства</strong>
          <small className="muted">До 10 фото (PNG, JPG, WebP до 5 МБ). Первое фото станет обложкой в каталоге.</small>
        </div>
        <label className="secondary upload-btn">
          Добавить фото
          <input className="sr-only" type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={uploadFiles} />
        </label>
      </div>
      {form.photos.length > 0 ? <div className="admin-photos-grid">
        {form.photos.map((url, idx) => <div key={url + idx} className="admin-photo-item">
          <img src={url} alt="" />
          <div className="admin-photo-actions">
            {idx === 0 ? <span className="photo-main-tag">Главное</span> : <button type="button" className="link-btn" onClick={() => makeMainPhoto(idx)}>Сделать главным</button>}
            <button type="button" className="link-btn danger" onClick={() => removePhoto(idx)}>Удалить</button>
          </div>
        </div>)}
      </div> : <p className="muted admin-no-photos">Фото пока не добавлены — карточка отобразится с заглушкой, пока вы не загрузите снимки.</p>}
    </div>

    <div className="product-form-fields">
      <div className="field-row">
        <label className="field"><span>Заголовок объявления</span><input required maxLength={100} value={form.name} onChange={set('name')} placeholder="iPhone 15, 128 ГБ" /></label>
        <label className="field"><span>Цена, ₽</span><input required type="number" min="1" step="1" value={form.price} onChange={set('price')} placeholder="26990" /></label>
      </div>

      <fieldset className="admin-fieldset">
        <legend>О смартфоне (состояние и нюансы)</legend>
        <div className="field-row">
          <label className="field"><span>Состояние</span><select value={form.condition} onChange={set('condition')}>
            {conditionOptions.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
          </select></label>
          <label className="field"><span>Аккумулятор (АКБ)</span><input maxLength={40} value={form.battery} onChange={set('battery')} placeholder="89%" /></label>
        </div>
        <div className="field-row">
          <label className="field"><span>Корпус</span><input maxLength={120} value={form.bodyCondition} onChange={set('bodyCondition')} placeholder="Мелкие царапины" /></label>
          <label className="field"><span>Экран</span><input maxLength={120} value={form.screenCondition} onChange={set('screenCondition')} placeholder="1–2 мелкие царапины" /></label>
        </div>
        <label className="field">
          <span>Проблемы / нюансы</span>
          <input maxLength={300} value={form.issues} onChange={set('issues')} placeholder="Например: не работает Face ID (оставьте пустым, если проблем нет)" />
        </label>
      </fieldset>

      <fieldset className="admin-fieldset">
        <legend>Характеристики</legend>
        <div className="field-row">
          <label className="field"><span>Модель</span><input maxLength={60} value={form.model} onChange={set('model')} placeholder="iPhone 15" /></label>
          <label className="field"><span>Встроенная память</span><input maxLength={40} value={form.storageLabel} onChange={set('storageLabel')} placeholder="128 ГБ" /></label>
        </div>
        <div className="field-row">
          <label className="field"><span>Цвет</span><input maxLength={60} value={form.colorName} onChange={set('colorName')} placeholder="Голубой" /></label>
          <label className="field"><span>SIM-карты</span><input maxLength={60} value={form.simInfo} onChange={set('simInfo')} placeholder="nano-SIM и eSIM" /></label>
        </div>
        <label className="field"><span>Дополнительные характеристики</span>
          <textarea rows={3} value={form.specsText} onChange={set('specsText')} placeholder={'Экран: 6,1″ OLED\nПроцессор: A16 Bionic\nРазъём: USB‑C'} aria-describedby="specs-hint" />
          <small id="specs-hint" className="muted">Каждая строка — «Название: значение».</small>
        </label>
      </fieldset>

      <label className="field">
        <span>Подробное описание</span>
        <textarea rows={6} maxLength={4000} value={form.description} onChange={set('description')} placeholder={'Опишите реальное состояние телефона, что менялось или не работает, комплектацию и условия проверки...'} />
      </label>
    </div>

    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="product-form-actions">
      <span className="muted" role="status">{busy}</span>
      <button type="button" className="link-btn" onClick={onCancel}>Отмена</button>
      <button type="submit" className="primary" disabled={Boolean(busy)}>{editing ? 'Сохранить объявление' : 'Опубликовать'}</button>
    </div>
  </form>;
}

function AdminProducts({ list, loading, error, reload, editing, setEditing, message, setMessage, setActionError }) {
  async function patch(p, body, done) {
    setActionError('');
    setMessage('');
    try {
      await api('/admin/products/' + p.image, { method: 'PATCH', body });
      setMessage(done);
      reload();
    } catch (e) {
      setActionError(e.message);
    }
  }
  async function remove(p) {
    if (!window.confirm('Удалить объявление «' + p.name + '»? Это нельзя отменить.')) return;
    setActionError('');
    try {
      await api('/admin/products/' + p.image, { method: 'DELETE' });
      setMessage('Объявление «' + p.name + '» удалено');
      reload();
    } catch (e) {
      setActionError(e.message);
    }
  }

  if (loading) return <p className="muted">Загружаем объявления…</p>;
  if (error) return <p className="form-error" role="alert">Не удалось загрузить объявления: {error.message}</p>;

  return <section className="admin-panel" aria-label="Объявления">
    {editing ? <ProductForm
      key={editing.image || 'new'}
      initial={editing}
      onCancel={() => { setEditing(null); reload(); }}
      onSaved={(text) => { setEditing(null); setMessage(text); reload(); }}
    /> : <div className="admin-toolbar">
      <button type="button" className="primary" onClick={() => { setMessage(''); setEditing(emptyProduct); }}><Plus size={18} aria-hidden="true" /> Добавить объявление</button>
      <button type="button" className="link-btn" onClick={reload}>Обновить</button>
      <span className="muted" role="status">{message}</span>
    </div>}
    {!editing && <div className="admin-cards">{list.map((p) => {
      const cover = productImage(p);
      const count = productPhotos(p).length;
      return <article key={p.image} className={'admin-card' + (p.hidden ? ' is-hidden' : '')}>
        <button type="button" className="admin-card-photo" onClick={() => { setMessage(''); setEditing(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }} aria-label={'Изменить ' + p.name}>
          {cover ? <img src={cover} alt="" /> : <span className="admin-card-nophoto"><Camera size={22} aria-hidden="true" />Добавить фото</span>}
          {count > 0 && <span className="photo-count"><Camera size={13} aria-hidden="true" /> {count}</span>}
          {p.hidden && <span className="card-badge badge-hidden">Скрыто</span>}
        </button>
        <div className="admin-card-body">
          <strong>{p.name}</strong>
          <small className="muted">{[p.condition, p.battery && 'АКБ ' + p.battery, p.colorName].filter(Boolean).join(' · ')}</small>
          {p.issues && <small className="admin-issue-text">{p.issues}</small>}
          <label className="admin-card-price"><span>Цена, ₽</span>
            <input type="number" min="1" defaultValue={p.price} aria-label={'Цена ' + p.name}
              onBlur={(e) => { const v = Number(e.target.value); if (v > 0 && v !== p.price) patch(p, { price: v }, 'Цена «' + p.name + '» сохранена'); }} />
          </label>
          <div className="admin-card-actions">
            <button type="button" className="secondary" onClick={() => { setMessage(''); setEditing(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Изменить</button>
            <button type="button" className="link-btn" onClick={() => patch(p, { hidden: !p.hidden }, p.hidden ? '«' + p.name + '» снова на сайте' : '«' + p.name + '» скрыто')}>{p.hidden ? 'Показать' : 'Скрыть'}</button>
            <button type="button" className="link-btn danger" onClick={() => remove(p)}>Удалить</button>
          </div>
        </div>
      </article>;
    })}</div>}
    {!editing && <p className="muted admin-hint">Цена сохраняется сама, когда выходите из поля. Продали телефон — нажмите «Скрыть» или «Удалить».</p>}
  </section>;
}

function PhotoPlaceholder({ product, compact }) {
  return <div className={'photo-placeholder' + (compact ? ' compact' : '')}>
    <Camera size={compact ? 26 : 36} aria-hidden="true" />
    <strong>{product.model || product.name}</strong>
    <span>{compact ? 'Фото загружаются в админке' : 'Реальные фото устройства добавляются в админке'}</span>
  </div>;
}

function ProductCard({ product, onSelect }) {
  const photos = productPhotos(product);
  const cover = photos[0];
  const metaLine = [
    product.battery && 'АКБ ' + product.battery,
    product.colorName,
    product.bodyCondition,
  ].filter(Boolean).join(' · ') || product.details;

  return <article className="product">
    <div className={'product-image' + (cover ? ' has-photo' : '')}>
      {cover ? <img src={cover} alt="" loading="lazy" /> : <PhotoPlaceholder product={product} compact />}
      {product.issues
        ? <span className="card-badge badge-issue"><AlertCircle size={13} aria-hidden="true" /> Есть нюанс</span>
        : product.condition && <span className="card-badge badge-ok">{product.condition}</span>}
      {photos.length > 1 && <span className="photo-count"><Camera size={13} aria-hidden="true" /> {photos.length}</span>}
    </div>
    <div className="product-info">
      <strong className="card-price">{rubles.format(product.price)}</strong>
      <h3>
        <a className="product-link" href={productUrl(product)} onClick={(e) => { e.preventDefault(); onSelect(product); }}>
          {product.name}
        </a>
      </h3>
      <p className="card-meta">{metaLine}</p>
      {product.issues && <p className="card-issue">{product.issues}</p>}
      <div className="product-bottom">
        <span className="card-more">Подробнее</span>
        <span className="card-open" aria-hidden="true"><ArrowUpRight size={18} /></span>
      </div>
    </div>
  </article>;
}

function ProductGallery({ product }) {
  const [selected, setSelected] = useState(0);
  const photos = productPhotos(product);
  useEffect(() => setSelected(0), [product?.image]);

  if (!photos.length) {
    return <div className="product-gallery">
      <div className="product-image">
        <PhotoPlaceholder product={product} />
      </div>
    </div>;
  }

  const active = photos[selected] || photos[0];
  const step = (delta) => setSelected((i) => (i + delta + photos.length) % photos.length);

  return <div className="product-gallery">
    <div className="product-image has-photo">
      <img key={active} src={active} alt={product.name + ', фото ' + (selected + 1)} />
      {photos.length > 1 && <>
        <button type="button" className="gallery-nav prev" aria-label="Предыдущее фото" onClick={() => step(-1)}><ChevronLeft size={20} /></button>
        <button type="button" className="gallery-nav next" aria-label="Следующее фото" onClick={() => step(1)}><ChevronRight size={20} /></button>
      </>}
    </div>
    {photos.length > 1 && <div className="gallery-thumbs" role="group" aria-label="Фотографии устройства">
      {photos.map((src, index) => <button
        key={src + index}
        type="button"
        aria-label={'Фото ' + (index + 1)}
        aria-pressed={index === selected}
        onClick={() => setSelected(index)}
      >
        <img src={src} alt="" />
      </button>)}
    </div>}
  </div>;
}

function StoreIntro() {
  return <section className="store-intro" aria-labelledby="home-title">
    <div className="intro-copy">
      <span className="intro-eyebrow">Apple Green · Оригинальная техника</span>
      <h1 id="home-title">{store.cityIn ? <>Проверенные iPhone в&nbsp;{store.cityIn}</> : 'Оригинальные iPhone по честной цене'}</h1>
      <p className="home-lead">Каждое устройство прошло полную диагностику: реальные фото, точный остаток аккумулятора и быстрая отправка СДЭКом.</p>
    </div>
    <div className="intro-actions">
      <a className="primary" href="#catalog">Выбрать iPhone</a>
      <a className="secondary intro-tg" href={telegramLink()} target="_blank" rel="noopener noreferrer"><Send size={16} aria-hidden="true" /> Написать в Telegram</a>
    </div>
  </section>;
}

function ProductDetails({ product, heading = 'h2', titleId }) {
  const Heading = heading;
  const aboutRows = buildAboutList(product);
  const specRows = buildSpecsList(product);
  const descriptionText = product.description || product.details;
  const breadcrumb = product.category === 'accessory' ? 'Аксессуары' : 'Б/у iPhone › Apple';

  return <div className="avito-listing">
    <p className="avito-crumb">Главная › {breadcrumb}</p>
    <div className="avito-head">
      <Heading id={titleId}>{product.name}</Heading>
    </div>

    <div className="avito-hero">
      <ProductGallery key={product.image} product={product} />
      <aside className="avito-buy-box" aria-label="Покупка и состояние">
        <strong className="avito-price">{rubles.format(product.price)}</strong>
        <a className="primary telegram-cta" href={telegramOrderUrl(product)} target="_blank" rel="noopener noreferrer">
          <Send size={18} aria-hidden="true" /> Перейти в Telegram
        </a>
        <p className="muted modal-note">Напишите в Telegram — пришлём дополнительные фото, видео проверки и обсудим покупку</p>

        {product.issues ? <div className="avito-callout is-issue">
          <AlertCircle size={18} aria-hidden="true" />
          <div>
            <strong>Есть нюанс</strong>
            <p>{product.issues}</p>
          </div>
        </div> : <div className="avito-callout is-ok">
          <ShieldCheck size={18} aria-hidden="true" />
          <div>
            <strong>Без скрытых проблем</strong>
            <p>Основные функции проверены перед продажей</p>
          </div>
        </div>}
      </aside>
    </div>

    {aboutRows.length > 0 && <section className="avito-section" aria-labelledby="about-phone-title">
      <h3 id="about-phone-title">О смартфоне</h3>
      <dl className="avito-dl">
        {aboutRows.map(([k, v]) => <div key={k} className={k === 'Проблемы / нюансы' && product.issues ? 'is-issue-row' : undefined}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>)}
      </dl>
    </section>}

    {specRows.length > 0 && <section className="avito-section" aria-labelledby="specs-title">
      <h3 id="specs-title">Характеристики</h3>
      <dl className="avito-dl">
        {specRows.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
    </section>}

    {descriptionText && <section className="avito-section" aria-labelledby="desc-title">
      <h3 id="desc-title">Описание</h3>
      <p className="avito-description">{descriptionText}</p>
    </section>}
  </div>;
}

function ProductModal({ product, onClose }) {
  const dialog = useRef(null);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (product && !el.open) el.showModal();
    else if (!product && el.open) el.close();
  }, [product]);

  return <dialog ref={dialog} className="product-modal" aria-labelledby="modal-product-title" onClose={onClose} onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
    {product && <div className="dialog-body">
      <div className="dialog-heading">
        <span className={'modal-badge' + (product.issues ? ' is-issue' : '')}>
          {product.issues ? 'Б/у · есть нюанс' : product.category === 'iphone' ? 'Б/у · проверен' : 'Аксессуар'}
        </span>
        <button className="icon-btn" aria-label="Закрыть окно" onClick={onClose}><X size={22} /></button>
      </div>
      <ProductDetails product={product} heading="h2" titleId="modal-product-title" />
    </div>}
  </dialog>;
}

function App() {
  const params = new URLSearchParams(window.location.search);
  const [section, setSection] = useState(() => params.has('accessories') ? 'accessory' : (params.has('catalog') || params.has('category')) ? 'iphone' : 'all');
  const [modelFilter, setModelFilter] = useState(() => params.get('category') || 'Все');
  const [issueFilter, setIssueFilter] = useState('all'); // all | clean | issues
  const [query, setQuery] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sort, setSort] = useState('default');
  const activeProduct = allProducts.find(({ image }) => image === params.get('product'));
  const showAccessories = params.has('accessories');
  const showAdmin = !activeProduct && params.has('admin');
  const showAccount = !activeProduct && !showAdmin && params.has('account');
  const showLogin = !activeProduct && !showAdmin && !showAccount && params.has('login');
  const [user, setUser] = useState(undefined); // undefined — ещё не знаем, null — гость
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [catalogReady, setCatalogReady] = useState(false);
  const [modalProduct, setModalProduct] = useState(null);
  const showCatalogPage = !activeProduct && !showAccount && !showAdmin && !showLogin && (showAccessories || params.has('catalog') || params.has('category'));
  const search = useRef(null);

  useEffect(() => {
    api('/auth/me').then(setUser, () => setUser(null));
    api('/products').then((list) => {
      setCatalogList(list);
      const wanted = params.get('category');
      if (wanted) setModelFilter(wanted);
      setCatalogReady(true);
    }, () => setCatalogReady(true));
  }, []);

  useEffect(() => {
    const inCity = store.cityIn ? ' в ' + store.cityIn : '';
    document.title = activeProduct ? activeProduct.name + ' — купить б/у' + inCity + ' | ' + store.name
      : showAdmin ? 'Управление объявлениями — ' + store.name
      : showAccount ? 'Мои заказы — ' + store.name
      : showLogin ? 'Вход и регистрация — ' + store.name
      : showAccessories ? 'Аксессуары — ' + store.name
      : showCatalogPage ? 'Каталог б/у iPhone — ' + store.name
      : store.name + ' — магазин б/у iPhone' + inCity;
  }, [activeProduct, showAdmin, showAccount, showAccessories, showCatalogPage, showLogin]);

  useEffect(() => {
    if (window.location.hash === '#catalog-search') search.current?.focus();
  }, [showCatalogPage]);

  const modelChoices = Array.from(new Set(products.map((p) => p.model || p.name)));
  const pool = section === 'iphone' ? products : section === 'accessory' ? accessories : allProducts;
  const shown = pool.filter((product) => {
    const modelName = product.model || product.name;
    const text = [product.name, product.model, product.details, product.description, product.issues, product.colorName, product.storageLabel].join(' ').toLowerCase();
    return (
      (section === 'accessory' || modelFilter === 'Все' || modelName === modelFilter) &&
      (issueFilter === 'all' || (issueFilter === 'clean' ? !product.issues : Boolean(product.issues))) &&
      (!minPrice || product.price >= Number(minPrice)) &&
      (!maxPrice || product.price <= Number(maxPrice)) &&
      text.includes(query.trim().toLowerCase())
    );
  });
  if (sort !== 'default') {
    shown.sort((first, second) => sort === 'asc' ? first.price - second.price : second.price - first.price);
  }

  const catalogTitle = section === 'accessory' ? 'Аксессуары'
    : modelFilter !== 'Все' ? modelFilter
    : showCatalogPage ? 'Каталог б/у iPhone'
    : 'Полный каталог';

  function resetFilters() {
    setSection(showAccessories ? 'accessory' : showCatalogPage ? 'iphone' : 'all');
    setModelFilter('Все');
    setIssueFilter('all');
    setQuery('');
    setMinPrice('');
    setMaxPrice('');
  }

  const catalogBlock = <section className={'wrap catalog' + (showCatalogPage ? '' : ' home-catalog')} id="catalog" aria-labelledby="catalog-title">
    <div className="catalog-heading">
      <div>
        {showCatalogPage ? <h1 id="catalog-title">{catalogTitle}</h1> : <h2 id="catalog-title">{catalogTitle}</h2>}
        {!showCatalogPage && <p className="muted">Все устройства в наличии — нажмите на карточку, чтобы изучить состояние, нюансы, характеристики и описание</p>}
      </div>
      <label className="search"><Search size={19} aria-hidden="true" /><input id="catalog-search" type="search" ref={search} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Модель, память или нюанс" aria-label="Найти объявление" /></label>
    </div>
    <div className="catalog-layout catalog-simple">
      <div className="catalog-results">
        <div className="results-toolbar">
          <span role="status">Объявлений: {shown.length}</span>
          <label><span className="sr-only">Сортировка</span><select value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="default">По умолчанию</option>
            <option value="asc">Сначала дешевле</option>
            <option value="desc">Сначала дороже</option>
          </select></label>
        </div>
        {shown.length ? <div className="product-grid">
          {shown.map((product) => <ProductCard key={product.image} product={product} onSelect={setModalProduct} />)}
        </div> : <p className="empty">По выбранным параметрам объявлений нет. Попробуйте сбросить фильтры.</p>}
      </div>
    </div>
  </section>;

const REVIEWS = [
  {
    id: 'r1',
    name: 'Евгений',
    initials: 'Е',
    date: 'сегодня · Покупатель',
    deal: 'Сделка состоялась · iPhone 16 Pro, 256 ГБ, SIM + eSIM',
    rating: 5,
    text: 'Всё отлично, продавец красавчик! Быстро договорились, отвечал на все вопросы, никаких проблем не возникло. Айфон в отличном состоянии, всё как и было указано в объявлении. Сделка прошла спокойно и без лишней суеты. Однозначно рекомендую 👍',
  },
  {
    id: 'r2',
    name: 'анна',
    initials: 'А',
    date: 'вчера · Покупатель',
    deal: 'Сделка состоялась · iPhone 15, 256 ГБ, SIM + eSIM',
    rating: 5,
    text: 'Отличные доброжелательные ребята!!! Качественная консультация по товару. Приобрели замечательное устройство, ещё и сделали хорошую скидку! Обязательно вернёмся за новым телефоном!!',
  },
  {
    id: 'r3',
    name: 'Вячеслав Телин',
    initials: 'ВТ',
    date: '6 декабря · Покупатель',
    deal: 'Сделка состоялась · iPhone 13, 256 ГБ',
    rating: 5,
    text: 'Всё быстро и без проблем. Показали телефон со всех сторон, проверили батарею и серийник, подобрали хорошую и доступную модель. Спасибо большое!',
  },
  {
    id: 'r4',
    name: 'Ева',
    initials: 'Е',
    date: '2 декабря · Покупатель',
    deal: 'Сделка состоялась · iPhone 16, 256 ГБ',
    rating: 5,
    text: 'Договорились в телеграме, всё быстро оформили. С телефоном никаких нареканий, ещё и подарили чехол. Можете смело покупать то что вам нужно.',
  },
  {
    id: 'r5',
    name: 'лариса',
    initials: 'Л',
    date: '25 ноября · Покупатель',
    deal: 'Сделка состоялась · iPhone 15, 128 ГБ, SIM + eSIM',
    rating: 5,
    text: 'телефон хороший все нравится, работает шустро, по состоянию как новый',
  },
  {
    id: 'r6',
    name: 'Виктория',
    initials: 'В',
    date: '19 ноября · Покупатель',
    deal: 'Сделка состоялась · iPhone 14 Pro, 128 ГБ',
    rating: 5,
    text: 'Сервис супер!! Спасибо, что проконсультировали от и до 🙏🏽 безумно рада покупке)',
  },
];

function ReviewsSection() {
  return (
    <section className="reviews-section" id="reviews" aria-labelledby="reviews-title">
      <div className="reviews-head">
        <div>
          <span className="reviews-eyebrow">Проверенные покупатели</span>
          <h2 id="reviews-title">Отзывы о покупке</h2>
        </div>
        <div className="reviews-summary" aria-label="Средняя оценка 4.9 из 5 на основе 48 сделок">
          <div className="reviews-score">4.9</div>
          <div className="reviews-summary-meta">
            <div className="reviews-stars" aria-hidden="true">
              {Array.from({ length: 5 }).map((_, i) => (
                <Star key={i} size={15} fill="currentColor" strokeWidth={1.8} />
              ))}
            </div>
            <span>На основе 48 сделок в Telegram</span>
          </div>
        </div>
      </div>

      <div className="reviews-grid">
        {REVIEWS.map((review) => (
          <article className="review-card" key={review.id}>
            <div className="review-top">
              <div className="review-stars" aria-label={`Оценка ${review.rating} из 5`}>
                {Array.from({ length: review.rating }).map((_, i) => (
                  <Star key={i} size={15} fill="currentColor" strokeWidth={1.8} aria-hidden="true" />
                ))}
              </div>
              <span className="review-verified">
                <BadgeCheck size={14} aria-hidden="true" />
                Сделка в Telegram
              </span>
            </div>

            <p className="review-text">{review.text}</p>

            <div className="review-device">{review.deal}</div>

            <div className="review-author">
              <div className="review-avatar" aria-hidden="true">{review.initials}</div>
              <div className="review-author-info">
                <strong>{review.name}</strong>
                <span>{review.date}</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

const FAQ_ITEMS = [
  {
    q: 'Как проверить телефон перед покупкой?',
    a: 'Напишите нам в Telegram — мы снимем подробное видео телефона со всех сторон, покажем работу Face ID, True Tone, камер, динамиков, отчёт 3uTools и убедимся, что устройство отвязано от всех аккаунтов.',
  },
  {
    q: 'Все ли детали в телефонах оригинальные?',
    a: 'Мы продаём только оригинальные устройства без заменённых китайских экранов и батарей. Если в конкретном телефоне что-то менялось ранее или есть нюансы по корпусу — это всегда честно указано в описании и показано на фото.',
  },
  {
    q: 'Как проходит доставка в другие города?',
    a: 'После согласования фото и видео в Telegram мы надёжно упакуем устройство и отправим СДЭКом в день заказа с трек-номером для отслеживания.',
  },
  {
    q: 'Есть ли время на проверку после получения?',
    a: 'Да, мы даём время на спокойную домашнюю проверку всех функций (связь, зарядка, датчики, автономность), чтобы вы были полностью уверены в устройстве.',
  },
];

function FaqSection() {
  const [openIndex, setOpenIndex] = useState(0);

  return (
    <section className="faq-section" id="faq" aria-labelledby="faq-title">
      <div className="faq-head">
        <span className="reviews-eyebrow">Частые вопросы</span>
        <h2 id="faq-title">Ответы перед покупкой</h2>
      </div>
      <div className="faq-list">
        {FAQ_ITEMS.map((item, idx) => {
          const isOpen = openIndex === idx;
          return (
            <div className={'faq-item' + (isOpen ? ' is-open' : '')} key={item.q}>
              <button
                type="button"
                className="faq-trigger"
                aria-expanded={isOpen}
                onClick={() => setOpenIndex(isOpen ? -1 : idx)}
              >
                <span>{item.q}</span>
                <ChevronDown size={18} className="faq-icon" aria-hidden="true" />
              </button>
              {isOpen && <div className="faq-answer">{item.a}</div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

  return <>
    <header className="header" id="top">
      <div className="wrap header-inner">
        <a className="brand" href="/">Apple <span>Green</span></a>
        <nav className="main-nav" aria-label="Главное меню">
          <a href="/" aria-current={!activeProduct && !showCatalogPage && !showAccount && !showAdmin && !showLogin ? 'page' : undefined}>Главная</a>
          <a href={catalogUrl()} aria-current={showCatalogPage && !showAccessories ? 'page' : undefined}>iPhone</a>
          {accessories.length > 0 && <a href="/?accessories" aria-current={showAccessories ? 'page' : undefined}>Аксессуары</a>}
          <a href="#contacts">Telegram</a>
        </nav>
        <div className="tools">
          {(!activeProduct && !showAccount && !showAdmin && !showLogin) ? <button className="icon-btn" aria-label="Поиск по объявлениям" onClick={() => {
            search.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            search.current?.focus();
          }}><Search size={20} /></button> : <a className="icon-btn" aria-label="Поиск по объявлениям" href="/#catalog-search"><Search size={20} /></a>}
          <a className="header-tg" href={telegramLink()} target="_blank" rel="noopener noreferrer"><Send size={16} aria-hidden="true" /><span>Telegram</span></a>
        </div>
      </div>
    </header>

    {params.has('product') && !activeProduct && !catalogReady ? <main className="wrap product-page"><p className="muted">Загружаем объявление…</p></main> :
    activeProduct ? <main className="wrap product-page" aria-labelledby="product-title">
      <a className="back-link" href="/#catalog">← Ко всем объявлениям</a>
      <ProductDetails product={activeProduct} heading="h1" titleId="product-title" />
      <div className="mobile-buy-bar mobile-buy-single">
        <strong>{rubles.format(activeProduct.price)}<small>{activeProduct.condition || activeProduct.model}</small></strong>
        <a className="primary" href={telegramOrderUrl(activeProduct)} target="_blank" rel="noopener noreferrer">Купить в Telegram</a>
      </div>
    </main> : showAdmin ? <Admin /> : showAccount ? (user === undefined ? <main className="wrap account"><p className="muted">Загружаем…</p></main> : <Account user={user} setUser={setUser} />)
      : showLogin ? <AuthPage initialMode={params.get('login')} /> : showCatalogPage ? <main className="catalog-surface">
      {catalogBlock}
    </main> : <main className="wrap home">
      <StoreIntro />
      {catalogBlock}
      <ReviewsSection />
      <FaqSection />
    </main>}

    <footer className="footer" id="contacts">
      <div className="wrap footer-grid">
        <div className="footer-brand">
          <a className="brand" href="/">Apple <span>Green</span></a>
          <p>{store.description}</p>
        </div>
        <nav aria-labelledby="footer-catalog">
          <h2 id="footer-catalog">Навигация</h2>
          <ul>
            <li><a href="/#top">Главная</a></li>
            <li><a href="/#catalog">Каталог iPhone</a></li>
            <li><a href="/#reviews">Отзывы покупателей</a></li>
            <li><a href="/#faq">Частые вопросы</a></li>
          </ul>
        </nav>
        <section aria-labelledby="footer-telegram">
          <h2 id="footer-telegram">Покупка в Telegram</h2>
          <p className="footer-note">Проверка перед продажей. Пришлём фото устройства, состояние аккумулятора и ответим на вопросы в чате.</p>
          <a className="footer-tg" href={telegramLink()} target="_blank" rel="noopener noreferrer"><Send size={16} aria-hidden="true" /> Перейти в Telegram</a>
        </section>
      </div>
      <div className="wrap footer-bottom">
        <p>© {new Date().getFullYear()} {store.name}</p>
        <p>Проверенные б/у iPhone</p>
      </div>
    </footer>

    <ProductModal
      product={modalProduct}
      onClose={() => setModalProduct(null)}
    />
  </>;
}

createRoot(document.getElementById('root')).render(<App />);



