import express from 'express';
import mongoose from 'mongoose';
import { ChecklistRecogidas } from '../models/ChecklistRecogidas.model.js';
import { TeamRoster } from '../models/TeamRoster.model.js';
import { ClockEntry } from '../models/ClockEntry.model.js';
import { AdminConfig } from '../models/AdminConfig.model.js';
import { esAdminVigente } from '../middleware/requireAdmin.js';
import { limitePorIp } from '../middleware/limitePorIp.js';
import { verifyToken } from '../utils/authToken.js';
import { plano } from '../utils/texto.js';

const router = express.Router();
const estados = new Set(['pendiente', 'recogido', 'problema']);
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const texto = (valor, max = 180) => typeof valor === 'string' && valor.trim().length > 0 && valor.trim().length <= max;
const opcional = (valor, max = 180) => valor === undefined || (typeof valor === 'string' && valor.length <= max);
const conflicto = res => res.status(409).json({ error: 'La lista ha cambiado. Actualízala y revisa el cambio antes de repetirlo.' });
const limpia = valor => typeof valor === 'string' ? valor.trim() : '';

// El enlace usa el id de Saldos. La elección exige una coincidencia única con el
// equipo vigente y respeta los enlaces antiguos cuyo id incluye el apellido.
function personaDelEnlace(payload, equipo) {
  const w = plano(payload?.w);
  const candidatas = equipo.map(({ name }) => {
    const id = plano(name).replace(/\s+/g, '-');
    const puntos = w === id ? 3 : w === id.replace(/-gula$/, '') ? 2 : w.startsWith(`${id}-`) ? 1 : 0;
    return { name, puntos, longitud: id.length };
  }).filter(c => c.puntos > 0).sort((a, b) => b.puntos - a.puntos || b.longitud - a.longitud);
  const [primera, segunda] = candidatas;
  if (!primera || (segunda && primera.puntos === segunda.puntos && primera.longitud === segunda.longitud)) return null;
  return primera.name;
}

router.use(limitePorIp({ max: 180, ventanaMs: 60000 }));
router.use(async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'Base de datos no disponible' });
    const admin = await esAdminVigente(req);
    const equipo = (await TeamRoster.findOne({ key: 'roster' }).lean())?.workers || [];
    const token = verifyToken(req.headers['x-enlace'] || null);
    let persona = null;
    if (token?.role === 'trabajador') {
      const config = await AdminConfig.findOne({ configKey: 'admin' });
      if (token.tv === (config?.trabajadoresVersion || 1)) persona = personaDelEnlace(token, equipo);
    }
    if (!admin && !persona) return res.status(401).json({ error: 'Abre tu enlace personal vigente o inicia sesión de administrador.' });
    const ultimo = persona ? await ClockEntry.findOne({ workerName: persona, type: { $in: ['entrada', 'salida'] }, deleted: { $ne: true } }).sort({ timestamp: -1, createdAt: -1 }).lean() : null;
    req.recogidas = { admin, persona, equipo, enTurno: ultimo?.type === 'entrada' };
    next();
  } catch {
    return res.status(503).json({ error: 'No se pudo verificar el acceso a las recogidas. Inténtalo de nuevo.' });
  }
});

const revisa = (lista, persona) => !!persona && (lista.titular === persona || lista.suplente === persona);
const puedeAprobar = (lista, persona) => !!persona && (lista.suplencia ? lista.suplente === persona : lista.titular === persona);
function presentar(lista, acceso) {
  const completa = acceso.admin || revisa(lista, acceso.persona);
  const items = completa ? lista.items : lista.items.filter(i => i.responsable === acceso.persona);
  const marcar = items.filter(i => acceso.admin || (acceso.enTurno && lista.fecha === hoy() && i.responsable === acceso.persona)).map(i => i.id);
  return {
    id: lista.id, weekId: lista.weekId, evento: lista.evento, fecha: lista.fecha,
    titular: lista.titular, suplente: lista.suplente, suplencia: lista.suplencia,
    revision: lista.revision, items, aprobacion: lista.aprobacion,
    resumen: { total: lista.items.length, recogidas: lista.items.filter(i => i.estado === 'recogido').length, pendientesImprescindibles: lista.items.filter(i => i.imprescindible && i.estado !== 'recogido').length },
    permisos: { gestionar: acceso.admin, aprobar: puedeAprobar(lista, acceso.persona), marcar },
  };
}

router.get('/', async (req, res) => {
  try {
    if (req.query.weekId !== undefined && !texto(req.query.weekId, 120)) return res.status(400).json({ error: 'Semana no válida' });
    const acceso = req.recogidas;
    const filtro = req.query.weekId ? { weekId: req.query.weekId } : {};
    if (!acceso.admin) filtro.$or = [{ titular: acceso.persona }, { suplente: acceso.persona }, { 'items.responsable': acceso.persona }];
    const listas = await ChecklistRecogidas.find(filtro).lean();
    return res.json({ listas: listas.map(lista => presentar(lista, acceso)) });
  } catch {
    return res.status(503).json({ error: 'No se pudieron leer las recogidas' });
  }
});

