import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';

vi.mock('../models/ChecklistRecogidas.model.js', () => ({ ChecklistRecogidas: { find: vi.fn(), findOne: vi.fn(), findOneAndUpdate: vi.fn() } }));
vi.mock('../models/TeamRoster.model.js', () => ({ TeamRoster: { findOne: vi.fn() } }));
vi.mock('../models/AdminConfig.model.js', () => ({ AdminConfig: { findOne: vi.fn() } }));
vi.mock('../models/ClockEntry.model.js', () => ({ ClockEntry: { findOne: vi.fn() } }));
const { ChecklistRecogidas: Modelo } = await import('../models/ChecklistRecogidas.model.js');
const { TeamRoster } = await import('../models/TeamRoster.model.js');
const { AdminConfig } = await import('../models/AdminConfig.model.js');
const { ClockEntry } = await import('../models/ClockEntry.model.js');
const { signToken } = await import('../utils/authToken.js');
const router = (await import('./recogidas.routes.js')).default;
const app = express();
app.use(express.json());
app.use('/api/recogidas', router);
const item = { id: 'caja', texto: 'Cajas', responsable: 'Ana', imprescindible: true, estado: 'pendiente' };
const lista = () => ({ id: 'week_1|2026-12-04|evento jardin', weekId: 'week_1', fecha: '2026-12-04', evento: 'Evento Jardín', titular: 'Luis', suplente: 'Eva', suplencia: false, revision: 0, items: [{ ...item }], aprobacion: null });
const admin = () => `Bearer ${signToken({ role: 'admin', v: 1 })}`;
const enlace = (nombre = 'ana') => signToken({ role: 'trabajador', w: nombre, tv: 1 });
const ruta = () => `/api/recogidas/${encodeURIComponent(lista().id)}`;

beforeEach(() => {
  vi.resetAllMocks();
  process.env.AUTH_TOKEN_SECRET = 'secreto-de-prueba';
  mongoose.connection.readyState = 1;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
  TeamRoster.findOne.mockReturnValue({ lean: async () => ({ workers: [{ name: 'Ana' }, { name: 'Luis' }, { name: 'Eva' }] }) });
  AdminConfig.findOne.mockResolvedValue({ tokenVersion: 1, trabajadoresVersion: 1 });
  Modelo.findOne.mockReturnValue({ lean: async () => lista() });
  Modelo.find.mockReturnValue({ lean: async () => [lista()] });
  Modelo.findOneAndUpdate.mockImplementation(async (_filtro, update) => ({ ...lista(), ...update.$set, revision: 1 }));
  ClockEntry.findOne.mockReturnValue({ sort: () => ({ lean: async () => ({ type: 'entrada' }) }) });
});
afterEach(() => vi.useRealTimers());

