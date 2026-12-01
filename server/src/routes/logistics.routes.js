import express from 'express';
import { limitePorIp } from '../middleware/limitePorIp.js';
import { logisticsData } from '../data/logisticsData.js';
import { LogisticsWeek } from '../models/LogisticsWeek.model.js';
import mongoose from 'mongoose';
import { requireAdmin, requireLectura } from '../middleware/requireAdmin.js';
import { Documento } from '../models/Documento.model.js';
import multer from 'multer';
import crypto from 'crypto';
import { crearSemanaManual, crearBorrador, gestionarSemana, idValido, nombreValido, semanasVisibles } from '../services/gestionarSemanas.js';

// El PDF del alquiler de un camión: en memoria hasta guardarlo en la base (antes iba
// al disco de Render, que se borra al desplegar y al dormirse: los PDF desaparecían).
// Solo PDFs (es un contrato/factura de alquiler) y máximo 10 MB.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype !== 'application/pdf') {
      return cb(new Error('Solo se permiten archivos PDF'));
    }
    cb(null, true);
  }
});
// Sin base (en local), los documentos viven en memoria como el resto de datos.
const documentosEnMemoria = new Map();

const router = express.Router();

let currentMemoryWeeks = {
  week_3: {
    weekId: "week_3",
    id: "week_3",
    name: "Semana 3",
    ...logisticsData
  }
};

// GET /api/logistics/weeks - Get all saved weekly schedules
router.get('/weeks', async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      let weeksDocs = await LogisticsWeek.find(semanasVisibles);

      // First-ever read: bootstrap Mongo from the seed so every device
      // starts from the same shared week instead of each browser's own copy.
      if (!weeksDocs || weeksDocs.length === 0) {
        const seeded = await LogisticsWeek.create({
          weekId: 'week_3',
          name: 'Semana 3',
          ...logisticsData
        });
        weeksDocs = [seeded];
      }

      const weeksMap = {};
      weeksDocs.forEach(w => {
        weeksMap[w.weekId] = w;
      });
      return res.json(weeksMap);
    }
    if (process.env.MONGODB_URI) return res.status(503).json({ error: 'No se pudieron leer las semanas' });
    return res.json(currentMemoryWeeks);
  } catch (error) {
    console.error('Error al obtener semanas:', error);
    // Con base de verdad, un fallo no puede contestar la semana de ejemplo: la app la
    // tomaría por todas las semanas y se podría editar encima.
    if (process.env.MONGODB_URI) return res.status(503).json({ error: 'No se pudieron leer las semanas' });
    return res.json(currentMemoryWeeks);
  }
});

