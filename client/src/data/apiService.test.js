import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  saveClockEntryToAPI,
  retryPendingClockEntries,
  fetchClockEntriesFromAPI,
  fetchClockEntryChangesFromAPI,
  accesoAFichajes,
  getPendingClockEntriesSnapshot,
  saveWeeksToAPI,
  setStoredSociasToken,
  getStoredSociasToken,
  setStoredAdminToken,
  cerrarAccesosGuardados,
  fetchBalancesFromAPI,
  comprobarSesionEnAPI,
  revisarAccesoGuardado,
  getStoredAdminToken,
  crearTokenSociasEnAPI,
  guardarTokenTrabajador,
  tokenTrabajador,
  olvidarTokenTrabajador,
  fetchRosterFromAPI,
  saveTarifasToAPI,
} from './apiService';

// Fichaje mínimo de prueba: entra si el worker/type/timestamp bastan para
// el propósito del test, sin todos los campos reales de ClockEntry.
function entry(overrides) {
  return { id: 'e1', workerName: 'Carlos', type: 'entrada', timestamp: '2026-09-19T08:00:00.000Z', ...overrides };
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('saveClockEntryToAPI', () => {
  it('BUG evitado: la salida sin cobertura solo completa la tarea después de confirmar el fichaje', async () => {
    const salida = entry({ type: 'salida' });
    const tarea = { weekId: 'week_1', dayKey: 'martes', taskIndex: 0, taskId: 'm1' };
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    expect(await saveClockEntryToAPI(salida, tarea)).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await retryPendingClockEntries();

    expect(global.fetch.mock.calls[1][1]).toMatchObject({ method: 'POST', body: JSON.stringify(salida) });
    expect(global.fetch.mock.calls[2][0]).toMatch(/\/weeks\/week_1\/tasks$/);
    expect(JSON.parse(global.fetch.mock.calls[2][1].body)).toMatchObject({ completed: true, taskId: 'm1' });
    expect(getPendingClockEntriesSnapshot()).toEqual([]);
  });

  it('si el servidor responde OK, no encola nada y devuelve el documento guardado', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => entry({ _id: 'mongo1' }) });
    const result = await saveClockEntryToAPI(entry());
    expect(result).toMatchObject({ _id: 'mongo1' });
    expect(getPendingClockEntriesSnapshot()).toEqual([]);
  });

  it('si el fetch falla (sin cobertura), encola el fichaje en vez de perderlo y devuelve null', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const result = await saveClockEntryToAPI(entry({ id: 'e2' }));
    expect(result).toBeNull();
    expect(getPendingClockEntriesSnapshot()).toEqual([entry({ id: 'e2' })]);
  });

  it('si el servidor responde con error (500), también lo encola', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    const result = await saveClockEntryToAPI(entry({ id: 'e3' }));
    expect(result).toBeNull();
    expect(getPendingClockEntriesSnapshot().map(e => e.id)).toEqual(['e3']);
  });

  it('BUG evitado: un fichaje que el servidor rechaza (400, 413) no se encola como si no hubiera red: devuelve el motivo', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: 'La fecha del fichaje está en el futuro' }) });
    expect(await saveClockEntryToAPI(entry({ id: 'r1' }))).toEqual({ rechazado: 'La fecha del fichaje está en el futuro' });
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 413, json: async () => { throw new Error('HTML'); } });
    expect((await saveClockEntryToAPI(entry({ id: 'r2' }))).rechazado).toMatch(/413/);
    expect(getPendingClockEntriesSnapshot()).toEqual([]);
  });

  it('un 401 que no es por el enlace personal (o un 429) sí se encola para reintentarlo', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: 'otra cosa' }) });
    expect(await saveClockEntryToAPI(entry({ id: 'r3' }))).toBeNull();
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 429 });
    expect(await saveClockEntryToAPI(entry({ id: 'r4' }))).toBeNull();
    expect(getPendingClockEntriesSnapshot().map(e => e.id)).toEqual(['r3', 'r4']);
  });

  it('no encola el mismo fichaje dos veces si falla repetidamente', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'e4' }));
    await saveClockEntryToAPI(entry({ id: 'e4' }));
    expect(getPendingClockEntriesSnapshot()).toHaveLength(1);
  });
});

