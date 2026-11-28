import { describe, it, expect, vi } from 'vitest';
import { semanasAAnticipar, semanaPorDefecto, siguienteNombre, anticiparSemanas, esBorrador } from './anticipacion';

const semana = (id, name, dateRange, status = 'Operativa Activa') => ({ id, name, meta: { dateRange, status }, team: [{ role: 'x', members: 'y' }], trucks: [{ name: 'Camión Gula' }] });
const SEMANAS = {
  week_3: semana('week_3', 'Semana 3', 'Del 15 al 20 de Septiembre de 2026'),
};
const LUNES_21 = new Date(2026, 8, 21, 11, 0); // lunes: aún cola de la semana 3

describe('semanasAAnticipar', () => {
  it('el lunes 21 (cola de la semana 3) anticipa las semanas del 22 y del 29', () => {
    expect(semanasAAnticipar(SEMANAS, LUNES_21).map(d => `${d.getMonth() + 1}/${d.getDate()}`)).toEqual(['9/22', '9/29']);
  });

  it('no repite las que ya existen (ni como borrador)', () => {
    const conBorrador = { ...SEMANAS, x: semana('x', 'Semana 4', 'Del 22 al 27 de Septiembre de 2026', 'Borrador') };
    expect(semanasAAnticipar(conBorrador, LUNES_21).map(d => d.getDate())).toEqual([29]);
  });

  it('a mitad de semana sigue mirando 2 semanas por delante', () => {
    expect(semanasAAnticipar(SEMANAS, new Date(2026, 8, 17)).map(d => d.getDate())).toEqual([22, 29]);
  });
});

describe('semanaPorDefecto', () => {
  const con = { ...SEMANAS, b: semana('b', 'Semana 4', 'Del 22 al 27 de Septiembre de 2026', 'Borrador') };
  it('nunca elige un borrador, aunque sea la semana en curso', () => {
    expect(semanaPorDefecto(con, new Date(2026, 8, 23))).toBe('week_3'); // la última ya empezada que no es borrador
  });
  it('elige la semana cuyo rango contiene hoy (con su lunes de cola) y, aceptada, pasa a ser la de hoy', () => {
    expect(semanaPorDefecto(SEMANAS, new Date(2026, 8, 21))).toBe('week_3');
    const aceptada = { ...SEMANAS, b: semana('b', 'Semana 4', 'Del 22 al 27 de Septiembre de 2026') };
    expect(semanaPorDefecto(aceptada, new Date(2026, 8, 23))).toBe('b');
    expect(semanaPorDefecto(aceptada, new Date(2026, 8, 28))).toBe('b'); // lunes de cola de la 4
  });
  describe('cuando la semana en curso ya ha terminado (lunes de cola)', () => {
    const conCola = (dateRange, status) => ({
      ...semana('week_3', 'Semana 3', dateRange, status),
      schedule: {},
      sundayMonday: { tasks: [{ text: 'Devolución', timeFrame: '11:30-12:30', targetDay: 'Lunes', assigned: ['Ana'] }] },
    });
    const dosSemanas = (status4 = 'Operativa Activa') => ({ week_3: conCola('Del 15 al 20 de Septiembre de 2026'), b: semana('b', 'Semana 4', 'Del 22 al 27 de Septiembre de 2026', status4) });

    it('BUG evitado: el lunes por la noche, con la semana 3 terminada, al refrescar se abre la semana 4 (no la 3)', () => {
      expect(semanaPorDefecto(dosSemanas(), new Date(2026, 8, 21, 20, 27))).toBe('b');
    });

    it('el lunes por la mañana, con tareas de la cola aún por hacer, sigue siendo la semana 3', () => {
      expect(semanaPorDefecto(dosSemanas(), new Date(2026, 8, 21, 10, 0))).toBe('week_3');
      expect(semanaPorDefecto(dosSemanas(), new Date(2026, 8, 21, 13, 0))).toBe('week_3'); // termina 12:30 + 45 min
      expect(semanaPorDefecto(dosSemanas(), new Date(2026, 8, 21, 13, 20))).toBe('b');
    });

    it('por persona: a quien ya no le queda nada en la cola se le abre la siguiente aunque otros sigan', () => {
      const semanas = dosSemanas();
      semanas.week_3.sundayMonday.tasks.push({ text: 'Limpieza', timeFrame: '13:30-20:00', targetDay: 'Lunes', assigned: ['Luis'] });
      const lunes = new Date(2026, 8, 21, 14, 0);
      expect(semanaPorDefecto(semanas, lunes)).toBe('week_3');
      expect(semanaPorDefecto(semanas, lunes, 'Ana')).toBe('b');
      expect(semanaPorDefecto(semanas, lunes, 'Luis')).toBe('week_3');
    });

    it('un domingo (semana aún en curso) nunca salta a la siguiente', () => {
      expect(semanaPorDefecto(dosSemanas(), new Date(2026, 8, 20, 23, 0))).toBe('week_3');
    });

    it('si la siguiente es un borrador o no existe, se queda en la que acaba de terminar', () => {
      expect(semanaPorDefecto(dosSemanas('Borrador'), new Date(2026, 8, 21, 20, 0))).toBe('week_3');
      expect(semanaPorDefecto({ week_3: dosSemanas().week_3 }, new Date(2026, 8, 21, 20, 0))).toBe('week_3');
    });

    it('si la siguiente empieza dentro de más de 3 días, no se adelanta', () => {
      const lejana = { week_3: conCola('Del 15 al 20 de Septiembre de 2026'), c: semana('c', 'Semana 6', 'Del 6 al 11 de Octubre de 2026') };
      expect(semanaPorDefecto(lejana, new Date(2026, 8, 21, 20, 0))).toBe('week_3');
    });
  });
  it('sin semanas legibles devuelve null (se conserva la actual)', () => {
    expect(semanaPorDefecto({ a: semana('a', 'X', 'fechas raras') }, LUNES_21)).toBeNull();
  });
});

