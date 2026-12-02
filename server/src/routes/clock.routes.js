import express from 'express';
import mongoose from 'mongoose';
import crypto from 'crypto';
import { ClockEntry } from '../models/ClockEntry.model.js';
import { TeamRoster } from '../models/TeamRoster.model.js';
import { AdminConfig } from '../models/AdminConfig.model.js';
import { requireAdmin, esAdminVigente, rolVigente } from '../middleware/requireAdmin.js';
import { limitePorIp } from '../middleware/limitePorIp.js';
import { verifyToken } from '../utils/authToken.js';
import { plano } from '../utils/texto.js';
import { tarifaPorDefecto, tarifasDelDocumento } from '../utils/tarifas.js';

const router = express.Router();

const DIEZ_MIN = 10 * 60 * 1000;
const limiteFichar = limitePorIp({ max: 120, ventanaMs: DIEZ_MIN });
const limiteBorrar = limitePorIp({ max: 200, ventanaMs: DIEZ_MIN });

// Un fichaje sin sesión de admin solo puede ser de hasta 45 días atrás (la cola sin
// conexión llega a tardar días, no meses) y de no más de 12 h en el futuro (un móvil
// con la hora mal). El admin sí puede apuntar fechas antiguas a mano.
const DIAS_ATRAS_MAX = 45;
const HORAS_FUTURO_MAX = 12;
// Más de esto por delante de la hora del servidor (reloj del móvil algo desfasado) ya
// cuenta como hora adelantada.
const MARGEN_ADELANTO_MIN = 10;

// Lo único que se guarda de un fichaje que llega de fuera. Antes se copiaba el cuerpo
// entero y un POST directo podía traer `deleted`, `status`, `createdAt`, `revisado`…
const CAMPOS_FICHAJE = ['id', 'workerName', 'role', 'isPayroll', 'rate', 'type', 'timestamp', 'timeFormatted', 'dateFormatted', 'taskName', 'note', 'taskRef'];
// El admin, al editar, puede además tocar `revisado`, `status` y `deleted`; nunca
// el id ni lo calculado (`earnings`, `durationHours`) ni las marcas de Mongo.
const CAMPOS_EDITABLES = [...CAMPOS_FICHAJE.filter(c => c !== 'id'), 'revisado', 'status', 'deleted']; // `firmado` lo pone solo el servidor
const TIPOS_FICHAJE = ['entrada', 'salida', 'pausa_inicio', 'pausa_fin', 'fichaje'];
const soloCampos = (cuerpo, permitidos) => Object.fromEntries(Object.entries(cuerpo || {}).filter(([campo]) => permitidos.includes(campo)));
const hayClavesPeligrosas = (cuerpo) => Object.keys(cuerpo || {}).some((k) => k.includes('.') || k.startsWith('$'));
// Borrado libre sin sesión (el trabajador se equivoca al fichar): solo un fichaje RECIÉN hecho,
// o sea que llegó hace menos de 15 min (createdAt) Y su hora es de hace menos de 15 min. Con
// solo la hora, uno puesto 12 h por delante se borraba durante horas; con solo la llegada, se
// borraban los atrasados que apunta el admin y los que llegan tarde de la cola sin conexión.
const VENTANA_BORRADO_MS = 15 * 60 * 1000;
const esRecienFichado = (entry) => {
  const ahora = Date.now();
  const hora = new Date(entry.timestamp).getTime();
  const llegada = new Date(entry.createdAt || entry.timestamp).getTime();
  return ahora - hora <= VENTANA_BORRADO_MS && ahora - llegada <= VENTANA_BORRADO_MS;
};

// Un dato que Mongoose no acepta es un 400 (el móvil no lo reintenta), no un 500.
// Una tarifa en €/h se guarda a céntimos: 12,3456789 pasa a 12,35.
const aCentimos = (euros) => Math.round(euros * 100) / 100;

