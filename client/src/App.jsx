import React, { useState, useEffect, useRef, useMemo, lazy, Suspense } from 'react';
import {
  ShieldCheck,
  ShieldAlert
} from 'lucide-react';

import ClockInModal from './components/ClockInModal';

import WorkerView from './components/WorkerView';
import PublicView from './components/PublicView';
import BackgroundAnimation from './components/BackgroundAnimation';
import Cargando from './components/ui/Cargando';
import AlAbrir from './components/ui/AlAbrir';
import { precargarEnReposo } from './utils/precargar';
import { cargarFestivosLocales } from './data/festivosGuardados';
import { pasarADiaHabil } from './data/festivosSemana';
import { pestanaDesdeUrl } from './components/panel/pestanas';
import AdminLoginModal from './components/AdminLoginModal';
// El panel de admin/socias y sus editores se descargan solo cuando hacen falta: un
// trabajador en su móvil no los usa (antes todo iba en un único archivo de ~1 MB).
// Las ventanas, además, no se montan hasta abrirlas (<AlAbrir>): montadas desde el
// principio, el panel no se pintaba hasta tenerlas todas bajadas. Con el panel ya en
// pantalla se van trayendo en segundo plano (precargarEnReposo).
const PartnerDashboardView = lazy(() => import('./components/PartnerDashboardView'));
const VENTANAS = {
  semanas: () => import('./components/WeekManagerModal'),
  asistente: () => import('./components/GeminiAssistantModal'),
  equipo: () => import('./components/AdminWorkerEditorModal'),
  planning: () => import('./components/AdminTaskEditorModal'),
  enlaces: () => import('./components/EnlacesWhatsAppModal'),
};
const WeekManagerModal = lazy(VENTANAS.semanas);
const GeminiAssistantModal = lazy(VENTANAS.asistente);
const AdminWorkerEditorModal = lazy(VENTANAS.equipo);
const AdminTaskEditorModal = lazy(VENTANAS.planning);
const EnlacesWhatsAppModal = lazy(VENTANAS.enlaces);

// Mientras llega el panel, ya con el fondo de la pestaña que se va a abrir (luego lo
// pinta el propio panel, que es quien sabe en qué pestaña está).
const CargandoPanel = () => (
  <Cargando texto="Cargando el panel…" className="min-h-[60vh]">
    <BackgroundAnimation viewMode={pestanaDesdeUrl(window.location.search)} />
  </Cargando>
);
import {
  fetchClockEntriesFromAPI,
  accesoAFichajes,
  fetchClockEntryChangesFromAPI,
  guardarCopiaFichajes,
  getStoredAdminToken,
  setStoredAdminToken,
  getStoredSociasToken,
  setStoredSociasToken,
  guardarTokenTrabajador,
  revisarAccesoGuardado,
  logoutAdmin,
  fetchWeeksFromAPI,
  fetchCalendarioApuntes,
  createDraftWeekInAPI,
  retryPendingClockEntries,
  retryPendingTaskPatches,
  saveWeeksToAPI,
  getAiMemories
} from './data/apiService';
import { pairShiftsFromEntries } from './data/shiftCalculations';
import { fichajesDeLaSemana, ultimaModificacion, fusionarCambiosFichajes } from './data/fichajes';
import { aprenderDeFichajes } from './data/aprendizajeFichajes';
import { aprenderDelPlanning } from './data/conocimientoPlanning';
import { semanaDeLaVispera } from './data/vispera';
import { getWeekRange } from './data/taskPlanning';
import { semanaPedidaEnEnlace } from './data/enlaces';
import { parseWeekRange } from './data/taskPlanning';

import { useWorkers } from './hooks/useWorkers';
import { useBalances } from './hooks/useBalances';
import { useClockings } from './hooks/useClockings';
import { useWeeks } from './hooks/useWeeks';
import { useDialog } from './contexts/DialogContext';

