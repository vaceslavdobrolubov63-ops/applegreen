// Сервер Apple Green: API магазина, база SQLite и вход администратора.
// Нужен Node.js 22.13 или новее (встроенный модуль node:sqlite), сторонних пакетов нет.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { products, accessories, statuses, store } from './catalog.js';

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const DIST = join(import.meta.dirname, 'dist');
const SESSION_DAYS = 7;

mkdirSync(join(import.meta.dirname, 'data'), { recursive: true });
const db = new DatabaseSync(join(import.meta.dirname, 'data', 'shop.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS products (
    image TEXT PRIMARY KEY, name TEXT NOT NULL, details TEXT NOT NULL,
    price INTEGER NOT NULL CHECK (price > 0), sort INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, created TEXT NOT NULL, status TEXT NOT NULL,
    customer TEXT NOT NULL, phone TEXT NOT NULL, delivery TEXT NOT NULL,
    client TEXT NOT NULL, total INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS orders_client ON orders(client);
  CREATE TABLE IF NOT EXISTS order_items (
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    image TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
`);

// Новые поля для уже созданных баз.
function addColumn(table, column, definition) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
addColumn('products', 'category', "TEXT NOT NULL DEFAULT 'accessory'");
addColumn('products', 'hidden', 'INTEGER NOT NULL DEFAULT 0');
addColumn('products', 'photo', 'TEXT');
addColumn('order_items', 'name', 'TEXT');
addColumn('order_items', 'color', 'TEXT');
addColumn('order_items', 'storage', 'TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, city TEXT NOT NULL, password TEXT NOT NULL, created TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS user_sessions (
    token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
  );
`);
addColumn('orders', 'user_id', 'INTEGER');
addColumn('products', 'specs', 'TEXT');
addColumn('products', 'description', 'TEXT');
addColumn('products', 'photos', 'TEXT');
addColumn('products', 'condition', 'TEXT');
addColumn('products', 'body_condition', 'TEXT');
addColumn('products', 'screen_condition', 'TEXT');
addColumn('products', 'battery', 'TEXT');
addColumn('products', 'issues', 'TEXT');
addColumn('products', 'model', 'TEXT');
addColumn('products', 'storage_label', 'TEXT');
addColumn('products', 'color_name', 'TEXT');
addColumn('products', 'sim_info', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS product_storage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product TEXT NOT NULL REFERENCES products(image) ON DELETE CASCADE,
  label TEXT NOT NULL, price INTEGER NOT NULL CHECK (price > 0), sort INTEGER NOT NULL DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS product_colors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product TEXT NOT NULL REFERENCES products(image) ON DELETE CASCADE,
  name TEXT NOT NULL, hex TEXT NOT NULL, photo TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0
)`);
for (const p of products) db.prepare("UPDATE products SET category = 'iphone' WHERE image = ?").run(p.image);
db.exec('UPDATE order_items SET name = (SELECT name FROM products WHERE products.image = order_items.image) WHERE name IS NULL');

// Начальное заполнение объявлений б/у iPhone и аксессуаров.
const insertProduct = db.prepare(`INSERT OR REPLACE INTO products
  (image, name, details, description, price, sort, category, specs, photos, condition, body_condition, screen_condition, battery, issues, model, storage_label, color_name, sim_info)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

if (!db.prepare("SELECT 1 FROM settings WHERE key = 'seed_used_catalog'").get()) {
  const existing = db.prepare('SELECT image FROM products').all().map((r) => r.image);
  const onlyInitialTemplate = existing.length === 0 || existing.every((img) => ['iphone', 'iphone-pro', 'iphone-air', 'adapter', 'usb-c'].includes(img));
  const hasOrders = db.prepare('SELECT COUNT(*) AS n FROM order_items').get().n > 0;
  if (onlyInitialTemplate && !hasOrders) {
    db.exec('DELETE FROM products');
    products.forEach((p, i) => insertProduct.run(
      p.image, p.name, p.details, p.description || '', p.price, i, 'iphone',
      JSON.stringify(p.specs || []), JSON.stringify(p.photos || []),
      p.condition || '', p.bodyCondition || '', p.screenCondition || '', p.battery || '', p.issues || '',
      p.model || '', p.storageLabel || '', p.colorName || '', p.simInfo || ''
    ));
    accessories.forEach((p, i) => insertProduct.run(
      p.image, p.name, p.details, p.description || '', p.price, 100 + i, 'accessory',
      JSON.stringify(p.specs || []), JSON.stringify(p.photos || []),
      p.condition || '', '', '', '', '', '', '', '', ''
    ));
  }
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('seed_used_catalog', '1')").run();
}

const UPLOADS = join(import.meta.dirname, 'data', 'uploads');
mkdirSync(UPLOADS, { recursive: true });
const categories = ['iphone', 'accessory'];

// Пароль администратора: создаётся при первом запуске или по флагу --reset-password
// и выводится в консоль один раз. В базе хранится только хеш.
function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}
const adminRow = db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get();
if (!adminRow || process.argv.includes('--reset-password')) {
  const password = process.env.ADMIN_PASSWORD || randomBytes(9).toString('base64url');
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_password', ?)").run(hashPassword(password));
  db.exec('DELETE FROM sessions');
  console.log('\n  Пароль администратора: ' + password + '\n  Сохраните его — повторно он не показывается.\n');
}

// ---------- вспомогательное ----------
function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=').map(decodeURIComponent)).filter(([k]) => k));
}
function cookie(name, value, maxAgeSec) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${PROD ? '; Secure' : ''}`;
}
function send(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
}
async function readBody(req, limit, message) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, message);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function readJson(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Нужен JSON');
  const body = (await readBody(req, 10_000, 'Слишком большой запрос')).toString('utf8');
  try { return JSON.parse(body || '{}'); } catch { throw new HttpError(400, 'Некорректный JSON'); }
}

// Тип картинки определяем по первым байтам файла, а не по заголовку запроса.
function imageType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

// Проверка одного пути фото (загруженное в data/uploads или встроенный ассет).
function normalizePhotoUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (/^[\w-]+\.(png|jpg|webp)$/.test(value)) {
    if (!existsSync(join(UPLOADS, value))) throw new HttpError(400, 'Фото не найдено, загрузите его ещё раз');
    return '/uploads/' + value;
  }
  const uploadMatch = value.match(/^\/uploads\/([\w-]+\.(png|jpg|webp))$/);
  if (uploadMatch) {
    if (!existsSync(join(UPLOADS, uploadMatch[1]))) throw new HttpError(400, 'Фото не найдено, загрузите его ещё раз');
    return value;
  }
  const assetMatch = value.match(/^\/assets\/([\w-]+\.(png|jpg|webp))$/);
  if (assetMatch) {
    const inPublic = join(import.meta.dirname, 'public', 'assets', assetMatch[1]);
    const inDist = join(DIST, 'assets', assetMatch[1]);
    if (!existsSync(inPublic) && !existsSync(inDist)) throw new HttpError(400, 'Файл фото не найден');
    return value;
  }
  throw new HttpError(400, 'Некорректное фото');
}

// Проверка полей объявления. partial — для правки отдельных полей.
function productFields(body, partial) {
  const out = {};
  const reqText = (key, label, max) => {
    if (body[key] === undefined && partial) return;
    const value = String(body[key] ?? '').trim();
    if (!value) throw new HttpError(400, 'Заполните поле «' + label + '»');
    out[key] = value.slice(0, max);
  };
  const optText = (bodyKey, dbKey, max) => {
    if (body[bodyKey] === undefined) return;
    out[dbKey] = String(body[bodyKey] ?? '').trim().slice(0, max);
  };
  reqText('name', 'Название', 100);
  if (body.price !== undefined || !partial) {
    const price = Math.round(Number(body.price));
    if (!(price > 0 && price < 10_000_000)) throw new HttpError(400, 'Укажите цену больше нуля');
    out.price = price;
  }
  if (body.category !== undefined || !partial) {
    if (!categories.includes(body.category)) throw new HttpError(400, 'Выберите раздел');
    out.category = body.category;
  }
  if (body.hidden !== undefined) out.hidden = body.hidden ? 1 : 0;
  optText('description', 'description', 4000);
  optText('condition', 'condition', 60);
  optText('bodyCondition', 'body_condition', 120);
  optText('screenCondition', 'screen_condition', 120);
  optText('battery', 'battery', 40);
  optText('issues', 'issues', 300);
  optText('model', 'model', 60);
  optText('storageLabel', 'storage_label', 40);
  optText('colorName', 'color_name', 60);
  optText('simInfo', 'sim_info', 60);

  if (body.details !== undefined || !partial) {
    const explicit = String(body.details ?? '').trim().slice(0, 160);
    const fallback = [
      out.condition ? out.condition + ' состояние' : '',
      out.battery ? 'АКБ ' + out.battery : '',
      out.issues ? 'нюанс: ' + out.issues : '',
    ].filter(Boolean).join(' · ').slice(0, 160);
    out.details = explicit || fallback || (out.description ? out.description.split('\n')[0].slice(0, 160) : 'Проверенный товар');
  }

  if (body.specs !== undefined) {
    if (!Array.isArray(body.specs)) throw new HttpError(400, 'Некорректные характеристики');
    const specs = body.specs
      .map((row) => Array.isArray(row) ? [String(row[0] ?? '').trim().slice(0, 40), String(row[1] ?? '').trim().slice(0, 200)] : null)
      .filter((row) => row && row[0] && row[1])
      .slice(0, 30);
    out.specs = JSON.stringify(specs);
  }
  if (body.photos !== undefined) {
    if (!Array.isArray(body.photos)) throw new HttpError(400, 'Некорректный список фото');
    const normalized = body.photos.map(normalizePhotoUrl).filter(Boolean).slice(0, 10);
    out.photos = JSON.stringify(normalized);
    out.photo = normalized[0]?.startsWith('/uploads/') ? normalized[0].slice(9) : null;
  } else if (body.photo !== undefined) {
    if (body.photo === null) {
      out.photo = null;
    } else {
      const normalized = normalizePhotoUrl(body.photo);
      out.photo = normalized.startsWith('/uploads/') ? normalized.slice(9) : null;
      out.photos = JSON.stringify([normalized]);
    }
  }
  return out;
}
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- Яндекс SmartCaptcha ----------
// Ключи создаются в консоли Yandex Cloud → SmartCaptcha. Без ключей капча выключена (удобно для разработки).
const CAPTCHA_CLIENT_KEY = process.env.YANDEX_CAPTCHA_CLIENT_KEY || '';
const CAPTCHA_SERVER_KEY = process.env.YANDEX_CAPTCHA_SERVER_KEY || '';
async function checkCaptcha(req, token) {
  if (!CAPTCHA_SERVER_KEY) return;
  if (!token || typeof token !== 'string') throw new HttpError(400, 'Подтвердите, что вы не робот');
  let result;
  try {
    const response = await fetch('https://smartcaptcha.yandexcloud.net/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: CAPTCHA_SERVER_KEY, token, ip: req.socket.remoteAddress || '' }),
      signal: AbortSignal.timeout(5000),
    });
    // Как советует Яндекс: если сервис капчи недоступен, не блокируем покупателя.
    if (!response.ok) { console.error('SmartCaptcha: HTTP ' + response.status); return; }
    result = await response.json();
  } catch (error) {
    console.error('SmartCaptcha недоступна:', error.message);
    return;
  }
  if (result.status !== 'ok') throw new HttpError(400, 'Проверка «я не робот» не пройдена. Попробуйте ещё раз.');
}

// ---------- покупатели ----------
function normalizePhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits[0] === '8') digits = '7' + digits.slice(1);
  if (digits.length === 10) digits = '7' + digits;
  return /^\d{11,15}$/.test(digits) ? '+' + digits : null;
}
function currentUser(req) {
  const token = parseCookies(req).ag_user;
  if (!token) return null;
  return db.prepare(`SELECT u.id, u.name, u.city, u.phone FROM user_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires > ?`).get(token, Date.now()) || null;
}
function startUserSession(userId, client) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM user_sessions WHERE expires < ?').run(Date.now());
  db.prepare('INSERT INTO user_sessions (token, user_id, expires) VALUES (?, ?, ?)').run(token, userId, Date.now() + 30 * 86_400_000);
  // Заказы, оформленные с этого устройства до входа, переходят в аккаунт.
  if (client) db.prepare('UPDATE orders SET user_id = ? WHERE client = ? AND user_id IS NULL').run(userId, client);
  return cookie('ag_user', token, 30 * 86_400);
}
function profileFields(body) {
  const name = String(body.name || '').trim().slice(0, 60);
  const city = String(body.city || '').trim().slice(0, 60);
  if (name.length < 2) throw new HttpError(400, 'Укажите имя');
  if (city && city.length < 2) throw new HttpError(400, 'Укажите город');
  return { name, city };
}

function isAdmin(req) {
  const token = parseCookies(req).ag_admin;
  if (!token) return false;
  const row = db.prepare('SELECT expires FROM sessions WHERE token = ?').get(token);
  return Boolean(row && row.expires > Date.now());
}

// Не больше 5 неудачных попыток входа за 15 минут с одного адреса.
const loginFails = new Map();
function loginBlocked(ip) {
  const entry = loginFails.get(ip);
  if (!entry || entry.until < Date.now()) { loginFails.delete(ip); return false; }
  return entry.count >= 5;
}
function loginFailed(ip) {
  const entry = loginFails.get(ip);
  if (!entry || entry.until < Date.now()) loginFails.set(ip, { count: 1, until: Date.now() + 15 * 60_000 });
  else entry.count++;
}

function listProducts(all) {
  const colors = db.prepare('SELECT id, product, name, hex, photo FROM product_colors ORDER BY sort, id').all();
  const storage = db.prepare('SELECT id, product, label, price FROM product_storage ORDER BY sort, id').all();
  return db.prepare(`SELECT image, name, details, description, price, category, hidden, photo, photos,
    condition, body_condition, screen_condition, battery, issues, model, storage_label, color_name, sim_info, specs
    FROM products ${all ? '' : 'WHERE hidden = 0'} ORDER BY sort, rowid`).all()
    .map((p) => {
      let photos = [];
      try { photos = p.photos ? JSON.parse(p.photos) : []; } catch { photos = []; }
      const primary = p.photo && (p.photo.startsWith('/') ? p.photo : '/uploads/' + p.photo);
      if (!photos.length && primary) photos = [primary];
      return {
        image: p.image,
        name: p.name,
        details: p.details,
        description: p.description || '',
        price: p.price,
        category: p.category,
        hidden: Boolean(p.hidden),
        photo: primary || photos[0] || null,
        photos,
        condition: p.condition || '',
        bodyCondition: p.body_condition || '',
        screenCondition: p.screen_condition || '',
        battery: p.battery || '',
        issues: p.issues || '',
        model: p.model || '',
        storageLabel: p.storage_label || '',
        colorName: p.color_name || '',
        simInfo: p.sim_info || '',
        specs: p.specs ? JSON.parse(p.specs) : [],
        colors: colors.filter((c) => c.product === p.image).map(({ id, name, hex, photo }) => ({ id, name, hex, photo: '/uploads/' + photo })),
        storage: storage.filter((s) => s.product === p.image).map(({ id, label, price }) => ({ id, label, price })),
      };
    });
}

function loadOrders(where, ...args) {
  const orders = db.prepare(`SELECT * FROM orders ${where} ORDER BY created DESC`).all(...args);
  const items = db.prepare('SELECT image, qty, price, name, color, storage FROM order_items WHERE order_id = ?');
  return orders.map((o) => ({ ...o, date: o.created, items: items.all(o.id) }));
}

// ---------- API ----------
async function api(req, res, url) {
  const route = req.method + ' ' + url.pathname;
  const cookies = parseCookies(req);

  if (route === 'GET /api/products') return send(res, 200, listProducts());
  if (route === 'GET /api/config') return send(res, 200, { captchaKey: CAPTCHA_CLIENT_KEY });

  if (route === 'POST /api/orders') {
    const body = await readJson(req);
    const customer = String(body.customer || '').trim().slice(0, 80);
    const phone = String(body.phone || '').replace(/[^\d+]/g, '');
    if (customer.length < 2) throw new HttpError(400, 'Укажите имя');
    if (!/^\+?\d{10,15}$/.test(phone)) throw new HttpError(400, 'Укажите телефон, например +7 913 000-00-00');
    if (!currentUser(req)) await checkCaptcha(req, body.captcha);
    const visible = listProducts();
    const names = Object.fromEntries(visible.map((p) => [p.image, p.name]));
    // Ключ корзины: «товар~номерЦвета~номерПамяти», лишние части могут отсутствовать.
    const lines = [];
    for (const [key, rawQty] of Object.entries(body.items || {})) {
      const [image, colorId, storageId] = key.split('~');
      const qty = Math.floor(Number(rawQty));
      const product = visible.find((p) => p.image === image);
      if (!product || !(qty > 0 && qty <= 10)) continue;
      let color = null;
      if (product.colors.length) {
        color = product.colors.find((c) => String(c.id) === colorId);
        if (!color) throw new HttpError(400, 'Выберите цвет для ' + product.name);
      }
      let storage = null;
      if (product.storage.length) {
        storage = product.storage.find((s) => String(s.id) === storageId);
        if (!storage) throw new HttpError(400, 'Выберите объём памяти для ' + product.name);
      }
      lines.push({ image, qty, color: color && color.name, storage: storage && storage.label, price: storage ? storage.price : product.price });
    }
    if (!lines.length) throw new HttpError(400, 'Корзина пуста');

    let client = cookies.ag_client;
    const headers = {};
    if (!client || !/^[\w-]{20,}$/.test(client)) {
      client = randomBytes(18).toString('base64url');
      headers['Set-Cookie'] = cookie('ag_client', client, 60 * 60 * 24 * 365 * 2);
    }
    const id = 'AG-' + randomBytes(3).toString('hex').toUpperCase();
    const total = lines.reduce((s, l) => s + l.price * l.qty, 0);
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO orders (id, created, status, customer, phone, delivery, client, total, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, new Date().toISOString(), 'new', customer, phone, 'Заказ на сайте', client, total, currentUser(req)?.id ?? null);
      const insert = db.prepare('INSERT INTO order_items (order_id, image, qty, price, name, color, storage) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const l of lines) insert.run(id, l.image, l.qty, l.price, names[l.image], l.color, l.storage);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return send(res, 201, { id }, headers);
  }

  if (route === 'GET /api/my-orders') {
    const user = currentUser(req);
    const strip = (list) => list.map(({ client, phone, customer, user_id, ...o }) => o);
    if (user) return send(res, 200, strip(loadOrders('WHERE user_id = ?', user.id)));
    if (!cookies.ag_client) return send(res, 200, []);
    return send(res, 200, strip(loadOrders('WHERE client = ? AND user_id IS NULL', cookies.ag_client)));
  }

  if (route === 'GET /api/auth/me') return send(res, 200, currentUser(req));

  if (route === 'POST /api/auth/register') {
    const body = await readJson(req);
    const { name, city } = profileFields(body);
    const phone = normalizePhone(body.phone);
    if (!phone) throw new HttpError(400, 'Укажите телефон, например +7 913 000-00-00');
    if (String(body.password || '').length < 6) throw new HttpError(400, 'Пароль — не короче 6 символов');
    await checkCaptcha(req, body.captcha);
    if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) throw new HttpError(409, 'Этот телефон уже зарегистрирован. Войдите.');
    const { lastInsertRowid } = db.prepare('INSERT INTO users (phone, name, city, password, created) VALUES (?, ?, ?, ?, ?)')
      .run(phone, name, city, hashPassword(String(body.password)), new Date().toISOString());
    return send(res, 201, { ok: true }, { 'Set-Cookie': startUserSession(Number(lastInsertRowid), cookies.ag_client) });
  }

  if (route === 'POST /api/auth/login') {
    const key = 'user:' + req.socket.remoteAddress;
    if (loginBlocked(key)) throw new HttpError(429, 'Слишком много попыток. Подождите 15 минут.');
    const body = await readJson(req);
    await checkCaptcha(req, body.captcha);
    const user = db.prepare('SELECT id, password FROM users WHERE phone = ?').get(normalizePhone(body.phone) || '');
    if (!user || !checkPassword(String(body.password || ''), user.password)) {
      loginFailed(key);
      throw new HttpError(401, 'Неверный телефон или пароль');
    }
    loginFails.delete(key);
    return send(res, 200, { ok: true }, { 'Set-Cookie': startUserSession(user.id, cookies.ag_client) });
  }

  if (route === 'POST /api/auth/logout') {
    if (cookies.ag_user) db.prepare('DELETE FROM user_sessions WHERE token = ?').run(cookies.ag_user);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie('ag_user', '', 0) });
  }

  if (route === 'PATCH /api/auth/me') {
    const user = currentUser(req);
    if (!user) throw new HttpError(401, 'Нужно войти');
    const { name, city } = profileFields(await readJson(req));
    db.prepare('UPDATE users SET name = ?, city = ? WHERE id = ?').run(name, city, user.id);
    return send(res, 200, { ok: true });
  }

  if (route === 'POST /api/admin/login') {
    const ip = req.socket.remoteAddress;
    if (loginBlocked(ip)) throw new HttpError(429, 'Слишком много попыток. Подождите 15 минут.');
    const { password, captcha } = await readJson(req);
    await checkCaptcha(req, captcha);
    const stored = db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get().value;
    if (typeof password !== 'string' || !checkPassword(password, stored)) {
      loginFailed(ip);
      throw new HttpError(401, 'Неверный пароль');
    }
    loginFails.delete(ip);
    const token = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    db.prepare('INSERT INTO sessions (token, expires) VALUES (?, ?)').run(token, Date.now() + SESSION_DAYS * 86_400_000);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie('ag_admin', token, SESSION_DAYS * 86_400) });
  }

  if (route === 'POST /api/admin/logout') {
    if (cookies.ag_admin) db.prepare('DELETE FROM sessions WHERE token = ?').run(cookies.ag_admin);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie('ag_admin', '', 0) });
  }

  if (url.pathname.startsWith('/api/admin/')) {
    if (!isAdmin(req)) throw new HttpError(401, 'Нужно войти');

    if (route === 'GET /api/admin/me') return send(res, 200, { ok: true });
    if (route === 'GET /api/admin/orders') {
      const cities = Object.fromEntries(db.prepare('SELECT id, city FROM users').all().map((u) => [u.id, u.city]));
      return send(res, 200, loadOrders('').map(({ client, ...o }) => ({ ...o, city: cities[o.user_id] || null })));
    }

    const orderMatch = url.pathname.match(/^\/api\/admin\/orders\/(AG-[0-9A-F]+)$/);
    if (req.method === 'PATCH' && orderMatch) {
      const { status } = await readJson(req);
      if (!statuses[status]) throw new HttpError(400, 'Неизвестный статус');
      const result = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, orderMatch[1]);
      if (!result.changes) throw new HttpError(404, 'Заказ не найден');
      return send(res, 200, { ok: true });
    }

    if (route === 'GET /api/admin/products') return send(res, 200, listProducts(true));

    if (route === 'POST /api/admin/uploads') {
      const buffer = await readBody(req, 5 * 1024 * 1024, 'Фото больше 5 МБ');
      const type = imageType(buffer);
      if (!type) throw new HttpError(400, 'Нужна картинка PNG, JPG или WebP');
      const file = randomBytes(8).toString('hex') + '.' + type;
      await writeFile(join(UPLOADS, file), buffer);
      return send(res, 201, { file, url: '/uploads/' + file });
    }

    if (route === 'POST /api/admin/products') {
      const fields = productFields(await readJson(req), false);
      const image = 'p-' + randomBytes(4).toString('hex');
      const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM products').get().s;
      const cols = ['image', 'sort', ...Object.keys(fields)];
      const vals = [image, sort, ...Object.values(fields)];
      db.prepare(`INSERT INTO products (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals);
      return send(res, 201, { image });
    }

    const productMatch = url.pathname.match(/^\/api\/admin\/products\/([\w-]+)$/);
    if (req.method === 'PATCH' && productMatch) {
      const fields = productFields(await readJson(req), true);
      const keys = Object.keys(fields);
      if (!keys.length) throw new HttpError(400, 'Нечего менять');
      const result = db.prepare(`UPDATE products SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE image = ?`)
        .run(...keys.map((k) => fields[k]), productMatch[1]);
      if (!result.changes) throw new HttpError(404, 'Товар не найден');
      return send(res, 200, { ok: true });
    }

    const colorsMatch = url.pathname.match(/^\/api\/admin\/products\/([\w-]+)\/colors$/);
    if (req.method === 'POST' && colorsMatch) {
      const body = await readJson(req);
      const name = String(body.name || '').trim().slice(0, 40);
      const hex = String(body.hex || '');
      if (!name) throw new HttpError(400, 'Укажите название цвета');
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new HttpError(400, 'Выберите оттенок');
      if (!/^[\w-]+\.(png|jpg|webp)$/.test(body.photo || '') || !existsSync(join(UPLOADS, body.photo))) throw new HttpError(400, 'Загрузите фото этого цвета');
      if (!db.prepare('SELECT 1 FROM products WHERE image = ?').get(colorsMatch[1])) throw new HttpError(404, 'Товар не найден');
      const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM product_colors WHERE product = ?').get(colorsMatch[1]).s;
      const { lastInsertRowid } = db.prepare('INSERT INTO product_colors (product, name, hex, photo, sort) VALUES (?, ?, ?, ?, ?)')
        .run(colorsMatch[1], name, hex.toLowerCase(), body.photo, sort);
      return send(res, 201, { id: Number(lastInsertRowid) });
    }

    // Цена товара «от» — самый дешёвый вариант памяти.
    const syncPrice = (image) => db.prepare('UPDATE products SET price = (SELECT MIN(price) FROM product_storage WHERE product = ?) WHERE image = ? AND EXISTS (SELECT 1 FROM product_storage WHERE product = ?)').run(image, image, image);

    const storageListMatch = url.pathname.match(/^\/api\/admin\/products\/([\w-]+)\/storage$/);
    if (req.method === 'POST' && storageListMatch) {
      const body = await readJson(req);
      const label = String(body.label || '').trim().slice(0, 20);
      const price = Math.round(Number(body.price));
      if (!label) throw new HttpError(400, 'Укажите объём, например 256 ГБ');
      if (!(price > 0 && price < 10_000_000)) throw new HttpError(400, 'Укажите цену больше нуля');
      if (!db.prepare('SELECT 1 FROM products WHERE image = ?').get(storageListMatch[1])) throw new HttpError(404, 'Товар не найден');
      const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM product_storage WHERE product = ?').get(storageListMatch[1]).s;
      db.prepare('INSERT INTO product_storage (product, label, price, sort) VALUES (?, ?, ?, ?)').run(storageListMatch[1], label, price, sort);
      syncPrice(storageListMatch[1]);
      return send(res, 201, { ok: true });
    }

    const storageMatch = url.pathname.match(/^\/api\/admin\/storage\/(\d+)$/);
    if (storageMatch && (req.method === 'PATCH' || req.method === 'DELETE')) {
      const row = db.prepare('SELECT product FROM product_storage WHERE id = ?').get(Number(storageMatch[1]));
      if (!row) throw new HttpError(404, 'Вариант не найден');
      if (req.method === 'DELETE') {
        db.prepare('DELETE FROM product_storage WHERE id = ?').run(Number(storageMatch[1]));
      } else {
        const price = Math.round(Number((await readJson(req)).price));
        if (!(price > 0 && price < 10_000_000)) throw new HttpError(400, 'Укажите цену больше нуля');
        db.prepare('UPDATE product_storage SET price = ? WHERE id = ?').run(price, Number(storageMatch[1]));
      }
      syncPrice(row.product);
      return send(res, 200, { ok: true });
    }

    const colorMatch = url.pathname.match(/^\/api\/admin\/colors\/(\d+)$/);
    if (req.method === 'DELETE' && colorMatch) {
      const result = db.prepare('DELETE FROM product_colors WHERE id = ?').run(Number(colorMatch[1]));
      if (!result.changes) throw new HttpError(404, 'Цвет не найден');
      return send(res, 200, { ok: true });
    }

    if (req.method === 'DELETE' && productMatch) {
      const used = db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE image = ?').get(productMatch[1]).n;
      if (used) throw new HttpError(409, 'Товар есть в заказах. Скройте его вместо удаления.');
      const result = db.prepare('DELETE FROM products WHERE image = ?').run(productMatch[1]);
      if (!result.changes) throw new HttpError(404, 'Товар не найден');
      return send(res, 200, { ok: true });
    }
  }

  throw new HttpError(404, 'Не найдено');
}

