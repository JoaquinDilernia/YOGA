import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import cron from 'node-cron';
import { createStoreData } from './src/tiendanube.js';
import { connect } from './src/db.js';
import { createLocalStorage, createS3Storage } from './src/storage.js';
import { createPauta } from './src/pauta/index.js';
import { pautaErrorHandler } from './src/pauta/routes.js';
import { createEntradas, entradasErrorHandler } from './src/entradas/index.js';
import { createMailer } from './src/entradas/mailer.js';
import { readSsoToken } from './src/sso.js';
import { unpublishPastClasses } from './src/vencidas.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const SECRET = process.env.SESSION_SECRET || 'cambiar-esto';
const SESSION_DAYS = 30;

// Tiendas: STORES='[{"key":"perritos","name":"Yoga y Patitas","id":"123","token":"..."}]'
// Usuarios: USERS='[{"name":"Marcos","password":"...","stores":["perritos","gatitos"],"agente":false}]' · "stores":["*"] = todas
// "agente": false → sin la sección Pauta (agente, campañas, piezas); Reportes sí
const parseEnv = (name) => {
  try {
    return JSON.parse(process.env[name] || '[]');
  } catch {
    console.error(`[turnos] ${name} no es un JSON válido`);
    return [];
  }
};
const STORES = parseEnv('STORES').filter((s) => s.key && s.id && s.token);
const USERS = parseEnv('USERS').filter((u) => u.name && u.password && Array.isArray(u.stores));
if (!STORES.length || !USERS.length) console.warn('[turnos] Faltan STORES o USERS');

const hasStore = (user, key) => user.stores.includes('*') || user.stores.includes(key);
const canUseAgent = (user) => user.agente !== false;
// Sin agente solo puede leer el reporte (sección Reportes)
const agentGate = (req, res, next) =>
  canUseAgent(req.user) || (req.method === 'GET' && req.path === '/report')
    ? next()
    : res.status(403).json({ error: 'Tu usuario no tiene acceso al agente de pauta' });
const userStores = (user) => STORES.filter((s) => hasStore(user, s.key)).map((s) => ({ key: s.key, name: s.name }));

// ---------- Sesión (token firmado, sin base de datos) ----------
const sign = (payload) => crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');

function createToken(user) {
  const payload = `${Buffer.from(user.name).toString('base64url')}.${Date.now() + SESSION_DAYS * 864e5}`;
  return `${payload}.${sign(payload)}`;
}

function readToken(token = '') {
  const sso = readSsoToken(token, process.env.PANEL_SSO_SECRET, Date.now(), USERS);
  if (sso) return sso;
  const i = token.lastIndexOf('.');
  if (i < 0) return null;
  const payload = token.slice(0, i);
  const sig = Buffer.from(token.slice(i + 1));
  const expected = Buffer.from(sign(payload));
  if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return null;
  const [name, exp] = payload.split('.');
  if (Number(exp) < Date.now()) return null;
  // Se busca el usuario en cada request: si se le sacan tiendas o se lo borra, aplica al instante
  return USERS.find((u) => u.name === Buffer.from(name, 'base64url').toString()) || null;
}

