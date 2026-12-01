import express from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { AdminConfig } from '../models/AdminConfig.model.js';
import { WorkerBalance } from '../models/WorkerBalance.model.js';
import { signToken, timingSafeStringEqual } from '../utils/authToken.js';
import { requireAdmin, requireLectura } from '../middleware/requireAdmin.js';

const router = express.Router();

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 días de sesión de admin
// Enlace de socias: solo lectura (saldos y panel), 90 días; el admin puede anularlos antes.
const SOCIAS_TTL_SECONDS = 60 * 60 * 24 * 90;
// Enlace de cada trabajador (ve su propio saldo): un año. Es "su" enlace fijo.
const TRABAJADOR_TTL_SECONDS = 60 * 60 * 24 * 365;

// Límite de intentos fallidos de login por IP. En memoria a propósito: el
// servidor es un único proceso (plan gratuito de Render) y con este tráfico
// no compensa añadir una dependencia ni un Redis. Si el proceso se reinicia
// el contador se pierde, lo cual solo le da al atacante un margen extra
// pequeño — el objetivo es frenar la fuerza bruta continua, no ser hermético.
const MAX_FAILED_LOGINS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_IPS = 1000;
const failedLogins = new Map(); // ip -> { count, windowStart }

function getLoginBlockSecondsLeft(ip) {
  const entry = failedLogins.get(ip);
  if (!entry) return 0;
  const elapsed = Date.now() - entry.windowStart;
  if (elapsed >= LOGIN_WINDOW_MS) {
    failedLogins.delete(ip);
    return 0;
  }
  return entry.count >= MAX_FAILED_LOGINS ? Math.ceil((LOGIN_WINDOW_MS - elapsed) / 1000) : 0;
}

function registerFailedLogin(ip) {
  const now = Date.now();
  // Barrido de entradas caducadas solo si el mapa crece de más, para que
  // una avalancha de IPs distintas no lo deje crecer sin límite.
  if (failedLogins.size >= MAX_TRACKED_IPS) {
    for (const [key, value] of failedLogins) {
      if (now - value.windowStart >= LOGIN_WINDOW_MS) failedLogins.delete(key);
    }
  }
  const entry = failedLogins.get(ip);
  if (!entry || now - entry.windowStart >= LOGIN_WINDOW_MS) {
    failedLogins.set(ip, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
}

// POST /api/auth/login — verifies the admin password and issues a signed token.
// The password itself is never stored in this repo: it lives hashed in MongoDB
// (AdminConfig), seeded once from ADMIN_BOOTSTRAP_PASSWORD (server env only).
router.post('/login', async (req, res) => {
  try {
    const ip = req.ip;

    // Se comprueba ANTES de hacer el bcrypt.compare (coste 12, caro): una
    // IP bloqueada tampoco debe poder gastar CPU del servidor.
    const secondsLeft = getLoginBlockSecondsLeft(ip);
    if (secondsLeft > 0) {
      res.set('Retry-After', String(secondsLeft));
      return res.status(429).json({
        error: `Demasiados intentos fallidos. Vuelve a intentarlo en ${Math.ceil(secondsLeft / 60)} minuto(s).`
      });
    }

    const { password } = req.body;
    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Falta la contraseña' });
    }

    const mongoConnected = mongoose.connection.readyState === 1;
    let tokenVersion = 1;

    if (mongoConnected) {
      let config = await AdminConfig.findOne({ configKey: 'admin' });

      if (!config) {
        // First run: bootstrap the Mongo-stored credential from the server's
        // own environment variable (never committed to the repo).
        const bootstrapPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
        if (!bootstrapPassword) {
          return res.status(503).json({
            error: 'No hay contraseña de administrador configurada. Define ADMIN_BOOTSTRAP_PASSWORD en el servidor para el primer arranque.'
          });
        }
        const passwordHash = await bcrypt.hash(bootstrapPassword, 12);
        config = await AdminConfig.create({ configKey: 'admin', passwordHash });
      }

      const valid = await bcrypt.compare(password, config.passwordHash);
      if (!valid) {
        registerFailedLogin(ip);
        return res.status(401).json({ error: 'Contraseña incorrecta' });
      }
      tokenVersion = config.tokenVersion;
    } else {
      // Mongo offline fallback (local dev / outage): compare directly against
      // the bootstrap env var. Nothing persists, same spirit as the rest of
      // this app's in-memory fallback mode.
      const bootstrapPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
      if (!bootstrapPassword || !timingSafeStringEqual(password, bootstrapPassword)) {
        registerFailedLogin(ip);
        return res.status(401).json({ error: 'Contraseña incorrecta' });
      }
    }

    // Un login correcto borra el contador de esa IP: quien acierta tras unas
    // erratas no debe arrastrar esos intentos hacia un bloqueo.
    failedLogins.delete(ip);

    const token = signToken({ role: 'admin', v: tokenVersion }, TOKEN_TTL_SECONDS);
    return res.json({ token, expiresAt: Date.now() + TOKEN_TTL_SECONDS * 1000 });
  } catch (error) {
    console.error('Error en login de administrador:', error);
    return res.status(500).json({ error: 'Error interno al verificar credenciales' });
  }
});

// POST /api/auth/change-password — lets an authenticated admin rotate the
// password at runtime, so it never needs to be hardcoded or redeployed.
router.post('/change-password', requireAdmin, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres' });
    }

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ error: 'Se requiere conexión activa a MongoDB Atlas para cambiar la contraseña de forma permanente' });
    }

    const config = await AdminConfig.findOne({ configKey: 'admin' });
    if (!config) {
      return res.status(404).json({ error: 'No hay configuración de administrador para actualizar' });
    }

    const valid = await bcrypt.compare(currentPassword, config.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: 'La contraseña actual no es correcta' });
    }

    config.passwordHash = await bcrypt.hash(newPassword, 12);
    config.tokenVersion = (config.tokenVersion || 1) + 1; // revoke every previously issued token/link
    await config.save();

    return res.json({ success: true, message: 'Contraseña actualizada. Todas las sesiones y enlaces anteriores han quedado invalidados.' });
  } catch (error) {
    console.error('Error al cambiar contraseña de administrador:', error);
    return res.status(500).json({ error: 'Error interno al actualizar la contraseña' });
  }
});

