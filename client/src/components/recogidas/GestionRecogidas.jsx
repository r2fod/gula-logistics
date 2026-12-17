import { useState } from 'react';
import { AlertTriangle, PackageCheck, Pencil, Plus, Trash2 } from 'lucide-react';
import { useDialog } from '../../contexts/DialogContext';
import { plano } from '../../utils/texto';
import Boton from '../ui/Boton';
import { Campo, Input, Selector } from '../ui/Campo';
import Tarjeta from '../ui/Tarjeta';
import { DatosRecogida, EstadoRecogida, ProgresoRecogidas } from './PresentacionRecogidas';
import { fechaDeRecogida, horaDeMarca, listaRevisable, recogidaConfirmada } from './datosRecogidas';

const claveEvento = ({ evento, fecha }) => `${fecha}|${plano(evento)}`;
const formulario = 'grid min-w-0 gap-3 rounded-xl border border-slate-700 bg-slate-950/60 p-3 sm:grid-cols-2';
const datosForm = e => Object.fromEntries(new FormData(e.currentTarget));
const personasDe = equipo => [...new Set(equipo.map(persona => persona.name).filter(Boolean))];

function Persona({ etiqueta, name, opciones, valor }) {
  return <Campo etiqueta={etiqueta}>
    <Selector name={name} defaultValue={valor || ''} required className="w-full !text-base">
      <option value="">Elige una persona</option>
      {opciones.map(opcion => <option key={opcion} value={opcion}>{opcion}</option>)}
    </Selector>
  </Campo>;
}

function CrearLista({ eventos, equipo, weekId, actuar, ocupado, responsables }) {
  const [seleccion, setSeleccion] = useState('');
  const [titular, setTitular] = useState(responsables?.titular || '');
  return <form className={formulario} onSubmit={async e => {
    e.preventDefault();
    const { titular, suplente } = datosForm(e);
    const evento = eventos.find(opcion => claveEvento(opcion) === seleccion);
    if (evento && await actuar(`${weekId}|${seleccion}`, { accion: 'crear', evento: evento.evento, fecha: evento.fecha, titular, suplente }) !== false) setSeleccion('');
  }}>
    <Campo etiqueta="Evento" className="sm:col-span-2">
      <Selector value={seleccion} onChange={e => setSeleccion(e.target.value)} required className="w-full !text-base">
        <option value="">Elige un evento del cuadrante</option>
        {eventos.map(evento => <option key={claveEvento(evento)} value={claveEvento(evento)}>{evento.evento} · {fechaDeRecogida(evento.fecha)}</option>)}
      </Selector>
    </Campo>
    <Campo etiqueta="Responsable del visto bueno">
      <Selector name="titular" value={titular} onChange={e => setTitular(e.target.value)} required className="w-full !text-base">
        <option value="">Elige una persona</option>
        {equipo.map(persona => <option key={persona} value={persona}>{persona}</option>)}
      </Selector>
    </Campo>
    <Persona etiqueta="Suplente" name="suplente" opciones={equipo.filter(persona => persona !== titular)} valor={responsables?.suplente} />
    <Boton tipo="submit" variante="primario" className="min-h-11 w-full sm:w-fit" disabled={ocupado || !seleccion}>Crear lista de recogidas</Boton>
  </form>;
}

