import { useState } from 'react';
import EquipoParaPlanning from './planning/EquipoParaPlanning';
import PropuestaAplicable from './asistente/PropuestaAplicable';
import { equipoParaReparto, metaDeReparto, repartoDe, DIAS_SEMANA } from '../data/disponibilidad';
import { comprobarSemana } from '../data/checklistSemana';
import { tareasDelPlanning, perfilDeTarea } from '../data/optimizadorPlanning';
import { Check, Eye, FilePenLine, RefreshCw } from 'lucide-react';

// Aviso de una semana en BORRADOR (propuesta generada desde el calendario,
// pendiente de que un admin la revise y la acepte).
// `extra`: lo que el panel añade para el admin (la revisión de Gemini, RevisionIaBorrador).
export default function SemanaBorradorBanner({ week, adminUnlocked, onAceptar, onRevisar, onRegenerar, onGuardarRegenerado, equipo = [], onEliminar, extra = null }) {
  const [criterios, setCriterios] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const previaObsoleta = !!previa && previa.actual?.updatedAt !== week?.updatedAt;
  const vista = previa && !previaObsoleta ? previa.propuesta : week;
  const avisos = [...new Set([...(vista?.meta?.avisos || []), ...comprobarSemana(vista, equipo)])];
  const reparto = criterios || repartoDe(week);
  const sinEquipo = reparto.personasElegidas?.length === 0 || (equipo.length > 0 && !equipoParaReparto(equipo, { meta: metaDeReparto(week, reparto) }).length);
  const tareas = tareasDelPlanning(vista).filter(t => !t.hecha);
  const logistica = tareas.filter(t => (t.perfil || perfilDeTarea(t.texto)) !== 'limpieza')
    .map(t => ({ ...t, inicio: DIAS_SEMANA.indexOf(t.dia) * 1440 + t.ini, finReal: DIAS_SEMANA.indexOf(t.dia) * 1440 + t.fin }));
  const pico = Math.max(0, ...logistica.map(t => logistica.filter(o => o.inicio <= t.inicio && t.inicio < o.finReal)
    .reduce((total, o) => total + (o.personas || Math.max(1, o.asignados.length)), 0)));
  const sinCubrir = tareas.filter(t => t.asignados.length < (t.personas || 1)).length;

  const regenerar = async () => {
    if (ocupado || sinEquipo) return;
    setOcupado(true);
    setMensaje('');
    setPrevia(null);
    try {
      const resultado = await onRegenerar(reparto);
      if (resultado?.error) setMensaje(resultado.error);
      else if (resultado?.propuesta) setPrevia(resultado);
      else if (onGuardarRegenerado) setMensaje('No se pudo preparar una propuesta para esta semana.');
    } catch {
      setMensaje('No se pudo preparar la regeneración. Vuelve a intentarlo.');
    } finally {
      setOcupado(false);
    }
  };

  const aplicar = async () => {
    if (ocupado || !previa || previaObsoleta) return;
    setOcupado(true);
    setMensaje('');
    try {
      const r = await onGuardarRegenerado(previa.propuesta);
      if (r?.success) {
        setPrevia(null);
        setCriterios(null);
        setMensaje('Borrador regenerado y guardado.');
      } else {
        setMensaje('El borrador no se guardó. Si cambió desde que lo abriste, genera otra propuesta.');
      }
    } catch {
      setMensaje('No se pudo guardar el borrador. Vuelve a intentarlo.');
    } finally {
      setOcupado(false);
    }
  };

  const aceptar = async () => {
    setOcupado(true);
    try { await onAceptar(); } finally { setOcupado(false); }
  };

  return (
    <section className="relative overflow-hidden rounded-3xl border border-amber-500/20 bg-slate-900/40 p-5 sm:p-6 shadow-xl">
      <div className="relative z-10 space-y-3">
        <p className="text-sm sm:text-base font-extrabold text-amber-400 flex items-center gap-2">
          <span className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20">
            <FilePenLine className="w-4 h-4" aria-hidden="true" />
          </span>
          Semana en BORRADOR — propuesta del calendario
        </p>
        <p className="text-xs text-slate-300 leading-relaxed max-w-3xl">
          Revisa los horarios y las asignaciones antes de activar la semana y compartirla con el equipo.
        </p>
      {adminUnlocked && (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            <p className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-sm text-slate-200">
              {pico > 0 ? `Pico de personal: ${pico} ${pico === 1 ? 'persona' : 'personas'} de logística a la vez.` : 'Sin tareas de logística con horario.'}
            </p>
            <p className={`rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-sm ${sinCubrir ? 'text-amber-200' : 'text-slate-200'}`}>
              {sinCubrir ? `${sinCubrir} ${sinCubrir === 1 ? 'tarea con cobertura incompleta' : 'tareas con cobertura incompleta'}.` : 'Sin vacantes en las tareas con horario.'}
            </p>
          </div>
          {onRegenerar && <EquipoParaPlanning equipo={equipo} reparto={reparto} deshabilitado={ocupado} onCambiar={nuevo => { setCriterios(nuevo); setPrevia(null); setMensaje(''); }} />}
          {mensaje && <p role="status" className="text-sm text-slate-200">{mensaje}</p>}
          {previaObsoleta && <p role="alert" className="rounded-xl border border-amber-500/30 p-3 text-sm text-amber-200">La semana cambió mientras revisabas la propuesta. Regenera para comparar con los últimos datos.</p>}
          {previa && !previaObsoleta && <fieldset disabled={ocupado} className="min-w-0 transicion-pestana">
            <PropuestaAplicable titulo="Propuesta de regeneración. Al aplicarla se reemplaza el borrador actual." actual={previa.actual} propuesta={previa.propuesta}
              avisos={avisos} onAplicar={aplicar} onDescartar={() => setPrevia(null)} />
          </fieldset>}
          {(vista === week) && avisos.length > 0 && <details className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 text-amber-200">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Avisos para revisar ({avisos.length})</summary>
            <ul className="list-disc space-y-1 pb-3 pl-4 text-xs">{avisos.map(a => <li key={a}>{a}</li>)}</ul>
          </details>}
          {extra}
        </>
      )}
      {adminUnlocked ? (
        <div className="flex flex-wrap gap-3 pt-3 mt-4 border-t border-slate-800/60">
          <button type="button" onClick={aceptar} disabled={ocupado || !!(previa && !previaObsoleta)} className="flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:opacity-90 text-slate-950 text-xs font-extrabold shadow-lg shadow-emerald-500/20 transition-colors motion-safe:active:scale-[0.98]">
            <Check className="w-4 h-4" aria-hidden="true" /> Aceptar y activar
          </button>
          {onRevisar && (
            <button type="button" onClick={onRevisar} disabled={ocupado} className="flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-bold border border-amber-500/30 shadow-lg shadow-black/20 transition-colors motion-safe:active:scale-[0.98]">
              <Eye className="w-4 h-4" aria-hidden="true" /> Ver y modificar borrador
            </button>
          )}
          {onRegenerar && (
            <button type="button" onClick={regenerar} disabled={ocupado || sinEquipo} className="flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 shadow-lg shadow-black/20 transition-colors motion-safe:active:scale-[0.98]">
              <RefreshCw className="w-4 h-4" aria-hidden="true" /> {ocupado ? 'Procesando…' : 'Regenerar desde el calendario'}
            </button>
          )}
          {onEliminar && (
            <button type="button" onClick={onEliminar} disabled={ocupado} className="flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-xl bg-red-950/40 hover:bg-red-900/60 text-red-400 hover:text-red-300 text-xs font-bold border border-red-900/50 transition-colors motion-safe:active:scale-[0.98]">
              ✕ Descartar borrador
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-slate-500 mt-2">Solo un administrador puede aceptarla o borrarla.</p>
      )}
      </div>
    </section>
  );
}