// POST /api/auth/cerrar-sesiones — anula TODAS las sesiones de admin y todos los
// enlaces de socias ya enviados (también los antiguos que llevaban la sesión de admin
// dentro) sin cambiar la contraseña. Quien lo pide sigue dentro con una sesión nueva.
// Los enlaces de los trabajadores no se tocan: van con su propia versión.
router.post('/cerrar-sesiones', requireAdmin, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ error: 'Se necesita conexión con la base de datos' });
    }
    const config = await AdminConfig.findOne({ configKey: 'admin' });
    if (!config) return res.status(404).json({ error: 'No hay configuración de administrador' });
    config.tokenVersion = (config.tokenVersion || 1) + 1;
    await config.save();
    const token = signToken({ role: 'admin', v: config.tokenVersion }, TOKEN_TTL_SECONDS);
    return res.json({ token, expiresAt: Date.now() + TOKEN_TTL_SECONDS * 1000 });
  } catch (error) {
    console.error('Error al cerrar las sesiones:', error);
    return res.status(500).json({ error: 'No se pudieron cerrar las sesiones' });
  }
});

// GET/PUT /api/auth/ajustes — ajustes del admin: si para fichar y leer fichajes hace
// falta el enlace personal de cada uno (exigirEnlaceAlFichar) y los festivos locales
// (festivos: [{ fecha 'AAAA-MM-DD', nombre }]). El PUT cambia solo lo que se le manda.
const FECHA_FESTIVO = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// Limpios, sin repetir y por fecha; null si lo enviado no es una lista de festivos.
function festivosValidos(lista) {
  if (!Array.isArray(lista) || lista.length > 60) return null;
  const porFecha = new Map();
  for (const f of lista) {
    if (!f || typeof f.fecha !== 'string' || !FECHA_FESTIVO.test(f.fecha)) return null;
    if (!porFecha.has(f.fecha)) porFecha.set(f.fecha, { fecha: f.fecha, nombre: String(f.nombre ?? '').trim().slice(0, 60) });
  }
  return [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
}
const ajustesDe = (config) => ({
  exigirEnlaceAlFichar: !!config?.exigirEnlaceAlFichar,
  festivos: (config?.festivos || []).map(f => ({ fecha: f.fecha, nombre: f.nombre || '' })),
});

router.get('/ajustes', requireAdmin, async (req, res) => {
  try {
    const config = mongoose.connection.readyState === 1 ? await AdminConfig.findOne({ configKey: 'admin' }) : null;
    return res.json(ajustesDe(config));
  } catch (error) {
    console.error('Error al leer los ajustes:', error);
    return res.status(500).json({ error: 'No se pudieron leer los ajustes' });
  }
});
router.put('/ajustes', requireAdmin, async (req, res) => {
  try {
    const { exigirEnlaceAlFichar, festivos } = req.body || {};
    if (exigirEnlaceAlFichar === undefined && festivos === undefined) return res.status(400).json({ error: 'No hay ningún ajuste que guardar' });
    if (exigirEnlaceAlFichar !== undefined && typeof exigirEnlaceAlFichar !== 'boolean') return res.status(400).json({ error: 'exigirEnlaceAlFichar debe ser true o false' });
    const limpios = festivos === undefined ? undefined : festivosValidos(festivos);
    if (limpios === null) return res.status(400).json({ error: 'festivos debe ser una lista de { fecha AAAA-MM-DD, nombre } (60 como mucho)' });
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'Se necesita conexión con la base de datos' });
    const config = await AdminConfig.findOne({ configKey: 'admin' });
    if (!config) return res.status(404).json({ error: 'No hay configuración de administrador' });
    if (exigirEnlaceAlFichar !== undefined) config.exigirEnlaceAlFichar = exigirEnlaceAlFichar;
    if (limpios !== undefined) config.festivos = limpios;
    await config.save();
    return res.json(ajustesDe(config));
  } catch (error) {
    console.error('Error al guardar los ajustes:', error);
    return res.status(500).json({ error: 'No se pudieron guardar los ajustes' });
  }
});

