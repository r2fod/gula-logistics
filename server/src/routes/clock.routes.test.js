import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';

vi.mock('../models/ClockEntry.model.js', () => ({
  ClockEntry: { find: vi.fn(), findOne: vi.fn(), findOneAndUpdate: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
}));
// requireAdmin consulta AdminConfig para la revocación por cambio de
// contraseña; la simulamos "sin config" para que ese chequeo no interfiera
// con estos tests (ver requireAdmin.test.js para su cobertura dedicada).
vi.mock('../models/TeamRoster.model.js', () => ({
  TeamRoster: { findOne: vi.fn() },
}));
vi.mock('../models/AdminConfig.model.js', () => ({
  AdminConfig: { findOne: vi.fn().mockResolvedValue(null) },
}));

const { ClockEntry } = await import('../models/ClockEntry.model.js');
const { TeamRoster } = await import('../models/TeamRoster.model.js');
const { AdminConfig } = await import('../models/AdminConfig.model.js');
const { signToken } = await import('../utils/authToken.js');
const clockRoutes = (await import('./clock.routes.js')).default;

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/clock', clockRoutes);
  return app;
}

beforeEach(() => {
  process.env.AUTH_TOKEN_SECRET = 'secreto-de-test-no-real';
  vi.clearAllMocks();
  mongoose.connection.readyState = 1;
  // Los fichajes de prueba son del 19/09/2026: "hoy" es ese día.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-19T10:00:00.000Z'));
  TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Carlos' }, { name: 'Sofía' }, { name: 'Elena' }] });
});
afterEach(() => vi.useRealTimers());

