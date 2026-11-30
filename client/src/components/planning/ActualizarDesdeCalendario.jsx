import { useMemo, useState } from 'react';
import { CalendarSync, Check } from 'lucide-react';
import Boton from '../ui/Boton';
import Chip from '../ui/Chip';
import { fetchCalendarioApuntes } from '../../data/apiService';
import { anadirAlPlanning, eventosQueFaltan, fechasParaCalendario, impedimentoDeAsignacion } from '../../data/actualizarDesdeCalendario';
import { equipoParaReparto, metaDeReparto, NOMBRE_DIA, repartoDe } from '../../data/disponibilidad';
import { candidatosDePerfil, clasificarEquipo } from '../../data/equipoRoles';
import EquipoParaPlanning from './EquipoParaPlanning';
import { fechaLocal } from '../../data/fechasSemana';
import { formatWeekdayShortDay } from '../../utils/dateUtils';

const TIPO = { boda: 'Boda', comunion: 'Comunión', corporativo: 'Corporativo', cumpleanos: 'Cumpleaños', produccion: 'Producción', recogida: 'Recado' };

// «Actualizar desde calendario» (Cuadrante, solo admin): lee el Calendario Gula de la
// semana, enseña lo que falta en el planning con sus tareas propuestas y solo añade
// lo que se deja marcado (actualizarDesdeCalendario.js; lo que ya hay no se toca).
// Props: semana, equipo, onGuardar(parcial) y leerApuntes (por defecto, el servidor).
export default function ActualizarDesdeCalendario({ semana, equipo = [], onGuardar, leerApuntes = fetchCalendarioApuntes }) {
  const [leyendo, setLeyendo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState(null); // { tipo: 'error' | 'ok', texto }
  const [apuntes, setApuntes] = useState(null);
  const [quitadas, setQuitadas] = useState(() => new Set()); // claves de tareas desmarcadas
  const [asignaciones, setAsignaciones] = useState({});
  const [avisoEdicion, setAvisoEdicion] = useState(null);
  const [criterios, setCriterios] = useState(null);
  const reparto = criterios || repartoDe(semana);
  const sinSeleccion = reparto.personasElegidas?.length === 0;
  const propuesta = useMemo(() => apuntes && !sinSeleccion
    ? eventosQueFaltan({ ...semana, meta: metaDeReparto(semana, criterios) }, apuntes, { equipo })
    : null, [apuntes, criterios, equipo, semana, sinSeleccion]);

  const leer = async () => {
    setMensaje(null);
    setApuntes(null);
    setAvisoEdicion(null);
    const rango = fechasParaCalendario(semana);
    if (!rango) { setMensaje({ tipo: 'error', texto: 'No se pueden leer las fechas de la semana.' }); return; }
    setLeyendo(true);
    try {
      const r = await leerApuntes(rango.desde, rango.hasta);
      if (r?.configurado === false) { setMensaje({ tipo: 'error', texto: 'El calendario no está configurado en el servidor (faltan las variables CALENDARIO_* en Render).' }); return; }
      if (!r || r.error) { setMensaje({ tipo: 'error', texto: `No se pudo leer el calendario: ${r?.error || 'sin respuesta'}.` }); return; }
      setQuitadas(new Set());
      setAsignaciones({});
      setApuntes(r.apuntes || []);
    } catch {
      setMensaje({ tipo: 'error', texto: 'No se pudo leer el calendario. Vuelve a intentarlo.' });
    } finally {
      setLeyendo(false);
    }
  };

  const asignadosDe = ({ clave, tarea }) => asignaciones[clave] || tarea.assigned || [];
  const elegidas = (propuesta?.faltan?.flatMap(e => e.tareas) || []).filter(t => !quitadas.has(t.clave))
    .map(t => ({ ...t, tarea: { ...t.tarea, assigned: asignadosDe(t) } }));
  const pools = clasificarEquipo(equipoParaReparto(equipo, { meta: metaDeReparto(semana, criterios) }));
  const avisos = [...new Set([...(propuesta?.avisosCruceSemana || []).map(a => a.mensaje), ...(propuesta?.avisos || [])])];
  const alternar = (clave) => setQuitadas(prev => {
    const s = new Set(prev);
    if (s.has(clave)) s.delete(clave); else s.add(clave);
    return s;
  });
  const alternarPersona = (t, nombre) => {
    const lista = asignadosDe(t);
    const mensaje = lista.includes(nombre) ? '' : impedimentoDeAsignacion({ semana, apuntes, equipo, propuesta: elegidas, fila: t, persona: nombre });
    setAvisoEdicion(mensaje ? { clave: t.clave, mensaje } : null);
    if (mensaje) return;
    setAsignaciones(prev => ({ ...prev, [t.clave]: lista.includes(nombre) ? lista.filter(n => n !== nombre) : [...lista, nombre] }));
  };
  const cambiarReparto = (reparto) => {
    setCriterios(reparto);
    setAsignaciones({});
    setAvisoEdicion(null);
  };

  const anadir = async () => {
    if (guardando) return;
    const eventos = propuesta.faltan.filter(e => e.tareas.some(t => !quitadas.has(t.clave)));
    const nueva = anadirAlPlanning(semana, elegidas, eventos, propuesta);
    setGuardando(true);
    setMensaje(null);
    const fallo = { tipo: 'error', texto: 'No se pudo guardar la propuesta. Revísala y vuelve a intentarlo.' };
    try {
      const resultado = await onGuardar({ schedule: nueva.schedule, saturdaySpecial: nueva.saturdaySpecial, sundayMonday: nueva.sundayMonday, events: nueva.events,
        ...(nueva.meta?.eventosParaAlquiler || nueva.meta?.avisos ? { meta: nueva.meta } : {}),
      });
      if (!resultado?.success) {
        setMensaje(fallo);
        return;
      }
      setApuntes(null);
      setMensaje({ tipo: 'ok', texto: `Añadid${elegidas.length === 1 ? 'a 1 tarea' : `as ${elegidas.length} tareas`} de ${eventos.map(e => e.nombre).join(', ')}. Revísalas en el cuadrante.` });
    } catch {
      setMensaje(fallo);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <section aria-label="Actualizar desde el calendario" className="bg-slate-900/90 border border-slate-800/90 rounded-3xl p-4 sm:p-5 shadow-xl space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xs font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
            <CalendarSync className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />Calendario Gula
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">Trae los eventos y recados (recoger o devolver material) de esta semana que faltan en el planning. Lo que ya hay no se toca.</p>
        </div>
        <Boton variante="primario" onClick={leer} disabled={leyendo || guardando || sinSeleccion} className="w-full sm:w-auto min-h-11 text-xs whitespace-nowrap">
          <CalendarSync className={`w-4 h-4 ${leyendo ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
          {leyendo ? 'Leyendo el calendario…' : 'Actualizar desde calendario'}
        </Boton>
      </div>

      <EquipoParaPlanning equipo={equipo} reparto={reparto} onCambiar={cambiarReparto} deshabilitado={leyendo || guardando} />
      <p className="text-xs text-slate-300">El equipo elegido se aplica a las tareas que añadas ahora.</p>

      {mensaje && (
        <p role={mensaje.tipo === 'error' ? 'alert' : 'status'} className={`text-[11px] rounded-xl px-3 py-2 border ${mensaje.tipo === 'error' ? 'text-rose-300 bg-rose-500/10 border-rose-500/20' : 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20'}`}>
          {mensaje.texto}
        </p>
      )}

      {propuesta?.error && <p role="alert" className="text-sm text-rose-300">{propuesta.error}</p>}
      {propuesta?.faltan?.length === 0 && <p role="status" className="text-sm text-emerald-300">El planning ya tiene todos los eventos y recados del calendario de esta semana.</p>}
      {propuesta?.cambios?.length > 0 && (
        <section aria-label="Cambios en el calendario" className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 animate-fadeIn">
          <h4 className="font-bold">Han cambiado en el calendario. Las tareas no se mueven solas: revísalas en el cuadrante.</h4>
          <ul className="mt-1 list-disc space-y-1 pl-4 break-words">{propuesta.cambios.map(a => <li key={a}>{a}</li>)}</ul>
        </section>
      )}
      {propuesta?.faltan?.length > 0 && (
        <fieldset aria-label="Propuesta del calendario" disabled={guardando} className="min-w-0 space-y-3 animate-fadeIn">
          <p className="text-[11px] text-slate-300">
            Faltan en el planning <b>{propuesta.faltan.length === 1 ? '1 cosa' : `${propuesta.faltan.length} cosas`}</b> del calendario. Deja marcadas las tareas que quieras añadir:
          </p>
          {propuesta.faltan.map(e => (
            <div key={JSON.stringify([e.nombre, e.fechas, e.hora])} className="rounded-2xl border border-sky-500/20 bg-slate-950/60 p-3 space-y-2">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-sm font-bold text-white break-words">{e.nombre}</span>
                <span className="text-[11px] text-sky-300">{TIPO[e.tipo] || e.tipo}</span>
                <span className="text-[11px] text-slate-400">
                  {e.fechas.map(f => formatWeekdayShortDay(fechaLocal(f))).join(', ')}
                  {e.hora ? ` · ${e.hora}` : ''}{e.pax ? ` · ${e.pax} pax` : ''}{e.sitio ? ` · ${e.sitio}` : ''}
                </span>
              </div>
              {e.tareas.length === 0 && <p className="text-[11px] text-slate-500">El calendario no da para proponer tareas: añádelas a mano.</p>}
              <ul className="divide-y divide-slate-800/80">
                {e.tareas.map(t => {
                  const titulo = t.tarea.text || t.tarea.details;
                  const personas = asignadosDe(t);
                  const candidatos = candidatosDePerfil(pools, t.tarea.perfil);
                  return (
                  <li key={t.clave} className="pt-2 pb-1">
                    <label className="flex min-h-11 items-start gap-2 text-xs text-slate-300 cursor-pointer">
                      <input type="checkbox" checked={!quitadas.has(t.clave)} onChange={() => alternar(t.clave)} className="mt-0.5 accent-sky-500 shrink-0" />
                      <span className="min-w-0 break-words">
                        <span className="block font-semibold text-slate-200">{NOMBRE_DIA[t.dia]} <span className="font-normal tabular-nums text-slate-400">· {t.tarea.timeFrame}</span></span>
                        <span>{titulo}</span>
                      </span>
                    </label>
                    <div className="ml-5 text-xs text-slate-300">
                      <p><span className={personas.length < t.tarea.personas ? 'text-amber-300 font-semibold' : 'font-semibold'}>{personas.length}/{t.tarea.personas}</span> · {personas.length ? personas.join(', ') : 'Sin asignar'}</p>
                      {!quitadas.has(t.clave) && !!candidatos.length && (
                        <details>
                          <summary className="min-h-11 cursor-pointer content-center rounded-md text-sky-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">Cambiar asignación</summary>
                          <div role="group" aria-label={`Equipo de ${titulo}`} className="flex flex-wrap gap-1.5 pb-2">
                            {candidatos.map(({ name }) => (
                              <Chip key={name} seleccionado={personas.includes(name)} onClick={() => alternarPersona(t, name)} className="min-h-11 break-all motion-reduce:transition-none">{name}</Chip>
                            ))}
                          </div>
                          {avisoEdicion?.clave === t.clave && <p role="alert" className="pb-2 text-amber-300">{avisoEdicion.mensaje}</p>}
                        </details>
                      )}
                    </div>
                  </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {avisos.length > 0 && (
            <ul className="text-[11px] text-amber-300/90 space-y-0.5 list-disc pl-4">
              {avisos.slice(0, 6).map(a => <li key={a}>{a}</li>)}
            </ul>
          )}
          {avisos.length > 6 && (
            <details className="text-xs text-amber-300/90">
              <summary className="min-h-11 content-center cursor-pointer">Ver {avisos.length - 6} avisos más</summary>
              <ul className="list-disc space-y-1 pl-4">{avisos.slice(6).map(a => <li key={a}>{a}</li>)}</ul>
            </details>
          )}
          <div className="flex flex-col sm:flex-row gap-2">
            <Boton variante="primario" onClick={anadir} disabled={!elegidas.length} className="text-xs">
              <Check className="w-4 h-4" aria-hidden="true" />{guardando ? 'Guardando…' : `Añadir ${elegidas.length === 1 ? '1 tarea' : `${elegidas.length} tareas`} al planning`}
            </Boton>
            <Boton onClick={() => setApuntes(null)} className="min-h-11 text-xs">Descartar</Boton>
          </div>
        </fieldset>
      )}
    </section>
  );
}
