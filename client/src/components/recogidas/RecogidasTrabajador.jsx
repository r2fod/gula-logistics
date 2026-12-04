import { useState } from 'react';
import { AlertTriangle, Check, PackageCheck } from 'lucide-react';
import Tarjeta from '../ui/Tarjeta';
import Boton from '../ui/Boton';
import { AreaTexto, Campo } from '../ui/Campo';
import { DatosRecogida, EstadoRecogida, ProgresoRecogidas } from './PresentacionRecogidas';
import { fechaDeRecogida, horaDeMarca, listaRevisable, recogidaConfirmada } from './datosRecogidas';

function RecogidaPersonal({ item, puedeMarcar, ocupado, marcar }) {
  const [avisando, setAvisando] = useState(false);
  const [nota, setNota] = useState('');

  return <li className="space-y-3 rounded-xl border border-slate-700 bg-slate-800/65 p-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <DatosRecogida item={item} />
      <EstadoRecogida item={item} />
    </div>
    {puedeMarcar && !recogidaConfirmada(item) && !item.pendienteSync && (
      <div className="flex flex-wrap gap-2">
        <Boton variante="primario" className="min-h-11 w-full sm:w-auto" disabled={ocupado} onClick={() => marcar('recogido')}>
          <Check className="h-4 w-4" aria-hidden="true" /> Marcar como recogido
        </Boton>
        {!avisando && <Boton className="min-h-11 w-full sm:w-auto" disabled={ocupado} onClick={() => setAvisando(true)}>
          <AlertTriangle className="h-4 w-4" aria-hidden="true" /> Hay un problema
        </Boton>}
      </div>
    )}
    {avisando && !recogidaConfirmada(item) && !item.pendienteSync && (
      <form className="space-y-2" onSubmit={async e => {
        e.preventDefault();
        if (await marcar('problema', nota.trim()) !== false) setAvisando(false);
      }}>
        <Campo etiqueta="¿Qué ha pasado?">
          <AreaTexto value={nota} onChange={e => setNota(e.target.value)} rows={2} maxLength={240} className="w-full !text-base" />
        </Campo>
        <div className="flex flex-wrap gap-2">
          <Boton tipo="submit" variante="primario" className="min-h-11" disabled={ocupado || !nota.trim()}>Enviar aviso</Boton>
          <Boton className="min-h-11" disabled={ocupado} onClick={() => setAvisando(false)}>Cancelar</Boton>
        </div>
      </form>
    )}
  </li>;
}

export default function RecogidasTrabajador({ listas = [], mutar, cargando, error }) {
  const [ocupado, setOcupado] = useState(false);
  const actuar = async (id, cambio) => {
    setOcupado(true);
    try { return await mutar(id, cambio); }
    finally { setOcupado(false); }
  };
  if (!listas.length && !error && !cargando) return null;
  return <Tarjeta as="section" aria-label="Recogidas del evento" variante="panel" spotlight={false} className="space-y-4 p-4">
    <h2 className="flex items-center gap-2 text-lg font-bold font-outfit text-white">
      <PackageCheck className="h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" /> Recogidas del evento
    </h2>
    {cargando && <p role="status" className="text-sm text-slate-300">Cargando recogidas…</p>}
    {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
    {listas.map(lista => {
      const marcables = new Set(lista.permisos?.marcar);
      const prioridad = item => Number(!marcables.has(item.id)) + Number(recogidaConfirmada(item)) * 2;
      const items = [...lista.items].sort((a, b) => prioridad(a) - prioridad(b));
      const listaCompleta = listaRevisable(items);
      return <Tarjeta as="article" key={lista.id} spotlight={false} className="min-w-0 space-y-3 p-3 sm:p-4">
        <header className="space-y-1">
          <h3 className="break-words text-xl font-bold font-outfit text-white">{lista.evento}</h3>
          <p className="text-sm text-slate-300">{fechaDeRecogida(lista.fecha)}</p>
        </header>
        <ProgresoRecogidas items={items} />
        <ul className="space-y-2">
          {items.map(item => <RecogidaPersonal key={item.id} item={item}
            puedeMarcar={marcables.has(item.id)}
            ocupado={ocupado}
            marcar={(estado, nota) => actuar(lista.id, { accion: 'marcar', itemId: item.id, estado, nota })} />)}
        </ul>
        {lista.aprobacion && <p className="break-words text-sm text-emerald-200">
          Visto bueno de {lista.aprobacion.por} · {horaDeMarca(lista.aprobacion.en)}
        </p>}
        {lista.permisos?.aprobar && !lista.aprobacion && (
          <div className="space-y-2 border-t border-slate-700 pt-3">
            {!listaCompleta && <p className="text-sm text-slate-300">Pendiente de recogidas imprescindibles.</p>}
            {listaCompleta && items.some(item => !recogidaConfirmada(item)) && <p className="text-sm text-amber-200">Quedan recogidas opcionales pendientes.</p>}
            <Boton variante="primario" className="min-h-11 w-full sm:w-auto" disabled={ocupado || !listaCompleta}
              onClick={() => actuar(lista.id, { accion: 'aprobar' })}>Dar visto bueno</Boton>
          </div>
        )}
      </Tarjeta>;
    })}
  </Tarjeta>;
}
