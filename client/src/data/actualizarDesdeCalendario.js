// «Actualizar desde calendario» (Cuadrante): lo que el Calendario Gula tiene en la
// semana y el planning todavía no (eventos que se apuntaron después de crearla,
// producciones, cumpleaños…). Solo AÑADE: las tareas que ya hay no se tocan —ni su
// texto, que guarda el fichaje, ni su gente, ni su posición— y las nuevas se reparten
// con la gente ya asignada como ocupada (optimizadorPlanning.js). Funciones puras: la
// lectura del calendario y el guardado los hace quien llama.
import { claveDeRecado, eventosDelCalendario, esAlquilerContinuo, generarBorrador, horaDeRecado, mismoEvento, tituloDeRecado } from './weekGenerator';
import { tareasDelPlanning } from './optimizadorPlanning';
import { DIAS_SEMANA, limitesDe, personasElegidasDe, restriccionesDe, restriccionesEfectivas, restriccionQueBloquea } from './disponibilidad';
import { getWeekRange } from './taskPlanning';
import { EVENT_CATEGORIES, parseEventAndTask } from './eventNaming';
import { PREFIJO_ID, aIso, fechaLocal, idLibreDeTarea, sumarDias } from './fechasSemana';
import { plano } from '../utils/texto';
import { eventosParaAlquiler } from './recordatoriosAlquiler';
import { tramoDeHorario } from './horarios';
import { mismoNombre, nombreEnTexto } from './nombresTrabajadores';
import { tareasActivas } from './checklistSemana';
import { accionDeTarea, cambiosDeDia } from './cambiosDelCalendario';

export { mismoEvento } from './weekGenerator';

const DIAS_LISTA = ['martes', 'miercoles', 'jueves', 'viernes'];
const JS_DIA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const diaDe = (iso) => JS_DIA[fechaLocal(iso).getDay()];

// Eventos que ya salen en la semana: [{ nombre, dia }] (de `event`, del texto
// "EVENTO - Tarea" y de week.events, sin día). Las tareas desactivadas también cuentan.
function eventosEnSemana(semana) {
  const vistos = [];
  const anotar = (nombre, dia, tarea, accion = '') => String(nombre || '').split(/\s+\+\s+/).forEach(n => {
    if (!n.trim() || EVENT_CATEGORIES.includes(n.trim())) return;
    const auxiliar = /^(?:preparacion y organizacion|descarga del vehiculo|limpieza del vehiculo|terminar de recoger)\b/.test(plano(accion));
    vistos.push({ nombre: n.trim(), dia: auxiliar ? null : dia, fechaServicio: tarea?.fechaServicio });
  });
  const deTarea = (t, dia) => {
    if (!t || typeof t !== 'object') return;
    const partes = parseEventAndTask(t.text);
    anotar(t.event || (partes.explicit ? partes.eventName : ''), dia, t, partes.specificTaskName);
  };
  DIAS_LISTA.forEach(d => (semana?.schedule?.[d]?.tasks || []).forEach(t => deTarea(t, d)));
  (semana?.saturdaySpecial?.weddings || []).forEach(b => {
    const [nombre, accion] = String(b?.details || '').split(/\s+[—–]\s+/);
    anotar(b?.event || nombre, 'sabado', b, accion);
  });
  (semana?.sundayMonday?.tasks || []).forEach(t => deTarea(t, /domingo/i.test(t?.targetDay || '') ? 'domingo' : 'lunes'));
  (semana?.events || []).forEach(e => anotar(e?.name, null));
  return vistos;
}

// Recados del calendario (recoger o devolver material, alquileres de un día) de la semana,
// de martes a lunes. Las tareas antiguas se reconocen por título y día, y por hora si
// estaba indicada. Las generadas guardan el origen, incluso si se movieron por festivo.
function recadosQueFaltan(semana, apuntes, inicio) {
  const desde = aIso(inicio);
  const hasta = aIso(sumarDias(inicio, 6));
  const tareas = tareasActivas(semana);
  return apuntes.filter(a => a?.tipo === 'recogida' && !esAlquilerContinuo(a) && a.fecha >= desde && a.fecha <= hasta)
    .filter(a => {
      const titulo = plano(tituloDeRecado(a.titulo));
      const hora = horaDeRecado(a);
      const clave = claveDeRecado(a);
      const dia = diaDe(a.fecha);
      return titulo && !tareas.some(t => {
        if (Array.isArray(t.tarea.recadosCalendario)) return t.tarea.recadosCalendario.includes(clave);
        if (t.dia !== dia || (hora !== null && tramoDeHorario(t.tarea.timeFrame)?.ini !== hora)) return false;
        const texto = plano(accionDeTarea(t));
        return ` y ${texto} y `.includes(` y ${titulo} y `);
      });
    });
}

