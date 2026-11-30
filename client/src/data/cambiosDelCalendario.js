// Eventos del planning cuyo día ya no coincide con el del Calendario Gula. Solo avisa:
// «Actualizar desde calendario» no mueve ni borra tareas. Funciones puras.
import { eventosDelCalendario, mismoEvento } from './weekGenerator';
import { EVENT_CATEGORIES, parseEventAndTask } from './eventNaming';
import { aIso, fechaLocal, sumarDias } from './fechasSemana';
import { tareasActivas } from './checklistSemana';
import { tramoDeHorario } from './horarios';
import { formatWeekdayDay } from '../utils/dateUtils';
import { plano } from '../utils/texto';

const DIAS = ['martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo', 'lunes'];
// Sin fecha guardada solo cuentan las acciones que se hacen el propio día del servicio.
const DEL_DIA_DEL_SERVICIO = /^(?:descarga \+ montaje|entrega y descarga|supervision|comida y montaje final)/;
const DESDE_LA_VISPERA = 18 * 60; // un montaje que empieza tan tarde es el de la víspera

// Lo que se hace en una tarea. El sábado se escribe «Evento — Acción»; los demás
// días, «Evento - Acción».
export function accionDeTarea({ dia, texto }) {
  const partes = parseEventAndTask(texto);
  if (partes.explicit) return partes.specificTaskName;
  return dia === 'sabado' ? String(texto || '').split(/\s+—\s+/).at(-1) : String(texto || '');
}

function eventoDeTarea({ dia, texto, tarea }) {
  if (tarea.event) return tarea.event;
  const partes = parseEventAndTask(texto);
  if (partes.explicit) return partes.eventName;
  return dia === 'sabado' ? String(texto || '').split(/\s+—\s+/)[0] : '';
}

function fechaPorDia({ dia, texto, tarea }, inicio) {
  const empieza = tramoDeHorario(tarea.timeFrame)?.ini;
  const delServicio = DEL_DIA_DEL_SERVICIO.test(plano(accionDeTarea({ dia, texto })));
  return delServicio && empieza < DESDE_LA_VISPERA ? aIso(sumarDias(inicio, DIAS.indexOf(dia))) : null;
}

// [{ nombre, fechas: Set, guardadas }]: los días de servicio de cada evento según sus
// tareas. `guardadas` = alguna tarea trae la fecha, es decir, salió del calendario.
function serviciosDelPlanning(semana, inicio, desde, hasta) {
  return tareasActivas(semana).reduce((eventos, t) => {
    const nombre = String(eventoDeTarea(t)).trim();
    // Una tarea compartida («A + B») no dice de cuál de los dos es la fecha.
    if (!nombre || /\s\+\s/.test(nombre) || EVENT_CATEGORIES.includes(nombre) || t.tarea.recadosCalendario) return eventos;
    const guardada = t.tarea.fechaServicio;
    const fecha = guardada || fechaPorDia(t, inicio);
    if (!fecha || fecha < desde || fecha > hasta) return eventos;
    const previo = eventos.find(e => mismoEvento(e.nombre, nombre));
    const evento = { nombre: previo?.nombre || nombre, fechas: new Set([...(previo?.fechas || []), fecha]), guardadas: !!(previo?.guardadas || guardada) };
    return previo ? eventos.map(e => (e === previo ? evento : e)) : [...eventos, evento];
  }, []);
}

const enDias = (fechas) => new Intl.ListFormat('es').format([...fechas].sort().map(f => `el ${formatWeekdayDay(fechaLocal(f))}`));

function mensajeDeCambio({ nombre, fechas, guardadas }, enCalendario) {
  if (!enCalendario.size) {
    return guardadas
      ? `${nombre}: el planning lo tiene ${enDias(fechas)}, pero esta semana ya no está en el calendario (movido de semana, anulado o con otro nombre).`
      : null;
  }
  const sobran = [...fechas].filter(f => !enCalendario.has(f));
  if (!sobran.length) return null;
  return sobran.length < fechas.size
    ? `${nombre}: el calendario ya no lo tiene ${enDias(sobran)}, y el planning sí.`
    : `${nombre}: en el calendario es ${enDias(enCalendario)} y en el planning sigue ${enDias(sobran)}.`;
}

// Un mensaje por evento que ha cambiado, entre el martes `inicio` y su lunes de cola.
export function cambiosDeDia(semana, apuntes, inicio) {
  const fin = sumarDias(inicio, 6);
  // Apunte a apunte: junta los días de un evento que el calendario apunta dos veces.
  const delCalendario = apuntes.flatMap(a => eventosDelCalendario([a], inicio, fin));
  return serviciosDelPlanning(semana, inicio, aIso(inicio), aIso(fin))
    .map(e => mensajeDeCambio(e, new Set(delCalendario.filter(c => mismoEvento(c.nombre, e.nombre)).map(c => c.fecha))))
    .filter(Boolean);
}
