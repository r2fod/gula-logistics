import express from 'express';
import mongoose from 'mongoose';
import { WorkerBalance } from '../models/WorkerBalance.model.js';
import { initialBalancesData } from '../data/balancesData.js';
import { requireAdmin, requireLectura, requireTrabajador } from '../middleware/requireAdmin.js';
import { validarApuntes, saldoDeApuntes, apuntesQuitados, hayClavesPeligrosas, soloCamposDeFicha } from '../services/apuntesSaldos.js';

const router = express.Router();

let memoryBalancesData = { ...initialBalancesData };
const conflictoDeSaldo = res => res.status(409).json({ error: 'Esta ficha de Saldos ha cambiado. Recarga y repite el cambio.' });

// GET /api/balances - Saldos y acuerdos de cada persona (dinero): solo admin o
// enlace de socias. Antes era público: cualquiera con la URL de la API los leía.
router.get('/', requireLectura, async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const dbWorkers = await WorkerBalance.find({}, '-apuntesBorrados').sort({ createdAt: 1 });
      return res.json({
        lastUpdated: new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }),
        workers: dbWorkers
      });
    }
    if (process.env.MONGODB_URI) return res.status(503).json({ error: 'Base de datos no disponible' });
    return res.json(memoryBalancesData);
  } catch (error) {
    console.error('Error al obtener saldos:', error);
    return res.status(503).json({ error: 'No se pudieron leer los saldos' });
  }
});

// GET /api/balances/mio — la ficha de Saldos del trabajador del enlace firmado
// (y SOLO la suya: el id va dentro del token, no se puede pedir otra). Lo justo
// para calcular su saldo en su vista; sin teléfono ni notas internas.
const CAMPOS_PROPIOS = 'id name currentBalance breakdown hourlyRate statusType isSpecialPurse purseInfo hasTransportBonus updatedAt';
router.get('/mio', requireTrabajador, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ error: 'Base de datos no disponible' });
    const ficha = await WorkerBalance.findOne({ id: req.admin.w }).select(CAMPOS_PROPIOS).lean();
    if (!ficha) return res.status(404).json({ error: 'No hay ficha de saldo para este enlace' });
    return res.json(ficha);
  } catch (error) {
    console.error('Error al leer el saldo propio:', error);
    return res.status(500).json({ error: 'No se pudo leer el saldo' });
  }
});

// PUT /api/balances/:id - Update specific worker balance or add breakdown item (Admin only)
router.put('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    // El cliente siempre manda un payload PARCIAL (ej. solo {breakdown,
    // currentBalance} al añadir un turno) — nunca el documento completo.
    // Un objeto sin operadores ($set, etc.) que se pasa tal cual a
    // findOneAndUpdate lo trata MongoDB como documento de REEMPLAZO
    // completo, no como una actualización parcial: cualquier campo no
    // incluido en el payload (name, avatar, hasTransportBonus, purseInfo,
    // agreements...) se borraría del documento entero. `id` fuera del
    // propio payload para que $set/$setOnInsert nunca compitan por el
    // mismo campo.
    if (hayClavesPeligrosas(req.body)) return res.status(400).json({ error: 'El cuerpo trae claves no permitidas (con punto o $)' });
    // Solo campos de la ficha: `id`, el rastro y las marcas de Mongo no se escriben desde fuera.
    const updatePayload = soloCamposDeFicha(req.body);

    // Dinero: los apuntes se validan y el saldo lo calcula el servidor con ellos. Un
    // `currentBalance` que llegue (con o sin desglose) se descarta.
    let apuntes = null;
    if (updatePayload.breakdown !== undefined) {
      const validado = validarApuntes(updatePayload.breakdown);
      if (validado.error) return res.status(400).json({ error: validado.error });
      apuntes = validado.apuntes;
      updatePayload.breakdown = apuntes;
      updatePayload.currentBalance = saldoDeApuntes(apuntes);
    }

    const cambiaSaldo = apuntes !== null || updatePayload.purseInfo !== undefined;
    const revision = req.body.revisionSaldo;
    if (cambiaSaldo && revision === undefined) return conflictoDeSaldo(res);
    if (cambiaSaldo && revision !== null && (!Number.isSafeInteger(revision) || revision < 0)) {
      return res.status(400).json({ error: 'Revisión de saldo no válida' });
    }
    const coincide = anterior => revision === (anterior ? anterior.revisionSaldo ?? 0 : null);

    if (mongoose.connection.readyState === 1) {
      const actualizacion = { $set: updatePayload, $setOnInsert: { id } };
      let filtro = { id };
      let existe = false;
      if (cambiaSaldo) {
        const anterior = await WorkerBalance.findOne({ id });
        if (!coincide(anterior)) return conflictoDeSaldo(res);
        existe = !!anterior;
        // Las fichas anteriores a este control empiezan en cero sin migrar los datos.
        filtro = { id, revisionSaldo: existe ? (revision === 0 ? { $in: [0, null] } : revision) : { $exists: false } };
        actualizacion.$inc = { revisionSaldo: 1 };
        const quitados = apuntes ? apuntesQuitados(anterior?.breakdown, apuntes) : [];
        if (quitados.length) {
          const borradoEn = new Date().toISOString();
          actualizacion.$push = { apuntesBorrados: {
            $each: quitados.map(({ concept, amount, date, tipo }) => ({ concept, amount, date, tipo, borradoEn })),
            $slice: -200,
          } };
        }
      }
      const updatedDoc = await WorkerBalance.findOneAndUpdate(filtro, actualizacion, { new: true, upsert: !existe });
      if (!updatedDoc) return conflictoDeSaldo(res);
      return res.json(updatedDoc);
    }

    if (process.env.MONGODB_URI) return res.status(503).json({ error: 'Base de datos no disponible' });
    const idx = memoryBalancesData.workers.findIndex(w => w.id === id);
    const anterior = memoryBalancesData.workers[idx];
    if (cambiaSaldo && !coincide(anterior)) return conflictoDeSaldo(res);
    const ficha = { ...anterior, id, ...updatePayload, revisionSaldo: (anterior?.revisionSaldo ?? 0) + Number(cambiaSaldo) };
    memoryBalancesData = { ...memoryBalancesData, workers: anterior
      ? memoryBalancesData.workers.map(w => w.id === id ? ficha : w)
      : [...memoryBalancesData.workers, ficha] };
    return res.json(ficha);
  } catch (error) {
    if (error.code === 11000) return conflictoDeSaldo(res);
    console.error('Error al actualizar saldo:', error);
    return res.status(500).json({ error: error.message });
  }
});

export default router;