export default function App() {
  const { alert, confirm } = useDialog();
  const { workersList, setWorkersList, tarifas, handleRemoveWorker, handleUpdateWorker, handleUpdateWorkers, handleGuardarTarifas } = useWorkers();
  const { balancesData, setBalancesData, handleAddWorker, handleTarifaEnSaldos } = useBalances(workersList, setWorkersList);
  
  // Modals
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isWeekModalOpen, setIsWeekModalOpen] = useState(false);
  const [isGeminiModalOpen, setIsGeminiModalOpen] = useState(false);
  const [isClockInModalOpen, setIsClockInModalOpen] = useState(false);
  const [isWorkerEditorModalOpen, setIsWorkerEditorModalOpen] = useState(false);
  const [isTaskEditorModalOpen, setIsTaskEditorModalOpen] = useState(false);
  const [isAdminLoginOpen, setIsAdminLoginOpen] = useState(false);

  const [activeWorker, setActiveWorker] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const workerParam = params.get('worker');
    const hasAdminSession = !!getStoredAdminToken();
    const hasSociasAcceso = params.has('socias') || Boolean(params.get('acceso')) || Boolean(getStoredSociasToken());
    if (workerParam) {
      return workersList.find(w => w.name.toLowerCase() === workerParam.toLowerCase())?.name || null;
    }
    if (!params.has('socias') && !params.get('acceso') && !hasAdminSession && !hasSociasAcceso && params.get('view') !== 'public') {
      try {
        const lastWorker = localStorage.getItem('gula_last_worker_v1');
        if (lastWorker) {
          return workersList.find(w => w.name.toLowerCase() === lastWorker.toLowerCase())?.name || null;
        }
      } catch { /* sin almacenamiento (modo privado): se sigue sin él */ }
    }
    return null;
  });
  const [clockInWorker, setClockInWorker] = useState(null);
  // El enlace ?worker= se resuelve al abrir con la lista de equipo que haya en el
  // dispositivo; en un móvil nuevo esa lista es la de arranque y no trae a quien
  // entró hace poco, así que su enlace abría la vista pública hasta recargar. Ahora
  // se reconoce en cuanto llega el equipo real del servidor. (Salir de la vista del
  // trabajador limpia la URL, así que esto no le deja atrapado en ella.)
  const nombreEnlace = new URLSearchParams(window.location.search).get('worker');
  const trabajadorActivo = activeWorker
    || (nombreEnlace && workersList.find(w => w.name.toLowerCase() === nombreEnlace.toLowerCase())?.name)
    || null;

  const abrirModalFichar = (workerName) => {
    setClockInWorker(typeof workerName === 'string' ? workerName : null);
    setIsClockInModalOpen(true);
  };
  const cerrarModalFichar = () => {
    setIsClockInModalOpen(false);
    setClockInWorker(null);
  };

  const {
    allWeeks,
    setAllWeeks,
    activeWeekId,
    setActiveWeekId,
    activeWeek,
    updateWeeks,
    handleUpdateActiveWeek,
    toggleTask,
    markTaskCompleted,
    handleCreateWeek,
    renombrarSemana,
    archivarSemana,
    handleApplyGeminiSchedule,
    deshacerIa,
    cambiadaTrasIa,
    deshacerUltimaIa,
    olvidarDeshacerIa,
    lastLocalEditRef
  } = useWeeks({
    persona: trabajadorActivo,
    congelar: isTaskEditorModalOpen || isGeminiModalOpen || isWeekModalOpen || isClockInModalOpen,
  });

  const {
    setClockEntries,
    activeClockEntries,
    deletedClockEntries,
    handleClockEntryCreated,
    handleUpdateClockEntry,
    handleCambiarTarifa,
    handleDeleteClockEntry,
    handleDeleteClockEntries,
    handleRestoreClockEntry,
    handleVaciarPapelera,
    handleMarcarRevisado
  } = useClockings(markTaskCompleted);

  // Fichajes SOLO de la semana activa para las vistas de los trabajadores y
  // nóminas (así ven solo su semana). Para el PartnerDashboard (saldos y
  // financiero) se usan todos (activeClockEntries) para no romper el histórico.
  // La ventana y los turnos abiertos los decide fichajesDeLaSemana (data/fichajes.js).
  const rangoSemanaActiva = useMemo(() => getWeekRange(activeWeek), [activeWeek]);
  // Admin mode state — the source of truth is the signed backend session
  // token (getStoredAdminToken), never a plain localStorage flag a visitor
  // could fake from devtools with localStorage.setItem('x', 'true').
  const [isAdminUnlocked, setIsAdminUnlocked] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return !!(getStoredAdminToken() || params.get('token') || params.get('key'));
  });
  const isAdmin = isAdminUnlocked;

  const turnosFichados = useMemo(() => pairShiftsFromEntries(activeClockEntries), [activeClockEntries]);

  // Lo que el asistente aprende solo: de los fichajes (duraciones, quién hace cada tipo) y
  // del planning de las semanas aceptadas (camiones y tareas que se repiten, del grafo).
  // Es un grafo de todas las semanas: solo con sesión de admin (nadie más usa la IA).
  const turnosCerrados = turnosFichados.shifts;
  const aprendizaje = useMemo(
    () => (isAdmin ? { ...aprenderDeFichajes(turnosCerrados, allWeeks), planning: aprenderDelPlanning(allWeeks, workersList) } : null),
    [isAdmin, turnosCerrados, allWeeks, workersList]
  );
  const currentWeekClockEntries = useMemo(() => {
    const abiertos = Object.values(turnosFichados.activeShifts);
    // fichajesDeLaSemana de data/fichajes.js se encarga de todo: 
    // ventana correcta [martes 00:00, martes siguiente 00:00) y turnos abiertos.
    return fichajesDeLaSemana(activeClockEntries, rangoSemanaActiva, abiertos);
  }, [activeClockEntries, turnosFichados, rangoSemanaActiva]);


  // Anticipación automática de semanas (desde el calendario, como BORRADOR).
  // Solo con sesión de admin; como mucho cada 6 h por navegador; idempotente
  // (el servidor no duplica ni pisa) y silenciosa si el calendario no está
  // configurado. Por ref porque el efecto que la dispara se monta una vez.
  const [avisoAnticipacion, setAvisoAnticipacion] = useState(null);
  const anticipacionEnCursoRef = useRef(false);

  // Tras crear o regenerar borradores, Gemini los revisa una vez (modo barato: solo
  // cambios, editorIa.js) y se guarda lo que cambió en meta.revisionIa; el admin da
  // el toque final al aceptarlos. Sin clave o si falla, el borrador se queda como salió
  // del calendario. Se carga aparte para no pesar en la vista del trabajador.
  const revisarBorradoresConIa = async (weekIds, semanas) => {
    const [{ revisarBorradorConGemini }, { GEMINI_API_KEY_STORAGE_KEY }] = await Promise.all([import('./data/editorIa'), import('./data/geminiScheduleService')]);
    let apiKey = '';
    try { apiKey = localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || ''; } catch { /* sin almacenamiento: la del servidor */ }
    const memorias = await getAiMemories().catch(() => []);
    let revisadas = 0;
    for (const weekId of weekIds) {
      const semana = semanas?.[weekId];
      if (!semana) continue;
      const r = await revisarBorradorConGemini({ semana, apiKey, equipo: workersList, memorias, aprendizaje });
      if (r.errorMsg) continue;
      const revisionIa = { el: new Date().toISOString(), cambios: r.aplicados || 0, tokens: r.uso?.total || 0 };
      const guardado = await saveWeeksToAPI({ [weekId]: { ...semana, ...(r.generatedJson || {}), meta: { ...semana.meta, revisionIa } } });
      if (guardado && !guardado.conflict) revisadas += 1;
    }
    if (revisadas) {
      const nuevas = await fetchWeeksFromAPI();
      if (nuevas) setAllWeeks(nuevas);
    }
    return revisadas;
  };
  const ejecutarAnticipacion = async (force = false, reparto = null) => {
    // Con motivo (lo enseña «Nueva semana»): antes, si ya se estaba leyendo el calendario
    // al abrir el panel, el botón decía «No se devolvió respuesta del servidor».
    if (!getStoredAdminToken()) return { ok: false, error: 'hace falta la sesión de admin.' };
    if (anticipacionEnCursoRef.current) return { ok: false, error: 'ya se está leyendo; espera unos segundos y vuelve a intentarlo.' };
    const CLAVE = 'gula_anticipacion_v1';
    let ultima = 0;
    try { ultima = Number(localStorage.getItem(CLAVE) || 0); } catch { /* sin almacenamiento */ }
    if (!force && (Date.now() - ultima < 6 * 60 * 60 * 1000)) return;
    anticipacionEnCursoRef.current = true;
    try {
      const semanas = await fetchWeeksFromAPI();
      if (!semanas) return { ok: false, error: 'no se pudieron leer las semanas del servidor.' };
      // Solo lo usa el admin: se carga aparte (generador + optimizador) para no pesar en la vista del trabajador.
      const { anticiparSemanas } = await import('./data/anticipacion');
      await cargarFestivosLocales(); // el generador mueve los alquileres que caen en festivo
      const r = await anticiparSemanas({
        semanas, hoy: new Date(), roster: workersList, reparto,
        leerApuntes: fetchCalendarioApuntes, crearBorrador: createDraftWeekInAPI,
      });
      if (r.estado === 'error') return { ok: false, error: r.error };
      if (r.estado === 'no-configurado') return { ok: false, error: 'El servidor aún no tiene configuradas las claves del calendario.' };
      try { localStorage.setItem(CLAVE, String(Date.now())); } catch { /* sin almacenamiento */ }
      if (r.creadas.length > 0) {
        const nuevas = await fetchWeeksFromAPI();
        if (nuevas) setAllWeeks(nuevas);
        const revisadas = nuevas ? await revisarBorradoresConIa(r.creadas.map(c => c.weekId), nuevas) : 0;
        setAvisoAnticipacion(`📅 Borrador${r.creadas.length > 1 ? 'es' : ''} preparado${r.creadas.length > 1 ? 's' : ''} desde el calendario${revisadas ? ' y revisado por Gemini' : ''}: ${r.creadas.map(c => `${c.name} (${c.dateRange.replace(/^Del /, '')})`).join(' · ')}. Revísalo${r.creadas.length > 1 ? 's' : ''} y acéptalo${r.creadas.length > 1 ? 's' : ''} en el selector de semanas.`);
      }
      return { ok: true, creadas: r.creadas.length, omitidas: r.omitidas.length, detallesOmitidas: r.omitidas };
    } finally {
      anticipacionEnCursoRef.current = false;
    }
  };
  const ejecutarAnticipacionRef = useRef(ejecutarAnticipacion);
  useEffect(() => {
    ejecutarAnticipacionRef.current = ejecutarAnticipacion;
  });

  // Primera pasada poco después de abrir la app y luego cada 30 min (el límite de
  // 6 h por navegador está dentro de ejecutarAnticipacion).
  useEffect(() => {
    const primera = setTimeout(() => ejecutarAnticipacionRef.current(), 4000);
    const ciclo = setInterval(() => ejecutarAnticipacionRef.current(), 30 * 60 * 1000);
    return () => { clearTimeout(primera); clearInterval(ciclo); };
  }, []);

  // Vuelve a generar un BORRADOR concreto desde el calendario (pierde sus cambios).
  const regenerarBorrador = async (weekId) => {
    const semanas = await fetchWeeksFromAPI();
    const semana = semanas?.[weekId];
    const rango = semana && parseWeekRange(semana.meta?.dateRange, new Date());
    if (!rango) { await alert('No se pudo leer el rango de fechas de esta semana.', { type: 'error' }); return; }
    
    const isConfirmed = await confirm('Se volverá a generar este borrador desde el calendario y se PERDERÁN los cambios que hayas hecho en él. ¿Continuar?', { type: 'warning' });
    if (!isConfirmed) return;
    
    const clave = `${rango.start.getFullYear()}-${String(rango.start.getMonth() + 1).padStart(2, '0')}-${String(rango.start.getDate()).padStart(2, '0')}`;
    const { anticiparSemanas } = await import('./data/anticipacion');
    const r = await anticiparSemanas({
      semanas, hoy: new Date(), roster: workersList,
      leerApuntes: fetchCalendarioApuntes, crearBorrador: createDraftWeekInAPI,
      inicios: [rango.start], reemplazar: true, idsForzados: { [clave]: weekId },
    });
    if (r.estado === 'no-configurado') { await alert('El calendario no está configurado en el servidor (variables CALENDARIO_* en Render).', { type: 'error' }); return; }
    if (r.estado === 'error') { await alert(`No se pudo leer el calendario: ${r.error}`, { type: 'error' }); return; }
    if (r.creadas.length === 0) { await alert(`No se ha regenerado: ${r.omitidas[0]?.motivo || 'sin cambios'}.`, { type: 'info' }); return; }
    const nuevas = await fetchWeeksFromAPI();
    if (nuevas) {
      setAllWeeks(nuevas);
      await revisarBorradoresConIa([weekId], nuevas);
    }
  };

  const eliminarSemana = async (id, version, nombre) => {
    const confirmado = await confirm(`¿Eliminar «${nombre}» del planning? Se conservará su historial de fichajes.`, { type: 'warning' });
    return confirmado ? archivarSemana(id, version) : { cancelado: true };
  };

  const [isPublicPreviewMode, setIsPublicPreviewMode] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('view') === 'public';
  });
  // El panel (planificación + saldos) solo se abre con acceso REAL: sesión de admin
  // o enlace de socias de solo lectura (`acceso=`). Antes bastaba `?socias` o
  // `?admin` en la URL y los saldos salían de un endpoint público.
  const [isPartnerMode, setIsPartnerMode] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('worker') || params.get('view') === 'public') return false;
    return !!(getStoredAdminToken() || getStoredSociasToken() || params.get('token') || params.get('key') || params.get('acceso'));
  });
  // Aviso en la vista pública cuando un enlace de socias ya no da acceso.
  const [avisoAcceso, setAvisoAcceso] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const hasSociasFlag = params.has('socias');
    const tokenParam = params.get('token') || params.get('key');
    const accesoParam = params.get('acceso');
    if (hasSociasFlag && !tokenParam && !accesoParam && !getStoredAdminToken() && !getStoredSociasToken()) {
      return 'Este enlace de socias ya no da acceso. Pide al administrador el enlace nuevo.';
    }
    return '';
  });

  const clearUrlParams = () => {
    try {
      const url = new URL(window.location.href);
      url.search = '';
      // replaceState: con pushState, «Atrás» devolvía el ?worker= y, en el siguiente
      // repintado, la app saltaba sola a la vista de esa persona.
      window.history.replaceState({}, '', url.pathname);
    } catch {
      // safe fallback
    }
  };

  // Detect URL params & sync sensitive clock entries from MongoDB / API
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const weekParam = params.get('week');
    const workerParam = params.get('worker');
    const tokenParam = params.get('token') || params.get('key');
    const accesoParam = params.get('acceso');
    // `t=`: enlace firmado de un trabajador (?worker=Nombre&t=…): con él ve su saldo.
    const tokenTrabajadorParam = workerParam ? params.get('t') : null;
    const hasSociasFlag = params.has('socias');

    const hasAdminSession = !!getStoredAdminToken();
    const hasSociasAcceso = hasSociasFlag || Boolean(accesoParam) || Boolean(getStoredSociasToken());
    if (workerParam) {
      const matched = workersList.find(w => w.name.toLowerCase() === workerParam.toLowerCase());
      if (matched && !hasAdminSession && !hasSociasAcceso) {
        try { localStorage.setItem('gula_last_worker_v1', matched.name); } catch { /* sin almacenamiento (modo privado): se sigue sin él */ }
      }
    } else if (hasSociasFlag || accesoParam) {
      // El usuario viene expresamente por el enlace de socias (?socias o ?socias&acceso=…):
      // NUNCA restaurar al último trabajador visto en este dispositivo, ni dejarlo activo.
      try { localStorage.removeItem('gula_last_worker_v1'); } catch { /* sin almacenamiento */ }
    } else if (!hasAdminSession && !hasSociasAcceso && params.get('view') !== 'public') {
      try {
        const lastWorker = localStorage.getItem('gula_last_worker_v1');
        if (lastWorker) {
          const stillValid = workersList.find(w => w.name.toLowerCase() === lastWorker.toLowerCase());
          // Solo se olvida si el equipo ya se conoce: con la lista aún vacía (móvil
          // sin equipo guardado) no se sabe si esa persona sigue.
          if (!stillValid && workersList.length) localStorage.removeItem('gula_last_worker_v1');
        }
      } catch { /* sin almacenamiento (modo privado): se sigue sin él */ }
    }
    // ?view=saldos/acuerdos ya lo entiende PartnerDashboardView directamente
    // (lee ?tab=/?view= al montar y abre la pestaña 'balances' con datos
    // reales de la API) — no hace falta un modal aparte con datos viejos.

    // `acceso=`: enlace de socias de SOLO LECTURA (lo genera el servidor).
    // `token=`/`key=`: sesión de admin en la URL — solo la de enlaces viejos;
    // la app ya no la mete en ningún enlace, y cambiar la clave la anula.
    if (accesoParam) setStoredSociasToken(accesoParam);
    if (tokenTrabajadorParam) guardarTokenTrabajador(workerParam, tokenTrabajadorParam);
    if (tokenParam) {
      setStoredAdminToken(tokenParam, Date.now() + 30 * 24 * 60 * 60 * 1000);
    }
    if (tokenParam || accesoParam || tokenTrabajadorParam) {
      // Ya está guardado en localStorage — quitarlo de la barra de
      // direcciones ahora mismo. Sin esto, el token seguía viajando en la
      // URL visible (capturas de pantalla, historial del navegador) y, si
      // alguien pulsaba un enlace saliente de la propia app (ej. Google
      // Maps de una tarea) antes de que <meta name="referrer"> existiera,
      // se filtraba entero en la cabecera Referer de esa petición externa.
      // Se quita solo `token`/`key` (no clearUrlParams(), que borra TODOS
      // los parámetros) para no perder otros como ?week= en el mismo enlace.
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('token');
        cleanUrl.searchParams.delete('key');
        cleanUrl.searchParams.delete('acceso');
        cleanUrl.searchParams.delete('t');
        window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search);
      } catch (e) {
        console.error(e);
      }
    }

    // El acceso guardado (sesión de admin o enlace de socias) puede haber caducado o
    // haberse anulado: se comprueba al abrir para no enseñar un panel sin datos. Si no
    // se puede comprobar (sin red, servidor dormido) no se cierra nada.
    revisarAccesoGuardado().then(estado => {
      if (estado === 'vale') return;
      setIsAdminUnlocked(false);
      if (estado === 'socias') return;
      setIsPartnerMode(false);
      setAvisoAcceso(estado === 'admin-anulada'
        ? 'Tu sesión de administrador se ha cerrado (se cerraron todas las sesiones o cambió la clave). Vuelve a entrar con la clave.'
        : 'Tu enlace de socias ha caducado o se ha anulado. Pide uno nuevo al administrador.');
    });

    // Sync the shared weekly planning from MongoDB Atlas — this is the
    // source of truth now, not each browser's own localStorage copy.
    fetchWeeksFromAPI().then(remoteWeeks => {
      if (remoteWeeks) {
        setAllWeeks(remoteWeeks);
        // El ?week= puede ser de una semana que este dispositivo aún no tenía.
        const pedidaEnServidor = semanaPedidaEnEnlace({ weekParam, workerParam, hayAdmin: hasAdminSession, semanas: remoteWeeks });
        if (pedidaEnServidor) setActiveWeekId(pedidaEnServidor);
      } else {
        const semanaPedida = semanaPedidaEnEnlace({ weekParam, workerParam, hayAdmin: hasAdminSession, semanas: allWeeks });
        if (semanaPedida) setActiveWeekId(semanaPedida);
      }
    });
  }, []);

  // Poll for fresh clock entries so the Live Monitor reflects fichajes made
  // from other workers' own links (their phones) without a manual refresh.
  // Solo se descarga el histórico entero al abrir y cada 10 min (red de seguridad);
  // el resto de ciclos piden lo cambiado desde el último fichaje visto (?desde=).
  const cursorFichajesRef = useRef(null);
  const ultimaCompletaRef = useRef(0);
  // De quién es este móvil: sus fichajes se piden con su enlace personal (cuando el
  // admin lo exige, el servidor solo le da los suyos). Al abrir aún no se ha resuelto
  // `trabajadorActivo`: vale el nombre del enlace o el de la última vez.
  const trabajadorActivoRef = useRef(trabajadorActivo);
  const sincronizarFichajesRef = useRef(null);
  const [lecturaFichajes, setLecturaFichajes] = useState(null);
  useEffect(() => {
    const quienLee = () => {
      if (getStoredAdminToken() || getStoredSociasToken() || new URLSearchParams(window.location.search).has('socias')) {
        return null;
      }
      if (trabajadorActivoRef.current) return trabajadorActivoRef.current;
      const delEnlace = new URLSearchParams(window.location.search).get('worker');
      if (delEnlace) return delEnlace;
      try { return localStorage.getItem('gula_last_worker_v1'); } catch { return null; }
    };
    const sincronizarFichajes = async () => {
      const toca = !cursorFichajesRef.current || Date.now() - ultimaCompletaRef.current > 10 * 60 * 1000;
      if (toca) {
        const todos = await fetchClockEntriesFromAPI(quienLee());
        if (!Array.isArray(todos)) return;
        const acceso = accesoAFichajes();
        setLecturaFichajes(acceso);
        // Al abrir, una lista vacía no pisa la copia local (puede ser el servidor
        // despertando)… salvo que el servidor diga que no da más: entonces lo que
        // hubiera guardado de otras personas ya no toca enseñarlo.
        if (todos.length > 0 || cursorFichajesRef.current || acceso === 'propios' || acceso === 'ninguna') setClockEntries(todos);
        cursorFichajesRef.current = ultimaModificacion(todos);
        ultimaCompletaRef.current = Date.now();
        return;
      }
      // 30 s de margen: dos fichajes guardados a la vez pueden llegar a la base
      // en otro orden; lo repetido se descarta al fusionar (mismo updatedAt).
      const desde = new Date(Date.parse(cursorFichajesRef.current) - 30 * 1000).toISOString();
      const cambios = await fetchClockEntryChangesFromAPI(desde, quienLee());
      if (!cambios?.length) return;
      cursorFichajesRef.current = ultimaModificacion([...cambios, { updatedAt: cursorFichajesRef.current }]);
      setClockEntries(prev => {
        const siguiente = fusionarCambiosFichajes(prev, cambios);
        if (siguiente !== prev) guardarCopiaFichajes(siguiente);
        return siguiente;
      });
    };
    sincronizarFichajesRef.current = sincronizarFichajes;
    sincronizarFichajes();

    // En cuanto el móvil recupera cobertura, reintentar YA los fichajes
    // pendientes en vez de esperar hasta 20s al siguiente tick del
    // intervalo — importante en fincas de boda con cobertura intermitente.
    const handleOnline = () => { retryPendingClockEntries(); retryPendingTaskPatches(); };
    window.addEventListener('online', handleOnline);

    const actualizar = () => {
      // Reintentar fichajes que se crearon sin cobertura o con el servidor
      // caído (para todos, no solo admin — cualquier trabajador puede
      // tener fichajes pendientes en su propio móvil).
      retryPendingClockEntries();
      retryPendingTaskPatches(); // y las tareas marcadas sin red (colaTareas.js)
      sincronizarFichajes();
      // No sobreescribir semanas si el usuario ha tocado algo en los últimos 5s
      // (el PATCH puede tardar un poco en llegar al servidor y reflejarse en el GET)
      const msSinceLastEdit = Date.now() - (lastLocalEditRef?.current || 0);
      if (msSinceLastEdit > 5000) {
        const inicioLectura = Date.now();
        fetchWeeksFromAPI().then(remoteWeeks => {
          if (remoteWeeks && lastLocalEditRef.current < inicioLectura) setAllWeeks(remoteWeeks);
        });
      }
    };
    // Con la app en segundo plano (otra app, pantalla bloqueada) no se pregunta al
    // servidor: gastaba batería y datos del móvil cada 20 s. Al volver, se pone al día.
    const interval = setInterval(() => { if (!document.hidden) actualizar(); }, 20000);
    const alVolver = () => { if (!document.hidden) actualizar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, []);

  // Cambia quién lleva este móvil (o ya se sabe quién es): sus fichajes, enteros, ya.
  useEffect(() => {
    if (trabajadorActivoRef.current === trabajadorActivo) return;
    trabajadorActivoRef.current = trabajadorActivo;
    cursorFichajesRef.current = null;
    sincronizarFichajesRef.current?.();
  }, [trabajadorActivo]);




  // Con el panel de admin ya en pantalla, sus ventanas se van bajando en segundo plano.
  useEffect(() => (isAdmin ? precargarEnReposo(Object.values(VENTANAS)) : undefined), [isAdmin]);
  // Y sus festivos locales (los usan el generador de borradores, el Cuadrante y la flota).
  useEffect(() => { if (isAdmin) cargarFestivosLocales({ forzar: true }); }, [isAdmin]);

  // Salir cierra también el enlace de socias de este navegador y vuelve a la
  // vista pública: sin acceso, el panel ya no tiene saldos que enseñar.
  const handleAdminLogout = () => {
    logoutAdmin();
    setIsAdminUnlocked(false);
    setIsPartnerMode(false);
  };



  // Del editor de una semana al de la semana donde está guardado su lunes de
  // víspera (semanaDeLaVispera). El editor solo carga su copia de la semana al
  // ABRIRSE: antes se cambiaba la semana activa con el editor abierto, que seguía
  // enseñando la semana de antes, y "Guardar" la mandaba con la clave de la otra
  // semana (el servidor lo rechazaba como conflicto y se perdían los cambios). Ahora
  // se avisa de que lo no guardado se pierde, se cierra, se cambia y se reabre.
  // Una recogida o devolución puesta en festivo, al día que abren (Cuadrante, aviso de
  // festivos). Puede caer en otra semana: se guardan las dos a la vez.
  const handlePasarADiaHabil = async (dia, indice) => {
    const cambio = pasarADiaHabil(allWeeks, activeWeekId, dia, indice);
    if (cambio.error) return cambio;
    // Si no se guarda, updateWeeks ya lo ha avisado.
    return (await updateWeeks(cambio.semanas)) ? cambio : {};
  };

  const handleJumpToVispera = async () => {
    const vispera = semanaDeLaVispera(allWeeks, activeWeek);
    if (!vispera) {
      await alert('No hay en el planning una semana anterior cuyo lunes sea la víspera de esta.', { type: 'info' });
      return;
    }
    const seguir = await confirm(`Se cerrará este editor y se abrirá el de la ${vispera.semana.name || 'semana anterior'}. Lo que no hayas guardado aquí se perderá. ¿Seguir?`, { type: 'warning' });
    if (!seguir) return;
    setIsTaskEditorModalOpen(false);
    setActiveWeekId(vispera.clave);
    setTimeout(() => setIsTaskEditorModalOpen(true), 0);
  };


  if (trabajadorActivo) {
    return (
      <div className="bg-slate-950 min-h-screen text-slate-100 antialiased p-3 sm:p-6 md:p-8 font-sans selection:bg-amber-500 selection:text-slate-950 relative isolate flex flex-col">
        <BackgroundAnimation viewMode="worker" />
        <WorkerView
          workerName={trabajadorActivo}
          workersList={workersList}
          activeWeekData={activeWeek}
          clockEntries={currentWeekClockEntries}
          fichajesDeTodo={activeClockEntries}
          lecturaFichajes={lecturaFichajes}
          isAdmin={isAdmin}
          onToggleTask={(dayKey, taskIdx, weekId) => toggleTask(dayKey, taskIdx, weekId)}
          onClockEntryCreated={handleClockEntryCreated}
          onDeleteClockEntry={handleDeleteClockEntry}
          onOpenAdminDashboard={() => {
            if (isAdmin || getStoredSociasToken()) {
              // Ya autenticado (admin o socias): ir directo al panel, sin pedir contraseña
              // otra vez. isPartnerMode se calculó en false al montar si
              // se entró por un enlace de trabajador (?worker=...), así
              // que hay que reactivarlo a mano para no caer en la vista
              // pública en vez de en el panel.
              setActiveWorker(null);
              try { localStorage.removeItem('gula_last_worker_v1'); } catch { /* sin almacenamiento (modo privado): se sigue sin él */ }
              clearUrlParams();
              setIsPartnerMode(true);
            } else {
              // Sin sesión: solo abrir el login, sin tocar la vista del
              // trabajador todavía — si cancela sin escribir la
              // contraseña, tiene que seguir viendo su propia vista tal
              // cual, no quedarse sin ningún sitio al que volver.
              setIsAdminLoginOpen(true);
            }
          }}
        />

        <AdminLoginModal
          isOpen={isAdminLoginOpen}
          onClose={() => setIsAdminLoginOpen(false)}
          onSuccess={() => {
            setIsAdminUnlocked(true);
            setIsPartnerMode(true);
            setActiveWorker(null);
            try { localStorage.removeItem('gula_last_worker_v1'); } catch { /* sin almacenamiento (modo privado): se sigue sin él */ }
            clearUrlParams();
            setIsAdminLoginOpen(false);
          }}
        />
      </div>
    );
  }

  // Genuinely public, no-sensitive-data view: no saldos, no nóminas, no admin
  // controls, regardless of whether this browser also has an admin session.
  if (isPublicPreviewMode && !trabajadorActivo) {
    const puedeVolverAlPanel = isAdmin || isPartnerMode;
    return (
      <div className="bg-slate-950 min-h-screen text-slate-100 antialiased p-3 sm:p-6 md:p-8 font-sans relative isolate">
        <BackgroundAnimation viewMode="public" />
        <div className="w-full space-y-4 relative z-10">
          {puedeVolverAlPanel && (
            <button
              type="button"
              onClick={() => { setIsPublicPreviewMode(false); clearUrlParams(); }}
              className="text-xs bg-slate-900 hover:bg-slate-800 text-slate-300 px-3.5 py-2 rounded-xl font-semibold transition-colors border border-slate-800 flex items-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span>Volver al Panel</span>
            </button>
          )}
          <PublicView
            data={activeWeek}
            workersList={workersList}
            clockEntries={currentWeekClockEntries}
            lecturaFichajes={lecturaFichajes}
            semanas={allWeeks}
            onOpenLogin={!puedeVolverAlPanel ? () => setIsAdminLoginOpen(true) : undefined}
            onClockEntryCreated={handleClockEntryCreated}
            onOpenClockModal={abrirModalFichar}
          />
        </div>

        <ClockInModal
          isOpen={isClockInModalOpen}
          onClose={cerrarModalFichar}
          workersList={workersList}
          initialWorkerName={clockInWorker || trabajadorActivo}
          clockEntries={currentWeekClockEntries}
          turnosAbiertos={turnosFichados.activeShifts}
          onClockEntryCreated={handleClockEntryCreated}
          isAdmin={isAdmin}
        />

        {!puedeVolverAlPanel && (
          <AdminLoginModal
            isOpen={isAdminLoginOpen}
            onClose={() => setIsAdminLoginOpen(false)}
            onSuccess={() => {
              setIsAdminUnlocked(true);
              setIsPartnerMode(true);
              setIsPublicPreviewMode(false);
              clearUrlParams();
              setIsAdminLoginOpen(false);
            }}
          />
        )}
      </div>
    );
  }

  // Nadie identificado (ni trabajador ni sesión de admin real): mostrar la
  // vista pública segura, no el panel de socias. `isPartnerMode` ya se
  // calculaba bien al montar (token de admin guardado, o algún flag
  // ?socias/?admin en la URL), pero no se estaba usando para decidir qué
  // se renderiza aquí — así que cualquiera sin sesión (incluido el icono
  // de la app instalada, que pierde los parámetros de la URL original al
  // abrirse) veía igualmente el Cuadrante/Saldos completos sin login.
  if (!isPartnerMode && !isAdmin) {
    return (
      <div className="bg-slate-950 min-h-screen text-slate-100 antialiased p-3 sm:p-6 md:p-8 font-sans relative isolate">
        <BackgroundAnimation viewMode="public" />
        <div className="w-full space-y-4 relative z-10">
          {avisoAcceso && (
            <div role="status" className="flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 animate-fadeIn">
              <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
              <span>{avisoAcceso}</span>
            </div>
          )}
          <PublicView
            data={activeWeek}
            workersList={workersList}
            clockEntries={currentWeekClockEntries}
            lecturaFichajes={lecturaFichajes}
            semanas={allWeeks}
            onOpenLogin={() => setIsAdminLoginOpen(true)}
            onClockEntryCreated={handleClockEntryCreated}
            onOpenClockModal={abrirModalFichar}
          />
        </div>

        <ClockInModal
          isOpen={isClockInModalOpen}
          onClose={cerrarModalFichar}
          workersList={workersList}
          initialWorkerName={clockInWorker || trabajadorActivo}
          clockEntries={currentWeekClockEntries}
          turnosAbiertos={turnosFichados.activeShifts}
          onClockEntryCreated={handleClockEntryCreated}
          isAdmin={isAdmin}
        />

        <AdminLoginModal
          isOpen={isAdminLoginOpen}
          onClose={() => setIsAdminLoginOpen(false)}
          onSuccess={() => {
            setIsAdminUnlocked(true);
            setIsPartnerMode(true);
          }}
        />
      </div>
    );
  }

  return (
    <div className="bg-slate-950 min-h-screen text-slate-100 antialiased selection:bg-amber-500 selection:text-slate-950 relative isolate">
      <Suspense fallback={<CargandoPanel />}>
      <PartnerDashboardView
        activeWeekData={activeWeek}
        allWeeks={allWeeks}
        aprendizaje={aprendizaje}
        deshacerIa={deshacerIa}
        cambiadaTrasIa={cambiadaTrasIa()}
        onDeshacerIa={deshacerUltimaIa}
        onOlvidarDeshacerIa={olvidarDeshacerIa}
        activeWeekId={activeWeekId}
        onSelectWeek={setActiveWeekId}
        onUpdateWeek={handleUpdateActiveWeek}
        onPasarADiaHabil={handlePasarADiaHabil}
        onRegenerateDraft={regenerarBorrador}
        onRenombrarSemana={renombrarSemana}
        onEliminarSemana={eliminarSemana}
        anticipacionAviso={avisoAnticipacion}
        onCerrarAnticipacionAviso={() => setAvisoAnticipacion(null)}
        workersList={workersList}
        clockEntries={activeClockEntries}
        turnos={turnosFichados}
        isAdmin={isAdmin}
        balancesData={balancesData}
        setBalancesData={setBalancesData}
        onAddWorker={handleAddWorker}
        onOpenWorkerEditor={() => setIsWorkerEditorModalOpen(true)}
        onOpenTaskEditor={() => setIsTaskEditorModalOpen(true)}
        onLogoutAdmin={handleAdminLogout}
        onOpenAdminLogin={() => setIsAdminLoginOpen(true)}
        onOpenClockIn={abrirModalFichar}
        onOpenGemini={() => setIsGeminiModalOpen(true)}
        onOpenShareModal={() => setIsShareModalOpen(true)}
        onOpenAddWeek={() => setIsWeekModalOpen(true)}
        onTogglePublicView={() => setIsPublicPreviewMode(true)}
        onToggleTask={(dayKey, taskIdx, weekId) => toggleTask(dayKey, taskIdx, weekId)}
        onUpdateClockEntry={handleUpdateClockEntry}
        onDeleteClockEntry={handleDeleteClockEntry}
        onRestoreClockEntry={handleRestoreClockEntry}
        onDeleteClockEntries={handleDeleteClockEntries}
        onVaciarPapelera={handleVaciarPapelera}
        onMarcarRevisado={handleMarcarRevisado}
        deletedClockEntries={deletedClockEntries}
        onClockEntryCreated={handleClockEntryCreated}
      />

      <ClockInModal
        isOpen={isClockInModalOpen}
        onClose={cerrarModalFichar}
        workersList={workersList}
        initialWorkerName={clockInWorker || trabajadorActivo}
        clockEntries={currentWeekClockEntries}
        turnosAbiertos={turnosFichados.activeShifts}
        onClockEntryCreated={handleClockEntryCreated}
        isAdmin={isAdmin}
      />

      <AlAbrir abierto={isWeekModalOpen}>
        <WeekManagerModal
          isOpen={isWeekModalOpen}
          onClose={() => setIsWeekModalOpen(false)}
          onCreateWeek={handleCreateWeek}
          onForceAutoDraft={(reparto) => ejecutarAnticipacion(true, reparto)}
          currentWeekName={activeWeek.name}
          currentWeekTrucks={activeWeek.trucks || []}
          workersList={workersList}
          aprendizaje={aprendizaje}
        />
      </AlAbrir>

      <AlAbrir abierto={isGeminiModalOpen}>
        <GeminiAssistantModal
          isOpen={isGeminiModalOpen}
          onClose={() => setIsGeminiModalOpen(false)}
          onApplyGeneratedSchedule={handleApplyGeminiSchedule}
          activeWeekData={activeWeek}
          workersList={workersList}
          aprendizaje={aprendizaje}
          semanas={allWeeks}
          accionesApp={isAdmin ? { fichajes: activeClockEntries, guardarFichas: handleUpdateWorkers, cambiarTarifaFichajes: handleCambiarTarifa, usarSaldos: setBalancesData } : null}
        />
      </AlAbrir>

      <AlAbrir abierto={isShareModalOpen}>
        <EnlacesWhatsAppModal
          abierto={isShareModalOpen}
          onCerrar={() => setIsShareModalOpen(false)}
          workersList={workersList}
          admin={isAdmin}
        />
      </AlAbrir>

      <AlAbrir abierto={isWorkerEditorModalOpen}>
        <AdminWorkerEditorModal
          isOpen={isWorkerEditorModalOpen}
          onClose={() => setIsWorkerEditorModalOpen(false)}
          workersList={workersList}
          onAddWorker={handleAddWorker}
          onRemoveWorker={handleRemoveWorker}
          onUpdateWorker={handleUpdateWorker}
          tarifas={tarifas}
          onGuardarTarifas={handleGuardarTarifas}
          clockEntries={activeClockEntries}
          onCambiarTarifa={handleCambiarTarifa}
          onTarifaCambiada={handleTarifaEnSaldos}
        />
      </AlAbrir>

      <AlAbrir abierto={isTaskEditorModalOpen}>
        <AdminTaskEditorModal
          isOpen={isTaskEditorModalOpen}
          onClose={() => setIsTaskEditorModalOpen(false)}
          activeWeekData={activeWeek}
          workersList={workersList}
          onSaveWeekData={handleUpdateActiveWeek}
          onJumpToVispera={handleJumpToVispera}
          onAddWorker={handleAddWorker}
          onGestionarEquipo={() => setIsWorkerEditorModalOpen(true)}
        />
      </AlAbrir>
      </Suspense>

      <AdminLoginModal
        isOpen={isAdminLoginOpen}
        onClose={() => setIsAdminLoginOpen(false)}
        onSuccess={() => {
          setIsAdminUnlocked(true);
        }}
      />
    </div>
  );
}
