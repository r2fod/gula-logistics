import { useEffect, useRef, useState } from 'react';
import { Sparkles, Check, AlertCircle, RefreshCw, Key, Send, Wand2, BrainCircuit, X } from 'lucide-react';
import { extraerMemoriaDelPrompt, GEMINI_API_KEY_STORAGE_KEY } from '../data/geminiScheduleService';
import { promptCorreccion } from '../data/planificadorIa';
import { resolverPeticion, editarConGemini, esConfirmacionDeChat, pareceRegla } from '../data/editorIa';
import { semanaConPropuesta } from '../data/propuestaPlanning';
import { limitesDe, restriccionesEfectivas } from '../data/disponibilidad';

import { useMemoriaIa } from '../hooks/useMemoriaIa';
import { diffSemana, avisosDePropuesta } from '../data/diffSemana';
import CambiosPropuestos from './asistente/CambiosPropuestos';
import AccionesPropuestas from './asistente/AccionesPropuestas';
import { accionesDeDisponibilidadFija, aplicarAcciones, pideAccionDeApp } from '../data/accionesIa';
import AsignarNuevas from './asistente/AsignarNuevas';
import { preferenciasDeCorrecciones } from '../data/comprobarTareas';
import GastoGemini from './asistente/GastoGemini';
import EstadoClaveIa from './asistente/EstadoClaveIa';
import { useClaveIaServidor } from '../hooks/useClaveIaServidor';
import Modal from './ui/Modal';
import CabeceraModal from './ui/CabeceraModal';
import BotonCerrar from './ui/BotonCerrar';
import { Input, AreaTexto } from './ui/Campo';

// `aprendizaje` (App, aprenderDeFichajes): lo que se sabe de los fichajes reales,
// que Gemini recibe junto con las reglas activas de la memoria. `semanas`: todas, para
// saber quién hizo cada tarea otras semanas (al proponer quién va a una nueva).
// `accionesApp` (App, solo admin): lo que hace falta para aplicar lo que propone fuera del
// cuadrante — { fichajes, guardarFichas, cambiarTarifaFichajes, usarSaldos } (accionesIa.js).
export default function GeminiAssistantModal({ isOpen, activeWeekData, ...props }) {
  if (!isOpen) return null;
  return <Conversacion key={activeWeekData?.id} activeWeekData={activeWeekData} {...props} />;
}

