import React from 'react';
import Boton from '../ui/Boton';
import CambiosPropuestos from './CambiosPropuestos';
import GastoGemini from './GastoGemini';
import { diffSemana, tareasDeSemana } from '../../data/diffSemana';

const ETIQUETA_DIA = { martes: 'Martes', miercoles: 'Miércoles', jueves: 'Jueves', viernes: 'Viernes', sabado: 'Sábado', domingo: 'Domingo', lunes: 'Lunes' };

// Una propuesta de cambios sobre la semana, para revisarla y aplicarla de un clic
// (reajuste por disponibilidad, revisión de Gemini…). `resultado`: lo que gastó, si
// vino de Gemini (GastoGemini).
export default function PropuestaAplicable({ titulo, actual, propuesta, avisos = [], resultado = null, onAplicar, onDescartar, onModificar = null }) {
  const tareas = tareasDeSemana(propuesta);
  const dias = [...new Set(tareas.map(t => t.dia))];
  return (
    <div className="space-y-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3">
      <p className="text-xs font-bold text-indigo-200">{titulo}</p>
      <GastoGemini resultado={resultado} />
      <CambiosPropuestos diff={diffSemana(actual, propuesta)} avisos={avisos} />
      {tareas.length > 0 && (
        <details className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs">
          <summary className="cursor-pointer select-none font-semibold text-slate-300">
            Ver planning propuesto completo ({tareas.length} {tareas.length === 1 ? 'tarea' : 'tareas'})
          </summary>
          <div className="mt-2 max-h-60 space-y-2 overflow-y-auto pr-1">
            {dias.map(dia => (
              <div key={dia} className="space-y-1">
                <p className="font-bold text-slate-200">{ETIQUETA_DIA[dia] || dia}</p>
                <ul className="space-y-0.5 pl-2 text-slate-300">
                  {tareas.filter(t => t.dia === dia).map((t, i) => (
                    <li key={`${dia}-${i}`} className="flex flex-wrap justify-between gap-2 border-b border-slate-800/50 pb-0.5 last:border-b-0">
                      <span>{t.horario ? `${t.horario} · ` : ''}{t.texto}</span>
                      <span className="font-semibold text-amber-300">{t.asignados.length ? t.asignados.join(', ') : 'Sin asignar'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        <Boton variante="primario" className="text-xs" onClick={onAplicar}>Aplicar</Boton>
        {onModificar && <Boton variante="secundario" className="text-xs" onClick={onModificar}>Aplicar y abrir editor para modificar</Boton>}
        <Boton variante="secundario" className="text-xs" onClick={onDescartar}>Descartar</Boton>
      </div>
    </div>
  );
}