// Lo que falta: { faltan: [{ nombre, tipo, fechas, pax, hora, sitio, tareas: [{ clave, lista, dia, tarea }] }], avisos }
// o { error }; `cambios` son los avisos de eventos que han cambiado de día. Una producción se mira día a día (cada día de rodaje es un servicio). Los
// recados que faltan salen uno por fila (tipo 'recogida').
export function eventosQueFaltan(semana, apuntes = [], { equipo = [], ahora = new Date() } = {}) {
  const rango = getWeekRange(semana, ahora);
  if (!rango) return { error: 'No se pueden leer las fechas de la semana (meta.dateRange).' };
  const inicio = rango.start;
  const vistos = eventosEnSemana(semana);
  const faltan = eventosDelCalendario(apuntes, inicio, sumarDias(inicio, 6)).filter(e => !vistos.some(v =>
    mismoEvento(v.nombre, e.nombre) && (e.tipo !== 'produccion' || (v.fechaServicio ? v.fechaServicio === e.fecha : v.dia === diaDe(e.fecha)))
  ));
  const recados = recadosQueFaltan(semana, apuntes, inicio);
  const cambios = cambiosDeDia(semana, apuntes, inicio);
  if (!faltan.length && !recados.length) return { faltan: [], avisos: [], cambios };

  // Sus tareas, como en el borrador, pero solo de lo que falta y con la gente ya
  // asignada en la semana como ocupada.
  const soloLoQueFalta = [
    ...faltan.map((e, i) => ({ id: `falta${i}`, fecha: e.fecha, tipo: e.tipo, titulo: e.nombre, pax: e.pax, hora: e.hora, sitio: e.sitio })),
    ...recados.map((a, i) => ({ ...a, id: `recado${i}`, hasta: undefined })),
    ...apuntes.filter(a => a?.tipo === 'vacaciones'),
  ];
  const fijas = tareasDelPlanning(semana).map(t => ({ clave: t.clave, dia: t.dia, ini: t.ini, fin: t.fin, personas: t.asignados }));
  const { week, resumen } = generarBorrador({
    inicio, apuntes: soloLoQueFalta, roster: equipo, plantilla: { trucks: semana?.trucks || [] }, ahora,
    restricciones: restriccionesDe(semana), limites: limitesDe(semana), personasElegidas: personasElegidasDe(semana), fijas,
  });
  const generadas = [
    ...DIAS_LISTA.flatMap(d => week.schedule[d].tasks.map(t => ({ lista: d, dia: d, tarea: t }))),
    ...week.saturdaySpecial.weddings.map(b => ({ lista: 'sabado', dia: 'sabado', tarea: b })),
    ...week.sundayMonday.tasks.map(t => ({ lista: 'cola', dia: t.targetDay === 'Domingo' ? 'domingo' : 'lunes', tarea: t })),
  ].map((g, i) => ({ ...g, clave: `n${i}` }));

  // Agrupadas por evento (una producción de varios días, una sola fila). La limpieza
  // de un evento de diario ("Limpieza Eventos - … (Faro)") va con su evento.
  const grupos = [];
  faltan.forEach(e => {
    let g = grupos.find(x => x.nombre === e.nombre);
    if (!g) grupos.push(g = { nombre: e.nombre, tipo: e.tipo, fechas: [], pax: e.pax, hora: e.hora, sitio: e.sitio, tareas: [] });
    g.fechas.push(e.fecha);
  });
  grupos.forEach(g => {
    const corto = plano(g.nombre.replace(/^(Evento|Boda|Comunión)\s+/i, ''));
    g.tareas = generadas.filter(x => x.tarea.event === g.nombre
      || (x.tarea.event === 'Limpieza Eventos' && corto && g.fechas.includes(x.tarea.fechaServicio) && plano(x.tarea.text || x.tarea.details || '').endsWith(`(${corto})`)));
  });
  // Cada recado, su fila con su tarea (el generador junta los del mismo día y hora en una).
  const gruposRecados = new Map();
  recados.forEach(a => {
    const titulo = tituloDeRecado(a.titulo);
    const clave = claveDeRecado(a);
    const tarea = generadas.find(x => x.tarea.recadosCalendario?.includes(clave));
    const grupo = tarea?.clave || clave;
    const previo = gruposRecados.get(grupo);
    if (previo) {
      gruposRecados.set(grupo, { ...previo, nombre: `${previo.nombre} y ${titulo}`, fechas: [...new Set([...previo.fechas, a.fecha])] });
      return;
    }
    gruposRecados.set(grupo, { nombre: titulo, tipo: 'recogida', fechas: [a.fecha], pax: null, hora: a.hora || null, sitio: a.sitio || null, tareas: tarea ? [tarea] : [] });
  });
  grupos.push(...gruposRecados.values());
  // Solo los avisos de lo que se propone (no los de las tareas generales que se dejan fuera).
  const nombres = grupos.map(g => plano(g.nombre));
  return {
    faltan: grupos, avisos: resumen.avisos.filter(a => nombres.some(n => plano(a).includes(n))),
    avisosCruceSemana: resumen.avisosCruceSemana, cambios,
  };
}