async function crear(req, res) {
  const { weekId, evento, fecha, titular, suplente, suplencia = false } = req.body;
  const { equipo } = req.recogidas;
  const existe = nombre => equipo.some(p => p.name === nombre);
  const fechaValida = typeof fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha)
    && Number.isFinite(Date.parse(fecha)) && new Date(fecha).toISOString().slice(0, 10) === fecha;
  if (!texto(weekId, 120) || !texto(evento) || !fechaValida || !existe(titular) || !existe(suplente) || titular === suplente || typeof suplencia !== 'boolean') {
    return res.status(400).json({ error: 'Indica evento, fecha, semana y dos responsables distintos del equipo.' });
  }
  const id = [weekId, fecha, plano(evento)].join('|');
  if (req.params.id !== id) return res.status(400).json({ error: 'El identificador debe corresponder al evento y su fecha.' });
  const datos = { id, weekId, evento: evento.trim(), fecha, titular, suplente, suplencia, revision: 0, items: [], aprobacion: null };
  const lista = await ChecklistRecogidas.findOneAndUpdate({ id }, { $setOnInsert: datos }, { upsert: true, new: true, runValidators: true });
  return res.json({ lista: presentar(lista, req.recogidas) });
}

router.patch('/:id', async (req, res) => {
  try {
    const acceso = req.recogidas;
    const { accion, revision, itemId } = req.body;
    if (!texto(req.params.id, 400)) return res.status(400).json({ error: 'Identificador de lista no válido' });
    if (!['crear', 'agregar', 'marcar', 'aprobar', 'suplir', 'reasignar'].includes(accion)) return res.status(400).json({ error: 'Acción de recogidas no válida' });
    if (['crear', 'agregar', 'suplir', 'reasignar'].includes(accion) && !acceso.admin) return res.status(403).json({ error: 'Esta acción requiere administración.' });
    if (accion === 'crear') return await crear(req, res);
    const lista = await ChecklistRecogidas.findOne({ id: req.params.id }).lean();
    const visible = lista && (acceso.admin || revisa(lista, acceso.persona) || lista.items.some(i => i.responsable === acceso.persona));
    if (!visible) return res.status(404).json({ error: 'Lista de recogidas no encontrada' });
    if (!Number.isSafeInteger(revision) || revision < 0) return res.status(400).json({ error: 'Revisión de lista no válida' });
    if (revision !== lista.revision) return conflicto(res);
    const cambios = { aprobacion: null };
    const personaExiste = nombre => acceso.equipo.some(p => p.name === nombre);

    if (accion === 'agregar') {
      const i = req.body.item;
      if (!i || !texto(i.id, 80) || !/^[\w-]+$/.test(i.id) || !texto(i.texto) || !opcional(i.cantidad, 80) || !opcional(i.lugar) || !personaExiste(i.responsable) || typeof i.imprescindible !== 'boolean') {
        return res.status(400).json({ error: 'Indica qué recoger, su responsable y si es imprescindible.' });
      }
      if (lista.items.some(t => t.id === i.id)) return conflicto(res);
      if (lista.items.length >= 100) return res.status(400).json({ error: 'La lista admite hasta 100 recogidas.' });
      cambios.items = [...lista.items, { id: i.id, texto: i.texto.trim(), cantidad: limpia(i.cantidad), lugar: limpia(i.lugar), responsable: i.responsable, imprescindible: i.imprescindible, estado: 'pendiente', nota: '', confirmadoPor: '', confirmadoEn: '' }];
    }
    if (accion === 'marcar' || accion === 'reasignar') {
      const item = lista.items.find(i => i.id === itemId);
      if (!item) return res.status(404).json({ error: 'Recogida no encontrada' });
      let actualizada;
      if (accion === 'marcar') {
        if (!presentar(lista, acceso).permisos.marcar.includes(item.id)) return res.status(403).json({ error: 'Solo puedes confirmar tus recogidas durante tu turno y el día del evento.' });
        const { estado, nota = '' } = req.body;
        if (!estados.has(estado) || !opcional(nota, 500) || (estado === 'problema' && !nota.trim())) return res.status(400).json({ error: 'Indica un estado válido y explica el problema si lo hay.' });
        actualizada = { ...item, estado, nota: nota.trim(), confirmadoPor: acceso.persona || 'Administración', confirmadoEn: new Date().toISOString() };
      } else {
        if (!personaExiste(req.body.responsable)) return res.status(400).json({ error: 'El responsable debe estar en el equipo.' });
        actualizada = { ...item, responsable: req.body.responsable, estado: 'pendiente', nota: '', confirmadoPor: '', confirmadoEn: '' };
      }
      cambios.items = lista.items.map(i => i.id === itemId ? actualizada : i);
    }
    if (accion === 'suplir') {
      if (typeof req.body.suplencia !== 'boolean') return res.status(400).json({ error: 'Indica si se activa la suplencia.' });
      cambios.suplencia = req.body.suplencia;
    }
    if (accion === 'aprobar') {
      if (!puedeAprobar(lista, acceso.persona)) return res.status(403).json({ error: 'El visto bueno requiere el enlace personal del responsable de revisión.' });
      if (!lista.items.length || lista.items.some(i => i.imprescindible && i.estado !== 'recogido')) return res.status(409).json({ error: 'Quedan recogidas imprescindibles pendientes o la lista está vacía.' });
      cambios.aprobacion = { por: acceso.persona, en: new Date().toISOString() };
    }
    const guardada = await ChecklistRecogidas.findOneAndUpdate({ id: lista.id, revision }, { $set: cambios, $inc: { revision: 1 } }, { new: true, runValidators: true });
    if (!guardada) return conflicto(res);
    return res.json({ lista: presentar(guardada, acceso) });
  } catch (error) {
    if (error.code === 11000) return conflicto(res);
    return res.status(503).json({ error: 'No se pudo guardar la recogida. Revisa la conexión y vuelve a intentarlo.' });
  }
});

export default router;
