import { Users } from 'lucide-react';
import Boton from '../ui/Boton';
import { Campo, Selector } from '../ui/Campo';
import { equipoParaReparto, metaDeReparto } from '../../data/disponibilidad';

export default function EquipoParaPlanning({ equipo, reparto, onCambiar, deshabilitado = false }) {
  const { personasElegidas, maxPersonasLogistica } = reparto;
  const elegidas = personasElegidas || [];
  const cambiar = (datos) => onCambiar({ ...reparto, ...datos });
  const entran = maxPersonasLogistica > 0 && personasElegidas?.length !== 0
    ? equipoParaReparto(equipo, { meta: metaDeReparto(null, reparto) })
    : [];

  return (
    <details className="rounded-xl border border-slate-700 bg-slate-950/60 text-slate-200">
      <summary className="min-h-11 cursor-pointer content-center px-3 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">
        <Users className="mr-2 inline h-4 w-4 text-sky-300" aria-hidden="true" />
        <span>Equipo para el reparto</span>
        <span className="ml-2 inline-block text-xs font-normal text-slate-300">
          {personasElegidas ? `${elegidas.length} seleccionadas` : 'Todo el equipo'}{maxPersonasLogistica > 0 && ` · Máx. ${maxPersonasLogistica} de logística`}
        </span>
      </summary>
      <fieldset disabled={deshabilitado} className="min-w-0 space-y-3 border-t border-slate-800 px-3 py-3">
        <legend className="sr-only">Criterios de reparto</legend>
        <div className="flex flex-wrap gap-2">
          <Boton aria-pressed={!personasElegidas} variante={!personasElegidas ? 'primario' : 'secundario'} className="min-h-11" onClick={() => cambiar({ personasElegidas: null })}>Todo el equipo</Boton>
          <Boton aria-pressed={!!personasElegidas} variante={personasElegidas ? 'primario' : 'secundario'} className="min-h-11" onClick={() => { if (!personasElegidas) cambiar({ personasElegidas: [] }); }}>Elegir personas</Boton>
        </div>
        {personasElegidas && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Personas para el planning">
            {equipo.map(({ name, role }) => {
              const activa = elegidas.includes(name);
              return (
                <Boton key={name} aria-pressed={activa} title={role} variante={activa ? 'primario' : 'secundario'}
                  className="min-h-11 min-w-0 max-w-full whitespace-normal break-words"
                  onClick={() => cambiar({ personasElegidas: activa ? elegidas.filter(n => n !== name) : [...elegidas, name] })}>
                  {name}
                </Boton>
              );
            })}
            {!elegidas.length && <p className="w-full text-xs text-amber-200">Elige al menos una persona para generar.</p>}
          </div>
        )}
        <Campo etiqueta="Máximo de personas de logística" compacta ayuda="El límite no cuenta al personal de limpieza.">
          <Selector value={maxPersonasLogistica} className="min-h-11 w-full sm:w-auto" onChange={e => cambiar({ maxPersonasLogistica: Number(e.target.value) })}>
            {[...new Set([0, 1, 2, 3, 4, 5, 6, maxPersonasLogistica])].map(n => <option key={n} value={n}>{n ? `Máximo ${n}` : 'Sin límite'}</option>)}
          </Selector>
        </Campo>
        {entran.length > 0 && <p className="break-words text-xs text-slate-300">Equipo con este límite: {entran.map(p => p.name).join(', ')}.</p>}
      </fieldset>
    </details>
  );
}
