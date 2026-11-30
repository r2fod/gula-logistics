import { describe, it, expect } from 'vitest';
import { anadirAlPlanning, eventosQueFaltan, fechasParaCalendario, mismoEvento } from './actualizarDesdeCalendario';
import { tareasDelPlanning } from './optimizadorPlanning';
import { generarBorrador } from './weekGenerator';

// Equipo y calendario FICTICIOS con la misma forma que los reales.
const EQUIPO = [
  { name: 'Bruno', role: 'Conductor Flota (Veterano)' },
  { name: 'Carlos', role: 'Conductor Flota (Veterano)' },
  { name: 'Diego', role: 'Conductor & Backup' },
  { name: 'Elena', role: 'Ayudante Logística / Prepara Eventos / Verifica Checklist' },
  { name: 'Rafael', role: 'Apoyo Logística & Prep' },
  { name: 'Lara', role: 'Gula Limpieza Eventos' },
  { name: 'Óscar', role: 'Jefe de Logística' },
];

// Semana del 6 al 11 de octubre con la boda del miércoles ya planificada.
const semana = () => ({
  id: 'week_1',
  meta: { dateRange: 'Del 6 al 11 de Octubre de 2026', status: 'Operativa Activa' },
  trucks: [{ name: 'Camión Gula' }],
  events: [{ name: 'Boda Ana y Luis', pax: 120 }],
  schedule: {
    martes: { title: 'Martes 6', tasks: [] },
    miercoles: {
      title: 'Miércoles 7',
      tasks: [
        { id: 'mi1', text: 'Boda Ana y Luis - Carga de material', timeFrame: '09:00 - 11:00', assigned: ['Bruno', 'Carlos'], event: 'Boda Ana y Luis', completed: true },
        { id: 'mi2', text: 'Boda Ana y Luis - Descarga + Montaje Estructura', timeFrame: '11:00 - 14:00', assigned: ['Bruno', 'Carlos'], event: 'Boda Ana y Luis' },
      ],
    },
    jueves: { title: 'Jueves 8', tasks: [] },
    viernes: { title: 'Viernes 9', tasks: [] },
  },
  saturdaySpecial: { title: 'Sábado 10', weddings: [] },
  sundayMonday: { title: 'Domingo 11 & Lunes 12', tasks: [] },
});

const APUNTES = [
  { id: '1', fecha: '2026-10-07', tipo: 'boda', titulo: 'Boda Ana y Luis', pax: 120, hora: '19:00' }, // ya está
  { id: '2', fecha: '2026-10-08', hasta: '2026-10-09', tipo: 'produccion', titulo: 'Produ Faro', pax: 40, hora: '13:00' },
  { id: '3', fecha: '2026-10-07', tipo: 'tarea', titulo: 'Visita técnica' }, // no es un evento
];
const AHORA = new Date(2026, 9, 5, 10);