// Alta de una recogida o, con `item`, su corrección.
function FormularioRecogida({ item = null, asignados, actuar, cancelar, ocupado, sugerirTaxi = false }) {
  const [nombre, setNombre] = useState(item?.texto || '');
  const [obligatoria, setObligatoria] = useState(!!item?.imprescindible);
  const personas = item && !asignados.includes(item.responsable) ? [item.responsable, ...asignados] : asignados;
  return <form className={formulario} onSubmit={async e => {
    e.preventDefault();
    const { texto, cantidad, lugar, responsable, imprescindible } = datosForm(e);
    if (!texto.trim()) return;
    const datos = { texto: texto.trim(), cantidad: cantidad.trim(), lugar: lugar.trim(), responsable, imprescindible: !!imprescindible };
    if (await actuar(item ? { accion: 'editar', itemId: item.id, item: datos } : { accion: 'agregar', item: { id: crypto.randomUUID(), ...datos } }) !== false) cancelar();
  }}>
    {sugerirTaxi && <Boton className="min-h-11 w-fit sm:col-span-2" onClick={() => { setNombre('Taxi de comida'); setObligatoria(true); }}>Usar «Taxi de comida»</Boton>}
    <Campo etiqueta="Qué hay que recoger">
      <Input name="texto" value={nombre} onChange={e => setNombre(e.target.value)} required maxLength={120} className="w-full !text-base" />
    </Campo>
    <Persona etiqueta="Quién lo recoge" name="responsable" opciones={personas} valor={item?.responsable} />
    <Campo etiqueta="Cantidad (opcional)">
      <Input name="cantidad" defaultValue={item?.cantidad} maxLength={40} className="w-full !text-base" />
    </Campo>
    <Campo etiqueta="Lugar (opcional)">
      <Input name="lugar" defaultValue={item?.lugar} maxLength={120} className="w-full !text-base" />
    </Campo>
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-bold text-amber-200 sm:col-span-2">
      <input type="checkbox" name="imprescindible" checked={obligatoria} onChange={e => setObligatoria(e.target.checked)} className="h-5 w-5 accent-amber-400" /> Imprescindible para el visto bueno
    </label>
    <div className="flex flex-wrap gap-2 sm:col-span-2">
      <Boton tipo="submit" variante="primario" className="min-h-11" disabled={ocupado}>{item ? 'Guardar cambios' : 'Guardar recogida'}</Boton>
      <Boton className="min-h-11" disabled={ocupado} onClick={cancelar}>Cancelar</Boton>
    </div>
  </form>;
}

function InfoVistoBueno({ lista, faltan, ocupado, actuar }) {
  const responsable = lista.suplencia ? lista.suplente : lista.titular;
  const puedeAprobar = !!lista.permisos?.aprobar;
  const revisable = listaRevisable(lista.items);
  return <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-800/65 p-3">
    <h4 className="font-bold text-white">Visto bueno</h4>
    {lista.aprobacion ? (
      <p className="break-words text-sm text-emerald-200">Visto bueno de {lista.aprobacion.por} · {horaDeMarca(lista.aprobacion.en)}</p>
    ) : (
      <>
        {responsable && <p className="break-words text-sm text-slate-300">{lista.suplencia ? 'Suplencia activa' : 'Responsable'} · {responsable}</p>}
        <p className="text-sm text-slate-300">{faltan.length ? 'Pendiente de recogidas imprescindibles' : revisable ? 'Listo para revisar' : 'Añade una recogida para iniciar la revisión'}</p>
        {revisable && !puedeAprobar && responsable && <p className="text-sm text-slate-300">El responsable puede dar el visto bueno desde su enlace personal.</p>}
        <div className="flex flex-wrap gap-2">
          {puedeAprobar && <Boton variante="primario" className="min-h-11" disabled={ocupado || !revisable}
            onClick={() => actuar({ accion: 'aprobar' })}>Dar visto bueno</Boton>}
          {lista.suplente && lista.permisos?.gestionar && <Boton className="min-h-11" disabled={ocupado}
            onClick={() => actuar({ accion: 'suplir', suplencia: !lista.suplencia })}>{lista.suplencia ? 'Terminar suplencia' : 'Activar suplencia'}</Boton>}
        </div>
      </>
    )}
  </div>;
}

