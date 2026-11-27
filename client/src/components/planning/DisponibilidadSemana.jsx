import React, { useMemo, useState } from 'react';
import { CalendarClock, ChevronDown, Plus, Scale, Sparkles, X } from 'lucide-react';
import Boton from '../ui/Boton';
import BarraProgreso from '../ui/BarraProgreso';
import Desplegable from '../ui/Desplegable';
import { Input, Selector } from '../ui/Campo';
import PropuestaAplicable from '../asistente/PropuestaAplicable';
import { agruparRestricciones, limitesDe, OPCIONES_DIA, personasElegidasDe, restriccionesDe, restriccionesDeFormulario, restriccionesDelEquipo, restriccionesEfectivas, textoGrupo, textosAgrupados, TIPOS_DISPONIBILIDAD } from '../../data/disponibilidad';
import { interpretarDisponibilidad, interpretarEquipoParaReparto } from '../../data/interpretarPeticion';
import { reajustarSemana, revisarPlanning } from '../../data/optimizadorPlanning';
import { avisosDePropuesta } from '../../data/diffSemana';
import { estimarHorasPlanning } from '../../data/estimadoPlanning';
import { formatearHoras } from '../../data/formatoFinanciero';

const OPCIONES_HORAS = [8, 9, 10, 11, 12];
const OPCIONES_DESCANSO = [8, 10, 11, 12];
const OPCIONES_MAX_LOGISTICA = [0, 1, 2, 3, 4, 5, 6];
const FORM_VACIO = { persona: '', dia: 'semana', tipo: 'no', desde: '', hasta: '' };