// POST /api/logistics/weeks - Save or update entire weeks map (reemplaza el
// documento completo de cada semana). Solo Admin: esto puede tocar
// camiones, horarios y asignaciones de cualquier semana, así que no puede
// quedar abierto a cualquiera con la URL del servidor. El auto-completado
// de tareas al fichar (que sí necesitan hacer trabajadores sin sesión) usa
// en su lugar el endpoint estrecho PATCH /weeks/:weekId/tasks de abajo.
router.post('/weeks', requireAdmin, async (req, res) => {
  try {
    const weeksPayload = req.body; // { week_3: {...}, week_4: {...} }
    // Semanas ya guardadas en esta petición: si una posterior choca (11000), el cliente
    // recibe igualmente su `updatedAt` nuevo y no cree que su propio cambio es ajeno.
    var freshDocs = {};
    // Se comprueba la forma ANTES de guardar nada: un valor nulo a mitad del bucle daba un
    // 500 con parte de las semanas ya guardadas.
    // Solo se descartan claves que contaminan objetos; los ids antiguos con otro formato se aceptan.
    const claveSegura = (id) => id.length > 0 && id.length <= 80 && !['__proto__', 'constructor', 'prototype'].includes(id);
    const esObjeto = (v) => v && typeof v === 'object' && !Array.isArray(v);
    if (!esObjeto(weeksPayload) || Object.entries(weeksPayload).some(([id, semana]) => !claveSegura(id) || !esObjeto(semana))) {
      return res.status(400).json({ success: false, message: 'Se esperaba un objeto { week_N: semana } con identificadores válidos' });
    }

    if (mongoose.connection.readyState === 1) {
      // Control de concurrencia: cada semana del payload puede traer el
      // `updatedAt` que el cliente tenía cuando la abrió para editar (ya
      // viene solo, es el mismo campo que devuelve GET /weeks sin que el
      // cliente lo toque). Si ya no coincide con el actual en Mongo,
      // alguien más la guardó por medio — antes este POST reemplazaba el
      // documento entero a ciegas sin comprobarlo (demostrado en vivo con
      // una reasignación perdida). No se aborta todo el payload por un
      // conflicto en una semana: las demás se guardan igual.
      const conflicts = [];
      // Se devuelve SOLO la versión fresca de Mongo de cada semana tocada (recién
      // guardada, o la que ya había si hubo conflicto). Antes iba `currentMemoryWeeks`,
      // una caché que nadie mantiene al día: el cliente la mezcla sobre su estado
      // ({...semanas, ...data}) y otras semanas volvían a versiones viejas.
      for (const [weekId, weekData] of Object.entries(weeksPayload)) {
        const existing = await LogisticsWeek.findOne({ weekId });
        // Una semana que ya existe se guarda solo si el cliente dice con qué versión
        // la abrió: sin `updatedAt` no hay forma de saber si pisa lo de otro (antes
        // se guardaba a ciegas).
        const versionDistinta = existing && (!weekData.updatedAt ||
          new Date(existing.updatedAt).getTime() !== new Date(weekData.updatedAt).getTime());
        const { archivada, archivadaEn, updatedAt, ...contenido } = weekData;
        const saved = existing?.archivada || versionDistinta ? null : await LogisticsWeek.findOneAndUpdate(
          { weekId, ...(existing ? { ...semanasVisibles, updatedAt: existing.updatedAt } : {}) },
          { ...contenido, weekId },
          { upsert: !existing, new: true }
        );
        if (saved) freshDocs[weekId] = saved;
        else {
          conflicts.push(weekId);
          const fresca = await LogisticsWeek.findOne({ weekId, ...semanasVisibles });
          if (fresca && !fresca.archivada) freshDocs[weekId] = fresca;
        }
      }

      if (conflicts.length > 0) {
        return res.status(409).json({
          success: false,
          conflict: true,
          conflicts,
          message: 'Alguien más ha guardado cambios en esta semana mientras la editabas. Recarga la página para ver la versión más reciente antes de repetir tu cambio, para no perder el otro.',
          data: freshDocs
        });
      }
      return res.json({ success: true, data: freshDocs });
    }
    if (process.env.MONGODB_URI) return res.status(503).json({ success: false, message: 'El planning no se ha guardado porque la base de datos no está disponible.' });
    currentMemoryWeeks = { ...currentMemoryWeeks, ...weeksPayload };

    return res.json({ success: true, data: currentMemoryWeeks });
  } catch (error) {
    // Dos guardados a la vez de una semana nueva: el segundo choca con el índice único.
    if (error.code === 11000) {
      return res.status(409).json({ success: false, conflict: true, message: 'Esa semana se acaba de crear en otro sitio: recarga y repite el cambio.', data: freshDocs });
    }
    console.error('Error al actualizar semanas:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Los informes pueden consultar el planning original sin volver a publicarlo.
router.get('/weeks/archivadas', requireLectura, async (_req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'No se pudo leer el histórico de semanas.' });
    const semanas = await LogisticsWeek.find({ archivada: true, 'meta.status': { $ne: 'Borrador' } });
    return res.json(Object.fromEntries(semanas.map(semana => [semana.weekId, semana])));
  } catch (error) {
    console.error('Error al leer semanas archivadas:', error);
    return res.status(500).json({ error: 'No se pudo leer el histórico de semanas.' });
  }
});

const gestionar = (operacion) => async (req, res) => {
  try {
    const { status, ...resultado } = await operacion(req);
    return res.status(status).json(resultado);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, existe: true, message: 'Esa semana ya existe.' });
    console.error('Error al gestionar semana:', error);
    return res.status(500).json({ success: false, message: 'No se pudo guardar el cambio de semana.' });
  }
};