function ListaGestionada({ lista, asignados, ocupado, actuar }) {
  const [agregando, setAgregando] = useState(false);
  const [editando, setEditando] = useState(null);
  const { confirm } = useDialog();
  const quitar = async (item) => {
    const aviso = recogidaConfirmada(item) ? `\n\n${item.confirmadoPor} ya la confirmó: se pierde esa confirmación.` : '';
    if (await confirm(`¿Quitar «${item.texto}» de ${item.responsable}?${aviso}`, { type: 'delete', title: 'Quitar recogida', confirmText: 'Quitar' })) actuar({ accion: 'quitar', itemId: item.id });
  };
  const faltan = lista.items.filter(item => item.imprescindible && !recogidaConfirmada(item));
  const gestionar = lista.permisos?.gestionar;
  return <Tarjeta as="article" spotlight={false} className="min-w-0 space-y-3 p-3 sm:p-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="break-words text-xl font-bold font-outfit text-white">{lista.evento}</h3>
        <p className="text-sm text-slate-300">{fechaDeRecogida(lista.fecha)}</p>
      </div>
      {gestionar && !agregando && <Boton variante="primario" className="min-h-11" disabled={ocupado} onClick={() => setAgregando(true)}>
        <Plus className="h-4 w-4" aria-hidden="true" /> Añadir recogida
      </Boton>}
    </header>
    <ProgresoRecogidas items={lista.items} />
    {!!faltan.length && <div className="flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-amber-100">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 break-words font-bold">{faltan.length === 1 ? 'Falta' : 'Faltan'} {faltan.map(item => item.texto).join(', ')}</p>
    </div>}
    {agregando && <FormularioRecogida asignados={asignados} actuar={actuar} cancelar={() => setAgregando(false)} ocupado={ocupado}
      sugerirTaxi={!lista.items.some(item => plano(item.texto) === 'taxi de comida')} />}
    {!lista.items.length && <p className="text-sm text-slate-300">Esta lista aún no tiene recogidas.</p>}
    <ul className="divide-y divide-slate-700">
      {lista.items.map(item => <li key={item.id} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.8fr)]">
        <DatosRecogida item={item} />
        <p className="break-words text-sm text-slate-200">{item.responsable}</p>
        <div className="min-w-0 space-y-1">
          <EstadoRecogida item={item} />
          {item.confirmadoPor && <p className="break-words text-xs text-slate-300">{item.confirmadoPor} · {horaDeMarca(item.confirmadoEn)}</p>}
        </div>
        {gestionar && editando !== item.id && <div className="flex flex-wrap gap-2 sm:col-span-3">
          {!recogidaConfirmada(item) && <Boton className="min-h-11" disabled={ocupado} aria-label={`Editar ${item.texto}`} onClick={() => setEditando(item.id)}>
            <Pencil className="h-4 w-4" aria-hidden="true" /> Editar
          </Boton>}
          <Boton variante="fantasmaPeligro" className="min-h-11" disabled={ocupado} aria-label={`Quitar ${item.texto}`} onClick={() => quitar(item)}>
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Quitar
          </Boton>
        </div>}
        {gestionar && editando === item.id && <div className="sm:col-span-3">
          <FormularioRecogida item={item} asignados={asignados} actuar={actuar} cancelar={() => setEditando(null)} ocupado={ocupado} />
        </div>}
      </li>)}
    </ul>
    <InfoVistoBueno lista={lista} faltan={faltan} ocupado={ocupado} actuar={actuar} />
  </Tarjeta>;
}

export default function GestionRecogidas({ listas = [], mutar, cargando, error, eventos = [], equipo = [], weekId }) {
  const [ocupado, setOcupado] = useState(false);
  const actuar = async (id, cambio) => {
    setOcupado(true);
    try { return await mutar(id, cambio); }
    finally { setOcupado(false); }
  };
  const personas = personasDe(equipo);
  const eventosDeSemana = new Map(eventos.map(evento => [claveEvento(evento), evento]));
  const abiertas = new Set(listas.map(claveEvento));
  const porCrear = eventos.filter(evento => !abiertas.has(claveEvento(evento)));

  return <Tarjeta as="section" aria-label="Gestionar recogidas" variante="panel" spotlight={false} className="space-y-4 p-4">
    <h2 className="flex items-center gap-2 text-lg font-bold font-outfit text-white">
      <PackageCheck className="h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" /> Gestionar recogidas
    </h2>
    {cargando && <p role="status" className="text-sm text-slate-300">Cargando recogidas…</p>}
    {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
    {!cargando && !listas.length && !porCrear.length && <p className="text-sm text-slate-300">Esta semana no tiene eventos con fecha en el cuadrante.</p>}
    {listas.map(lista => <ListaGestionada key={lista.id} lista={lista} ocupado={ocupado}
      asignados={eventosDeSemana.get(claveEvento(lista))?.asignados?.filter(nombre => personas.includes(nombre)) || []}
      actuar={cambio => actuar(lista.id, cambio)} />)}
    {!!porCrear.length && weekId && <CrearLista eventos={porCrear} equipo={personas} weekId={weekId} actuar={actuar} ocupado={ocupado} responsables={listas.at(-1)} />}
  </Tarjeta>;
}