// Referencia a la tarea del planning: solo vale completa (día + índice). Si llega a medias
// se descarta en vez de rechazar el fichaje: la referencia solo sirve para marcar la tarea
// como hecha al fichar la salida, y perder el fichaje por ella sería peor (cola offline).
const taskRefValido = (ref) => ref && typeof ref === 'object'
  && typeof ref.dayKey === 'string' && ref.dayKey.trim() !== ''
  && Number.isInteger(ref.taskIndex) && ref.taskIndex >= 0;

const esErrorDeDatos = (error) => ['ValidationError', 'CastError'].includes(error?.name);

// ¿Llega con el enlace personal de esa persona? (cabecera X-Enlace: el token del enlace
// ?worker=…&t=…, cuyo `w` es el id de su ficha de Saldos: "Ana Gula" → ana-gula; las
// fichas antiguas van sin el "-gula"). `exigido`: el admin ha activado que sea obligatorio.
const idDe = (nombre) => plano(nombre).replace(/\s+/g, '-');

// El enlace personal que trae la petición: `payload` si es de un trabajador y sigue
// vigente (no anulado), o null; y si el admin exige el enlace (`exigido`).
async function enlaceDe(req) {
  const payload = verifyToken(req.headers['x-enlace'] || null);
  const config = mongoose.connection.readyState === 1 ? await AdminConfig.findOne({ configKey: 'admin' }) : null;
  const vigente = payload?.role === 'trabajador' && (!config || payload.tv === (config.trabajadoresVersion || 1));
  return { payload: vigente ? payload : null, exigido: !!config?.exigirEnlaceAlFichar };
}

// ¿Es de `workerName` ese enlace? Sin tildes en los dos lados: el id de la ficha las
// conserva ("sofía-gula") y aquí se quitaban, así que el enlace de "Sofía" nunca firmaba
// (ni valía si se exige). Cuánto se parece el id del enlace al de una persona: 3 igual,
// 2 igual sin el "-gula" (fichas antiguas), 1 su nombre seguido de más ("marta" →
// "marta-lopez"), 0 nada. Y es suyo solo si a nadie más del equipo se le parece más:
// con "Ana" y "Ana Gula" en el equipo, el enlace de una valía también para la otra, y
// el de "Ana Luisa" (ana-luisa-gula) firmaba los fichajes de "Ana".
const parecido = (w, id) => (w === id ? 3 : w === id.replace(/-gula$/, '') ? 2 : w.startsWith(`${id}-`) ? 1 : 0);
function esSuEnlace(payload, workerName, equipo = []) {
  const id = idDe(workerName);
  const w = plano(payload?.w);
  if (!payload || !id || !w) return false;
  const suyo = parecido(w, id);
  return suyo > 0 && !equipo.map(o => idDe(o.name)).some((otro) => {
    if (otro === id) return false;
    const p = parecido(w, otro);
    return p > suyo || (p === suyo && otro.length > id.length);
  });
}

async function firmaDelFichaje(req, workerName, equipo = []) {
  const { payload, exigido } = await enlaceDe(req);
  return { firmado: esSuEnlace(payload, workerName, equipo), exigido };
}

// El equipo guardado y sus tarifas por defecto ([] y {} sin base o sin equipo: entonces
// no se comprueba nada con él).
async function rosterGuardado() {
  if (mongoose.connection.readyState !== 1) return { workers: [], tarifas: {} };
  const doc = await TeamRoster.findOne({ key: 'roster' });
  return { workers: doc?.workers || [], tarifas: tarifasDelDocumento(doc) };
}
const equipoGuardado = async () => (await rosterGuardado()).workers;