// POST /api/auth/socias-token — el admin genera el enlace de socias: un token
// firmado de SOLO LECTURA (rol `socias`), nunca su propia sesión. Con
// `anularAnteriores: true` sube `sociasVersion` y los enlaces ya enviados dejan
// de valer (la sesión de admin no se toca).
router.post('/socias-token', requireAdmin, async (req, res) => {
  try {
    let config = null;
    if (mongoose.connection.readyState === 1) {
      config = await AdminConfig.findOne({ configKey: 'admin' });
      if (config && req.body?.anularAnteriores === true) {
        config.sociasVersion = (config.sociasVersion || 1) + 1;
        await config.save();
      }
    }
    const token = signToken(
      { role: 'socias', v: config?.tokenVersion ?? req.admin.v, sv: config?.sociasVersion || 1 },
      SOCIAS_TTL_SECONDS
    );
    return res.json({ token, expiresAt: Date.now() + SOCIAS_TTL_SECONDS * 1000 });
  } catch (error) {
    console.error('Error al generar el enlace de socias:', error);
    return res.status(500).json({ error: 'No se pudo generar el enlace de socias' });
  }
});

// POST /api/auth/enlaces-trabajadores — el admin obtiene el enlace firmado de cada
// ficha de Saldos: [{ id, name, token }]. Con él, ese trabajador ve SU saldo en su
// vista (GET /api/balances/mio) y nada más. `anularAnteriores: true` sube
// `trabajadoresVersion` y deja sin efecto todos los ya enviados.
router.post('/enlaces-trabajadores', requireAdmin, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'Base de datos no disponible' });
    const config = await AdminConfig.findOne({ configKey: 'admin' });
    if (config && req.body?.anularAnteriores === true) {
      config.trabajadoresVersion = (config.trabajadoresVersion || 1) + 1;
      await config.save();
    }
    const tv = config?.trabajadoresVersion || 1;
    const fichas = await WorkerBalance.find({}, { id: 1, name: 1 }).lean();
    const enlaces = fichas
      .filter(f => f?.id && f?.name)
      .map(f => ({ id: f.id, name: f.name, token: signToken({ role: 'trabajador', w: f.id, tv }, TRABAJADOR_TTL_SECONDS) }));
    return res.json({ enlaces });
  } catch (error) {
    console.error('Error al generar los enlaces de trabajador:', error);
    return res.status(500).json({ error: 'No se pudieron generar los enlaces' });
  }
});

// GET /api/auth/sesion — ¿sigue valiendo la sesión o el enlace de este navegador?
// La app lo consulta al abrir con un enlace de socias para no enseñar un panel vacío.
router.get('/sesion', requireLectura, (req, res) => res.json({ rol: req.rol }));

export default router;