// ---------- статика (собранный сайт из dist) ----------
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
async function serveStatic(res, pathname, url) {
  let file = normalize(join(DIST, decodeURIComponent(pathname)));
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (!existsSync(file) || (await stat(file)).isDirectory()) file = join(DIST, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); return res.end('Сначала соберите сайт: npm run build'); }
  if (file.endsWith('index.html')) {
    const html = (await readFile(file, 'utf8')).replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, seoFor(url));
    res.writeHead(200, { 'Content-Type': types['.html'], 'Cache-Control': 'no-cache' });
    return res.end(html);
  }
  res.writeHead(200, {
    'Content-Type': types[extname(file)] || 'application/octet-stream',
    'Cache-Control': file.includes(join(DIST, 'assets')) && !file.endsWith('.png') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(await readFile(file));
}

// ---------- SEO: метатеги, разметка schema.org, sitemap ----------
const SITE = (process.env.SITE_URL || store.url).replace(/\/$/, '');
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const jsonLd = (data) => '<script type="application/ld+json">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>';
const imageUrl = (p) => SITE + (p.photos?.[0] || p.photo || '/assets/iphone.png');

const storeLd = {
  '@context': 'https://schema.org',
  '@type': 'Store',
  name: store.name,
  description: store.description,
  url: SITE,
  image: SITE + '/assets/iphone.png',
  ...(store.city ? { address: { '@type': 'PostalAddress', addressLocality: store.city, addressCountry: 'RU' } } : {}),
  priceRange: '₽₽₽',
};

function seoFor(url) {
  const q = url.searchParams;
  const visible = listProducts();
  const inCity = store.cityIn ? ' в ' + store.cityIn : '';
  let title = store.name + ' — магазин б/у iPhone и аксессуаров' + inCity;
  let description = store.description;
  let image = SITE + '/assets/iphone.png';
  let canonical = SITE + '/';
  let noindex = q.has('admin') || q.has('account') || q.has('login');
  const ld = [storeLd];

  const product = q.has('product') && visible.find((p) => p.image === q.get('product'));
  if (product) {
    title = product.name + ', ' + product.details + ' — купить б/у' + inCity + ' | ' + store.name;
    description = product.name + ' (' + product.details + ') за ' + product.price.toLocaleString('ru-RU') + ' ₽. Проверенный б/у iPhone, оформление в Telegram.';
    image = imageUrl(product);
    canonical = SITE + '/?product=' + product.image;
    ld.push({
      '@context': 'https://schema.org', '@type': 'Product', name: product.name, description: product.details, image, brand: { '@type': 'Brand', name: 'Apple' },
      offers: product.storage.length > 1
        ? { '@type': 'AggregateOffer', lowPrice: Math.min(...product.storage.map((s) => s.price)), highPrice: Math.max(...product.storage.map((s) => s.price)), offerCount: product.storage.length, priceCurrency: 'RUB', availability: 'https://schema.org/InStock', url: canonical }
        : { '@type': 'Offer', price: product.price, priceCurrency: 'RUB', availability: 'https://schema.org/InStock', url: canonical, seller: { '@type': 'Organization', name: store.name } },
      ...(product.specs.length ? { additionalProperty: product.specs.map(([name, value]) => ({ '@type': 'PropertyValue', name, value })) } : {}),
    });
  } else if (q.has('accessories')) {
    title = 'Аксессуары для iPhone — ' + store.name;
    description = 'Зарядки и кабели для iPhone' + inCity + ': ' + visible.filter((p) => p.category === 'accessory').map((p) => p.name).join(', ') + '.';
    canonical = SITE + '/?accessories';
  } else if (q.has('catalog') || q.has('category')) {
    title = 'Каталог б/у iPhone — цены' + inCity + ' | ' + store.name;
    description = 'Купить б/у ' + visible.filter((p) => p.category === 'iphone').map((p) => p.name + ' от ' + p.price.toLocaleString('ru-RU') + ' ₽').join(', ') + '.';
    canonical = SITE + '/?catalog';
  } else if (q.has('product')) {
    noindex = true;
  }

  return [
    '<title>' + escapeHtml(title) + '</title>',
    '<meta name="description" content="' + escapeHtml(description) + '">',
    '<link rel="canonical" href="' + escapeHtml(canonical) + '">',
    noindex ? '<meta name="robots" content="noindex, nofollow">' : '',
    '<meta property="og:type" content="' + (product ? 'product' : 'website') + '">',
    '<meta property="og:site_name" content="' + escapeHtml(store.name) + '">',
    '<meta property="og:locale" content="ru_RU">',
    '<meta property="og:title" content="' + escapeHtml(title) + '">',
    '<meta property="og:description" content="' + escapeHtml(description) + '">',
    '<meta property="og:url" content="' + escapeHtml(canonical) + '">',
    '<meta property="og:image" content="' + escapeHtml(image) + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    process.env.YANDEX_VERIFICATION ? '<meta name="yandex-verification" content="' + escapeHtml(process.env.YANDEX_VERIFICATION) + '">' : '',
    process.env.GOOGLE_VERIFICATION ? '<meta name="google-site-verification" content="' + escapeHtml(process.env.GOOGLE_VERIFICATION) + '">' : '',
    ...ld.map(jsonLd),
  ].filter(Boolean).join('\n');
}

function sitemap() {
  const pages = ['/', '/?catalog', '/?accessories', ...listProducts().map((p) => '/?product=' + p.image)];
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    pages.map((p) => '  <url><loc>' + escapeHtml(SITE + p) + '</loc></url>').join('\n') + '\n</urlset>\n';
}
const robots = () => 'User-agent: *\nDisallow: /?admin\nDisallow: /?account\nDisallow: /?login\nDisallow: /api/\n\nSitemap: ' + SITE + '/sitemap.xml\n';

// Фото, загруженные через админку. Имя файла строго из букв и цифр — никаких путей.
async function serveUpload(res, name) {
  const match = name.match(/^[\w-]+\.(png|jpg|webp)$/);
  const file = match && join(UPLOADS, name);
  if (!file || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, {
    'Content-Type': { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[match[1]],
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(await readFile(file));
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else if (url.pathname.startsWith('/uploads/')) await serveUpload(res, url.pathname.slice(9));
    else if (url.pathname === '/sitemap.xml') { res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' }); res.end(sitemap()); }
    else if (url.pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(robots()); }
    else await serveStatic(res, url.pathname, url);
  } catch (error) {
    if (error instanceof HttpError) return send(res, error.status, { error: error.message });
    console.error(error);
    send(res, 500, { error: 'Ошибка сервера' });
  }
}).listen(PORT, () => console.log('Apple Green: http://localhost:' + PORT));