// Por qué no vale un fichaje que llega sin sesión, o null si vale. Sin equipo guardado
// (o sin base) no se comprueba el nombre: mejor guardar que perder un fichaje.
// `admin`: llega con una sesión de admin vigente (esAdminVigente). `persona`: quien ficha,
// de `equipo` (el guardado), si está.
function motivoParaRechazar(datos, admin, equipo, persona) {
  if (typeof datos.workerName !== 'string' || !datos.workerName.trim() || datos.workerName.length > 120) return 'workerName no es un nombre válido';
  if (!TIPOS_FICHAJE.includes(datos.type)) return 'type no es un tipo de fichaje válido';
  if (typeof datos.timestamp !== 'string') return 'timestamp no es una fecha válida';
  const momento = new Date(datos.timestamp).getTime();
  if (!datos.timestamp || Number.isNaN(momento)) return 'timestamp no es una fecha válida';
  if (admin) return null;
  const ahora = Date.now();
  if (momento > ahora + HORAS_FUTURO_MAX * 3600 * 1000) return 'La fecha del fichaje está en el futuro';
  if (momento < ahora - DIAS_ATRAS_MAX * 24 * 3600 * 1000) return 'Fichaje demasiado antiguo: lo tiene que apuntar el administrador';
  if (equipo.length && !persona) return 'Esa persona no está en el equipo';
  return null;
}

// Fallback in-memory storage when Mongo is offline
let memoryClockEntries = [];
// Lo que se guarda en memoria lleva su propia marca de cambio, como Mongo con
// `timestamps`, para que ?desde= también funcione sin base de datos.
const conMarca = (e) => ({ ...e, updatedAt: new Date().toISOString() });

// El nombre llega del navegador: se escapa antes de meterlo en una expresión
// regular (antes iba tal cual: con un patrón malicioso se podía cargar la base).
const escaparRegex = (texto) => String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Qué fichajes puede leer la petición: 'todos' | 'propios' | 'ninguna'. Mientras el
// admin no exija el enlace personal, todos (como siempre: el trabajador no tiene
// sesión). Con él exigido, la dirección del servidor sola ya no enseña quién trabajó ni
// cuánto: la sesión de admin o de socias los ve todos; el enlace de un trabajador, los
// suyos (`nombres`, tal como está en el equipo); sin nada, ninguno.
async function lecturaPermitida(req) {
  const { payload, exigido } = await enlaceDe(req);
  if (!exigido || await rolVigente(req)) return { lectura: 'todos' };
  if (!payload) return { lectura: 'ninguna' };
  const equipo = await equipoGuardado();
  return { lectura: 'propios', nombres: equipo.filter(w => esSuEnlace(payload, w.name, equipo)).map(w => w.name) };
}

// GET /api/clock - Fichajes (opcional ?worker=Nombre). Con ?desde=<fecha ISO>, solo
// los creados o cambiados desde entonces (también los borrados: se marcan, no se
// quitan): la app sondea cada 20 s y así no descarga el histórico entero cada vez.
// La cabecera X-Lectura dice cuáles van (lecturaPermitida): la app la usa para no
// tomar una lista vacía por «aún no hay fichajes».
router.get('/', async (req, res) => {
  try {
    const { worker, desde } = req.query;
    const desdeFecha = desde ? new Date(String(desde)) : null;
    if (desdeFecha && Number.isNaN(desdeFecha.getTime())) {
      return res.status(400).json({ error: 'desde debe ser una fecha ISO' });
    }
    const { lectura, nombres = [] } = await lecturaPermitida(req);
    res.set('X-Lectura', lectura);
    if (lectura === 'ninguna' || (lectura === 'propios' && !nombres.length)) return res.json([]);
    const esPropio = (nombre) => nombres.some(n => plano(n) === plano(nombre));

    if (mongoose.connection.readyState === 1) {
      const query = {};
      if (lectura === 'propios') query.workerName = { $in: nombres.map(n => new RegExp(`^${escaparRegex(n)}$`, 'i')) };
      if (worker) {
        if (lectura === 'propios' && !esPropio(worker)) return res.json([]);
        query.workerName = new RegExp(`^${escaparRegex(worker)}$`, 'i');
      }
      if (desdeFecha) query.updatedAt = { $gte: desdeFecha };
      const entries = await ClockEntry.find(query).sort({ createdAt: -1 });
      return res.json(entries);
    }

    let filtered = memoryClockEntries;
    if (lectura === 'propios') filtered = filtered.filter(e => esPropio(e.workerName));
    if (desdeFecha) filtered = filtered.filter(e => e.updatedAt && new Date(e.updatedAt) >= desdeFecha);
    if (worker) {
      filtered = filtered.filter(e => e.workerName?.toLowerCase() === String(worker).toLowerCase());
    }
    return res.json(filtered);
  } catch (error) {
    console.error('Error al obtener fichajes:', error);
    return res.status(500).json({ error: 'Error al consultar fichajes en el servidor' });
  }
});