describe('POST /api/clock', () => {
  it('BUG evitado: si Mongo se desconecta durante el fichaje, devuelve 503 para que el móvil reintente', async () => {
    vi.stubEnv('MONGODB_URI', 'mongodb://localhost/pruebas');
    try {
      TeamRoster.findOne.mockImplementationOnce(async () => {
        mongoose.connection.readyState = 0;
        return { workers: [{ name: 'Ana' }] };
      });
      const res = await request(buildApp()).post('/api/clock')
        .send({ id: 'caida', workerName: 'Ana', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z' });

      expect(res.status).toBe(503);
      expect(ClockEntry.create).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('crea un fichaje nuevo normal', async () => {
    ClockEntry.create.mockResolvedValue({ id: '123', workerName: 'Carlos', type: 'entrada' });
    const app = buildApp();
    const res = await request(app)
      .post('/api/clock')
      .send({ id: '123', workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z' });

    expect(res.status).toBe(201);
    expect(ClockEntry.create).toHaveBeenCalledWith(expect.objectContaining({ id: '123', workerName: 'Carlos' }));
  });

  it('id duplicado (reintento tras un fichaje offline que en realidad sí se guardó): devuelve 200 con el existente, no 500', async () => {
    // Simula el error real de Mongo por el índice único de `id`.
    const dupError = new Error('E11000 duplicate key error collection: gula.clockentries index: id_1 dup key: { id: "123" }');
    dupError.code = 11000;
    ClockEntry.create.mockRejectedValue(dupError);
    ClockEntry.findOne.mockResolvedValue({ id: '123', workerName: 'Carlos', type: 'entrada' });

    const app = buildApp();
    const res = await request(app)
      .post('/api/clock')
      .send({ id: '123', workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: '123', workerName: 'Carlos' });
    // No se intenta crear un segundo documento con el mismo id.
    expect(ClockEntry.create).toHaveBeenCalledTimes(1);
  });

  it('un error real de guardado (no duplicado) sigue devolviendo 500', async () => {
    ClockEntry.create.mockRejectedValue(new Error('Fallo de conexión a Mongo'));
    const app = buildApp();
    const res = await request(app)
      .post('/api/clock')
      .send({ id: '456', workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z' });

    expect(res.status).toBe(500);
  });

  it('genera un id automático si no se manda ninguno', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    const app = buildApp();
    const res = await request(app)
      .post('/api/clock')
      .send({ workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z' });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();
  });

  it('descarta earnings/durationHours aunque se manden — son valores calculados, nunca los manda el flujo real', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    const app = buildApp();
    const res = await request(app)
      .post('/api/clock')
      .send({ id: '789', workerName: 'Carlos', type: 'salida', timestamp: '2026-09-19T08:00:00.000Z', earnings: 99999, durationHours: 500 });

    expect(res.status).toBe(201);
    expect(ClockEntry.create).toHaveBeenCalledWith(
      expect.not.objectContaining({ earnings: expect.anything(), durationHours: expect.anything() })
    );
  });

  it('descarta `revisado` (dar por bueno un turno largo es solo del admin)', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    const res = await request(buildApp())
      .post('/api/clock')
      .send({ id: '790', workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', revisado: true });
    expect(res.status).toBe(201);
    expect(ClockEntry.create).toHaveBeenCalledWith(expect.not.objectContaining({ revisado: expect.anything() }));
  });

  it('rechaza un rate fuera de rango razonable (ej. inventado por alguien sin pasar por la UI)', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/clock').set('Authorization', `Bearer ${signToken({ role: 'admin', v: 1 })}`)
      .send({ id: '790', workerName: 'Carlos', type: 'salida', timestamp: '2026-09-19T08:00:00.000Z', rate: 1000 });

    expect(res.status).toBe(400);
    expect(ClockEntry.create).not.toHaveBeenCalled();
  });

  it('BUG evitado: sin admin, una tarifa vieja del móvil (>100) no hace perder el fichaje: se guarda con la de su ficha', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Elena', rate: 14 }] });
    const res = await request(buildApp()).post('/api/clock')
      .send({ id: '794', workerName: 'Elena', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', rate: 150 });
    expect(res.status).toBe(201);
    expect(res.body.rate).toBe(14);
  });

  it('BUG evitado: un taskRef incompleto no hace perder el fichaje: se guarda sin la referencia a la tarea', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Elena', rate: 14 }] });
    const res = await request(buildApp()).post('/api/clock')
      .send({ id: '795', workerName: 'Elena', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', taskRef: { dayKey: 'viernes' } });
    expect(res.status).toBe(201);
    expect(res.body.taskRef).toBeUndefined();
  });

  it('un taskRef completo se conserva tal cual', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Elena', rate: 14 }] });
    const taskRef = { dayKey: 'viernes', taskIndex: 2, weekId: 'week_1', taskId: 'v3', taskText: 'Carga' };
    const res = await request(buildApp()).post('/api/clock')
      .send({ id: '796', workerName: 'Elena', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', taskRef });
    expect(res.status).toBe(201);
    expect(res.body.taskRef).toEqual(taskRef);
  });

  it('BUG evitado: una tarifa con muchos decimales se redondea a céntimos (admin)', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    const res = await request(buildApp()).post('/api/clock')
      .set('Authorization', `Bearer ${signToken({ role: 'admin', v: 1 })}`)
      .send({ id: '797', workerName: 'Elena', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', rate: 12.3456789 });
    expect(res.status).toBe(201);
    expect(res.body.rate).toBe(12.35);
  });

  it('rechaza un rate negativo o cero', async () => {
    const app = buildApp();
    const res1 = await request(app).post('/api/clock').send({ id: '791', workerName: 'Carlos', type: 'salida', timestamp: 't', rate: -5 });
    const res2 = await request(app).post('/api/clock').send({ id: '792', workerName: 'Carlos', type: 'salida', timestamp: 't', rate: 0 });
    expect(res1.status).toBe(400);
    expect(res2.status).toBe(400);
  });

  it('acepta un rate legítimo dentro de rango (el flujo real de fichaje manda el de su ficha del equipo)', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Elena', rate: 14 }] });
    const app = buildApp();
    const res = await request(app)
      .post('/api/clock')
      .send({ id: '793', workerName: 'Elena', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', rate: 14 });

    expect(res.status).toBe(201);
    expect(res.body.rate).toBe(14);
  });
});

describe('POST /api/clock — lo que no vale sin sesión de admin', () => {
  const fichar = (datos, auth) => {
    const r = request(buildApp()).post('/api/clock');
    if (auth) r.set('Authorization', auth);
    return r.send({ id: 'n1', type: 'entrada', ...datos });
  };

  it('alguien que no está en el equipo: 400 y no se guarda', async () => {
    const res = await fichar({ workerName: 'Intruso', timestamp: '2026-09-19T08:00:00.000Z' });
    expect(res.status).toBe(400);
    expect(ClockEntry.create).not.toHaveBeenCalled();
  });

  it('el nombre se compara sin mayúsculas ni acentos', async () => {
    ClockEntry.create.mockImplementation(async (d) => d);
    expect((await fichar({ workerName: 'sofia', timestamp: '2026-09-19T08:00:00.000Z' })).status).toBe(201);
  });

  it('fecha en el futuro, muy antigua o que no es fecha: 400', async () => {
    expect((await fichar({ workerName: 'Carlos', timestamp: '2026-09-20T08:00:00.000Z' })).status).toBe(400);
    expect((await fichar({ workerName: 'Carlos', timestamp: '2026-07-01T08:00:00.000Z' })).status).toBe(400);
    expect((await fichar({ workerName: 'Carlos', timestamp: 'ayer' })).status).toBe(400);
    expect(ClockEntry.create).not.toHaveBeenCalled();
  });

  it('el admin sí puede apuntar una fecha antigua', async () => {
    ClockEntry.create.mockImplementation(async (d) => d);
    const res = await fichar({ workerName: 'Carlos', timestamp: '2026-07-01T08:00:00.000Z' }, `Bearer ${signToken({ role: 'admin', v: 1 })}`);
    expect(res.status).toBe(201);
  });

  it('sin equipo guardado no se bloquea a nadie (mejor guardar que perder un fichaje)', async () => {
    TeamRoster.findOne.mockResolvedValue(null);
    ClockEntry.create.mockImplementation(async (d) => d);
    expect((await fichar({ workerName: 'Cualquiera', timestamp: '2026-09-19T08:00:00.000Z' })).status).toBe(201);
  });
});

describe('POST /api/clock — fichar con el enlace personal', () => {
  const enlace = (w, tv = 1) => signToken({ role: 'trabajador', w, tv });
  it('BUG evitado: sin sesión, la tarifa y la nómina las pone el servidor (las de su ficha del equipo), no el móvil', async () => {
    ClockEntry.create.mockImplementation(async (data) => data);
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Carlos', rate: 10, isPayroll: false }] });
    const datos = { workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', rate: 99, isPayroll: true };
    const sinSesion = await request(buildApp()).post('/api/clock').send({ id: 't1', ...datos });
    expect(sinSesion.body).toMatchObject({ rate: 10, isPayroll: false });
    // Sin tarifa en su ficha, la por defecto DE LA BASE (según nómina): tampoco vale la que mande el móvil.
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Carlos' }], tarifas: { extra: 12, nomina: 15 } });
    expect((await request(buildApp()).post('/api/clock').send({ id: 't3', ...datos })).body).toMatchObject({ rate: 12, isPayroll: false });
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Carlos', isPayroll: true }], tarifas: { extra: 12, nomina: 15 } });
    expect((await request(buildApp()).post('/api/clock').send({ id: 't4', ...datos })).body).toMatchObject({ rate: 15, isPayroll: true });
    // Ni en su ficha ni en la base: el fichaje se guarda igual (no se pierde), sin tarifa; el código no inventa una.
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Carlos' }] });
    const sinNada = await request(buildApp()).post('/api/clock').send({ id: 't5', ...datos });
    expect(sinNada.status).toBe(201);
    expect(sinNada.body.rate).toBeUndefined();
    // El admin sí puede apuntar otra tarifa a mano.
    const admin = await request(buildApp()).post('/api/clock')
      .set('Authorization', `Bearer ${signToken({ role: 'admin', v: 1 })}`).send({ id: 't2', ...datos });
    expect(admin.body).toMatchObject({ rate: 99, isPayroll: true });
  });

  const fichar = (workerName, cabeceras = {}) => {
    const r = request(buildApp()).post('/api/clock');
    Object.entries(cabeceras).forEach(([k, v]) => r.set(k, v));
    return r.send({ id: `f-${Math.random()}`, workerName, type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', firmado: true });
  };
  beforeEach(() => ClockEntry.create.mockImplementation(async (d) => d));
  afterEach(() => AdminConfig.findOne.mockResolvedValue(null));

  it('con su enlace queda firmado; sin él (o con el de otra persona), no; lo que diga la petición no cuenta', async () => {
    expect((await fichar('Carlos', { 'X-Enlace': enlace('carlos') })).body.firmado).toBe(true);
    expect((await fichar('Carlos')).body.firmado).toBe(false);
    expect((await fichar('Carlos', { 'X-Enlace': enlace('sofia') })).body.firmado).toBe(false);
  });

  it('BUG evitado: con tildes también firma ("Sofía" y su ficha sofía-gula); y su nombre seguido de más', async () => {
    expect((await fichar('Sofía', { 'X-Enlace': enlace('sofía-gula') })).body.firmado).toBe(true);
    expect((await fichar('Elena', { 'X-Enlace': enlace('elena-lopez') })).body.firmado).toBe(true);
    expect((await fichar('Elena', { 'X-Enlace': enlace('helena') })).body.firmado).toBe(false);
  });

  it('BUG evitado: el enlace de alguien con el nombre más largo ("Elena Sofía") no firma por "Elena"', async () => {
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Elena' }, { name: 'Elena Sofía' }] });
    expect((await fichar('Elena', { 'X-Enlace': enlace('elena-sofia-gula') })).body.firmado).toBe(false);
    expect((await fichar('Elena Sofía', { 'X-Enlace': enlace('elena-sofia-gula') })).body.firmado).toBe(true);
    expect((await fichar('Elena', { 'X-Enlace': enlace('elena-gula') })).body.firmado).toBe(true);
  });

  it('BUG evitado: con "Elena" y "Elena Gula" en el equipo, el enlace de una no vale para la otra', async () => {
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Elena' }, { name: 'Elena Gula' }] });
    expect((await fichar('Elena Gula', { 'X-Enlace': enlace('elena') })).body.firmado).toBe(false);
    expect((await fichar('Elena', { 'X-Enlace': enlace('elena') })).body.firmado).toBe(true);
    expect((await fichar('Elena', { 'X-Enlace': enlace('elena-gula') })).body.firmado).toBe(false);
    expect((await fichar('Elena Gula', { 'X-Enlace': enlace('elena-gula') })).body.firmado).toBe(true);
    // Sola en el equipo, su ficha antigua (sin "-gula") sigue valiendo.
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Elena Gula' }] });
    expect((await fichar('Elena Gula', { 'X-Enlace': enlace('elena') })).body.firmado).toBe(true);
  });

  it('un enlace anulado (versión vieja) no firma', async () => {
    AdminConfig.findOne.mockResolvedValue({ trabajadoresVersion: 2 });
    expect((await fichar('Carlos', { 'X-Enlace': enlace('carlos', 1) })).body.firmado).toBe(false);
  });

  it('si el admin lo exige: sin enlace, 401 y no se guarda; con enlace o con sesión de admin, sí', async () => {
    AdminConfig.findOne.mockResolvedValue({ exigirEnlaceAlFichar: true, tokenVersion: 1, trabajadoresVersion: 1 });
    const sin = await fichar('Carlos');
    expect(sin.status).toBe(401);
    expect(sin.body.codigo).toBe('ENLACE_REQUERIDO');
    expect(ClockEntry.create).not.toHaveBeenCalled();
    expect((await fichar('Carlos', { 'X-Enlace': enlace('carlos') })).status).toBe(201);
    expect((await fichar('Carlos', { Authorization: `Bearer ${signToken({ role: 'admin', v: 1 })}` })).status).toBe(201);
  });
});

describe('POST /api/clock — solo los campos de un fichaje y errores de datos como 400', () => {
  const admin = () => `Bearer ${signToken({ role: 'admin', v: 1 })}`;
  const base = { id: 'c1', workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z' };
  const fichar = (extra) => request(buildApp()).post('/api/clock').send({ ...base, ...extra });

  it('BUG evitado: sin sesión no se cuelan campos que no manda el flujo real (deleted, status, createdAt, revisado…)', async () => {
    ClockEntry.create.mockImplementation(async (d) => d);
    await fichar({ deleted: true, status: 'pagado', createdAt: '2030-01-01T00:00:00.000Z', updatedAt: 'x', revisado: true, earnings: 999, firmado: true, cosa: 1, note: 'ok' });
    const [guardado] = ClockEntry.create.mock.calls[0];
    ['deleted', 'status', 'createdAt', 'updatedAt', 'revisado', 'earnings', 'cosa'].forEach((campo) => expect(guardado, campo).not.toHaveProperty(campo));
    expect(guardado.firmado).toBe(false); // lo decide el servidor
    expect(guardado).toMatchObject({ id: 'c1', workerName: 'Carlos', type: 'entrada', note: 'ok' });
  });

  it('la hora se guarda siempre en ISO (UTC), aunque llegue con otra zona', async () => {
    ClockEntry.create.mockImplementation(async (d) => d);
    await fichar({ timestamp: '2026-09-19T10:00:00+02:00' });
    expect(ClockEntry.create.mock.calls[0][0].timestamp).toBe('2026-09-19T08:00:00.000Z');
  });

  it('BUG evitado: datos mal formados dan 400 (la cola del móvil no los reintenta para siempre), no 500', async () => {
    expect((await fichar({ workerName: { nombre: 'Carlos' } })).status).toBe(400);
    expect((await fichar({ type: 5 })).status).toBe(400);
    expect(ClockEntry.create).not.toHaveBeenCalled();
    for (const nombre of ['ValidationError', 'CastError']) {
      const error = new Error('mal'); error.name = nombre;
      ClockEntry.create.mockRejectedValueOnce(error);
      const res = await fichar({ id: `v-${nombre}` });
      expect(res.status, nombre).toBe(400);
      expect(res.body.error).not.toContain('mal'); // sin el texto interno de Mongoose
    }
  });

  it('el admin conserva lo que ya podía: tarifa propia e isPayroll', async () => {
    ClockEntry.create.mockImplementation(async (d) => d);
    await request(buildApp()).post('/api/clock').set('Authorization', admin()).send({ ...base, rate: 15, isPayroll: true });
    expect(ClockEntry.create.mock.calls[0][0]).toMatchObject({ rate: 15, isPayroll: true });
  });
});

describe('POST /api/clock — reintento con id duplicado', () => {
  const dup = () => { const e = new Error('E11000'); e.code = 11000; return e; };
  const fichar = (extra) => request(buildApp()).post('/api/clock').send({ id: 'd1', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', ...extra });

  it('BUG evitado: con un id ajeno NO devuelve el fichaje de otra persona (nombre y tarifa): responde solo el id', async () => {
    ClockEntry.create.mockRejectedValueOnce(dup());
    ClockEntry.findOne.mockResolvedValue({ id: 'd1', workerName: 'Sofía', rate: 12 });
    const res = await fichar({ workerName: 'Carlos' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: 'd1' });
    expect(JSON.stringify(res.body)).not.toContain('Sofía');
  });

  it('el reintento legítimo (mismo nombre, sin tildes ni mayúsculas) sigue dando 200', async () => {
    ClockEntry.create.mockRejectedValueOnce(dup());
    ClockEntry.findOne.mockResolvedValue({ id: 'd1', workerName: 'Sofía' });
    expect((await fichar({ workerName: 'sofia' })).status).toBe(200);
  });
});

describe('PUT /api/clock/:id (admin) — validado y sin campos intocables', () => {
  const admin = () => `Bearer ${signToken({ role: 'admin', v: 1 })}`;
  const editar = (cuerpo) => request(buildApp()).put('/api/clock/c1').set('Authorization', admin()).send(cuerpo);

  it('quita lo que no se edita (id, _id, __v, createdAt, updatedAt y lo calculado) y valida al guardar', async () => {
    ClockEntry.findOneAndUpdate.mockResolvedValue({ id: 'c1' });
    const res = await editar({ id: 'otro', _id: 'x', __v: 3, createdAt: 'a', updatedAt: 'b', earnings: 50, durationHours: 9, rate: 14, note: 'corregido' });
    expect(res.status).toBe(200);
    const [filtro, cambios, opciones] = ClockEntry.findOneAndUpdate.mock.calls[0];
    expect(filtro).toEqual({ id: 'c1' });
    expect(cambios).toEqual({ rate: 14, note: 'corregido' });
    expect(opciones).toEqual(expect.objectContaining({ new: true, runValidators: true }));
  });

  it('rechaza una tarifa fuera de rango, una hora ilegible y operadores de Mongo (400), y normaliza la hora a ISO', async () => {
    expect((await editar({ rate: 5000 })).status).toBe(400);
    expect((await editar({ timestamp: 'ayer' })).status).toBe(400);
    expect((await editar({ $unset: { note: 1 } })).status).toBe(400);
    expect((await editar({ 'taskRef.dayKey': 'x' })).status).toBe(400);
    expect(ClockEntry.findOneAndUpdate).not.toHaveBeenCalled();
    ClockEntry.findOneAndUpdate.mockResolvedValue({ id: 'c1' });
    await editar({ timestamp: '2026-09-19T10:00:00+02:00' });
    expect(ClockEntry.findOneAndUpdate.mock.calls[0][1].timestamp).toBe('2026-09-19T08:00:00.000Z');
  });

  it('el nombre sigue siendo un texto válido y `firmado` lo decide solo el servidor (ni el admin lo pone a mano)', async () => {
    expect((await editar({ workerName: '' })).status).toBe(400);
    expect((await editar({ workerName: { x: 1 } })).status).toBe(400);
    ClockEntry.findOneAndUpdate.mockResolvedValue({ id: 'c1' });
    await editar({ firmado: true, note: 'a' });
    expect(ClockEntry.findOneAndUpdate.mock.calls[0][1]).toEqual({ note: 'a' });
  });

  it('un dato que Mongoose no acepta da 400, no 500; y un tipo inventado ni llega a Mongoose', async () => {
    expect((await editar({ type: 'inventado' })).status).toBe(400);
    expect(ClockEntry.findOneAndUpdate).not.toHaveBeenCalled();
    const error = new Error('mal'); error.name = 'ValidationError';
    ClockEntry.findOneAndUpdate.mockRejectedValueOnce(error);
    expect((await editar({ note: 'nota' })).status).toBe(400);
  });
});

describe('DELETE /api/clock/:id — el borrado libre de 15 min (sin sesión) exige que sea reciente en las dos cuentas', () => {
  const borrar = (fichaje) => { ClockEntry.findOne.mockResolvedValue(fichaje); return request(buildApp()).delete('/api/clock/f1'); };

  it('BUG evitado: un fichaje con la hora puesta 10 h por delante ya no se puede borrar sin sesión durante horas', async () => {
    const res = await borrar({ id: 'f1', timestamp: '2026-09-19T20:00:00.000Z', createdAt: '2026-09-19T08:00:00.000Z' });
    expect(res.status).toBe(401);
    expect(ClockEntry.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('BUG evitado: uno atrasado que apunta el admin, o que llega tarde de la cola, NO se borra sin sesión aunque acabe de llegar', async () => {
    expect((await borrar({ id: 'f1', timestamp: '2026-09-18T08:00:00.000Z', createdAt: '2026-09-19T09:55:00.000Z' })).status).toBe(401);
    expect(ClockEntry.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('el recién fichado (llegó y su hora es de hace menos de 15 min) sí se borra; pasado ese tiempo, no', async () => {
    expect((await borrar({ id: 'f1', timestamp: '2026-09-19T09:50:00.000Z', createdAt: '2026-09-19T09:55:00.000Z' })).status).toBe(200);
    expect((await borrar({ id: 'f1', timestamp: '2026-09-19T09:58:00.000Z', createdAt: '2026-09-19T09:40:00.000Z' })).status).toBe(401);
  });
});

describe('Sesión de admin anulada en las rutas abiertas de fichajes', () => {
  // Contraseña cambiada o «Cerrar todas las sesiones»: la base va por la versión 2.
  const anulada = () => `Bearer ${signToken({ role: 'admin', v: 1 })}`;
  beforeEach(() => AdminConfig.findOne.mockResolvedValue({ tokenVersion: 2, trabajadoresVersion: 1, exigirEnlaceAlFichar: true }));
  afterEach(() => AdminConfig.findOne.mockResolvedValue(null));

  it('BUG evitado: ya no deja apuntar fechas antiguas ni fichar sin el enlace exigido', async () => {
    ClockEntry.create.mockImplementation(async (d) => d);
    const antigua = await request(buildApp()).post('/api/clock').set('Authorization', anulada())
      .send({ id: 'a1', workerName: 'Carlos', type: 'entrada', timestamp: '2026-07-01T08:00:00.000Z' });
    expect(antigua.status).toBe(400);
    const sinEnlace = await request(buildApp()).post('/api/clock').set('Authorization', anulada())
      .send({ id: 'a2', workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z' });
    expect(sinEnlace.status).toBe(401);
    expect(ClockEntry.create).not.toHaveBeenCalled();
    // La vigente sí.
    const vigente = await request(buildApp()).post('/api/clock').set('Authorization', `Bearer ${signToken({ role: 'admin', v: 2 })}`)
      .send({ id: 'a3', workerName: 'Carlos', type: 'entrada', timestamp: '2026-07-01T08:00:00.000Z' });
    expect(vigente.status).toBe(201);
  });

  it('BUG evitado: ya no manda a la papelera un fichaje antiguo', async () => {
    ClockEntry.findOne.mockResolvedValue({ id: 'viejo', timestamp: '2026-09-18T08:00:00.000Z' });
    const res = await request(buildApp()).delete('/api/clock/viejo').set('Authorization', anulada());
    expect(res.status).toBe(401);
    expect(ClockEntry.findOneAndUpdate).not.toHaveBeenCalled();
    const vigente = await request(buildApp()).delete('/api/clock/viejo').set('Authorization', `Bearer ${signToken({ role: 'admin', v: 2 })}`);
    expect(vigente.status).toBe(200);
  });

  it('si la base falla al comprobarla, cuenta como sin sesión (no como admin)', async () => {
    AdminConfig.findOne.mockRejectedValue(new Error('Atlas caído'));
    ClockEntry.findOne.mockResolvedValue({ id: 'viejo', timestamp: '2026-09-18T08:00:00.000Z' });
    const res = await request(buildApp()).delete('/api/clock/viejo').set('Authorization', `Bearer ${signToken({ role: 'admin', v: 2 })}`);
    expect(res.status).toBe(401);
  });
});

describe('DELETE /api/clock (sin id)', () => {
  it('BUG evitado: ya no se pueden borrar TODOS los fichajes de golpe, ni con sesión de admin', async () => {
    const { signToken } = await import('../utils/authToken.js');
    process.env.AUTH_TOKEN_SECRET = process.env.AUTH_TOKEN_SECRET || 'secreto-de-test-no-real';
    ClockEntry.deleteMany = vi.fn();
    const res = await request(buildApp()).delete('/api/clock').set('Authorization', `Bearer ${signToken({ role: 'admin', v: 1 })}`);
    expect(res.status).toBe(404);
    expect(ClockEntry.deleteMany).not.toHaveBeenCalled();
  });
});

describe('GET /api/clock — quién puede leer los fichajes', () => {
  const ordenar = (lista) => ({ sort: vi.fn().mockResolvedValue(lista) });
  const enlace = (w, tv = 1) => signToken({ role: 'trabajador', w, tv });
  const leer = (cabeceras = {}, ruta = '/api/clock') => {
    const r = request(buildApp()).get(ruta);
    Object.entries(cabeceras).forEach(([k, v]) => r.set(k, v));
    return r;
  };
  const exigir = () => AdminConfig.findOne.mockResolvedValue({ exigirEnlaceAlFichar: true, tokenVersion: 1, trabajadoresVersion: 1, sociasVersion: 1 });
  beforeEach(() => ClockEntry.find.mockReturnValue(ordenar([{ id: 'f1', workerName: 'Carlos' }])));
  afterEach(() => AdminConfig.findOne.mockResolvedValue(null));

  it('mientras el admin no exija el enlace, como siempre: todos, sin sesión', async () => {
    const r = await leer();
    expect(r.headers['x-lectura']).toBe('todos');
    expect(r.body).toHaveLength(1);
    expect(ClockEntry.find).toHaveBeenCalledWith({});
  });

  it('BUG evitado: con el enlace exigido, la dirección del servidor sola ya no enseña los fichajes de nadie', async () => {
    exigir();
    const r = await leer();
    expect(r.status).toBe(200);
    expect(r.headers['x-lectura']).toBe('ninguna');
    expect(r.body).toEqual([]);
    expect(ClockEntry.find).not.toHaveBeenCalled();
  });

  it('con su enlace, cada uno lee SOLO los suyos (aunque pida los de otra persona)', async () => {
    exigir();
    const r = await leer({ 'X-Enlace': enlace('carlos-gula') });
    expect(r.headers['x-lectura']).toBe('propios');
    const [{ workerName }] = ClockEntry.find.mock.calls[0];
    expect(workerName.$in.map(String)).toEqual(['/^Carlos$/i']);

    ClockEntry.find.mockClear();
    const ajeno = await leer({ 'X-Enlace': enlace('carlos-gula') }, '/api/clock?worker=Elena');
    expect(ajeno.body).toEqual([]);
    expect(ClockEntry.find).not.toHaveBeenCalled();
  });

  it('con "Carlos" y "Carlos Gula" en el equipo, el enlace de uno lee solo los de ese', async () => {
    exigir();
    TeamRoster.findOne.mockResolvedValue({ workers: [{ name: 'Carlos' }, { name: 'Carlos Gula' }] });
    await leer({ 'X-Enlace': enlace('carlos') });
    expect(ClockEntry.find.mock.calls[0][0].workerName.$in.map(String)).toEqual(['/^Carlos$/i']);
    ClockEntry.find.mockClear();
    await leer({ 'X-Enlace': enlace('carlos-gula') });
    expect(ClockEntry.find.mock.calls[0][0].workerName.$in.map(String)).toEqual(['/^Carlos Gula$/i']);
  });

  it('un enlace anulado o de alguien que ya no está en el equipo no lee nada', async () => {
    AdminConfig.findOne.mockResolvedValue({ exigirEnlaceAlFichar: true, tokenVersion: 1, trabajadoresVersion: 2 });
    expect((await leer({ 'X-Enlace': enlace('carlos-gula', 1) })).headers['x-lectura']).toBe('ninguna');
    exigir();
    const fuera = await leer({ 'X-Enlace': enlace('marcos-gula') });
    expect(fuera.body).toEqual([]);
    expect(ClockEntry.find).not.toHaveBeenCalled();
  });

  it('la sesión de admin o de socias sigue leyéndolos todos; una sesión anulada, ninguno', async () => {
    exigir();
    const admin = await leer({ Authorization: `Bearer ${signToken({ role: 'admin', v: 1 })}` });
    expect(admin.headers['x-lectura']).toBe('todos');
    const socias = await leer({ Authorization: `Bearer ${signToken({ role: 'socias', v: 1, sv: 1 })}` });
    expect(socias.headers['x-lectura']).toBe('todos');
    expect(ClockEntry.find).toHaveBeenLastCalledWith({});
    const anulada = await leer({ Authorization: `Bearer ${signToken({ role: 'admin', v: 0 })}` });
    expect(anulada.headers['x-lectura']).toBe('ninguna');
  });
});

describe('GET /api/clock — sincronización por cambios y filtro por persona', () => {
  const ordenar = (lista) => ({ sort: vi.fn().mockResolvedValue(lista) });

  it('?desde= pide a la base solo lo creado o cambiado desde esa fecha', async () => {
    ClockEntry.find.mockReturnValue(ordenar([{ id: 'n1' }]));
    const r = await request(buildApp()).get('/api/clock?desde=2026-09-28T10:00:00.000Z');
    expect(r.status).toBe(200);
    expect(r.body).toEqual([{ id: 'n1' }]);
    expect(ClockEntry.find).toHaveBeenCalledWith({ updatedAt: { $gte: new Date('2026-09-28T10:00:00.000Z') } });
  });

  it('una fecha rara da 400, sin tocar la base', async () => {
    expect((await request(buildApp()).get('/api/clock?desde=ayer')).status).toBe(400);
    expect(ClockEntry.find).not.toHaveBeenCalled();
  });

  it('BUG evitado: ?worker= se escapa antes de ir a la expresión regular (antes se podía meter un patrón)', async () => {
    ClockEntry.find.mockReturnValue(ordenar([]));
    await request(buildApp()).get(`/api/clock?worker=${encodeURIComponent('(a+)+$')}`);
    const { workerName } = ClockEntry.find.mock.calls[0][0];
    expect(workerName.source).toBe('^\\(a\\+\\)\\+\\$$');
    expect(workerName.test('(a+)+$')).toBe(true);
    expect(workerName.test('aaaa')).toBe(false);
  });

  it('BUG evitado: sin Mongo, ?worker= ya no se salta ?desde= y lo guardado lleva su marca de cambio', async () => {
    mongoose.connection.readyState = 0;
    const antes = new Date(Date.now() - 1000).toISOString();
    await request(buildApp()).post('/api/clock').send({ id: 'mem-1', workerName: 'Persona Memoria', type: 'entrada', timestamp: antes });
    await request(buildApp()).post('/api/clock').send({ id: 'mem-2', workerName: 'Otra Memoria', type: 'entrada', timestamp: antes });

    const suyos = await request(buildApp()).get(`/api/clock?desde=${antes}&worker=persona memoria`);
    expect(suyos.body.map(e => e.id)).toEqual(['mem-1']);
    expect(suyos.body[0].updatedAt).toBeTruthy();

    const futuro = new Date(Date.now() + 60 * 1000).toISOString();
    expect((await request(buildApp()).get(`/api/clock?desde=${futuro}&worker=Persona Memoria`)).body).toEqual([]);
  });
});

describe('Fichajes: borrar, editar y guardar con lo mínimo necesario', () => {
  const enlace = (w) => signToken({ role: 'trabajador', w, tv: 1 });
  const admin = () => `Bearer ${signToken({ role: 'admin', v: 1 })}`;
  const hace = (min) => new Date(Date.now() - min * 60 * 1000).toISOString();

  it('BUG evitado: no se borra el fichaje firmado de otra persona; el suyo sí', async () => {
    ClockEntry.findOne.mockResolvedValue({ id: 'f1', workerName: 'Carlos', firmado: true, createdAt: hace(2), timestamp: hace(2) });
    const ajeno = await request(buildApp()).delete('/api/clock/f1').set('X-Enlace', enlace('sofía-gula'));
    expect(ajeno.status).toBe(403);
    const sinEnlace = await request(buildApp()).delete('/api/clock/f1');
    expect(sinEnlace.status).toBe(403);
    expect(ClockEntry.findOneAndUpdate).not.toHaveBeenCalled();
    const suyo = await request(buildApp()).delete('/api/clock/f1').set('X-Enlace', enlace('carlos-gula'));
    expect(suyo.status).toBe(200);
  });

  it('un fichaje antiguo sin firma sigue pudiendo borrarse en los primeros 15 min (compatibilidad)', async () => {
    ClockEntry.findOne.mockResolvedValue({ id: 'f2', workerName: 'Carlos', createdAt: hace(3), timestamp: hace(3) });
    expect((await request(buildApp()).delete('/api/clock/f2')).status).toBe(200);
  });

  it('BUG evitado: una hora futura mandada por el móvil no deja el fichaje borrable por cualquiera', async () => {
    const futura = new Date(Date.now() + 10 * 3600 * 1000).toISOString();
    ClockEntry.findOne.mockResolvedValue({ id: 'f3', workerName: 'Carlos', createdAt: hace(120), timestamp: futura });
    const res = await request(buildApp()).delete('/api/clock/f3');
    expect(res.status).toBe(401);
    expect(ClockEntry.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('BUG evitado: el admin al editar no puede cambiar el id, ni colar operadores ni una tarifa absurda', async () => {
    ClockEntry.findOneAndUpdate.mockResolvedValue({ id: 'f4' });
    const res = await request(buildApp()).put('/api/clock/f4').set('Authorization', admin())
      .send({ id: 'otro', workerName: 'Elena', rate: 12, note: 'ok' });
    expect(res.status).toBe(200);
    const [filtro, cambios] = ClockEntry.findOneAndUpdate.mock.calls[0];
    expect(filtro).toEqual({ id: 'f4' });
    expect(cambios).toEqual({ workerName: 'Elena', rate: 12, note: 'ok' }); // reasignar de persona sí vale
    const operador = await request(buildApp()).put('/api/clock/f4').set('Authorization', admin()).send({ $set: { deleted: true } });
    expect(operador.status).toBe(400); // un operador de Mongo en el cuerpo se rechaza, no se aplica
    const absurda = await request(buildApp()).put('/api/clock/f4').set('Authorization', admin()).send({ rate: 1000 });
    expect(absurda.status).toBe(400);
  });

  it('BUG evitado: al fichar no se cuelan deleted, createdAt ni status', async () => {
    ClockEntry.create.mockImplementation(async (d) => d);
    const res = await request(buildApp()).post('/api/clock')
      .send({ id: 'p1', workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', deleted: true, createdAt: '2030-01-01T00:00:00.000Z', status: 'x' });
    expect(res.status).toBe(201);
    expect(res.body.deleted).toBeUndefined();
    expect(res.body.createdAt).toBeUndefined();
    expect(res.body.status).toBeUndefined();
  });

  it('BUG evitado: el servidor anota cuándo llegó el fichaje y marca la hora adelantada (entrada «de antes de llegar»)', async () => {
    ClockEntry.create.mockImplementation(async (d) => d);
    const ahora = Date.now();
    const adelantada = await request(buildApp()).post('/api/clock')
      .send({ id: 'h1', workerName: 'Carlos', type: 'entrada', timestamp: new Date(ahora + 3 * 3600 * 1000).toISOString(), recibidoEn: '2020-01-01T00:00:00.000Z', horaAdelantada: false });
    expect(adelantada.body.horaAdelantada).toBe(true);
    expect(adelantada.body.recibidoEn).toBe(new Date(ahora).toISOString());
    // Una de la cola sin conexión (atrasada) y una con el reloj algo desfasado no se marcan.
    const atrasada = await request(buildApp()).post('/api/clock')
      .send({ id: 'h2', workerName: 'Carlos', type: 'entrada', timestamp: new Date(ahora - 2 * 3600 * 1000).toISOString() });
    expect(atrasada.body.horaAdelantada).toBe(false);
    const desfase = await request(buildApp()).post('/api/clock')
      .send({ id: 'h3', workerName: 'Carlos', type: 'entrada', timestamp: new Date(ahora + 5 * 60 * 1000).toISOString() });
    expect(desfase.body.horaAdelantada).toBe(false);
  });

  it('BUG evitado: al corregir la hora el admin, el fichaje deja de estar marcado como adelantado; un timestamp no texto se rechaza', async () => {
    ClockEntry.findOneAndUpdate.mockResolvedValue({ id: 'f5' });
    await request(buildApp()).put('/api/clock/f5').set('Authorization', admin()).send({ timestamp: '2026-09-19T08:00:00.000Z' });
    expect(ClockEntry.findOneAndUpdate.mock.calls[0][1]).toEqual({ timestamp: '2026-09-19T08:00:00.000Z', horaAdelantada: false });
    const nulo = await request(buildApp()).put('/api/clock/f5').set('Authorization', admin()).send({ timestamp: null });
    expect(nulo.status).toBe(400);
  });

  it('BUG evitado: un fichaje sin firma no se borra sin el enlace cuando el admin lo exige; el admin sí borra uno antiguo y firmado', async () => {
    AdminConfig.findOne.mockResolvedValue({ tokenVersion: 1, trabajadoresVersion: 1, exigirEnlaceAlFichar: true });
    ClockEntry.findOne.mockResolvedValue({ id: 'f6', workerName: 'Carlos', createdAt: hace(2), timestamp: hace(2) });
    expect((await request(buildApp()).delete('/api/clock/f6')).status).toBe(403);
    ClockEntry.findOne.mockResolvedValue({ id: 'f7', workerName: 'Carlos', firmado: true, createdAt: hace(600), timestamp: hace(600) });
    expect((await request(buildApp()).delete('/api/clock/f7').set('Authorization', admin())).status).toBe(200);
    AdminConfig.findOne.mockResolvedValue(null);
  });

  it('BUG evitado: repetir un id ya usado por otra persona no devuelve su fichaje; el reintento de la misma sí', async () => {
    ClockEntry.create.mockRejectedValue(Object.assign(new Error('E11000'), { code: 11000 }));
    ClockEntry.findOne.mockResolvedValue({ id: 'dup', workerName: 'Elena', rate: 11, timestamp: '2026-09-19T08:00:00.000Z' });
    const dato = { id: 'dup', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z' };
    const ajeno = await request(buildApp()).post('/api/clock').send({ ...dato, workerName: 'Carlos' });
    expect(ajeno.status).toBe(200);
    expect(ajeno.body).toEqual({ id: 'dup' });
    const mismo = await request(buildApp()).post('/api/clock').send({ ...dato, workerName: 'Elena' });
    expect(mismo.body.rate).toBe(11);
  });
});