router.post('/weeks/manual', requireAdmin, gestionar(req => crearSemanaManual(req.body?.weekId, req.body?.week)));

router.post('/weeks/draft', requireAdmin, gestionar(req => {
  const { weekId, week, reemplazar } = req.body || {};
  if (!idValido(weekId) || !nombreValido(week?.name) || week.meta?.status !== 'Borrador') {
    return { status: 400, error: 'Se requiere un weekId válido y una semana con nombre y estado Borrador.' };
  }
  return crearBorrador(weekId, week, reemplazar === true);
}));

router.patch('/weeks/:weekId', requireAdmin, gestionar(req =>
  gestionarSemana(req.params.weekId, req.body?.updatedAt, 'renombrar', req.body?.name)));

router.delete('/weeks/:weekId', requireAdmin, gestionar(req =>
  gestionarSemana(req.params.weekId, req.body?.updatedAt, 'archivar')));

// PATCH /api/logistics/weeks/:weekId/tasks - Marca/desmarca UNA tarea como
// completada. Sin requireAdmin a propósito: es lo único que necesita el
// flujo de un trabajador (autocompletar su tarea al fichar salida, o
// tocar su propia tarea en su cuadrante) sin tener sesión de admin — a
// cambio, este endpoint SOLO puede escribir el campo `completed` de una
// tarea concreta de un día concreto (vía $set con ruta acotada), nunca
// camiones, horarios, asignaciones, ni ningún otro dato de la semana.
// Posición ACTUAL de la tarea en su día, o null si ya no se puede asegurar cuál es
// (como indiceDeTareaFichada en el cliente). La marca puede llegar tarde —se quedó en
// la cola del móvil sin cobertura— y el admin haber reordenado el día entretanto: por
// la posición sola se marcaba otra tarea. `taskId`/`taskText` son opcionales (las
// versiones anteriores de la app no los mandan). Una boda del sábado no lleva texto
// propio: sigue yendo por su posición.
const textoDe = (t) => (typeof t === 'string' ? t : (t && typeof t.text === 'string' ? t.text : null));
function posicionDeTarea(lista, { taskIndex, taskId, taskText }) {
  if (taskId) {
    const i = lista.findIndex(t => t && typeof t === 'object' && t.id === taskId);
    return i !== -1 ? i : null;
  }
  const enSuSitio = lista[taskIndex];
  if (taskText) {
    const texto = textoDe(enSuSitio);
    if (texto === taskText || (enSuSitio !== undefined && texto === null)) return taskIndex;
    const i = lista.findIndex(t => textoDe(t) === taskText);
    return i !== -1 ? i : null;
  }
  return enSuSitio !== undefined ? taskIndex : null;
}

// Endpoint público (lo usa el trabajador al fichar): con tope de peticiones por IP y de
// tamaño de cuerpo, y solo con días que existen.
const limiteMarcarTarea = limitePorIp({ max: 1200, ventanaMs: 10 * 60 * 1000 });
const DIAS_VALIDOS = new Set(['martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo', 'lunes']);
const CUERPO_MAXIMO_TAREA = 16 * 1024;
const rechazarCuerpoGrande = (req, res, next) => (
  Number(req.headers['content-length']) > CUERPO_MAXIMO_TAREA
    ? res.status(413).json({ error: 'Los datos enviados son demasiado grandes' })
    : next()
);

router.patch('/weeks/:weekId/tasks', limiteMarcarTarea, rechazarCuerpoGrande, (req, res) => marcarTarea(req, res));