describe('siguienteNombre / esBorrador', () => {
  it('numera a partir del mayor existente', () => {
    expect(siguienteNombre(SEMANAS)).toBe('Semana 4');
    expect(siguienteNombre(SEMANAS, 1)).toBe('Semana 5');
    expect(siguienteNombre({})).toBe('Semana 1');
    expect(esBorrador({ meta: { status: 'Borrador' } })).toBe(true);
    expect(esBorrador(SEMANAS.week_3)).toBe(false);
  });
});

describe('anticiparSemanas', () => {
  const apuntes = [
    { id: '1', fecha: '2026-09-22', tipo: 'corporativo', titulo: 'EVENTO X', pax: 40, hora: '11:00' },
    // la semana del 29 no tiene nada
  ];
  const roster = [{ name: 'Bruno', role: 'Conductor Flota' }, { name: 'Carlos', role: 'Conductor Flota' }, { name: 'Óscar', role: 'Jefe de Logística' }, { name: 'Lara', role: 'Limpieza' }, { name: 'Nico', role: 'Limpieza' }];

  it('guarda los criterios elegidos en el generador y asigna solo a ese equipo', async () => {
    const leerApuntes = vi.fn().mockResolvedValue({ configurado: true, apuntes });
    const crearBorrador = vi.fn().mockResolvedValue({ ok: true });
    const reparto = { personasElegidas: ['Carlos'], maxPersonasLogistica: 2 };
    await anticiparSemanas({ semanas: SEMANAS, hoy: LUNES_21, roster, leerApuntes, crearBorrador, reparto });
    const [, week] = crearBorrador.mock.calls[0];
    expect(week.meta).toMatchObject({ personasElegidas: ['Carlos'], limites: { maxPersonasLogistica: 2 } });
    const personas = Object.values(week.schedule).flatMap(d => d.tasks.flatMap(t => t.assigned));
    expect(new Set(personas)).toEqual(new Set(['Carlos']));
  });

  it('crea SOLO los borradores de semanas con eventos, con id determinista y nombre siguiente', async () => {
    const leerApuntes = vi.fn().mockResolvedValue({ configurado: true, apuntes });
    const crearBorrador = vi.fn().mockResolvedValue({ ok: true });
    const r = await anticiparSemanas({ semanas: SEMANAS, hoy: LUNES_21, roster, leerApuntes, crearBorrador });

    expect(leerApuntes).toHaveBeenCalledWith('2026-09-22', '2026-10-12'); // incluye el calendario de la semana que abastece el último lunes
    expect(r.estado).toBe('ok');
    expect(r.creadas.map(c => [c.weekId, c.name])).toEqual([['week_auto_2026-09-22', 'Semana 4']]);
    expect(r.omitidas).toHaveLength(1); // la del 29: sin eventos
    const [weekId, week, reemplazar] = crearBorrador.mock.calls[0];
    expect(weekId).toBe('week_auto_2026-09-22');
    expect(week.meta.status).toBe('Borrador');
    expect(week.trucks.map(t => t.name)).toEqual(SEMANAS.week_3.trucks.map(t => t.name)); // camiones de la última semana aceptada
    expect(week.team).toBeUndefined(); // el equipo sale de /api/roster, no de un texto copiado de semana en semana
    expect(reemplazar).toBe(false);
  });

  it('sin calendario configurado no hace nada ni falla', async () => {
    const crearBorrador = vi.fn();
    const r = await anticiparSemanas({ semanas: SEMANAS, hoy: LUNES_21, roster, leerApuntes: vi.fn().mockResolvedValue({ configurado: false, apuntes: [] }), crearBorrador });
    expect(r.estado).toBe('no-configurado');
    expect(crearBorrador).not.toHaveBeenCalled();
  });

  it('un error al leer el calendario se devuelve, no se crea nada', async () => {
    const crearBorrador = vi.fn();
    const r = await anticiparSemanas({ semanas: SEMANAS, hoy: LUNES_21, roster, leerApuntes: vi.fn().mockResolvedValue({ error: 'HTTP 502', apuntes: [] }), crearBorrador });
    expect(r).toMatchObject({ estado: 'error', error: 'HTTP 502' });
    expect(crearBorrador).not.toHaveBeenCalled();
  });

  it('si el servidor dice que ya existe (otra sesión se adelantó) lo respeta y sigue', async () => {
    const r = await anticiparSemanas({
      semanas: SEMANAS, hoy: LUNES_21, roster,
      leerApuntes: vi.fn().mockResolvedValue({ configurado: true, apuntes }),
      crearBorrador: vi.fn().mockResolvedValue({ ok: false, existe: true, status: 409 }),
    });
    expect(r.creadas).toHaveLength(0);
    expect(r.omitidas.some(o => o.motivo === 'ya existe')).toBe(true);
  });

  it('regenerar un borrador: inicios forzados y reemplazar:true', async () => {
    const crearBorrador = vi.fn().mockResolvedValue({ ok: true });
    await anticiparSemanas({
      semanas: { ...SEMANAS, x: semana('x', 'Semana 4', 'Del 22 al 27 de Septiembre de 2026', 'Borrador') }, hoy: LUNES_21, roster,
      leerApuntes: vi.fn().mockResolvedValue({ configurado: true, apuntes }), crearBorrador,
      inicios: [new Date(2026, 8, 22)], reemplazar: true, idsForzados: { '2026-09-22': 'week_x' },
    });
    expect(crearBorrador.mock.calls[0][2]).toBe(true);
    expect(crearBorrador.mock.calls[0][0]).toBe('week_x'); // conserva el id del borrador que regenera
  });

  it('regenerar conserva lo que el admin dijo de esa semana (disponibilidad y límites)', async () => {
    const regla = { id: 'r1', persona: 'Ana', dia: 'jueves', tipo: 'no' };
    const borrador = semana('x', 'Semana 4', 'Del 22 al 27 de Septiembre de 2026', 'Borrador');
    borrador.meta = { ...borrador.meta, disponibilidad: [regla], limites: { maxHorasDia: 10, descansoMinHoras: 11 } };
    const crearBorrador = vi.fn().mockResolvedValue({ ok: true });
    await anticiparSemanas({
      semanas: { ...SEMANAS, x: borrador }, hoy: LUNES_21, roster,
      leerApuntes: vi.fn().mockResolvedValue({ configurado: true, apuntes }), crearBorrador,
      inicios: [new Date(2026, 8, 22)], reemplazar: true, idsForzados: { '2026-09-22': 'x' },
    });
    const guardada = crearBorrador.mock.calls[0][1];
    expect(guardada.meta.disponibilidad).toEqual([regla]);
    expect(guardada.meta.limites).toEqual({ maxHorasDia: 10, descansoMinHoras: 11 });
  });
});