describe('actualizar el planning desde el calendario', () => {
  it('encuentra lo que el calendario tiene y la semana no (la producción, cada día), y deja fuera lo que ya está', () => {
    const r = eventosQueFaltan(semana(), APUNTES, { equipo: EQUIPO, ahora: AHORA });
    expect(r.faltan.map(e => `${e.nombre}: ${e.fechas.join(', ')}`)).toEqual(['Produ Faro: 2026-10-08, 2026-10-09']);
    const [produ] = r.faltan;
    expect(produ.pax).toBe(40);
    expect(produ.tareas.map(t => `${t.dia} ${t.tarea.text}`)).toEqual(expect.arrayContaining([
      'jueves Produ Faro - Carga de material', 'viernes Produ Faro - Recogida y vuelta a base',
    ]));
    expect(produ.tareas.every(t => t.tarea.event === 'Produ Faro' || /Faro/.test(t.tarea.text || t.tarea.details))).toBe(true);
    expect(r.avisos.every(a => /Produ Faro/.test(a))).toBe(true); // solo avisos de lo propuesto
  });

  it('BUG evitado: también propone los recados del calendario que faltan (antes solo eventos); los que ya están, el alquiler continuo y lo que no es recado, no', () => {
    const s = semana();
    s.schedule.miercoles.tasks.push({ id: 'mi3', text: 'Logística Preparación - Recoger camión Sur', timeFrame: '08:00 - 09:00', assigned: [] });
    const recados = [
      { id: 'r1', fecha: '2026-10-06', tipo: 'recogida', titulo: 'recoger furgo por la tarde, recoger generador 17:00' },
      { id: 'r2', fecha: '2026-10-07', tipo: 'recogida', titulo: 'Recoger camión Sur' }, // ya está
      { id: 'r3', fecha: '2026-09-01', hasta: '2026-12-01', tipo: 'recogida', titulo: 'Camión Norte' }, // alquiler continuo
      { id: 'r4', fecha: '2026-10-08', hasta: '2026-10-09', tipo: 'recogida', titulo: 'Proveedor recoger 105 sillas' }, // recado de dos días: el primero
    ];
    const r = eventosQueFaltan(s, [APUNTES[0], APUNTES[2], ...recados], { equipo: EQUIPO, ahora: AHORA });
    expect(r.faltan.map(e => `${e.tipo}: ${e.nombre}`)).toEqual(['recogida: recoger furgo por la tarde, recoger generador', 'recogida: Proveedor recoger 105 sillas']);
    expect(r.faltan[0].tareas.map(t => `${t.dia} ${t.tarea.timeFrame} ${t.tarea.text}`)).toEqual(['martes 17:00 - 18:00 Logística Preparación - recoger furgo por la tarde, recoger generador']);
    expect(r.faltan[1].tareas.map(t => t.dia)).toEqual(['jueves']);
  });

  it('una producción que ya tiene su día en el planning solo propone los días que faltan', () => {
    const s = semana();
    s.events.push({ name: 'Produ Faro', pax: 40 });
    s.schedule.jueves.tasks.push({ id: 'j1', text: 'Produ Faro - Carga de material', timeFrame: '10:00 - 11:00', assigned: [], event: 'Produ Faro' });
    const r = eventosQueFaltan(s, APUNTES, { equipo: EQUIPO, ahora: AHORA });
    expect(r.faltan.map(e => e.fechas)).toEqual([['2026-10-09']]);
    expect(r.faltan[0].tareas.filter(t => t.dia === 'jueves').map(t => t.tarea.text)).toEqual([expect.stringMatching(/Carga de material/)]); // ese día ya está
    expect(r.faltan[0].tareas.filter(t => t.dia === 'viernes').length).toBeGreaterThan(0);
  });

  it('BUG evitado: un evento que pasa de «posible» a confirmado en el calendario no se vuelve a añadir', () => {
    const conDuda = semana();
    conDuda.schedule.jueves.tasks = [
      { id: 'j1', text: 'Evento Posible Cena Faro - Carga de material', timeFrame: '09:00 - 11:00', assigned: ['Bruno'], event: 'Evento Posible Cena Faro' },
    ];
    const confirmado = [{ id: '9', fecha: '2026-10-08', tipo: 'corporativo', titulo: 'Cena Faro', pax: 40, hora: '20:00' }];
    expect(eventosQueFaltan(conDuda, confirmado, { equipo: EQUIPO, ahora: AHORA }).faltan).toEqual([]);
    expect(mismoEvento('Evento Cena Faro (por confirmar)', 'Evento Cena Faro')).toBe(true);
    expect(mismoEvento('Boda Provisional Ana', 'Boda Ana')).toBe(true);
    expect(mismoEvento('Evento Posible Cena Faro', 'Evento Merienda Faro')).toBe(false);
  });

  it('BUG evitado: un recado del sábado se propone con su tarea y, una vez añadido, no vuelve a salir', () => {
    const recado = [{ id: '9', fecha: '2026-10-10', tipo: 'recogida', titulo: 'Recoger sillas 10:00' }];
    const primera = eventosQueFaltan(semana(), recado, { equipo: EQUIPO, ahora: AHORA });
    expect(primera.faltan.map(e => e.tareas.length)).toEqual([1]);
    const anadida = anadirAlPlanning(semana(), primera.faltan[0].tareas, primera.faltan);
    expect(eventosQueFaltan(anadida, recado, { equipo: EQUIPO, ahora: AHORA }).faltan).toEqual([]);
    // Las guardadas antes del arreglo no llevan su origen: se reconocen por título, día y hora.
    delete anadida.saturdaySpecial.weddings[0].recadosCalendario;
    expect(eventosQueFaltan(anadida, recado, { equipo: EQUIPO, ahora: AHORA }).faltan).toEqual([]);
  });

  it('BUG evitado: conserva recados con el mismo título en otros días o a otra hora', () => {
    const s = semana();
    s.schedule.martes.tasks.push({ id: 'm1', text: 'Logística Preparación - Recoger cajas', timeFrame: '09:00 - 10:00' });
    const recado = (id, fecha, hora) => ({ id, fecha, hora, titulo: 'Recoger cajas', tipo: 'recogida' });
    const apuntes = [recado('r1', '2026-10-06', '09:00'), recado('r2', '2026-10-06', '11:00'), recado('r3', '2026-10-08', '11:00')];
    const opciones = { equipo: EQUIPO, ahora: AHORA };
    const r = eventosQueFaltan(s, apuntes, opciones);
    expect(r.faltan.map(e => e.tareas.map(t => [t.dia, t.tarea.timeFrame]))).toEqual([
      [['martes', '11:00 - 12:00']], [['jueves', '11:00 - 12:00']],
    ]);
    const guardada = anadirAlPlanning(s, r.faltan.flatMap(e => e.tareas), r.faltan);
    expect(eventosQueFaltan(guardada, apuntes, opciones).faltan).toEqual([]);
  });

  it('BUG evitado: un nombre que empieza por otro no oculta un evento distinto', () => {
    const s = semana();
    s.events = [{ name: 'Boda Ana', pax: 40 }];
    const apuntes = [
      { id: 'b1', fecha: '2026-10-08', tipo: 'boda', titulo: 'Boda Anabel', pax: 60 },
      { id: 'b2', fecha: '2026-10-08', tipo: 'boda', titulo: 'Boda Anabela', pax: 60 },
    ];
    const r = eventosQueFaltan(s, apuntes, { equipo: EQUIPO, ahora: AHORA });
    expect(r.faltan.map(e => e.nombre)).toEqual(['Boda Anabel', 'Boda Anabela']);
  });

  it('BUG evitado: la limpieza del vehículo no equivale al servicio de rodaje de ese día', () => {
    const s = semana();
    s.schedule.viernes.tasks.push({ id: 'v1', text: 'Produ Faro - Limpieza del vehículo', timeFrame: '09:00 - 09:30', event: 'Produ Faro' });
    const { faltan } = eventosQueFaltan(s, APUNTES, { equipo: EQUIPO, ahora: AHORA });
    expect(faltan[0].fechas).toEqual(['2026-10-08', '2026-10-09']);
    expect(faltan[0].tareas.filter(t => /Limpieza del vehículo/.test(t.tarea.text || t.tarea.details))).toHaveLength(2);
  });

  it('BUG evitado: las fases marcadas con la fecha del servicio no duplican ni ocultan el rodaje aunque pasen a otro día', () => {
    const jueves = { fecha: '2026-10-08', tipo: 'produccion', titulo: 'Rodaje Olmo', pax: 40, hora: '22:00' };
    const viernes = { ...jueves, fecha: '2026-10-09', hora: '13:00' };
    const { week } = generarBorrador({ inicio: new Date(2026, 9, 6), apuntes: [jueves], roster: EQUIPO, ahora: AHORA });
    expect(week.schedule.viernes.tasks).toContainEqual(expect.objectContaining({ text: 'Rodaje Olmo - Limpieza del vehículo', fechaServicio: jueves.fecha }));
    const { faltan } = eventosQueFaltan(week, [jueves, viernes], { equipo: EQUIPO, ahora: AHORA });
    expect(faltan.map(e => e.fechas)).toEqual([[viernes.fecha]]);
    const actualizada = anadirAlPlanning(week, faltan.flatMap(e => e.tareas), faltan);
    expect(eventosQueFaltan(actualizada, [jueves, viernes], { equipo: EQUIPO, ahora: AHORA }).faltan).toEqual([]);
  });

  it('BUG evitado: al añadir desde el calendario se respeta el equipo elegido para la semana', () => {
    const s = semana();
    s.meta.personasElegidas = ['Bruno'];
    const { faltan } = eventosQueFaltan(s, APUNTES, { equipo: EQUIPO, ahora: AHORA });
    const asignados = faltan.flatMap(e => e.tareas.flatMap(t => t.tarea.assigned || []));
    expect(asignados.length).toBeGreaterThan(0);
    expect(new Set(asignados)).toEqual(new Set(['Bruno']));
  });

  it('nombres parecidos cuentan como el mismo evento; distintos, no', () => {
    expect(mismoEvento('Boda Ana', 'Boda Ana y Luis')).toBe(true);
    expect(mismoEvento('Ana y Luis', 'Boda Ana y Luis')).toBe(true);
    expect(mismoEvento('Evento Eva y Pau Casa en Olmo?', 'Evento Eva y Pau Casa en Olmo')).toBe(true);
    expect(mismoEvento('Boda Ana y Luis', 'Boda Eva y Pau')).toBe(false);
    expect(mismoEvento('', 'Boda Ana')).toBe(false);
  });

  it('sin nada nuevo en el calendario, nada que añadir; sin fechas legibles, error', () => {
    expect(eventosQueFaltan(semana(), APUNTES.slice(0, 1), { equipo: EQUIPO, ahora: AHORA })).toEqual({ faltan: [], avisos: [], cambios: [] });
    expect(eventosQueFaltan({ meta: { dateRange: '' } }, APUNTES, { ahora: AHORA }).error).toMatch(/fechas/);
  });

  it('las tareas nuevas no ponen a nadie a la vez que en lo que ya tiene asignado', () => {
    const s = semana();
    // Todo el equipo de carga ocupado el jueves por la mañana en otra tarea ya planificada.
    s.schedule.jueves.tasks.push({ id: 'j1', text: 'Logística Preparación - Inventario', timeFrame: '07:00 - 15:00', assigned: ['Bruno', 'Carlos', 'Diego', 'Rafael'] });
    const { faltan } = eventosQueFaltan(s, APUNTES, { equipo: EQUIPO, ahora: AHORA });
    const delJuevesPorLaManana = faltan[0].tareas.filter(t => t.dia === 'jueves' && t.tarea.timeFrame < '15:00');
    expect(delJuevesPorLaManana.length).toBeGreaterThan(0);
    delJuevesPorLaManana.forEach(t => expect(t.tarea.assigned.some(p => ['Bruno', 'Carlos', 'Diego', 'Rafael'].includes(p))).toBe(false));
  });

  it('añadir NO toca lo que ya había (texto, gente, posición) y pone ids libres y el pax', () => {
    const base = semana();
    const { faltan } = eventosQueFaltan(base, APUNTES, { equipo: EQUIPO, ahora: AHORA });
    const nueva = anadirAlPlanning(base, faltan[0].tareas, faltan);
    expect(nueva.schedule.miercoles.tasks.slice(0, 2)).toEqual(base.schedule.miercoles.tasks);
    expect(base.schedule.jueves.tasks).toEqual([]); // la original no cambia
    const ids = nueva.schedule.jueves.tasks.map(t => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach(id => expect(id).toMatch(/^j\d+$/));
    expect(nueva.events).toEqual([{ name: 'Boda Ana y Luis', pax: 120 }, { name: 'Produ Faro', pax: 40 }]);
    expect(nueva.meta).toEqual({
      ...base.meta,
      eventosParaAlquiler: [{ nombre: 'Produ Faro', tipo: 'produccion', pax: 40 }],
    });
    // Lo que había conserva su gente.
    const antes = tareasDelPlanning(base);
    const despues = tareasDelPlanning(nueva);
    antes.forEach(t => expect(despues.find(d => d.clave === t.clave).asignados).toEqual(t.asignados));
  });

  it('un id ya usado en el día no se repite', () => {
    const s = semana();
    s.schedule.jueves.tasks = [{ id: 'j2', text: 'Logística Carga - X', timeFrame: '07:00 - 08:00', assigned: [] }];
    const nueva = anadirAlPlanning(s, [{ lista: 'jueves', tarea: { id: 'j1', text: 'Produ Faro - Carga de material' } }, { lista: 'jueves', tarea: { id: 'j2', text: 'Produ Faro - Descarga' } }]);
    expect(nueva.schedule.jueves.tasks.map(t => t.id)).toEqual(['j2', 'j3', 'j4']);
  });

  it('pide el calendario de martes a lunes (la cola)', () => {
    expect(fechasParaCalendario(semana(), AHORA)).toEqual({ desde: '2026-10-06', hasta: '2026-10-12' });
    expect(fechasParaCalendario({ meta: {} }, AHORA)).toBeNull();
  });
});

describe('aviso de eventos que han cambiado de día en el calendario', () => {
  const cena = { id: '1', fecha: '2026-10-08', tipo: 'corporativo', titulo: 'Cena Faro', pax: 40, hora: '20:00' };
  const conLaCena = () => {
    const r = eventosQueFaltan(semana(), [cena], { equipo: EQUIPO, ahora: AHORA });
    return anadirAlPlanning(semana(), r.faltan[0].tareas, r.faltan);
  };
  const boda = APUNTES[0];
  const cambios = (planning, apuntes) => eventosQueFaltan(planning, apuntes, { equipo: EQUIPO, ahora: AHORA }).cambios || [];

  it('BUG evitado: si un evento pasa a otro día se avisa, sin tocar sus tareas', () => {
    const planning = conLaCena();
    const antes = JSON.stringify(planning);
    expect(cambios(planning, [boda, { ...cena, fecha: '2026-10-09' }]))
      .toEqual(['Evento Cena Faro: en el calendario es el viernes 9 y en el planning sigue el jueves 8.']);
    expect(JSON.stringify(planning)).toBe(antes);
  });

  it('sin cambios en el calendario no avisa de nada', () => {
    expect(cambios(conLaCena(), [boda, cena])).toEqual([]);
  });

  it('BUG evitado: si deja de estar en la semana (otra semana, anulado u otro nombre) también avisa', () => {
    expect(cambios(conLaCena(), [boda])).toEqual([
      'Evento Cena Faro: el planning lo tiene el jueves 8, pero esta semana ya no está en el calendario (movido de semana, anulado o con otro nombre).',
    ]);
  });

  it('BUG evitado: en las tareas sin fecha guardada se mira el día del montaje, no el de la carga', () => {
    expect(cambios(semana(), [boda])).toEqual([]);
    expect(cambios(semana(), [{ ...boda, fecha: '2026-10-09' }]))
      .toEqual(['Boda Ana y Luis: en el calendario es el viernes 9 y en el planning sigue el miércoles 7.']);
  });

  it('un día que se quita de una producción se avisa', () => {
    const rodaje = { id: '2', fecha: '2026-10-08', hasta: '2026-10-09', tipo: 'produccion', titulo: 'Produ Olmo', hora: '13:00' };
    const r = eventosQueFaltan(semana(), [rodaje], { equipo: EQUIPO, ahora: AHORA });
    const planning = anadirAlPlanning(semana(), r.faltan[0].tareas, r.faltan);
    expect(cambios(planning, [boda, { ...rodaje, hasta: undefined }]))
      .toEqual(['Produ Olmo: el calendario ya no lo tiene el viernes 9, y el planning sí.']);
  });

  it('las tareas desactivadas y las fechas de otra semana no avisan', () => {
    const planning = conLaCena();
    const tareas = [...Object.values(planning.schedule).flatMap(d => d.tasks), ...planning.saturdaySpecial.weddings, ...planning.sundayMonday.tasks];
    tareas.filter(t => t.event === 'Evento Cena Faro').forEach(t => { t.active = false; });
    planning.schedule.viernes.tasks.push({ id: 'v9', text: 'Cena Olmo - Carga de material', event: 'Cena Olmo', fechaServicio: '2026-10-13' });
    expect(cambios(planning, [boda])).toEqual([]);
  });
});