// La semana con las tareas elegidas ([{ lista, tarea }] de eventosQueFaltan) añadidas al
// FINAL de su lista (los fichajes guardan la posición de las que ya había) con un id
// libre de su día, y el pax de los eventos nuevos en week.events.
export function anadirAlPlanning(semana, elegidas = [], eventos = [], { avisosCruceSemana = [] } = {}) {
  const nueva = JSON.parse(JSON.stringify(semana || {}));
  elegidas.forEach(({ lista, tarea }) => {
    if (lista === 'sabado') {
      nueva.saturdaySpecial = nueva.saturdaySpecial || { title: '', weddings: [] };
      nueva.saturdaySpecial.weddings = [...(nueva.saturdaySpecial.weddings || []), { ...tarea }];
      return;
    }
    if (lista === 'cola') {
      nueva.sundayMonday = nueva.sundayMonday || { title: '', tasks: [] };
      const tareas = nueva.sundayMonday.tasks || [];
      nueva.sundayMonday.tasks = [...tareas, { ...tarea, id: idLibreDeTarea(tareas, 'sl') }];
      return;
    }
    nueva.schedule = nueva.schedule || {};
    const dia = nueva.schedule[lista] || { title: '', badge: '', tasks: [] };
    const tareas = dia.tasks || [];
    nueva.schedule[lista] = { ...dia, tasks: [...tareas, { ...tarea, id: idLibreDeTarea(tareas, PREFIJO_ID[lista]) }] };
  });
  const conPax = eventos.filter(e => e.pax && !(nueva.events || []).some(x => mismoEvento(x?.name, e.nombre)));
  if (conPax.length) nueva.events = [...(nueva.events || []), ...conPax.map(e => ({ name: e.nombre, pax: e.pax }))];
  const paraAlquiler = eventosParaAlquiler(eventos);
  if (paraAlquiler.length) {
    nueva.meta = {
      ...nueva.meta,
      eventosParaAlquiler: eventosParaAlquiler([...(semana?.meta?.eventosParaAlquiler || []), ...paraAlquiler]),
    };
  }
  const avisos = avisosCruceSemana.filter(a => elegidas.some(({ tarea }) => tarea.event === a.evento && tarea.fechaServicio === a.fechaServicio));
  if (avisos.length) nueva.meta = { ...nueva.meta, avisos: [...new Set([...(nueva.meta?.avisos || []), ...avisos.map(a => a.mensaje)])] };
  return nueva;
}

// Martes a lunes (la cola) de la semana para pedir el calendario: { desde, hasta } (AAAA-MM-DD) o null.
export function fechasParaCalendario(semana, ahora = new Date()) {
  const rango = getWeekRange(semana, ahora);
  return rango ? { desde: aIso(rango.start), hasta: aIso(sumarDias(rango.start, 6)) } : null;
}

// Una sustitución hecha a mano conserva los impedimentos estrictos del generador.
export function impedimentoDeAsignacion({ semana, apuntes, equipo, propuesta, fila, persona }) {
  const tramo = tramoDeHorario(fila.tarea.timeFrame);
  const dia = DIAS_SEMANA.indexOf(fila.dia);
  const rango = getWeekRange(semana);
  if (!tramo || dia < 0 || !rango) return 'No se puede comprobar el horario de esta tarea.';
  const fecha = aIso(sumarDias(rango.start, dia));
  const deVacaciones = apuntes.some(a => a.tipo === 'vacaciones' && a.fecha <= fecha && fecha <= (a.hasta || a.fecha) && nombreEnTexto(persona, a.titulo));
  const restriccion = restriccionQueBloquea(restriccionesEfectivas(semana, equipo), persona, fila.dia, tramo.ini, tramo.fin);
  if (deVacaciones || restriccion) return `${persona} no está disponible en esta franja.`;

  const yaAsignadas = tareasDelPlanning(semana);
  const otrasPropuestas = propuesta.filter(t => t.clave !== fila.clave).map(t => ({ dia: t.dia, ...tramoDeHorario(t.tarea.timeFrame), asignados: t.tarea.assigned }));
  const solapa = [...yaAsignadas, ...otrasPropuestas].some(otra => {
    const inicio = DIAS_SEMANA.indexOf(otra.dia) * 1440;
    return otra.asignados.some(n => mismoNombre(n, persona)) && inicio + otra.ini < dia * 1440 + tramo.fin && dia * 1440 + tramo.ini < inicio + otra.fin;
  });
  return solapa ? `${persona} ya tiene otra tarea en esta franja.` : '';
}
