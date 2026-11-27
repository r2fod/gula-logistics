import React, { useState } from 'react';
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
    <Tarjeta variante="panel" as="section" aria-label="Alquileres de la semana" className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-outfit text-base font-bold text-slate-100">
            <Truck className="h-4 w-4 flex-none text-sky-300" aria-hidden="true" /> Alquileres de la semana
          </h3>
          <p role="status" className="mt-1 text-xs text-slate-300">
            {guardando ? 'Guardando revisión…' : pendientes === 0 ? 'Alquileres revisados' : `${pendientes} ${pendientes === 1 ? 'pendiente' : 'pendientes'} de revisar`}
          </p>
        </div>
        {onVerFlota && <Boton onClick={onVerFlota} className="min-h-11">Ver flota</Boton>}
      </div>
      <ul className="divide-y divide-slate-800">
        {filas.map(({ id, nombre, equipo, pax, estado }) => (
          <li key={id} className="grid gap-2 py-3 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
            <div className="min-w-0">
              <p className="break-words text-sm font-semibold text-slate-100">{PREGUNTAS[equipo]}</p>
              <p className="break-words text-xs text-slate-300">{nombre}{equipo === 'segundoCamion' && ` · ${pax} pax`}</p>
            </div>
            <Selector
              tamano="md"
              acento="blue"
              borde="marcado"
              className="min-h-11 w-full text-sm sm:w-48"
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
}
