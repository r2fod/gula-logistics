import { useState } from 'react';
import { Truck } from 'lucide-react';
import Boton from '../ui/Boton';
import { Selector } from '../ui/Campo';
import Tarjeta from '../ui/Tarjeta';
import { recordatoriosAlquiler } from '../../data/recordatoriosAlquiler';

const PREGUNTAS = {
  furgoneta: '¿Hace falta alquilar furgoneta?',
  generador: '¿Hace falta alquilar generador?',
  segundoCamion: 'Segundo camión de alquiler',
};

export default function RecordatoriosAlquiler({ semana, onGuardar, onVerFlota }) {
  const [guardando, setGuardando] = useState(false);
  const filas = recordatoriosAlquiler(semana);
  if (!filas.length) return null;

  const grupos = new Map();
  filas.forEach(fila => {
    if (!grupos.has(fila.nombre)) grupos.set(fila.nombre, []);
    grupos.get(fila.nombre).push(fila);
  });
  const pendientes = filas.filter(fila => fila.estado === 'pendiente').length;
  const actualizar = async (id, estado) => {
    setGuardando(true);
    try {
      await onGuardar({ meta: { ...semana.meta, alquileresRevisados: { ...semana.meta?.alquileresRevisados, [id]: estado } } });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Tarjeta variante="panel" as="section" aria-label="Alquileres de la semana" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-400/15 bg-emerald-950/50 p-4 sm:p-5">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-outfit text-base font-bold text-slate-100">
            <Truck className="h-4 w-4 flex-none text-emerald-300" aria-hidden="true" /> Alquileres de la semana
          </h3>
          <p role="status" className="mt-1 text-xs text-slate-300">
            {guardando ? 'Guardando revisión…' : pendientes === 0 ? 'Alquileres revisados' : `${pendientes} ${pendientes === 1 ? 'pendiente' : 'pendientes'} de revisar`}
          </p>
        </div>
        {onVerFlota && <Boton onClick={onVerFlota} className="min-h-11">Ver flota</Boton>}
      </div>
      <div className="space-y-3 p-4 sm:p-5">
        {[...grupos].map(([nombre, alquileres]) => {
          const { equipo, pax } = alquileres[0];
          return (
            <Tarjeta key={nombre} as="article" aria-label={nombre} className="min-w-0 px-3 sm:px-4">
              <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-slate-800 py-3">
                <h4 className="min-w-0 break-words font-outfit text-base font-semibold text-slate-100">{nombre}</h4>
                <p className="text-xs text-slate-300">
                  {equipo === 'segundoCamion' ? 'Boda' : 'Producción'}{pax > 0 && <> · <span>{pax} pax</span></>}
                </p>
              </header>
              <ul className="divide-y divide-slate-800">
                {alquileres.map(({ id, equipo, estado }) => (
                  <li key={id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                    <p className="break-words text-sm font-semibold text-slate-100">{PREGUNTAS[equipo]}</p>
                    <Selector
                      tamano="md"
                      acento="emerald"
                      borde="marcado"
                      className={`min-h-11 w-full text-sm transition-colors motion-reduce:transition-none sm:w-44 ${estado === 'pendiente' ? 'text-amber-300' : ''}`}
                      aria-label={`${PREGUNTAS[equipo]} · ${nombre}`}
                      value={estado}
                      disabled={guardando}
                      onChange={e => actualizar(id, e.target.value)}
                    >
                      <option value="pendiente">Por revisar</option>
                      <option value="cubierto">Cubierto</option>
                      {equipo !== 'segundoCamion' && <option value="innecesario">No hace falta</option>}
                    </Selector>
                  </li>
                ))}
              </ul>
            </Tarjeta>
          );
        })}
      </div>
    </Tarjeta>
  );
}
