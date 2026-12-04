import { AlertTriangle, Check, Clock, Package } from 'lucide-react';
import BarraProgreso from '../ui/BarraProgreso';
import { recogidaConfirmada } from './datosRecogidas';

const ESTADOS = {
  recogido: { texto: 'Recogido', Icono: Check, color: 'bg-emerald-500/15 text-emerald-200' },
  problema: { texto: 'Hay un problema', Icono: AlertTriangle, color: 'bg-rose-500/15 text-rose-200' },
  pendiente: { texto: 'Pendiente', Icono: Package, color: 'bg-amber-500/15 text-amber-200' },
  sinRed: { texto: 'Pendiente de enviar', Icono: Clock, color: 'bg-slate-700 text-slate-100' },
};

export function EstadoRecogida({ item }) {
  const { Icono, texto, color } = ESTADOS[item.pendienteSync ? 'sinRed' : item.estado] || ESTADOS.pendiente;
  return <span className={`inline-flex w-fit max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-bold ${color}`}>
    <Icono className="h-4 w-4 shrink-0" aria-hidden="true" /> {texto}
  </span>;
}

export function ProgresoRecogidas({ items }) {
  const hechas = items.filter(recogidaConfirmada).length;
  return <div className="space-y-2">
    <p className="text-sm font-bold tabular-nums text-slate-200" aria-live="polite">{hechas} de {items.length} recogidas confirmadas</p>
    <BarraProgreso porcentaje={items.length ? hechas / items.length * 100 : 0} etiqueta="Progreso de recogidas" />
  </div>;
}

export function DatosRecogida({ item }) {
  return <div className="min-w-0 space-y-1">
    <p className="break-words font-bold text-white">{item.texto}</p>
    {item.imprescindible && <p className="text-xs font-bold text-amber-200">Imprescindible</p>}
    {(item.cantidad || item.lugar) && <p className="break-words text-sm text-slate-300">{[item.cantidad, item.lugar].filter(Boolean).join(' · ')}</p>}
    {item.nota && <p className="break-words text-sm text-rose-200">{item.nota}</p>}
  </div>;
}