describe('retryPendingClockEntries', () => {
  it('reintenta cada fichaje pendiente; los que se guardan salen de la cola', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'e5' }));
    expect(getPendingClockEntriesSnapshot()).toHaveLength(1);

    // Ahora sí hay cobertura: el servidor (idempotente por id, ver
    // clock.routes.js) confirma el guardado.
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => entry({ id: 'e5' }) });
    const synced = await retryPendingClockEntries();

    expect(synced.map(e => e.id)).toEqual(['e5']);
    expect(getPendingClockEntriesSnapshot()).toEqual([]);
  });

  it('los que siguen fallando se quedan en la cola (no se pierden)', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'e6' }));

    const synced = await retryPendingClockEntries();

    expect(synced).toEqual([]);
    expect(getPendingClockEntriesSnapshot().map(e => e.id)).toEqual(['e6']);
  });

  it('BUG evitado: un pendiente que el servidor rechaza para siempre sale de la cola (antes se reintentaba cada 20 s sin fin)', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'viejo' }));
    await saveClockEntryToAPI(entry({ id: 'sinEnlace' }));
    await saveClockEntryToAPI(entry({ id: 'caido' }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const respuestas = {
      viejo: { ok: false, status: 400, json: async () => ({ error: 'Fichaje demasiado antiguo' }) },
      sinEnlace: { ok: false, status: 401, json: async () => ({ codigo: 'ENLACE_REQUERIDO', error: 'Usa tu enlace' }) },
      caido: { ok: false, status: 503, json: async () => ({}) },
    };
    global.fetch = vi.fn(async (url, { body }) => respuestas[JSON.parse(body).id]);
    expect(await retryPendingClockEntries()).toEqual([]);
    expect(getPendingClockEntriesSnapshot().map(e => e.id)).toEqual(['sinEnlace', 'caido']);
  });

  it('BUG evitado: una salida sin cobertura que llega tras anular los enlaces espera en la cola y entra al abrir el enlace nuevo (no se pierde)', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'salida', type: 'salida' }));
    // El admin anuló los enlaces y exige el enlace personal: el viejo ya no vale.
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ codigo: 'ENLACE_REQUERIDO', error: 'Usa tu enlace' }) });
    await retryPendingClockEntries();
    expect(getPendingClockEntriesSnapshot().map(e => e.id)).toEqual(['salida']);
    // Abre su enlace nuevo: el siguiente reintento lo lleva y el servidor lo acepta.
    guardarTokenTrabajador('Carlos', 'firma.nueva');
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => entry({ id: 'salida' }) });
    expect((await retryPendingClockEntries()).map(e => e.id)).toEqual(['salida']);
    expect(global.fetch.mock.calls[0][1].headers['X-Enlace']).toBe('firma.nueva');
    expect(getPendingClockEntriesSnapshot()).toEqual([]);
  });

  it('BUG evitado: un fichaje que entra en la cola MIENTRAS se reintenta no se pierde al acabar el reintento', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'E1' }));
    // El reintento de E1 se queda esperando; mientras, Ana ficha la salida sin red.
    let soltar;
    global.fetch = vi.fn(() => new Promise((resolve) => { soltar = resolve; }));
    const reintento = retryPendingClockEntries();
    await vi.waitFor(() => expect(soltar).toBeTypeOf('function'));
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'S1', type: 'salida' }));
    soltar({ ok: true, json: async () => entry({ id: 'E1' }) });
    expect((await reintento).map(e => e.id)).toEqual(['E1']);
    expect(getPendingClockEntriesSnapshot().map(e => e.id)).toEqual(['S1']);
  });

  it('con la cola vacía, no hace ninguna petición', async () => {
    global.fetch = vi.fn();
    const synced = await retryPendingClockEntries();
    expect(synced).toEqual([]);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('leer los fichajes: con qué se piden y qué deja ver el servidor', () => {
  const responde = (lista, lectura) => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => lista, headers: { get: (c) => (c === 'X-Lectura' ? lectura : null) } });
  };
  const tokenCon = (cuerpo) => `${btoa(JSON.stringify(cuerpo)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.firma`;

  it('sin sesión ni enlace no manda cabeceras (la petición de siempre); un servidor que no dice nada = todos', async () => {
    responde([entry({ id: 'a' })], null);
    await fetchClockEntriesFromAPI();
    expect(fetch.mock.calls[0][1].headers).toBeUndefined();
    expect(accesoAFichajes()).toBe('todos');
    await fetchClockEntryChangesFromAPI('2026-09-19T08:00:00.000Z');
    expect(fetch.mock.calls[1][1].headers).toBeUndefined();
  });

  it('el trabajador los pide con su enlace personal y la app sabe si le han dado solo los suyos', async () => {
    const enlace = tokenCon({ role: 'trabajador', w: 'carlos-gula', exp: Date.now() + 60000 });
    guardarTokenTrabajador('Carlos', enlace);
    responde([entry({ id: 'suyo' })], 'propios');
    expect(await fetchClockEntriesFromAPI('Carlos')).toHaveLength(1);
    expect(fetch.mock.calls[0][1].headers).toEqual({ 'X-Enlace': enlace });
    expect(accesoAFichajes()).toBe('propios');
    await fetchClockEntryChangesFromAPI('2026-09-19T08:00:00.000Z', 'Carlos');
    expect(fetch.mock.calls[1][1].headers).toEqual({ 'X-Enlace': enlace });
  });

  it('con sesión de admin va la sesión; y «ninguna» deja la copia local vacía (nada de otra gente guardado)', async () => {
    setStoredAdminToken('ADMIN', Date.now() + 60000);
    responde([entry({ id: 'a' })], 'todos');
    await fetchClockEntriesFromAPI();
    expect(fetch.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer ADMIN' });

    cerrarAccesosGuardados();
    responde([], 'ninguna');
    expect(await fetchClockEntriesFromAPI()).toEqual([]);
    expect(accesoAFichajes()).toBe('ninguna');
    expect(JSON.parse(localStorage.getItem('gula_clock_entries_v1'))).toEqual([]);
  });
});