// Qué puede cada persona esta semana y cuántas horas hace (solo admin, en el Cuadrante).
// Lo que se diga aquí lo respetan el reparto (optimizadorPlanning.js), el calendario al
// regenerar el borrador y Gemini. Al añadir algo se propone el reajuste MÍNIMO del
// planning (solo cambia a quien ya no puede) para aplicarlo de un clic.
// `onGuardar(parcial)`: guarda esos campos en la semana (meta, schedule…).
export default function DisponibilidadSemana({ semana, equipo = [], esBorrador = false, onGuardar, onModificar = null }) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [form, setForm] = useState(FORM_VACIO);
  const [mensaje, setMensaje] = useState(null); // { tipo: 'error' | 'ok', texto }
  const [propuesta, setPropuesta] = useState(null); // { base, semana, cambios, avisos }

  const restricciones = restriccionesDe(semana); // las de esta semana (se pueden quitar aquí)
  const fijas = restriccionesDelEquipo(equipo); // las de la ficha de cada persona
  const limites = limitesDe(semana);
  const personasElegidas = personasElegidasDe(semana);
  const alternarPersona = (nombre) => {
    const actual = personasElegidas.includes(nombre)
      ? personasElegidas.filter(n => n !== nombre)
      : [...personasElegidas, nombre];
    const base = { ...semana, meta: { ...semana.meta, personasElegidas: actual } };
    guardarMeta({ personasElegidas: actual });
    proponer(base, 'equilibrar');
  };
  const incumple = useMemo(() => revisarPlanning(semana, { restricciones: restriccionesEfectivas(semana, equipo), limites: limitesDe(semana) }), [semana, equipo]);
  const horas = useMemo(() => estimarHorasPlanning(semana, equipo).porPersona, [semana, equipo]);
  const maxHoras = Math.max(1, ...horas.map(p => p.horas));

  const guardarMeta = (cambios) => onGuardar({ meta: { ...semana.meta, ...cambios } });

  // Reajuste sobre la semana con la disponibilidad nueva: se enseña antes de aplicarlo.
  const proponer = (base, modo = 'reparar') => {
    const r = reajustarSemana(base, { equipo, restricciones: restriccionesEfectivas(base, equipo), limites: limitesDe(base), modo });
    if (r.error) { setMensaje({ tipo: 'error', texto: r.error }); return; }
    if (!r.cambios.length) {
      setPropuesta(null);
      setMensaje({ tipo: 'ok', texto: modo === 'reparar' ? 'El planning ya lo cumple: no hace falta cambiar a nadie.' : 'No hay un reparto mejor que el actual.' });
      return;
    }
    setPropuesta({ ...r, base, avisos: avisosDePropuesta({ actual: semana, propuesta: r.semana, equipo, restricciones: restriccionesDe(base), extra: r.avisos }) });
  };

  const anadir = (nuevas) => {
    const disponibilidad = [...restricciones, ...nuevas];
    guardarMeta({ disponibilidad });
    setMensaje({ tipo: 'ok', texto: `Guardado: ${textosAgrupados(nuevas).join('; ')}.` });
    proponer({ ...semana, meta: { ...semana.meta, disponibilidad } });
  };

  const anadirDesdeTexto = (e) => {
    e.preventDefault();
    const filtro = interpretarEquipoParaReparto(texto, equipo);
    if (filtro) {
      setTexto('');
      const nuevosLimites = { ...limites, ...(filtro.maxPersonasLogistica ? { maxPersonasLogistica: filtro.maxPersonasLogistica } : {}) };
      const cambiosMeta = {
        ...(filtro.personasElegidas ? { personasElegidas: filtro.personasElegidas } : {}),
        ...(filtro.maxPersonasLogistica ? { limites: nuevosLimites } : {}),
      };
      const base = { ...semana, meta: { ...semana.meta, ...cambiosMeta } };
      guardarMeta(cambiosMeta);
      setMensaje({
        tipo: 'ok',
        texto: `Guardado: ${[
          filtro.personasElegidas ? `solo con ${filtro.personasElegidas.join(', ')}` : '',
          filtro.maxPersonasLogistica ? `máx. ${filtro.maxPersonasLogistica} de logística` : '',
        ].filter(Boolean).join(' · ')}.`,
      });
      proponer(base, 'equilibrar');
      return;
    }
    const entendidas = interpretarDisponibilidad(texto, equipo, { semana });
    if (!entendidas) { setMensaje({ tipo: 'error', texto: 'No lo he entendido. Prueba «Luis no puede el jueves», «Solo hazlo con Ana y Luis» o «Solo con 2 personas de logística».' }); return; }
    setTexto('');
    anadir(entendidas);
  };

  const anadirDesdeFormulario = () => {
    const { restricciones: nuevas, error } = restriccionesDeFormulario(form);
    if (error) { setMensaje({ tipo: 'error', texto: error }); return; }
    setForm(FORM_VACIO);
    anadir(nuevas);
  };

  // Quita un grupo entero ("de lunes a viernes" son varias, una por día).
  const quitar = (ids) => {
    guardarMeta({ disponibilidad: restricciones.filter(r => !ids.includes(r.id)) });
    setPropuesta(null);
    setMensaje(null);
  };

  const aplicar = (abrirEditor = false) => {
    const { schedule, saturdaySpecial, sundayMonday } = propuesta.semana;
    onGuardar({ schedule, saturdaySpecial, sundayMonday, meta: propuesta.base.meta });
    setMensaje({ tipo: 'ok', texto: `Planning reajustado: ${propuesta.cambios.length} ${propuesta.cambios.length === 1 ? 'tarea cambia' : 'tareas cambian'} de persona.` });
    setPropuesta(null);
    if (abrirEditor && onModificar) onModificar();
  };

  const campo = (clave) => ({ value: form[clave], onChange: (e) => setForm(f => ({ ...f, [clave]: e.target.value })) });

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 shadow-lg">
      <button
        type="button"
        onClick={() => setAbierto(a => !a)}
        aria-expanded={abierto}
        className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left sm:px-5"
      >
        <CalendarClock className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block whitespace-nowrap text-sm font-extrabold uppercase tracking-wider text-slate-200">Disponibilidad</span>
          <span className="block text-[11px] text-slate-500">
            {restricciones.length ? `${restricciones.length} ${restricciones.length === 1 ? 'indicación' : 'indicaciones'}` : 'Quién no puede, descansos y límite de horas'}
            {incumple.length > 0 && <span className="text-amber-300"> · {incumple.length} {incumple.length === 1 ? 'aviso' : 'avisos'}</span>}
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${abierto ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      <Desplegable abierto={abierto}>
        <div className="space-y-4 border-t border-slate-800 px-3.5 py-4 sm:px-5">
          <form onSubmit={anadirDesdeTexto} className="flex flex-col gap-2 sm:flex-row">
            <Input id="disp-texto" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ej.: Luis no puede el jueves" tamano="sm" aria-label="Indicación sobre el equipo" />
            <Boton tipo="submit" variante="primario" className="shrink-0 text-xs" disabled={!texto.trim()}>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Añadir
            </Boton>
          </form>

          <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-[1.3fr_1fr_1.2fr_auto]">
            <Selector id="disp-persona" tamano="sm" aria-label="Persona" {...campo('persona')}>
              <option value="">Persona…</option>
              {equipo.map(w => <option key={w.name} value={w.name}>{w.name}</option>)}
            </Selector>
            <Selector id="disp-dia" tamano="sm" aria-label="Día" {...campo('dia')}>
              {OPCIONES_DIA.map(o => <option key={o.valor} value={o.valor}>{o.etiqueta}</option>)}
            </Selector>
            <Selector id="disp-tipo" tamano="sm" aria-label="Qué pasa" {...campo('tipo')}>
              {Object.entries(TIPOS_DISPONIBILIDAD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Selector>
            <Boton variante="secundario" className="text-xs" onClick={anadirDesdeFormulario}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Añadir
            </Boton>
            {form.tipo === 'solo' && (
              <div className="grid grid-cols-2 gap-2 min-[360px]:col-span-2 sm:col-span-4 sm:max-w-xs">
                <Input id="disp-desde" type="time" tamano="sm" aria-label="Desde" {...campo('desde')} />
                <Input id="disp-hasta" type="time" tamano="sm" aria-label="Hasta" {...campo('hasta')} />
              </div>
            )}
          </div>

          {mensaje && (
            <p role={mensaje.tipo === 'error' ? 'alert' : 'status'} className={`text-xs ${mensaje.tipo === 'error' ? 'text-rose-300' : 'text-emerald-300'}`}>{mensaje.texto}</p>
          )}

          {(fijas.length > 0 || restricciones.length > 0) && (
            <ul className="flex flex-wrap gap-2">
              {agruparRestricciones(fijas).map(g => (
                <li key={g.ids.join('-')} title="Todas las semanas: se cambia en la ficha del equipo" className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-400">
                  <span>{textoGrupo(g)}</span>
                  <span className="rounded bg-slate-800 px-1.5 text-[11px] font-bold uppercase text-slate-400">fija</span>
                </li>
              ))}
              {agruparRestricciones(restricciones).map(g => (
                <li key={g.ids.join('-')} className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 py-1 pl-2.5 pr-1 text-xs text-slate-200">
                  <span>{textoGrupo(g)}</span>
                  <button type="button" onClick={() => quitar(g.ids)} aria-label={`Quitar: ${textoGrupo(g)}`} className="rounded-lg p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-300">
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
            <label className="flex items-center gap-2">
              <span className="whitespace-nowrap">Máximo al día</span>
              <Selector id="disp-max" tamano="xs" className="w-auto" value={limites.maxHorasDia} onChange={(e) => guardarMeta({ limites: { ...limites, maxHorasDia: Number(e.target.value) } })}>
                {OPCIONES_HORAS.map(h => <option key={h} value={h}>{h} h</option>)}
              </Selector>
            </label>
            <label className="flex items-center gap-2">
              <span className="whitespace-nowrap">Descanso entre jornadas</span>
              <Selector id="disp-descanso" tamano="xs" className="w-auto" value={limites.descansoMinHoras} onChange={(e) => guardarMeta({ limites: { ...limites, descansoMinHoras: Number(e.target.value) } })}>
                {OPCIONES_DESCANSO.map(h => <option key={h} value={h}>{h} h</option>)}
              </Selector>
            </label>
            <label className="flex items-center gap-2">
              <span className="whitespace-nowrap">Máximo personas logística</span>
              <Selector
                id="disp-max-logistica"
                tamano="xs"
                className="w-auto"
                value={limites.maxPersonasLogistica || 0}
                onChange={(e) => {
                  const maxPersonasLogistica = Number(e.target.value);
                  const nuevosLimites = { ...limites, ...(maxPersonasLogistica > 0 ? { maxPersonasLogistica } : {}) };
                  if (!maxPersonasLogistica) delete nuevosLimites.maxPersonasLogistica;
                  const base = { ...semana, meta: { ...semana.meta, limites: nuevosLimites } };
                  guardarMeta({ limites: nuevosLimites });
                  proponer(base, 'equilibrar');
                }}
              >
                {OPCIONES_MAX_LOGISTICA.map(n => <option key={n} value={n}>{n === 0 ? 'Todo el equipo' : `Máx. ${n} de logística`}</option>)}
              </Selector>
            </label>
          </div>

          {equipo.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Equipo para el reparto {personasElegidas.length > 0 ? `(${personasElegidas.length} elegidas)` : '(todos)'}
                </p>
                {personasElegidas.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const base = { ...semana, meta: { ...semana.meta, personasElegidas: [] } };
                      guardarMeta({ personasElegidas: [] });
                      proponer(base, 'equilibrar');
                    }}
                    className="text-[11px] font-semibold text-amber-300 hover:underline"
                  >
                    Usar todo el equipo
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Elegir personas para el reparto">
                {equipo.map(w => {
                  const activa = personasElegidas.includes(w.name);
                  return (
                    <button
                      key={w.name}
                      type="button"
                      aria-pressed={activa}
                      onClick={() => alternarPersona(w.name)}
                      className={`rounded-xl border px-2.5 py-1 text-xs font-semibold transition-colors ${
                        activa
                          ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                          : personasElegidas.length > 0
                            ? 'border-slate-800 bg-slate-950/60 text-slate-500 hover:border-slate-700 hover:text-slate-300'
                            : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {w.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {horas.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Horas planificadas esta semana</p>
              {/* Una sola rejilla (las filas son `contents`): la columna de nombres mide lo
                  que el más largo, así nada se corta y las barras quedan alineadas. */}
              <ul className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5 text-xs">
                {horas.map(p => (
                  <li key={p.nombre} className="contents">
                    <span className="whitespace-nowrap text-slate-300">{p.nombre}</span>
                    <BarraProgreso porcentaje={(p.horas / maxHoras) * 100} pista="h-2 bg-slate-950 border border-slate-800" etiqueta={`Horas de ${p.nombre}`} />
                    <span className="text-right font-mono tabular-nums text-slate-400">{formatearHoras(p.horas)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {incumple.length > 0 && !propuesta && (
            <div role="alert" className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
              <ul className="list-disc space-y-0.5 pl-4">{incumple.map((a, i) => <li key={i}>{a}</li>)}</ul>
              <Boton variante="secundario" className="text-xs" onClick={() => proponer(semana)}>Reajustar para cumplirlo</Boton>
            </div>
          )}

          {esBorrador && !propuesta && (
            <Boton variante="secundario" className="text-xs" onClick={() => proponer(semana, 'equilibrar')}>
              <Scale className="h-3.5 w-3.5" aria-hidden="true" /> Repartir de nuevo equilibrando horas
            </Boton>
          )}

          {propuesta && (
            <PropuestaAplicable
              titulo="Reajuste propuesto (sin Gemini): revísalo antes de aplicarlo"
              actual={semana} propuesta={propuesta.semana} avisos={propuesta.avisos}
              onAplicar={() => aplicar(false)}
              onModificar={onModificar ? () => aplicar(true) : null}
              onDescartar={() => setPropuesta(null)}
            />
          )}
        </div>
      </Desplegable>
    </section>
  );
}