async function marcarTarea(req, res, reintento = false) {
  try {
    const { weekId } = req.params;
    const { dayKey, completed, reopened, completedAt, taskId, taskText, respetarReapertura } = req.body;
    let { taskIndex } = req.body;

    if (typeof dayKey !== 'string' || !DIAS_VALIDOS.has(dayKey) || !Number.isInteger(taskIndex) || taskIndex < 0 || typeof completed !== 'boolean') {
      return res.status(400).json({ error: 'dayKey (string), taskIndex (entero >= 0) y completed (booleano) son obligatorios' });
    }
    if (reopened !== undefined && typeof reopened !== 'boolean') {
      return res.status(400).json({ error: 'reopened, si se envía, debe ser un booleano' });
    }
    const textoCorto = (v, max) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
    if (!textoCorto(taskId, 60) || !textoCorto(taskText, 500)) {
      return res.status(400).json({ error: 'taskId y taskText, si se envían, deben ser textos cortos' });
    }
    // Endpoint público: `completedAt` solo puede ser una fecha (o null al
    // desmarcar). Antes se guardaba tal cual — cualquiera podía meter objetos o
    // textos enormes dentro de una tarea.
    if (completedAt !== undefined && completedAt !== null
      && !(typeof completedAt === 'string' && completedAt.length <= 40 && !Number.isNaN(Date.parse(completedAt)))) {
      return res.status(400).json({ error: 'completedAt, si se envía, debe ser una fecha ISO o null' });
    }

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ error: 'Se requiere conexión activa a MongoDB Atlas para guardar el estado de la tarea' });
    }

    const week = await LogisticsWeek.findOne({ weekId });
    if (!week || week.archivada) return res.status(404).json({ error: 'Semana no encontrada' });

    // Mismo caso especial que taskPlanning.js en el cliente: domingo y
    // lunes comparten sundayMonday.tasks (no schedule.domingo, que ni
    // existe), y sábado vive en saturdaySpecial.weddings, no en
    // schedule.sabado. Sin este tercer caso, marcar una boda de sábado como
    // completada devolvía 404 (list quedaba vacío) aunque el cliente ya la
    // mostrara marcada en local — se revertía sola en el siguiente refresco.
    const isDomingoOLunes = dayKey === 'domingo' || dayKey === 'lunes';
    const isSabado = dayKey === 'sabado';
    const list = (isSabado ? week.saturdaySpecial?.weddings : isDomingoOLunes ? week.sundayMonday?.tasks : week.schedule?.[dayKey]?.tasks) || [];
    taskIndex = posicionDeTarea(list, { taskIndex, taskId, taskText });
    const current = taskIndex === null ? undefined : list[taskIndex];
    if (current === undefined) return res.status(404).json({ error: 'Tarea no encontrada en ese día' });

    // Sin cambio real -> no se escribe. Cada escritura sube `updatedAt`, y
    // el POST /weeks de un admin compara contra ese valor: una sesión con el
    // estado desactualizado que repite el mismo PATCH cada 20s (el sondeo de
    // autoCompletePastTasks) hacía que TODOS los guardados de admin
    // chocaran con "Alguien más ha guardado cambios" sin que nadie hubiera
    // cambiado nada. PATCH es idempotente: repetirlo no debe tocar el doc.
    // `reopened` (opcional) = alguien DESMARCÓ la tarea a propósito, y
    // `completedAt` (opcional) la hora real en que se marcó. Solo se tocan junto
    // a `completed`; el endpoint sigue sin poder escribir nada más. Marcar una
    // tarea que ya estaba hecha no cambia nada: conserva la hora de la primera vez.
    const currentCompleted = !!(current && typeof current === 'object' && current.completed);
    const currentReopened = !!(current && typeof current === 'object' && current.reopened);
    if ((respetarReapertura === true && completed && currentReopened)
      || (currentCompleted === completed && (reopened === undefined || currentReopened === reopened))) {
      return res.json({ success: true, unchanged: true, data: week });
    }

    const changes = { completed };
    if (reopened !== undefined) changes.reopened = reopened;
    if (completedAt !== undefined) changes.completedAt = completedAt;

    const updatedTask = (current && typeof current === 'object') ? { ...current, ...changes } : { text: current, ...changes };
    const fieldPath = isSabado
      ? `saturdaySpecial.weddings.${taskIndex}`
      : isDomingoOLunes ? `sundayMonday.tasks.${taskIndex}` : `schedule.${dayKey}.tasks.${taskIndex}`;

    // Solo se escribe si la semana sigue en la versión que se leyó: si el admin guardó
    // entre medias, este `$set` (la tarea ENTERA) le pisaría su cambio (otro `assigned`,
    // otro orden). Sin coincidencia se relee y se repite una vez; si aun así cambia, 409.
    const updated = await LogisticsWeek.findOneAndUpdate(
      { weekId, ...semanasVisibles, ...(week.updatedAt ? { updatedAt: week.updatedAt } : {}) },
      { $set: { [fieldPath]: updatedTask } },
      { new: true }
    );
    if (!updated) {
      if (!reintento) return marcarTarea(req, res, true);
      return res.status(409).json({ success: false, conflict: true, error: 'La semana ha cambiado mientras se marcaba la tarea. Vuelve a intentarlo.' });
    }
    return res.json({ success: true, data: updated });
  } catch (error) {
    console.error('Error al actualizar tarea de la semana:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
}

// POST /api/logistics/upload-rental — guarda el PDF en la base y devuelve su dirección
// (`/api/logistics/documentos/<clave>`), que es lo que se apunta en el camión.
router.post('/upload-rental', requireAdmin, (req, res, next) => {
  // No hay un error-handler global en server.js, así que si fileFilter o
  // el límite de tamaño rechazan el archivo, multer llama a next(err) y sin
  // esto Express devolvería su página HTML de error 500 en vez de JSON.
  upload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    next();
  });
}, async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No file uploaded' });
  }
  // El tipo lo declara el navegador: se mira que el contenido empiece como un PDF.
  if (req.file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    return res.status(400).json({ success: false, message: 'El archivo no es un PDF' });
  }
  try {
    const documento = {
      clave: crypto.randomBytes(16).toString('hex'),
      nombre: String(req.file.originalname || '').slice(0, 120),
      tipo: 'application/pdf',
      tamano: req.file.size,
      datos: req.file.buffer
    };
    if (mongoose.connection.readyState === 1) await Documento.create(documento);
    else documentosEnMemoria.set(documento.clave, documento);
    res.json({ success: true, url: `/api/logistics/documentos/${documento.clave}` });
  } catch (error) {
    console.error('Error al guardar el PDF:', error);
    res.status(500).json({ success: false, message: 'No se pudo guardar el PDF' });
  }
});