describe('fetchClockEntriesFromAPI (fusión con pendientes)', () => {
  it('no pierde un fichaje pendiente aunque el servidor todavía no lo tenga', async () => {
    // Un fichaje quedó pendiente (sin cobertura al crearlo).
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'e7', workerName: 'Bruno' }));

    // Vuelve la cobertura: el GET normal del polling trae la lista de Mongo,
    // que todavía NO incluye e7 (el POST de sincronización no ha llegado).
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [entry({ id: 'otroFichaje', workerName: 'Diego' })],
    });
    const result = await fetchClockEntriesFromAPI();

    const ids = result.map(e => e.id);
    expect(ids).toContain('e7'); // <- antes de este fix, desaparecía aquí
    expect(ids).toContain('otroFichaje');
  });

  it('una vez que el servidor SÍ tiene el fichaje, no lo duplica desde la cola de pendientes', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await saveClockEntryToAPI(entry({ id: 'e8' }));

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [entry({ id: 'e8' })], // ya sincronizado en el servidor
    });
    const result = await fetchClockEntriesFromAPI();

    expect(result.filter(e => e.id === 'e8')).toHaveLength(1);
  });
});

describe('saveWeeksToAPI (control de concurrencia)', () => {
  it('en éxito, devuelve el cuerpo normal de la respuesta', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { week_3: {} } }) });
    const result = await saveWeeksToAPI({ week_3: {} });
    expect(result).toEqual({ success: true, data: { week_3: {} } });
  });

  it('en 409 (guardado concurrente), devuelve { conflict: true, ... } en vez de null — para que quien llama no lo trate como un fallo cualquiera', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ success: false, conflict: true, message: 'Alguien más lo guardó', data: { week_3: { updatedAt: 'nuevo' } } }),
    });
    const result = await saveWeeksToAPI({ week_3: { updatedAt: 'viejo' } });
    expect(result).toEqual({ conflict: true, message: 'Alguien más lo guardó', data: { week_3: { updatedAt: 'nuevo' } } });
  });

  it('en otro error (500, red caída), sigue devolviendo null como siempre', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    const result = await saveWeeksToAPI({ week_3: {} });
    expect(result).toBeNull();
  });
});