describe('Checklist de recogidas', () => {
  it('SEGURIDAD: exige sesión o enlace firmado vigente', async () => {
    expect((await request(app).get('/api/recogidas')).status).toBe(401);
    expect(Modelo.find).not.toHaveBeenCalled();
  });
  it('muestra al trabajador solamente sus recogidas y a quien revisa la lista completa', async () => {
    Modelo.find.mockReturnValue({ lean: async () => [{ ...lista(), items: [item, { ...item, id: 'otra', responsable: 'Eva' }] }] });
    const r = await request(app).get('/api/recogidas').set('X-Enlace', enlace());
    expect(r.status).toBe(200);
    expect(r.body.listas[0].items.map(i => i.id)).toEqual(['caja']);
    expect(r.body.listas[0].permisos.marcar).toEqual(['caja']);
    const titular = await request(app).get('/api/recogidas').set('X-Enlace', enlace('luis'));
    expect(titular.body.listas[0].items).toHaveLength(2);
  });
  it('SEGURIDAD: un enlace revocado no da acceso aunque el nombre sea válido', async () => {
    AdminConfig.findOne.mockResolvedValue({ trabajadoresVersion: 2 });
    expect((await request(app).get('/api/recogidas').set('X-Enlace', enlace())).status).toBe(401);
  });
  it('SEGURIDAD: rechaza marcar por otra persona o sin turno', async () => {
    const ajeno = await request(app).patch(ruta()).set('X-Enlace', enlace('eva')).send({ accion: 'marcar', revision: 0, itemId: 'caja', estado: 'recogido' });
    expect(ajeno.status).toBe(403);
    ClockEntry.findOne.mockReturnValue({ sort: () => ({ lean: async () => ({ type: 'salida' }) }) });
    const fuera = await request(app).patch(ruta()).set('X-Enlace', enlace()).send({ accion: 'marcar', revision: 0, itemId: 'caja', estado: 'recogido' });
    expect(fuera.status).toBe(403);
    expect(Modelo.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('SEGURIDAD: no revela la revisión de una lista ajena', async () => {
    Modelo.findOne.mockReturnValue({ lean: async () => ({ ...lista(), suplente: 'Luis' }) });
    const ajena = await request(app).patch(ruta()).set('X-Enlace', enlace('eva'))
      .send({ accion: 'marcar', revision: 99, itemId: 'caja', estado: 'recogido' });
    expect(ajena.status).toBe(404);
    expect(Modelo.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('guarda quién confirmó con la identidad firmada e invalida aprobación', async () => {
    const r = await request(app).patch(ruta()).set('X-Enlace', enlace()).send({ accion: 'marcar', revision: 0, itemId: 'caja', estado: 'recogido', confirmadoPor: 'Eva' });
    expect(r.status).toBe(200);
    expect(r.body.lista.items[0].confirmadoPor).toBe('Ana');
    expect(Modelo.findOneAndUpdate.mock.calls[0][0]).toEqual({ id: lista().id, revision: 0 });
    expect(r.body.lista.aprobacion).toBeNull();
  });
  it('BUG evitado: conflicto de versión no pisa cambios de otra persona', async () => {
    Modelo.findOneAndUpdate.mockResolvedValue(null);
    const r = await request(app).patch(ruta()).set('X-Enlace', enlace()).send({ accion: 'marcar', revision: 0, itemId: 'caja', estado: 'recogido' });
    expect(r.status).toBe(409);
  });
  it('bloquea el visto bueno mientras falta un imprescindible', async () => {
    const r = await request(app).patch(ruta()).set('X-Enlace', enlace('luis')).send({ accion: 'aprobar', revision: 0 });
    expect(r.status).toBe(409);
  });
  it('el suplente aprueba solamente con suplencia activada', async () => {
    const completa = { ...lista(), items: [{ ...item, estado: 'recogido' }] };
    Modelo.findOne.mockReturnValue({ lean: async () => completa });
    const antes = await request(app).patch(ruta()).set('X-Enlace', enlace('eva')).send({ accion: 'aprobar', revision: 0 });
    expect(antes.status).toBe(403);
    Modelo.findOne.mockReturnValue({ lean: async () => ({ ...completa, suplencia: true }) });
    const despues = await request(app).patch(ruta()).set('X-Enlace', enlace('eva')).send({ accion: 'aprobar', revision: 0 });
    expect(despues.status).toBe(200);
    expect(despues.body.lista.aprobacion.por).toBe('Eva');
  });
  it('crear es idempotente y exige id determinista', async () => {
    Modelo.findOne.mockReturnValue({ lean: async () => null });
    const body = { accion: 'crear', weekId: 'week_1', evento: 'Evento Jardín', fecha: '2026-12-04', titular: 'Luis', suplente: 'Eva' };
    const r = await request(app).patch(ruta()).set('Authorization', admin()).send(body);
    expect(r.status).toBe(200);
    expect(Modelo.findOneAndUpdate.mock.calls[0][1].$setOnInsert).toMatchObject({ id: lista().id, items: [] });
    expect((await request(app).patch('/api/recogidas/otro').set('Authorization', admin()).send(body)).status).toBe(400);
  });
  it('SEGURIDAD: solo administración crea, agrega o activa suplencias', async () => {
    const r = await request(app).patch(ruta()).set('X-Enlace', enlace()).send({ accion: 'suplir', revision: 0, suplencia: true });
    expect(r.status).toBe(403);
  });
});
