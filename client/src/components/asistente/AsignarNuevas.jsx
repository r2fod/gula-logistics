import { UserPlus } from 'lucide-react';
import Chip from '../ui/Chip';
import { asignarEnPropuesta, coincideConTarea, tareasNuevas } from '../../data/comprobarTareas';
import { tareasActivas } from '../../data/checklistSemana';
import { getTaskListForDay } from '../../data/taskPlanning';
import { personasPorTipo, tipoDeTarea } from '../../data/aprendizajeFichajes';
import { NOMBRE_DIA } from '../../data/disponibilidad';
import { mismoNombre } from '../../data/nombresTrabajadores';

// Cambia la asignación sobre la propuesta usando la posición real en el día.
export default function AsignarNuevas({ original, propuesta, equipo = [], sugerencias = [], aprendizaje = null, onCambiar, todas = false, bloqueado = false }) {
  const nuevas = todas ? [] : tareasNuevas(original, propuesta);
  const editables = tareasActivas(propuesta)
    .filter(({ tarea, dia }) => !tarea.completed && (todas || nuevas.some(n => n.dia === dia && n.clave === (tarea.id || tarea.details))))
    .map(item => ({ ...item, texto: item.tarea.details || item.texto }));
  if (!editables.length) return null;
  const porTipo = personasPorTipo(aprendizaje?.porPersona);

  const sugeridos = (tarea) => {
    const s = sugerencias.find(x => coincideConTarea(tarea.texto, x.item))?.suelen;
    if (s?.lista.length) return s.lista.map(p => ({ nombre: p.nombre, nota: s.fuente === 'planning' ? `${p.veces} ${p.veces === 1 ? 'vez' : 'veces'}` : `${p.horas} h` }));
    return (porTipo[tipoDeTarea(tarea.texto)] || []).slice(0, 3).map(p => ({ nombre: p.nombre, nota: `${p.horas} h` }));
  };

  return (
    <details open={!todas || undefined} className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 px-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-emerald-300">
        <UserPlus className="mx-1 inline h-4 w-4 align-text-bottom" aria-hidden="true" /> ¿Quién va? Elige antes de aplicar
      </summary>
      <fieldset disabled={bloqueado} className="min-w-0 space-y-3 pb-3 xl:grid xl:grid-cols-2 xl:gap-4 xl:space-y-0">
      {editables.map(({ dia, texto, tarea }) => {
        const lista = sugeridos({ texto });
        const personas = tarea.assigned || [];
        const grupo = getTaskListForDay(propuesta, dia);
        const nota = (nombre) => lista.find(p => mismoNombre(p.nombre, nombre))?.nota;
        // Primero quien la suele hacer; luego el resto del equipo.
        const orden = [...equipo].sort((a, b) => (nota(b.name) ? 1 : 0) - (nota(a.name) ? 1 : 0));
        const elegido = (nombre) => personas.some(p => mismoNombre(p, nombre));
        const alternar = (nombre) => onCambiar(asignarEnPropuesta(propuesta, { dia, tarea },
          elegido(nombre) ? personas.filter(p => !mismoNombre(p, nombre)) : [...personas, nombre]));
        return (
          <div key={`${dia}|${grupo.indexOf(tarea)}`} className="space-y-1.5 border-t border-slate-700/70 pt-3">
            <p className="text-sm text-slate-200"><b>{NOMBRE_DIA[dia]}</b> · {texto}</p>
            <p className="text-xs text-slate-400">{tarea.timeFrame}{tarea.personas > 0 ? ` · ${personas.length} de ${tarea.personas} personas` : ''}</p>
            {!!lista.length && <p className="text-xs text-slate-400">Suele hacerla: {lista.slice(0, 3).map(p => `${p.nombre} (${p.nota})`).join(', ')}.</p>}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Quién va a ${texto}`}>
              {orden.map(w => (
                <Chip key={w.name} seleccionado={elegido(w.name)} variante="amber" onClick={() => alternar(w.name)} className="min-h-11 max-w-full flex-wrap break-all sm:break-words">
                  {w.name}{nota(w.name) && <span className="font-normal opacity-70">· {nota(w.name)}</span>}
                </Chip>
              ))}
            </div>
            {!personas.length && <p className="text-xs text-amber-300">Sin nadie asignado todavía.</p>}
          </div>
        );
      })}
      </fieldset>
    </details>
  );
}