// POST /api/clock - Add new clock entry
router.post('/', limiteFichar, async (req, res) => {
  try {
    const newEntryData = soloCampos(req.body, CAMPOS_FICHAJE);
    const sinBase = () => process.env.MONGODB_URI && mongoose.connection.readyState !== 1;
    const reintentar = () => res.status(503).json({ error: 'Base de datos no disponible, inténtalo en unos segundos' });
    const admin = await esAdminVigente(req);
    const { workers: equipo, tarifas } = await rosterGuardado();
    if (sinBase()) return reintentar();
    const persona = equipo.find(w => plano(w.name) === plano(newEntryData.workerName)) || null;
    const motivo = motivoParaRechazar(newEntryData, admin, equipo, persona);
    if (motivo) return res.status(400).json({ error: motivo });
    // Siempre en ISO (UTC): se ordena y se filtra por texto (`hayTurnoAbierto`, ?desde=).
    newEntryData.timestamp = new Date(newEntryData.timestamp).toISOString();
    if (!newEntryData.id) {
      newEntryData.id = crypto.randomUUID();
    }

    // Este endpoint es intencionalmente público (los trabajadores fichan
    // sin login) — sin estas dos comprobaciones, cualquiera con la URL de
    // la API podía mandar un POST directo (sin pasar por la UI) con un
    // coste inventado que pairShiftsFromEntries usaría tal cual.
    // earnings/durationHours son valores CALCULADOS al emparejar turnos
    // (nunca los manda el flujo real de ClockInModal.jsx) — se descartan
    // siempre, vengan o no en la petición.
    delete newEntryData.earnings;
    delete newEntryData.durationHours;
    // Dar por bueno un turno largo es cosa del admin (PUT): fichando no se puede.
    delete newEntryData.revisado;
    // Si va firmado con su enlace lo decide el servidor, no lo que diga la petición.
    const firma = await firmaDelFichaje(req, newEntryData.workerName, equipo);
    if (sinBase()) return reintentar();
    if (firma.exigido && !firma.firmado && !admin) {
      return res.status(401).json({ error: 'Para fichar usa tu enlace personal: pídeselo al administrador.', codigo: 'ENLACE_REQUERIDO' });
    }
    newEntryData.firmado = firma.firmado;
    // La hora real de llegada la pone el servidor; el admin puede apuntar a mano otra.
    if (!admin) {
      const llegada = Date.now();
      newEntryData.recibidoEn = new Date(llegada).toISOString();
      newEntryData.horaAdelantada = new Date(newEntryData.timestamp).getTime() > llegada + MARGEN_ADELANTO_MIN * 60 * 1000;
    }
    // Sin sesión de admin, la tarifa y si es de nómina son las de su ficha del equipo,
    // no las que mande el móvil: con un POST directo cualquiera se ponía hasta 100 €/h.
    // Sin tarifa en la ficha, la por defecto de la base (TeamRoster.tarifas); si tampoco
    // hay, el fichaje se guarda sin tarifa (no se pierde) y se valora al leerlo con la que
    // haya entonces: nunca se inventa una en el código ni vale la que mande el móvil.
    if (!admin && persona) {
      const suya = Number(persona.rate) > 0 ? Number(persona.rate) : tarifaPorDefecto(tarifas, persona.isPayroll);
      if (suya) newEntryData.rate = suya; else delete newEntryData.rate;
      newEntryData.isPayroll = !!persona.isPayroll;
    }

    // rate SÍ es legítimo que lo mande el cliente (algunos fichajes usan
    // una tarifa distinta a la de por defecto, ver AdminClockEditModal),
    // pero acotado a un rango razonable — nunca 0, negativo, ni una
    // fantasía tipo 1000€/h.
    // Solo se valida lo que se va a guardar: sin admin y con ficha, la tarifa del móvil se
    // ignora (arriba), así una tarifa local vieja no hace perder el fichaje de la cola.
    if (newEntryData.rate !== undefined) {
      const rate = Number(newEntryData.rate);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 100) {
        return res.status(400).json({ error: 'rate fuera de un rango razonable (0-100€/h)' });
      }
      newEntryData.rate = aCentimos(rate);
    }
    if (newEntryData.taskRef !== undefined && !taskRefValido(newEntryData.taskRef)) delete newEntryData.taskRef;
    if (mongoose.connection.readyState === 1) {
      const entryDoc = await ClockEntry.create(newEntryData);
      return res.status(201).json(entryDoc);
    }

    const enMemoria = conMarca({ ...newEntryData, createdAt: new Date().toISOString() });
    memoryClockEntries.push(enMemoria);
    return res.status(201).json(enMemoria);
  } catch (error) {
    // id duplicado (índice único) = este fichaje YA se guardó antes — lo
    // más probable es que el móvil no recibiera la respuesta original (sin
    // cobertura) y esté reintentando el mismo POST. Sin este caso, ese
    // reintento (necesario para no perder fichajes offline, ver
    // retryPendingClockEntries en el cliente) se quedaría reintentando para
    // siempre contra un 500 genérico. Se devuelve 200 con el documento que
    // ya existe, en vez de fallar — el fichaje nunca se duplica gracias al
    // índice único de `id`, esto solo evita tratar un guardado que sí
    // funcionó como un fallo.
    if (error.code === 11000) {
      const existing = await ClockEntry.findOne({ id: req.body.id });
      // Solo se devuelve entero si es de la misma persona (el reintento del móvil); si no, solo
      // el id: con un id repetido no se puede leer el fichaje de otro saltándose la lectura.
      if (existing) return res.status(200).json(plano(existing.workerName) === plano(req.body.workerName) ? existing : { id: existing.id });
    }
    if (esErrorDeDatos(error)) return res.status(400).json({ error: 'El fichaje trae datos que no se pueden guardar' });
    console.error('Error al registrar fichaje:', error);
    return res.status(500).json({ error: error.message || 'Error al guardar fichaje en base de datos' });
  }
});

