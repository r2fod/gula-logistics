import { useSyncExternalStore } from 'react';
import { Clock, Lock, Pin } from 'lucide-react';
import EstadoVacio from '../ui/EstadoVacio';
import InsigniaTipo from '../dashboard/fichajes/InsigniaTipo';
import { fechaDeFichaje, horaDeFichaje } from '../../data/fichajes';
import { formatearHoras } from '../../data/formatoFinanciero';
import { estadosDeEnvioFichajes, observarColaFichajes } from '../../data/apiFichajes';

function EstadoEnvio({ pendiente, rechazado }) {
  if (rechazado) return <span className="text-xs font-semibold text-rose-300">Envío rechazado</span>;
  return pendiente ? (
    <span className="text-xs font-semibold text-amber-300">Pendiente de sincronizar</span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300">
      <Lock className="h-3 w-3" aria-hidden="true" /> Registrado
    </span>
  );
}

// «Mis fichajes» en la vista del trabajador: lo que ha fichado esta semana, en tarjetas
// en el móvil y en tabla desde tablet. Solo puede AÑADIR uno olvidado (onAnadir); editar
// o borrar es cosa del admin. `duracionDeSalida`: Map id de salida → horas de su turno.
export default function HistorialFichajes({ fichajes = [], duracionDeSalida = new Map(), onAnadir }) {
  const estados = JSON.parse(useSyncExternalStore(observarColaFichajes, estadosDeEnvioFichajes));
  const pendientes = new Set(estados.pendientes);
  const rechazados = new Set(estados.rechazados);
  const quedan = fichajes.filter(fichaje => pendientes.has(fichaje.id)).length;
  const fallidos = fichajes.filter(fichaje => rechazados.has(fichaje.id)).length;
  const enviados = fichajes.length - quedan - fallidos;
  return (
    <div className="bg-slate-900/90 border border-slate-800/90 rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl backdrop-blur-xl space-y-4 flex-1 flex flex-col">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3 shrink-0">
        <h3 className="text-lg sm:text-xl font-extrabold text-white font-outfit flex items-center space-x-2">
          <Clock className="w-5 h-5 text-emerald-400 shrink-0" />
          <span>Mi Historial de Fichajes Registrados</span>
        </h3>
        <div className="flex items-center gap-2">
          <span role="status" className="text-xs text-slate-300 font-semibold bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800">
            {enviados} {enviados === 1 ? 'fichaje enviado' : 'fichajes enviados'}
            {quedan > 0 && <span className="text-amber-300"> · {quedan} {quedan === 1 ? 'pendiente' : 'pendientes'}</span>}
            {fallidos > 0 && <span className="text-rose-300"> · {fallidos} {fallidos === 1 ? 'rechazado' : 'rechazados'}</span>}
          </span>
          <button
            type="button"
            onClick={onAnadir}
            className="py-1.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-[11px] flex items-center space-x-1 shadow-md shadow-amber-500/20 transition-all active:scale-95"
          >
            <span>+ Añadir Manual</span>
          </button>
        </div>
      </div>

      {fichajes.length === 0 ? (
        <EstadoVacio icono={Clock} titulo="Aún no has registrado ningún fichaje de entrada o salida esta semana." className="py-8 bg-slate-950/60 flex-1 flex flex-col justify-center" />
      ) : (
        <>
          {/* Móvil: tarjetas */}
          <div className="block sm:hidden space-y-2.5">
            {fichajes.map((entry) => (
              <div key={entry.id} className="bg-slate-950/80 p-3 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-white">
                    {horaDeFichaje(entry)} <span className="text-[11px] text-slate-400 font-normal">({fechaDeFichaje(entry)})</span>
                  </span>
                  <InsigniaTipo tipo={entry.type} />
                </div>
                <p className="text-xs text-slate-300 font-medium">
                  <Pin className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />{entry.taskName || entry.note || 'Turno General'}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/60 mt-1">
                  <span className="text-[11px] text-slate-400">
                    {duracionDeSalida.has(entry.id) ? `Duración: ${formatearHoras(duracionDeSalida.get(entry.id))}` : 'Turno registrado'}
                  </span>
                  <EstadoEnvio pendiente={pendientes.has(entry.id)} rechazado={rechazados.has(entry.id)} />
                </div>
              </div>
            ))}
          </div>

          {/* Desde tablet: tabla */}
          <div tabIndex={0} role="region" aria-label="Mi historial de fichajes" className="hidden sm:block overflow-x-auto rounded-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 uppercase tracking-wider text-[11px]">
                  <th scope="col" className="py-3 px-3">Fecha & Hora</th>
                  <th scope="col" className="py-3 px-3">Tipo</th>
                  <th scope="col" className="py-3 px-3">Tarea / Concepto</th>
                  <th scope="col" className="py-3 px-3">Duración</th>
                  <th scope="col" className="py-3 px-3">Estado</th>
                  <th scope="col" className="py-3 px-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {fichajes.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-950/50 transition-colors">
                    <td className="py-3 px-3 font-mono text-slate-200 whitespace-nowrap">
                      <div className="font-bold text-white">{horaDeFichaje(entry)}</div>
                      <div className="text-[11px] text-slate-500">{fechaDeFichaje(entry)}</div>
                    </td>
                    <td className="py-3 px-3"><InsigniaTipo tipo={entry.type} /></td>
                    <td className="py-3 px-3 text-slate-300 font-medium">{entry.taskName || entry.note || '—'}</td>
                    <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap text-slate-300">
                      {duracionDeSalida.has(entry.id) ? (
                        <span className="font-bold text-emerald-400">{formatearHoras(duracionDeSalida.get(entry.id))}</span>
                      ) : '—'}
                    </td>
                    <td className="py-3 px-3">
                      <EstadoEnvio pendiente={pendientes.has(entry.id)} rechazado={rechazados.has(entry.id)} />
                    </td>
                    <td className="py-3 px-3 text-right text-[11px] font-bold text-amber-300 whitespace-nowrap">Solo Admin</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
