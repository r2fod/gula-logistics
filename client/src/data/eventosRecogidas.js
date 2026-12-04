import { tareasActivas } from './checklistSemana';
import { EVENT_CATEGORIES, parseEventAndTask } from './eventNaming';
import { aIso } from './fechasSemana';
import { getWeekRange, resolveTaskDate } from './taskPlanning';

// La fecha de servicio agrupa carga, montaje y recogida del mismo evento.
export function eventosParaRecogidas(semana) {
  const rango = getWeekRange(semana);
  const eventos = new Map();
  for (const { dia, texto, tarea } of tareasActivas(semana)) {
    const partes = parseEventAndTask(texto);
    const fechaDelDia = rango && resolveTaskDate(rango, dia);
    const fecha = tarea.fechaServicio || (fechaDelDia && aIso(fechaDelDia));
    if (!fecha) continue;
    const bodaSinEvento = dia === 'sabado' && tarea.location ? `Boda: ${tarea.location}` : '';
    const nombres = tarea.event || (partes.explicit ? partes.eventName : bodaSinEvento);
    for (const evento of nombres.split(/\s+\+\s+/).map(nombre => nombre.trim())) {
      if (!evento || EVENT_CATEGORIES.includes(evento)) continue;
      const clave = JSON.stringify([evento, fecha]);
      const previo = eventos.get(clave);
      eventos.set(clave, { evento, fecha, asignados: [...new Set([...(previo?.asignados || []), ...(tarea.assigned || [])])] });
    }
  }
  return [...eventos.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.evento.localeCompare(b.evento, 'es'));
}