// ¿Puede esta petición mandar a la papelera ese fichaje? null si sí, o el motivo.
// Sin admin: solo en los primeros 15 min desde que LLEGÓ al servidor (createdAt; no
// vale la hora que mande el móvil) y, si el fichaje va firmado con un enlace personal
// (o el admin lo exige), solo con el enlace de esa misma persona.
async function motivoParaNoBorrar(req, entry) {
  if (!esRecienFichado(entry)) return { estado: 401, error: 'No autorizado para borrar fichajes antiguos' };
  const { payload, exigido } = await enlaceDe(req);
  if (entry.firmado || exigido) {
    const equipo = await equipoGuardado();
    if (!esSuEnlace(payload, entry.workerName, equipo)) return { estado: 403, error: 'Solo se puede borrar con el enlace personal de esa persona' };
  }
  return null;
}

// PUT /api/clock/:id - Update existing clock entry (Admin only)
router.put('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (hayClavesPeligrosas(req.body)) return res.status(400).json({ error: 'El cuerpo trae claves no permitidas (con punto o $)' });
    const updateData = soloCampos(req.body, CAMPOS_EDITABLES);
    if (updateData.workerName !== undefined && (typeof updateData.workerName !== 'string' || !updateData.workerName.trim() || updateData.workerName.length > 120)) {
      return res.status(400).json({ error: 'workerName no es un nombre válido' });
    }
    if (updateData.rate !== undefined) {
      const rate = Number(updateData.rate);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 100) return res.status(400).json({ error: 'rate fuera de un rango razonable (0-100€/h)' });
      updateData.rate = aCentimos(rate);
    }
    if (updateData.timestamp !== undefined) {
      const momento = typeof updateData.timestamp === 'string' ? new Date(updateData.timestamp) : null;
      if (!momento || Number.isNaN(momento.getTime())) return res.status(400).json({ error: 'timestamp no es una fecha válida' });
      updateData.timestamp = momento.toISOString();
      updateData.horaAdelantada = false; // corregir la hora quita la marca de «adelantada»
    }
    if (updateData.type !== undefined && !TIPOS_FICHAJE.includes(updateData.type)) return res.status(400).json({ error: 'type no es un tipo de fichaje válido' });

    if (mongoose.connection.readyState === 1) {
      const updated = await ClockEntry.findOneAndUpdate({ id }, updateData, { new: true, runValidators: true });
      if (!updated) return res.status(404).json({ error: 'Fichaje no encontrado' });
      return res.json(updated);
    }

    const idx = memoryClockEntries.findIndex(e => e.id === id);
    if (idx !== -1) {
      memoryClockEntries[idx] = conMarca({ ...memoryClockEntries[idx], ...updateData });
      return res.json(memoryClockEntries[idx]);
    }
    return res.status(404).json({ error: 'Fichaje no encontrado en memoria' });
  } catch (error) {
    if (esErrorDeDatos(error)) return res.status(400).json({ error: 'El fichaje trae datos que no se pueden guardar' });
    console.error('Error al actualizar fichaje:', error);
    return res.status(500).json({ error: error.message });
  }
});