function auth(req, res, next) {
  const user = readToken((req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!user) return res.status(401).json({ error: 'Sesión vencida' });
  req.user = user;
  next();
}

const safeEqual = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

// Rate-limit simple de login por IP
const attempts = new Map();
function tooManyAttempts(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  attempts.set(ip, list);
  return list.length >= 10;
}

// ---------- Tienda Nube ----------
const getStoreData = createStoreData();
const getTurnos = async (store, fresh) => (await getStoreData(store, fresh)).turnos;

// Clases vencidas: cuando empieza el último horario de una fecha, se despublica en Tienda Nube
// para que nadie compre una clase que ya pasó. VENCIDAS_OFF=1 lo apaga.
if (process.env.VENCIDAS_OFF !== '1' && STORES.length) {
  const runVencidas = () => unpublishPastClasses({ stores: STORES });
  cron.schedule('*/15 * * * *', runVencidas, { timezone: 'America/Argentina/Buenos_Aires' });
  setTimeout(runVencidas, 30_000);
}

// ---------- Pauta (opcional: sin DATABASE_URL el panel muestra solo turnos) ----------
let pauta = null;
let storage = null;
let entradas = null;
if (process.env.DATABASE_URL) {
  const db = await connect(process.env.DATABASE_URL);

  // Entradas por mail: se prende con ENTRADAS_DESDE (solo las órdenes creadas desde ese momento).
  // Mail por tienda: MAIL_<TIENDA>, o MAIL para todas (sale con el nombre de cada tienda como remitente)
  const since = process.env.ENTRADAS_DESDE;
  if (since && !Number.isNaN(new Date(since).getTime())) {
    const mailers = new Map();
    for (const s of STORES) {
      const own = parseEnv(`MAIL_${s.key.toUpperCase()}`);
      const config = own?.user ? own : parseEnv('MAIL');
      if (config?.user && (config.pass || config.resendKey || process.env.RESEND_API_KEY)) mailers.set(s.key, createMailer(config, s.name));
      else console.warn(`[entradas:${s.key}] sin MAIL_${s.key.toUpperCase()} ni MAIL: no se mandan entradas de ${s.name}`);
    }
    entradas = createEntradas({
      db,
      stores: STORES,
      mailerFor: (key) => mailers.get(key) || null,
      since: new Date(since).toISOString(),
      giftValidityDays: Number(process.env.GIFT_VALIDEZ_DIAS) || 365,
      // ENTRADAS_SIN_LUGAR=1: la entrada no muestra la dirección (sede a confirmar)
      hidePlace: process.env.ENTRADAS_SIN_LUGAR === '1',
    });
    cron.schedule('*/5 * * * *', () => entradas.runOnce(), { timezone: 'America/Argentina/Buenos_Aires' });
  } else {
    console.warn('[entradas] ENTRADAS_DESDE no está definida (o no es una fecha): no se mandan entradas');
  }

  // Piezas: bucket S3 (Railway) si está configurado; si no, carpeta local (solo para desarrollo: se pierde en cada deploy)
  const { S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  storage = S3_ENDPOINT && S3_BUCKET && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY
    ? await createS3Storage({ endpoint: S3_ENDPOINT, bucket: S3_BUCKET, region: S3_REGION || 'auto', accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY })
    : createLocalStorage({ dir: path.join(__dirname, '.uploads'), secret: SECRET });
  if (storage.driver === 'local') console.warn('[pauta] sin bucket S3: las piezas se guardan en .uploads');
  const anthropic = process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) : null;
  pauta = await createPauta({
    db,
    stores: STORES,
    canAccess: hasStore,
    getStoreData,
    // Cada marca tiene su usuario del sistema en su portfolio: META_ACCESS_TOKEN_<TIENDA>, o META_ACCESS_TOKEN para todas
    metaToken: (key) => process.env[`META_ACCESS_TOKEN_${key.toUpperCase()}`] || process.env.META_ACCESS_TOKEN || null,
    anthropic,
    model: process.env.PAUTA_MODEL || undefined,
    storage,
  });
  for (const { key } of STORES) {
    if (!process.env[`META_ACCESS_TOKEN_${key.toUpperCase()}`] && !process.env.META_ACCESS_TOKEN) console.warn(`[pauta:${key}] sin token de Meta (META_ACCESS_TOKEN_${key.toUpperCase()})`);
  }
  if (!anthropic) console.warn('[pauta] ANTHROPIC_API_KEY no está definida: el agente no corre');
  cron.schedule('0 9 * * *', () => pauta.runDaily(), { timezone: 'America/Argentina/Buenos_Aires' });
} else {
  console.warn('[pauta] DATABASE_URL no está definida: la sección Pauta está apagada');
}

// ---------- HTTP ----------
const app = express();
app.set('trust proxy', 1);
// Front servido aparte (Hostinger): FRONTEND_URL con los orígenes permitidos, separados por coma
const ORIGINS = (process.env.FRONTEND_URL || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ORIGINS.includes(origin)) {
    res.set({
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-File-Name',
      'Access-Control-Max-Age': '600',
    });
    if (req.method === 'OPTIONS') return res.status(204).end();
  }
  next();
});
app.use(express.json());

app.post('/api/login', (req, res) => {
  const ip = req.ip;
  if (tooManyAttempts(ip)) return res.status(429).json({ error: 'Demasiados intentos, probá en unos minutos' });
  const user = USERS.find((u) => safeEqual(u.password, req.body?.password || ''));
  if (!user) {
    attempts.get(ip).push(Date.now());
    return res.status(401).json({ error: 'Contraseña incorrecta' });
  }
  res.json({ token: createToken(user), user: { name: user.name } });
});

app.get('/api/me', auth, (req, res) => {
  res.json({ user: { name: req.user.name }, stores: userStores(req.user), pauta: Boolean(pauta), agente: Boolean(pauta) && canUseAgent(req.user), entradas: Boolean(entradas) });
});

app.get('/api/turnos', auth, async (req, res) => {
  const allowed = userStores(req.user);
  const key = req.query.store || allowed[0]?.key;
  const store = allowed.some((s) => s.key === key) && STORES.find((s) => s.key === key);
  if (!store) return res.status(403).json({ error: 'No tenés acceso a esa tienda' });
  try {
    res.json(await getTurnos(store, req.query.fresh === '1'));
  } catch (err) {
    console.error('[turnos]', err);
    res.status(502).json({ error: 'No se pudo leer Tienda Nube' });
  }
});

// Archivos de piezas con storage local: el link va firmado porque <img>/<video> no mandan el token
if (storage?.driver === 'local') {
  app.get('/api/media', (req, res) => {
    let stream;
    try {
      stream = storage.openSigned(req.query);
    } catch {
      stream = null;
    }
    if (!stream) return res.status(403).end();
    const ext = String(req.query.key).split('.').pop();
    res.type(ext);
    stream.on('error', () => res.status(404).end());
    stream.pipe(res);
  });
}

if (pauta) app.use('/api/pauta/:store', auth, agentGate, pauta.router, pautaErrorHandler);
if (entradas) {
  const withStore = (req, res, next) => {
    const store = hasStore(req.user, req.params.store) && STORES.find((s) => s.key === req.params.store);
    if (!store) return res.status(403).json({ error: 'No tenés acceso a esa tienda' });
    req.store = store;
    next();
  };
  app.use('/api/entradas/:store', auth, withStore, entradas.router, entradasErrorHandler);
}

const dist = path.join(__dirname, 'client', 'dist');
app.use(express.static(dist));
app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));

app.listen(PORT, () => console.log(`[turnos] escuchando en :${PORT} (${STORES.map((s) => s.key).join(', ')})`));