function Conversacion({ onClose, onApplyGeneratedSchedule, activeWeekData, workersList = [], aprendizaje = null, semanas = {}, accionesApp = null }) {
  const [prompt, setPrompt] = useState('');
  // Sin almacenamiento (modo privado, bloqueado) no revienta: sin clave, usa la del servidor.
  const [apiKey, setApiKey] = useState(() => { try { return localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || ''; } catch { return ''; } });
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);
  const [loading, setLoading] = useState(false);
  const [generatedJson, setGeneratedJson] = useState(null);
  // La propuesta tal como llegó de Gemini, para saber qué corrigió el admin al aplicar.
  const [deGemini, setDeGemini] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  // Por dónde fue la última petición (sin Gemini, solo cambios o semana entera) y qué gastó.
  const [resultado, setResultado] = useState(null);
  const [peticiones, setPeticiones] = useState(0); // cada respuesta, sus propias tarjetas
  
  const memoria = useMemoriaIa(true);
  const claveEnServidor = useClaveIaServidor(true);
  // Regla que el asistente ha sacado de lo que se le pidió: se guarda como
  // propuesta y aquí se pregunta si recordarla (no la usa hasta aprobarla).
  const [propuesta, setPropuesta] = useState(null);
  const [mensajes, setMensajes] = useState([]);
  const [base, setBase] = useState(null);
  const [resultadoPlan, setResultadoPlan] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [aplicandoAcciones, setAplicandoAcciones] = useState(false);
  const desplazamiento = useRef(null);
  const ultimo = useRef(null);
  const semanaObsoleta = !!base && (base.updatedAt || activeWeekData?.updatedAt
    ? base.updatedAt !== activeWeekData?.updatedAt
    : base !== activeWeekData);
  const borrador = semanaObsoleta ? null : generatedJson;
  const semanaPropuesta = semanaConPropuesta(activeWeekData, borrador);
  const ocupado = loading || guardando || aplicandoAcciones;

  useEffect(() => {
    if (ultimo.current && desplazamiento.current) desplazamiento.current.scrollTop = ultimo.current.offsetTop;
  }, [mensajes]);

  const agregarMensaje = (rol, texto, contexto = true) => setMensajes(anterior => [...anterior, { rol, texto, contexto }]);

  const handleSaveApiKey = (e) => {
    e.preventDefault();
    try { localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, apiKey.trim()); } catch { /* sin almacenamiento: vale solo mientras siga abierta */ }
    setShowApiKeyInput(false);
  };

  const alguien = workersList[0]?.name || 'Ana';
  const samplePrompts = [
    'Optimiza el reparto de la semana',
    'Revisa los conflictos y la carga de la semana',
    `${alguien} no puede el jueves`,
    '¿Quién hace el próximo montaje?',
  ];

  const handleGenerate = async (e) => {
    e?.preventDefault();
    const peticion = prompt.trim();
    if (!peticion || ocupado) return;

    if (resultado?.acciones?.length && esConfirmacionDeChat(peticion)) {
      setPrompt('');
      agregarMensaje('usuario', peticion, false);
      agregarMensaje('asistente', 'Revisa la tarjeta de cambios y pulsa «Aplicar» para confirmar.', false);
      return;
    }

    setLoading(true);
    setPrompt('');
    setErrorMsg('');
    setPropuesta(null);
    setResultado(null);
    setPeticiones(n => n + 1);
    if (semanaObsoleta) {
      setGeneratedJson(null);
      setBase(null);
      setMensajes(anterior => anterior.map(m => ({ ...m, contexto: false })));
    }
    agregarMensaje('usuario', peticion, false);

    const historial = semanaObsoleta ? [] : mensajes.filter(m => m.contexto).map(({ rol, texto }) => ({ rol, texto }));
    try {
      const r = await resolverPeticion({ peticion, apiKey, semana: activeWeekData, borrador, historial, equipo: workersList, memorias: memoria.activas, aprendizaje, semanas, fichajes: accionesApp?.fichajes || [] });
      if (r.generatedJson && !r.errorMsg) {
        setGeneratedJson(r.generatedJson);
        setDeGemini(r.generatedJson);
        setBase(base && borrador ? base : activeWeekData);
        setResultadoPlan(r);
      }
      setResultado(r);
      if (r.errorMsg) {
        agregarMensaje('asistente', r.errorMsg, false);
        return;
      }

      const esAccion = !!r.acciones?.length || !!accionesDeDisponibilidadFija(peticion, workersList) || pideAccionDeApp(peticion);
      const respuesta = r.resumen || (r.acciones?.length
        ? 'Estas son las acciones que puedo aplicar en la app.'
        : r.generatedJson ? 'He preparado una propuesta para revisar.' : 'No encontré cambios que proponer.');
      setMensajes(anterior => [
        ...anterior.slice(0, -1),
        { rol: 'usuario', texto: peticion, contexto: !esAccion },
        { rol: 'asistente', texto: respuesta, contexto: !esAccion },
      ]);

      // La propuesta de memoria se pide después de tener la respuesta del chat.
      if (pareceRegla(peticion) && !esAccion) {
        const recuerdo = await extraerMemoriaDelPrompt({ prompt: peticion, apiKey });
        if (recuerdo) {
          const regla = await memoria.proponer(recuerdo);
          if (regla?.estado === 'propuesta') setPropuesta(regla);
        }
      }
    } catch (err) {
      console.error(err);
      agregarMensaje('asistente', 'No se pudo completar la petición. Puedes volver a intentarlo.', false);
    } finally {
      setLoading(false);
    }
  };

  // Lo que avisosDeSemana encontró en la propuesta se le devuelve a Gemini para que lo
  // arregle sobre ella misma (no sobre la semana de antes), sin tocar el resto.
  const corregirAvisos = async (avisos) => {
    if (!borrador || ocupado) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const r = await editarConGemini({
        peticion: promptCorreccion(avisos), apiKey, semana: semanaPropuesta, equipo: workersList,
        restricciones: restriccionesEfectivas(semanaPropuesta, workersList), limites: limitesDe(semanaPropuesta), memorias: memoria.activas,
      });
      if (r.generatedJson) {
        setGeneratedJson({ ...borrador, ...r.generatedJson });
        setDeGemini(r.generatedJson);
        setResultadoPlan({ ...r, via: 'cambios' });
      }
      if (r.errorMsg) setErrorMsg(r.errorMsg);
      else if (!r.generatedJson) setErrorMsg('Gemini no ha encontrado cómo corregirlo: revísalo a mano en el editor antes de aplicar.');
    } catch (err) {
      console.error(err);
      setErrorMsg('No se pudieron corregir los avisos. Puedes ajustar el reparto desde la propuesta.');
    } finally {
      setLoading(false);
    }
  };

  const avisos = borrador ? avisosDePropuesta({
    actual: activeWeekData, propuesta: semanaPropuesta, equipo: workersList, camiones: (activeWeekData?.trucks || []).map(t => t?.name),
    restricciones: borrador.disponibilidad || null, extra: resultadoPlan?.avisosExtra || [],
  }) : [];

  const limpiarContexto = () => {
    setGeneratedJson(null);
    setBase(null);
    setMensajes(anterior => anterior.map(m => ({ ...m, contexto: false })));
  };

  const handleApply = async () => {
    if (!borrador || ocupado) return;
    setGuardando(true);
    setErrorMsg('');
    try {
      if (await onApplyGeneratedSchedule(borrador) === false) {
        setErrorMsg('El planning no se ha guardado. Revisa la versión actual antes de intentarlo de nuevo.');
        return;
      }
      preferenciasDeCorrecciones(activeWeekData, deGemini, borrador).slice(0, 3).forEach(texto => { memoria.proponer(texto); });
      limpiarContexto();
      agregarMensaje('asistente', 'Planning guardado.', false);
    } catch (err) {
      console.error(err);
      setErrorMsg('El planning no se ha guardado. Vuelve a intentarlo.');
    } finally {
      setGuardando(false);
    }
  };

  const aplicarEnApp = async (lista) => {
    setAplicandoAcciones(true);
    try {
      const cambios = await aplicarAcciones(lista, { equipo: workersList, ...accionesApp });
      const hechos = cambios.filter(cambio => cambio.ok).length;
      agregarMensaje('asistente', `Cambios aplicados: ${hechos} de ${lista.length}.`, false);
      return cambios;
    } finally {
      setAplicandoAcciones(false);
    }
  };

  return (
    <Modal onCerrar={onClose} botonCerrar={false} ancho="amplio" disposicion="columna" className="h-[94dvh]">
      <div className="shrink-0 border-b border-slate-800 px-3 py-3 sm:px-6">
        <CabeceraModal icono={Wand2} titulo="Asistente de logística"
          subtitulo={activeWeekData?.meta?.week || activeWeekData?.name || 'Semana abierta'}
          acciones={
            <div className="flex shrink-0 items-center">
              <button type="button" onClick={() => setShowApiKeyInput(x => !x)}
                aria-label="Configurar Gemini" aria-expanded={showApiKeyInput}
                className="grid h-11 w-11 place-items-center rounded-xl text-slate-300 transition-colors hover:bg-slate-800">
                <Key className="h-4 w-4" aria-hidden="true" />
              </button>
              <BotonCerrar onClick={onClose} className="grid h-11 w-11 place-items-center" />
            </div>
          }
        />
      </div>

      <div ref={desplazamiento} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-5 pt-4 sm:px-6">
      <EstadoClaveIa enNavegador={!!apiKey.trim()} enServidor={claveEnServidor} className="mb-3" />

      {showApiKeyInput && (
        <form onSubmit={handleSaveApiKey} className="mb-6 p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <label htmlFor="clave-del-chat" className="block text-xs font-semibold text-slate-300">
            Clave de Gemini de este navegador (opcional si el servidor ya tiene la suya)
          </label>
          <div className="flex gap-2">
            <Input
              id="clave-del-chat"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="AIzaSy..."
              tamano="sm"
              fondo="medio"
              className="flex-1"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold hover:bg-amber-400"
            >
              Guardar
            </button>
          </div>
        </form>
      )}

      {!mensajes.length && (
        <div className="space-y-4 py-4 sm:py-8">
          <p className="max-w-md text-lg font-semibold font-outfit text-slate-100">¿Qué quieres revisar del planning?</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {samplePrompts.map(sp => (
              <button key={sp} type="button" onClick={() => setPrompt(sp)}
                className="min-h-11 rounded-xl border border-slate-800 bg-slate-950 p-3 text-left text-sm text-slate-200 transition-colors hover:border-amber-500/40">
                {sp}
              </button>
            ))}
          </div>
        </div>
      )}

      <ol role="log" aria-label="Conversación" aria-relevant="additions" className="space-y-3">
        {mensajes.map(({ rol, texto }, i) => (
          <li key={i} ref={i === mensajes.length - 1 ? ultimo : null}
            className={`w-fit max-w-[94%] rounded-2xl px-3.5 py-2.5 text-sm animate-aparecer motion-reduce:animate-none ${rol === 'usuario'
              ? 'ml-auto bg-amber-500/15 text-amber-100' : 'border border-slate-700/80 bg-slate-950 text-slate-200'}`}>
            <span className="mb-1 block text-[11px] font-semibold text-slate-400">{rol === 'usuario' ? 'Tú' : 'Asistente'}</span>
            <p className="whitespace-pre-line [overflow-wrap:anywhere]">{texto}</p>
          </li>
        ))}
      </ol>
      {loading && <p role="status" className="mt-3 flex items-center gap-2 text-sm text-slate-300"><RefreshCw className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Revisando…</p>}
      {resultado?.via === 'local' && resultado.resumen && !resultado.generatedJson && (
        <p className="mt-2 text-[11px] text-slate-400">0 tokens: contestado sin Gemini.</p>
      )}
      {semanaObsoleta && !guardando && <p role="status" className="mt-3 text-sm text-amber-300">La semana cambió desde que se preparó la propuesta. Envía otro mensaje para revisarla con los últimos datos.</p>}

      {/* Error Message */}
      {errorMsg && (
        <div className="mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Lo que propone cambiar fuera del cuadrante (tarifa, Saldos, festivos, disponibilidad fija) */}
      {resultado?.acciones?.length > 0 && (
        <AccionesPropuestas
          key={peticiones}
          acciones={resultado.acciones}
          bloqueada={ocupado}
          onAplicar={accionesApp ? aplicarEnApp : null}
        />
      )}

      {/* Regla propuesta: se recuerda solo si el admin dice que sí */}
      {propuesta && (
        <div role="status" className="mt-4 space-y-2 rounded-2xl border border-indigo-500/30 bg-indigo-500/10 p-3 animate-aparecer motion-reduce:animate-none">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-indigo-200">
            <BrainCircuit className="h-4 w-4" aria-hidden="true" /> ¿Lo recuerdo para las próximas planificaciones?
          </p>
          <p className="text-sm text-slate-200">«{propuesta.content}»</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={async () => { if (await memoria.aprobar(propuesta._id)) setPropuesta(null); }} className="flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-400">
              <Check className="h-3.5 w-3.5" aria-hidden="true" /> Recordar
            </button>
            <button type="button" onClick={async () => { await memoria.descartar(propuesta._id); setPropuesta(null); }} className="flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white">
              <X className="h-3.5 w-3.5" aria-hidden="true" /> No hace falta
            </button>
          </div>
          <p className="text-[11px] text-slate-400">Si no eliges, queda pendiente en Memoria IA.</p>
        </div>
      )}

      {/* Generated Schedule Preview */}
      {borrador && (
        <div className="mt-6 space-y-4 border-t border-slate-800 pt-6 animate-fadeIn">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-amber-400 flex items-center space-x-1.5">
              <Check className="w-4 h-4" />
              <span>Propuesta de planning</span>
            </h4>
            <span className="text-[11px] text-slate-400">{activeWeekData?.meta?.week}</span>
          </div>

          {/* Qué cambia y qué revisar antes de aplicar (antes solo se veían las bodas del sábado) */}
          <GastoGemini resultado={resultadoPlan} mostrarResumen={false} />

          <CambiosPropuestos diff={diffSemana(activeWeekData, semanaPropuesta)} avisos={avisos} />

          <AsignarNuevas todas bloqueado={ocupado} propuesta={semanaPropuesta} equipo={workersList}
            sugerencias={resultadoPlan?.sugerencias || []} aprendizaje={aprendizaje} onCambiar={editada => {
              const { schedule, saturdaySpecial, sundayMonday } = editada;
              setGeneratedJson({ ...borrador, schedule, saturdaySpecial, sundayMonday });
              setResultadoPlan(previo => ({ ...previo, avisosExtra: [] }));
            }} />

          {avisos.length > 0 && (
            <button
              type="button"
              onClick={() => corregirAvisos(avisos)}
              disabled={ocupado}
              className="w-full py-2.5 px-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200 text-xs font-bold hover:bg-amber-500/20 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loading ? <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Wand2 className="w-4 h-4" aria-hidden="true" />}
              <span>{loading ? 'Corrigiendo…' : 'Pedir a Gemini que lo corrija'}</span>
            </button>
          )}

        </div>
      )}
      </div>

      <form onSubmit={handleGenerate} className="shrink-0 border-t border-slate-800 bg-slate-900 px-3 py-3 sm:px-6">
        {borrador && (
          <div className="mb-2 flex flex-wrap justify-end gap-2">
            <button type="button" disabled={ocupado} onClick={limpiarContexto}
              className="min-h-11 rounded-xl border border-slate-700 px-3 text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50">
              Descartar propuesta
            </button>
            <button type="button" onClick={handleApply} disabled={ocupado}
              aria-label="Aplicar esta Planificación a la App"
              className="flex min-h-11 items-center gap-2 rounded-xl bg-emerald-500 px-3 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
              <Check className="h-4 w-4" aria-hidden="true" />{guardando ? 'Guardando…' : 'Aplicar planificación'}
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <AreaTexto rows={2} aria-label="Mensaje para el asistente" maxLength={1500} value={prompt}
              onChange={e => setPrompt(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (!e.repeat) handleGenerate();
                }
              }}
              placeholder={borrador ? 'Escribe tu solicitud o ajusta la propuesta…' : 'Escribe tu solicitud…'}
              acento="amber-suave" className="block w-full resize-none text-base sm:text-sm" />
          </div>
          <button type="submit" aria-label="Enviar a Gemini" disabled={ocupado || !prompt.trim()}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-amber-500 text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-40">
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </Modal>
  );
}