// GET /api/logistics/documentos/:clave — el PDF, solo con sesión de admin (la semana
// es pública y lleva la dirección: con ella sola no basta).
router.get('/documentos/:clave', requireAdmin, async (req, res) => {
  try {
    const { clave } = req.params;
    const documento = !/^[a-f0-9]{32}$/.test(clave) ? null
      : mongoose.connection.readyState === 1 ? await Documento.findOne({ clave }) : documentosEnMemoria.get(clave);
    if (!documento) return res.status(404).json({ error: 'Documento no encontrado' });
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="documento.pdf"',
      'Cache-Control': 'private, no-store'
    });
    return res.send(Buffer.from(documento.datos));
  } catch (error) {
    console.error('Error al leer el PDF:', error);
    return res.status(500).json({ error: 'No se pudo leer el documento' });
  }
});

// POST /api/logistics/optimize — vacía la papelera de fichajes: borra PARA SIEMPRE los
// marcados como borrados (no cuentan en horas ni saldos). En la app es «Vaciar papelera»
// (antes «Optimizar y Limpiar Base de Datos», que no decía qué borraba). La ruta guarda
// su nombre para no romper clientes que aún no se hayan actualizado.
router.post('/optimize', requireAdmin, async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: 'Sin conexión con la base: no se ha borrado nada.' });
  }
  try {
    const { ClockEntry } = await import('../models/ClockEntry.model.js');
    const { deletedCount: borrados = 0 } = await ClockEntry.deleteMany({ deleted: true });
    res.json({ success: true, borrados, message: `Papelera vaciada: ${borrados} ${borrados === 1 ? 'fichaje borrado' : 'fichajes borrados'} para siempre.` });
  } catch (error) {
    console.error('Error vaciando la papelera de fichajes:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