describe('enlace de socias (solo lectura)', () => {
  // Token con la misma forma que los del servidor: cuerpo base64url + firma.
  const tokenCon = (cuerpo) => `${btoa(JSON.stringify(cuerpo)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.firma`;

  it('se guarda con la caducidad que lleva dentro y deja de valer al pasar', () => {
    const t = tokenCon({ role: 'socias', exp: Date.now() + 60000 });
    setStoredSociasToken(t);
    expect(getStoredSociasToken()).toBe(t);
    setStoredSociasToken(tokenCon({ role: 'socias', exp: Date.now() - 1 }));
    expect(getStoredSociasToken()).toBeNull();
  });

  it('las lecturas llevan el enlace de socias si no hay sesión de admin (y la de admin si la hay)', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rol: 'socias' }) });
    const t = tokenCon({ role: 'socias', exp: Date.now() + 60000 });
    setStoredSociasToken(t);
    expect(await comprobarSesionEnAPI()).toBe('socias');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${t}`);
    setStoredAdminToken('ADMIN', Date.now() + 60000);
    await comprobarSesionEnAPI();
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer ADMIN');
  });

  it('comprobarSesionEnAPI: 401 = no vale (null); sin red = no se sabe (undefined, no se cierra nada)', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    expect(await comprobarSesionEnAPI()).toBeNull();
    global.fetch = vi.fn().mockRejectedValue(new Error('sin red'));
    expect(await comprobarSesionEnAPI()).toBeUndefined();
  });

  describe('BUG evitado: una sesión de admin anulada seguía pintando el panel de admin (saldos vacíos, sin poder guardar)', () => {
    const responde = (...estados) => { global.fetch = vi.fn(); estados.forEach(e => fetch.mockResolvedValueOnce(e === 401 ? { ok: false, status: 401 } : { ok: true, json: async () => ({ rol: e }) })); };

    it('si el servidor ya no la acepta, se borra de este navegador y se avisa', async () => {
      setStoredAdminToken('ADMIN', Date.now() + 60000);
      responde(401);
      expect(await revisarAccesoGuardado()).toBe('admin-anulada');
      expect(getStoredAdminToken()).toBeNull();
    });

    it('si queda un enlace de socias que sí vale, se queda en solo lectura con él', async () => {
      setStoredAdminToken('ADMIN', Date.now() + 60000);
      const socias = tokenCon({ role: 'socias', exp: Date.now() + 60000 });
      setStoredSociasToken(socias);
      responde(401, 'socias');
      expect(await revisarAccesoGuardado()).toBe('socias');
      expect(getStoredAdminToken()).toBeNull();
      expect(getStoredSociasToken()).toBe(socias);
      expect(fetch.mock.calls[1][1].headers.Authorization).toBe(`Bearer ${socias}`);
    });

    it('si vale, sin red o sin nada guardado, no se toca nada', async () => {
      global.fetch = vi.fn();
      expect(await revisarAccesoGuardado()).toBe('vale');
      expect(fetch).not.toHaveBeenCalled();
      setStoredAdminToken('ADMIN', Date.now() + 60000);
      responde('admin');
      expect(await revisarAccesoGuardado()).toBe('vale');
      global.fetch = vi.fn().mockRejectedValue(new Error('sin red'));
      expect(await revisarAccesoGuardado()).toBe('vale');
      expect(getStoredAdminToken()).toBe('ADMIN');
    });

    it('un enlace de socias anulado (sin sesión de admin) también se cierra', async () => {
      setStoredSociasToken(tokenCon({ role: 'socias', exp: Date.now() + 60000 }));
      responde(401);
      expect(await revisarAccesoGuardado()).toBe('socias-anulado');
      expect(getStoredSociasToken()).toBeNull();
    });
  });

  it('BUG evitado: sin acceso (401) NO enseña los saldos guardados de otra vez en este navegador', async () => {
    localStorage.setItem('gula_balances_data_v1', JSON.stringify({ workers: [{ id: 'ana', name: 'Ana', breakdown: [{ concept: 'x', amount: 1 }], currentBalance: 1 }] }));
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    const datos = await fetchBalancesFromAPI();
    expect(JSON.stringify(datos)).not.toContain('Ana');
    expect(localStorage.getItem('gula_balances_data_v1')).toBeNull();
  });

  it('cerrar accesos borra sesión de admin, enlace de socias y copia de saldos', () => {
    setStoredAdminToken('ADMIN', Date.now() + 60000);
    setStoredSociasToken(tokenCon({ role: 'socias', exp: Date.now() + 60000 }));
    localStorage.setItem('gula_balances_data_v1', '{}');
    localStorage.setItem('gula_mi_saldo_v1_ana', '{}');
    cerrarAccesosGuardados();
    expect(localStorage.getItem('gula_admin_token_v1')).toBeNull();
    expect(getStoredSociasToken()).toBeNull();
    expect(localStorage.getItem('gula_balances_data_v1')).toBeNull();
    expect(localStorage.getItem('gula_mi_saldo_v1_ana')).toBeNull(); // BUG evitado: antes quedaba la de cada trabajador
  });
});

describe('límite de espera: ninguna petición se queda colgada para siempre', () => {
  // Una petición que nunca contesta: solo termina cuando la app la corta.
  const colgada = () => (url, { signal }) => new Promise((_, rechazar) => {
    signal.addEventListener('abort', () => rechazar(new DOMException('cortada', 'AbortError')));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('BUG evitado: el enlace de socias ya no se queda en "Generando…": a los 15 s se repite una vez y sale', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(colgada()).mockImplementationOnce(colgada())
      .mockImplementationOnce(async () => ({ ok: true, json: async () => ({ token: 't.ok', expiresAt: 1 }) }));
    const pedido = crearTokenSociasEnAPI();
    await vi.advanceTimersByTimeAsync(15 * 1000);
    expect(await pedido).toEqual({ ok: true, token: 't.ok', expiresAt: 1 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('si tampoco contesta la segunda vez, lo dice; "anular" no se repite solo', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(colgada());
    const pedido = crearTokenSociasEnAPI();
    await vi.advanceTimersByTimeAsync(30 * 1000);
    expect(await pedido).toMatchObject({ ok: false, error: expect.stringContaining('no ha respondido') });

    global.fetch = vi.fn(colgada());
    const anular = crearTokenSociasEnAPI({ anularAnteriores: true });
    await vi.advanceTimersByTimeAsync(15 * 1000);
    expect((await anular).ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('un fichaje que se queda colgado acaba en la cola de pendientes (no se pierde ni bloquea)', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(colgada());
    const guardado = saveClockEntryToAPI(entry({ id: 'colgado' }));
    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(await guardado).toBeNull();
    expect(getPendingClockEntriesSnapshot().map(e => e.id)).toEqual(['colgado']);
  });
});

describe('enlace personal del trabajador (ve su saldo)', () => {
  const tokenCon = (cuerpo) => `${btoa(JSON.stringify(cuerpo)).replace(/=+$/, '')}.firma`;

  it('se guarda con SU nombre: en el mismo móvil, otra persona no lo usa', () => {
    const t = tokenCon({ role: 'trabajador', w: 'ana', exp: Date.now() + 60000 });
    guardarTokenTrabajador('Ana', t);
    expect(tokenTrabajador('ana')).toBe(t);
    expect(tokenTrabajador('Luis')).toBeNull();
    olvidarTokenTrabajador();
    expect(tokenTrabajador('Ana')).toBeNull();
  });

  it('caducado no vale; recién abierto se lee del ?t= de su propio enlace', () => {
    guardarTokenTrabajador('Ana', tokenCon({ exp: Date.now() - 1 }));
    expect(tokenTrabajador('Ana')).toBeNull();
    window.history.replaceState({}, '', '/gula-logistics/?worker=Ana&t=de.url');
    expect(tokenTrabajador('Ana')).toBe('de.url');
    expect(tokenTrabajador('Luis')).toBeNull();
    window.history.replaceState({}, '', '/');
  });
});

describe('equipo y tarifas por defecto (de la base)', () => {
  it('fetchRosterFromAPI devuelve el equipo y las tarifas; sin tarifas guardadas, {}', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ workers: [{ name: 'Ana' }], tarifas: { extra: 12 } }) });
    expect(await fetchRosterFromAPI()).toEqual({ workers: [{ name: 'Ana' }], tarifas: { extra: 12 } });
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ workers: [] }) });
    expect(await fetchRosterFromAPI()).toEqual({ workers: [], tarifas: {} });
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    expect(await fetchRosterFromAPI()).toBeNull();
  });

  it('saveTarifasToAPI manda SOLO las tarifas (no toca el equipo), con la sesión de admin, y devuelve las guardadas', async () => {
    setStoredAdminToken('ADMIN', Date.now() + 60000);
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, tarifas: { extra: 12, transporte: 8 } }) });
    expect(await saveTarifasToAPI({ extra: 12, transporte: 8 })).toEqual({ extra: 12, transporte: 8 });
    const [url, opciones] = fetch.mock.calls[0];
    expect(url).toMatch(/\/roster$/);
    expect(opciones.method).toBe('PUT');
    expect(opciones.headers.Authorization).toBe('Bearer ADMIN');
    expect(JSON.parse(opciones.body)).toEqual({ tarifas: { extra: 12, transporte: 8 } });
  });

  it('si el servidor no las acepta (sesión, valores) o no hay red, null', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400 });
    expect(await saveTarifasToAPI({ extra: 999 })).toBeNull();
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await saveTarifasToAPI({ extra: 10 })).toBeNull();
  });
});