// DELETE /api/clock/:id - Soft Delete (Admin OR Worker if < 15 mins)
router.delete('/:id', limiteBorrar, async (req, res) => {
  try {
    const { id } = req.params;
    // Una sesión de admin anulada (o un enlace viejo de socias con ella dentro) ya no
    // borra fichajes antiguos: antes bastaba con que la firma fuera buena.
    const isAdmin = await esAdminVigente(req);

    if (mongoose.connection.readyState === 1) {
      const entry = await ClockEntry.findOne({ id });
      if (!entry) return res.status(404).json({ error: 'Fichaje no encontrado' });

      const rechazo = isAdmin ? null : await motivoParaNoBorrar(req, entry);
      if (rechazo) return res.status(rechazo.estado).json({ error: rechazo.error });

      await ClockEntry.findOneAndUpdate({ id }, { deleted: true });
      return res.json({ success: true, message: 'Fichaje movido a papelera en Mongo' });
    }

    const idx = memoryClockEntries.findIndex(e => e.id === id);
    if (idx !== -1) {
      const entry = memoryClockEntries[idx];
      const rechazo = isAdmin ? null : await motivoParaNoBorrar(req, entry);
      if (rechazo) return res.status(rechazo.estado).json({ error: rechazo.error });
      memoryClockEntries[idx] = conMarca({ ...entry, deleted: true });
      return res.json({ success: true, message: 'Fichaje movido a papelera en local' });
    }
    
    return res.status(404).json({ error: 'Fichaje no encontrado' });
  } catch (error) {
    console.error('Error al borrar fichaje:', error);
    return res.status(500).json({ error: error.message });
  }
});

// PUT /api/clock/:id/restore - Restore soft deleted entry (Admin only)
router.put('/:id/restore', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    if (mongoose.connection.readyState === 1) {
      const updated = await ClockEntry.findOneAndUpdate({ id }, { deleted: false }, { new: true });
      if (!updated) return res.status(404).json({ error: 'Fichaje no encontrado' });
      return res.json(updated);
    }

    const idx = memoryClockEntries.findIndex(e => e.id === id);
    if (idx !== -1) {
      memoryClockEntries[idx] = conMarca({ ...memoryClockEntries[idx], deleted: false });
      return res.json(memoryClockEntries[idx]);
    }
    return res.status(404).json({ error: 'Fichaje no encontrado en memoria' });
  } catch (error) {
    console.error('Error al restaurar fichaje:', error);
    return res.status(500).json({ error: error.message });
  }
});

// (Ya no existe DELETE /api/clock sin id: vaciaba TODOS los fichajes de golpe
// desde un botón sin confirmación. Borrar es siempre uno a uno, a la papelera.)

export default router;
