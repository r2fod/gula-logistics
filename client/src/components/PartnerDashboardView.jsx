import React, { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { initialBalancesData } from '../data/balancesData';
import { fetchBalancesFromAPI, saveWorkerBalanceToAPI } from '../data/apiService';
import { pairShiftsFromEntries, aggregateShiftsByWorker } from '../data/shiftCalculations';
import { fusionarSaldosConEquipo, buscarPorNombreDeSaldo } from '../data/saldosEquipo';
import { esBorrador } from '../data/anticipacion';
import { comprobarSemana } from '../data/checklistSemana';
import { tareasDeLaVispera, fichadosDelDia } from '../data/vispera';
import { useCopiado } from '../hooks/useCopiado';
import { useEnlaceSocias } from '../hooks/useEnlaceSocias';
import { useAvisarCambios } from '../hooks/useAvisarCambios';
import { usePdfPlanning } from '../hooks/usePdfPlanning';
import VistaPreviaPdf from './panel/VistaPreviaPdf';
import { useDialog } from '../contexts/DialogContext';
import LiveMonitorPanel from './LiveMonitorPanel';
import AdminClockEditModal from './AdminClockEditModal';
import AvisoDeshacerIa from './panel/AvisoDeshacerIa';
import BackgroundAnimation from './BackgroundAnimation';
import AvisoTurnosLargos from './dashboard/fichajes/AvisoTurnosLargos';
import AvisoFestivos from './planning/AvisoFestivos';
import RecordatoriosAlquiler from './planning/RecordatoriosAlquiler';
import AvisoSinTarifa from './equipo/AvisoSinTarifa';
import SemanaBorradorBanner from './SemanaBorradorBanner';
import RevisionIaBorrador from './panel/RevisionIaBorrador';
import CabeceraPanel from './panel/CabeceraPanel';
import MenuLateral from './panel/MenuLateral';
import { BarraPestanas, BarraInferior } from './panel/NavegacionPrincipal';
import AvisarCambiosModal from './panel/AvisarCambiosModal';
import { crearAcciones } from './panel/acciones';
import { pestanaDesdeUrl, guardarPestanaEnUrl } from './panel/pestanas';
import Cargando from './ui/Cargando';
import AlAbrir from './ui/AlAbrir';
import { precargarEnReposo } from '../utils/precargar';

// Con el panel solo va la pestaña con la que abre (Actividad). Las demás y las ventanas
// de ajustes se bajan al abrirlas: todas juntas eran ~590 kB (los gráficos, el grafo,
// el generador…) y había que esperarlas para ver la primera. Con el panel ya en
// pantalla se van trayendo en segundo plano, para que cambiar de pestaña sea inmediato.
const PIEZAS = {
  saldos: () => import('./dashboard/TeamBalancesTab'),
  resumen: () => import('./dashboard/FinancialSummaryTab'),
  flota: () => import('./dashboard/LogisticsTab'),
  cuadrante: () => import('./dashboard/ScheduleTab'),
  fichajes: () => import('./dashboard/FichajesTab'),
  grafo: () => import('./TaskFlowGraphView'),
  disponibilidad: () => import('./planning/DisponibilidadSemana'),
  calendario: () => import('./planning/ActualizarDesdeCalendario'),
  ajustes: () => import('./AdminSettingsModal'),
  memoria: () => import('./AdminAiMemoryModal'),
};
const TeamBalancesTab = lazy(PIEZAS.saldos);
const FinancialSummaryTab = lazy(PIEZAS.resumen);
const LogisticsTab = lazy(PIEZAS.flota);
const ScheduleTab = lazy(PIEZAS.cuadrante);
const RecogidasEnCuadrante = lazy(() => import('./recogidas/RecogidasEnCuadrante'));
const FichajesTab = lazy(PIEZAS.fichajes);
const TaskFlowGraphView = lazy(PIEZAS.grafo);
const DisponibilidadSemana = lazy(PIEZAS.disponibilidad);
const ActualizarDesdeCalendario = lazy(PIEZAS.calendario);
const AdminSettingsModal = lazy(PIEZAS.ajustes);
const AdminAiMemoryModal = lazy(PIEZAS.memoria);

// Panel de control de la dirección: cabecera con acciones, pestañas y los
// modales que se abren desde ellas. Aquí solo vive el estado compartido (pestaña,
// saldos, sesión de admin); cada pieza visible está en `panel/` o `dashboard/`.
export default function PartnerDashboardView({
  activeWeekData,
  allWeeks = {},
  aprendizaje = null,
  activeWeekId,
  onSelectWeek,
  onRegenerateDraft,
  onRenombrarSemana,
  onEliminarSemana,
  anticipacionAviso,
  deshacerIa = null,
  cambiadaTrasIa = false,
  onDeshacerIa,
  onOlvidarDeshacerIa,
  onCerrarAnticipacionAviso,

  onUpdateWeek,
  onPasarADiaHabil = null,
  workersList = [],
  clockEntries = [],
  turnos = null, // { shifts, activeShifts } de estos clockEntries, ya emparejados en App
  isAdmin = false,
  balancesData: externalBalancesData,
  setBalancesData: externalSetBalancesData,
  onLogoutAdmin,
  onOpenAdminLogin,
  onOpenClockIn,
  onOpenGemini,
  onOpenShareModal,
  onOpenAddWeek,
  onTogglePublicView,
  onUpdateClockEntry,
  onDeleteClockEntry,
  onRestoreClockEntry,
  onDeleteClockEntries,
  onVaciarPapelera,
  onMarcarRevisado,
  deletedClockEntries = [],
  onClockEntryCreated,
  onOpenWorkerEditor,
  onOpenTaskEditor,
  onToggleTask
}) {
  const { alert, confirm } = useDialog();
  const [activeTab, setActiveTab] = useState(() => pestanaDesdeUrl(window.location.search));
  const [salidoLocal, setSalidoLocal] = useState(false);
  const [adminPrevio, setAdminPrevio] = useState(isAdmin);
  if (adminPrevio !== isAdmin) {
    setAdminPrevio(isAdmin);
    if (salidoLocal) setSalidoLocal(false);
  }
  const adminUnlocked = isAdmin && !salidoLocal;
  const [isAdminEditOpen, setIsAdminEditOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState(null);
  const [internalBalancesData, setInternalBalancesData] = useState(externalBalancesData || initialBalancesData);
  const [isAdminSettingsOpen, setIsAdminSettingsOpen] = useState(false);
  const [isAdminAiMemoryOpen, setIsAdminAiMemoryOpen] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [enlaceCopiado, copiarEnlace] = useCopiado();
  const enlaceSocias = useEnlaceSocias(adminUnlocked);
  const aviso = useAvisarCambios();
  const pdf = usePdfPlanning(activeWeekData, workersList);

  // El resto de pestañas, en segundo plano en cuanto el panel está pintado.
  useEffect(() => precargarEnReposo(Object.values(PIEZAS)), []);

  // Persona a enseñar en el Resumen Financiero al llegar desde Saldos ("Ver en
  // Resumen"); cualquier otro cambio de pestaña la olvida.
  const [enfoqueResumen, setEnfoqueResumen] = useState(null);

  const handleTabClick = (tabKey) => {
    setEnfoqueResumen(null);
    setActiveTab(tabKey);
    guardarPestanaEnUrl(tabKey);
  };

  const verEnResumen = (persona) => {
    handleTabClick('financial');
    setEnfoqueResumen({ persona });
  };

  // Sync balances on load and tab change
  useEffect(() => {
    fetchBalancesFromAPI().then(apiData => {
      if (apiData && apiData.workers) {
        setInternalBalancesData(apiData);
        if (externalSetBalancesData) externalSetBalancesData(apiData);
      }
    });
  }, [activeTab]);

  const balancesData = externalBalancesData || internalBalancesData || { workers: [] };
  const mergedBalancesData = fusionarSaldosConEquipo(balancesData, workersList);

  // Guarda contra la misma ficha sobre la que se preparó el cambio, aunque
  // haya habido un refresco mientras el administrador confirmaba un borrado.
  const persistWorkerBalance = async (workerId, updatedFields, ficha) => {
    const revisionSaldo = ficha.revisionSaldo ?? null;
    const saved = await saveWorkerBalanceToAPI(workerId, {
      ...(revisionSaldo === null ? ficha : {}),
      ...updatedFields,
      revisionSaldo,
    });
    if (!saved || saved.conflicto) {
      const frescos = saved?.conflicto && await fetchBalancesFromAPI({ soloServidor: true });
      if (frescos) {
        setInternalBalancesData(frescos);
        externalSetBalancesData?.(frescos);
      }
      await alert(saved?.conflicto
        ? 'Esta ficha de Saldos ha cambiado. Revisa los apuntes actuales y vuelve a guardar.'
        : 'No se pudo guardar este cambio de saldo. Comprueba la conexión y la sesión de administrador.', { type: 'warning' });
      return null;
    }
    const actualizar = datos => {
      const fichas = datos?.workers || [];
      const previa = fichas.find(w => w.id === workerId);
      if (previa?.revisionSaldo > saved.revisionSaldo) return datos;
      const guardada = { ...ficha, ...saved };
      return { ...datos, workers: previa ? fichas.map(w => w.id === workerId ? guardada : w) : [...fichas, guardada] };
    };
    setInternalBalancesData(actualizar);
    externalSetBalancesData?.(actualizar);
    return saved;
  };

  const handleSalir = () => {
    if (onLogoutAdmin) onLogoutAdmin();
    setSalidoLocal(true);
  };

  const handleDesbloquear = () => {
    if (onOpenAdminLogin) onOpenAdminLogin();
  };

  const handleOpenEditEntry = (entry) => {
    setEditingEntry(entry);
    setIsAdminEditOpen(true);
  };

  const handleOpenCreateEntry = () => {
    setEditingEntry(null);
    setIsAdminEditOpen(true);
  };

  // Emparejar y agregar los fichajes es caro: memoizado por clockEntries/workersList
  // para no repetirlo al cambiar de pestaña o abrir un modal sin fichajes nuevos.
  // Los totales y el desglose por evento del Resumen Financiero los calcula su
  // pestaña, porque dependen del periodo elegido (semana, mes, año o todo).
  // `turnos` (App) ya vienen emparejados de estos mismos fichajes; sin ellos, se emparejan aquí.
  const turnosEmparejados = useMemo(() => turnos || pairShiftsFromEntries(clockEntries), [turnos, clockEntries]);
  const { shifts: paidShifts, activeShifts: turnosAbiertos } = turnosEmparejados;
  const workerBalances = useMemo(() => aggregateShiftsByWorker(paidShifts, workersList), [paidShifts, workersList]);

  // Horas y turnos de quien tiene la ficha `nombreSaldo` ("Marta Gula"); los
  // fichajes están indexados por el nombre corto del equipo ("Marta").
  const findWorkerHours = (nombreSaldo) => buscarPorNombreDeSaldo(workerBalances, nombreSaldo);

  // El lunes anterior a la semana abierta: sus tareas y quién fichó ese día.
  const vispera = useMemo(() => {
    const v = tareasDeLaVispera(allWeeks, activeWeekData);
    return v ? { ...v, fichados: fichadosDelDia(paidShifts, v.fecha) } : null;
  }, [allWeeks, activeWeekData, paidShifts]);

  // Siempre sobre la semana activa: lo que tenga estado propio de una semana (propuestas,
  // revisiones) lleva `key={activeWeekId}` para no aplicarse a otra al cambiar de semana.
  const actualizarSemana = (_weekId, partialUpdate, opciones) => {
    const semana = { ...activeWeekData, ...partialUpdate };
    return opciones ? onUpdateWeek?.(semana, opciones) : onUpdateWeek?.(semana);
  };

  const acciones = crearAcciones(
    { admin: adminUnlocked, avisando: aviso.enviando, enlaceSociasCopiado: !!enlaceCopiado, enlaceSociasCargando: enlaceSocias.cargando, pdfCargando: pdf.generando },
    {
      fichar: onOpenClockIn,
      avisar: aviso.abrir,
      editarPlanning: onOpenTaskEditor,
      editarEquipo: onOpenWorkerEditor,
      nominas: () => handleTabClick('financial'),
      gemini: onOpenGemini,
      compartir: onOpenShareModal,
      pdfPlanning: pdf.generar,
      copiarEnlaceSocias: async () => {
        if (enlaceSocias.enlace) return copiarEnlace(enlaceSocias.enlace);
        await alert(enlaceSocias.error ? `No se pudo generar el enlace de socias: ${enlaceSocias.error}` : 'El enlace de socias se está generando; vuelve a pulsar en un momento.', { type: 'info' });
      },
      vistaPublica: onTogglePublicView && (() => onTogglePublicView(false)),
      claves: () => setIsAdminSettingsOpen(true),
      memoriaIa: () => setIsAdminAiMemoryOpen(true),
      nuevaSemana: onOpenAddWeek,
      generarBorrador: onRegenerateDraft ? () => onRegenerateDraft(activeWeekId) : undefined,
    }
  );

  return (
    <>
    {/* Fuera del contenedor: dentro, su `space-y` le daría margen a la cabecera. */}
    <BackgroundAnimation viewMode={activeTab} />
    <div className="min-h-screen text-slate-100 antialiased p-2.5 sm:p-4 md:p-5 font-sans space-y-3 w-full max-w-full overflow-x-hidden pb-32 lg:pb-16">
      <CabeceraPanel
        adminUnlocked={adminUnlocked}
        activeWeekData={activeWeekData}
        allWeeks={allWeeks}
        activeWeekId={activeWeekId}
        onSelectWeek={onSelectWeek}
        onRenombrarSemana={onRenombrarSemana}
        onEliminarSemana={onEliminarSemana}
        acciones={acciones}
        onSalir={handleSalir}
        onDesbloquear={handleDesbloquear}
        onAbrirMenu={() => setIsMobileDrawerOpen(true)}
      />

      {/* Aviso de borradores recién preparados desde el calendario */}
      {adminUnlocked && anticipacionAviso && (
        <div role="status" className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[11px] sm:text-xs text-emerald-200 flex items-start justify-between gap-3">
          <span>{anticipacionAviso}</span>
          <button type="button" onClick={onCerrarAnticipacionAviso} aria-label="Cerrar aviso" className="shrink-0 text-emerald-300 hover:text-white font-bold">✕</button>
        </div>
      )}

      {adminUnlocked && <AvisoSinTarifa equipo={workersList} onAbrirEquipo={onOpenWorkerEditor} />}

      {adminUnlocked && activeTab !== 'fichajes' && (
        <AvisoTurnosLargos fichajes={clockEntries} onRevisar={() => handleTabClick('fichajes')} />
      )}

      {adminUnlocked && (
        <AvisoDeshacerIa aviso={deshacerIa} cambiada={cambiadaTrasIa} onDeshacer={onDeshacerIa} onCerrar={onOlvidarDeshacerIa} />
      )}

      {/* Semana en BORRADOR: propuesta generada desde el calendario, pendiente de revisar y aceptar */}
      {esBorrador(activeWeekData) && (
        <SemanaBorradorBanner
          key={activeWeekId}
          equipo={workersList}
          week={activeWeekData}
          adminUnlocked={adminUnlocked}
          onAceptar={async () => {
            // Antes de activarla, lo que conviene mirar (comprobarSemana): se puede aceptar igual.
            const pendientes = [...new Set([...comprobarSemana(activeWeekData, workersList), ...(activeWeekData.meta?.avisos || [])])];
            const mensaje = pendientes.length
              ? `Tiene ${pendientes.length === 1 ? '1 cosa' : `${pendientes.length} cosas`} que conviene mirar:\n\n${pendientes.slice(0, 8).map(a => `• ${a}`).join('\n')}${pendientes.length > 8 ? `\n• …y ${pendientes.length - 8} más` : ''}\n\nPuedes aceptarla igual y corregirlo después.`
              : 'Comprobada: todas las tareas tienen gente y horario, los eventos tienen pax y se cumplen disponibilidad, horas y descansos. Dejará de ser un borrador y la verá el equipo.';
            if (!(await confirm(mensaje, { type: 'warning', title: pendientes.length ? 'Antes de aceptar la semana' : '¿Aceptar y activar la semana?', confirmText: pendientes.length ? 'Aceptar igualmente' : 'Aceptar y activar' }))) return;
            const { avisos, ...metaSinAvisos } = activeWeekData.meta || {};
            const r = await onUpdateWeek?.({ ...activeWeekData, meta: { ...metaSinAvisos, status: 'Operativa Activa', aceptadaEl: new Date().toISOString() } }, { optimista: false });
            if (!r?.success) await alert('La semana sigue en borrador. Revisa la versión actual antes de volver a activarla.', { type: 'warning' });
          }}
          onRegenerar={onRegenerateDraft ? reparto => onRegenerateDraft(activeWeekId, reparto) : undefined}
          onGuardarRegenerado={propuesta => activeWeekData.updatedAt === propuesta.updatedAt && onUpdateWeek?.(propuesta, { optimista: false })}
          onRevisar={() => {
            handleTabClick('schedule');
            onOpenTaskEditor?.();
          }}
          onEliminar={onEliminarSemana && allWeeks[activeWeekId] ? async () => {
            const semana = allWeeks[activeWeekId];
            const resultado = await onEliminarSemana(activeWeekId, semana.updatedAt, semana.name || semana.meta?.week);
            if (!resultado?.success && !resultado?.cancelado) {
              await alert(resultado?.message || 'No se pudo descartar el borrador.', { type: 'error' });
            }
          } : undefined}
          extra={<RevisionIaBorrador key={activeWeekId} semana={activeWeekData} equipo={workersList} aprendizaje={aprendizaje} onGuardar={(parcial) => actualizarSemana(activeWeekId, parcial)} onModificar={onOpenTaskEditor} />}
        />
      )}

      <BarraPestanas activa={activeTab} onSeleccionar={handleTabClick} contadorFichajes={clockEntries.length} />

      {/* Cada pestaña entra igual (sube y aparece); `key` la reanima al cambiar. */}
      <div key={activeTab} className="space-y-3 transicion-pestana">
      <Suspense fallback={<Cargando />}>
      {activeTab === 'balances' && (
        <TeamBalancesTab
          balancesData={mergedBalancesData}
          onOpenShareModal={onOpenShareModal}
          adminUnlocked={adminUnlocked}
          onDeleteClockEntry={onDeleteClockEntry}
          persistWorkerBalance={persistWorkerBalance}
          findWorkerHours={findWorkerHours}
          onVerEnResumen={verEnResumen}
          turnosAbiertos={turnosAbiertos}
          equipo={workersList}
        />
      )}

      {activeTab === 'fichajes' && (
        <FichajesTab
          clockEntries={clockEntries}
          turnos={turnosEmparejados}
          adminUnlocked={adminUnlocked}
          workersList={workersList}
          saldos={balancesData.workers || []}
          semanas={allWeeks}
          handleOpenCreateEntry={handleOpenCreateEntry}
          handleOpenEditEntry={handleOpenEditEntry}
          onDeleteClockEntry={onDeleteClockEntry}
          fichajesBorrados={deletedClockEntries}
          onRestoreClockEntry={onRestoreClockEntry}
          onDeleteClockEntries={onDeleteClockEntries}
          onVaciarPapelera={onVaciarPapelera}
          onMarcarRevisado={onMarcarRevisado}
        />
      )}

      {activeTab === 'live' && (
        <LiveMonitorPanel
          workersList={workersList}
          clockEntries={clockEntries}
          turnos={turnosEmparejados}
          activeWeekData={activeWeekData}
          semanas={allWeeks}
          onClockEntryCreated={onClockEntryCreated}
          onOpenClockModal={onOpenClockIn}
          mostrarDinero
          saldos={mergedBalancesData.workers}
        />
      )}

      {activeTab === 'financial' && (
        <FinancialSummaryTab
          shifts={paidShifts}
          workersList={workersList}
          allWeeks={allWeeks}
          activeWeekData={activeWeekData}
          saldos={mergedBalancesData.workers}
          enfoque={enfoqueResumen}
          turnosAbiertos={turnosAbiertos}
        />
      )}

      {activeTab === 'logistics' && (
        <LogisticsTab
          activeWeekData={activeWeekData}
          adminUnlocked={adminUnlocked}
          onUpdateWeek={actualizarSemana}
        />
      )}

      {activeTab === 'schedule' && <AvisoFestivos semana={activeWeekData} onPasar={adminUnlocked ? onPasarADiaHabil : null} />}

      {activeTab === 'schedule' && adminUnlocked && (
        <RecordatoriosAlquiler
          key={`alquileres-${activeWeekId}`}
          semana={activeWeekData}
          semanas={allWeeks}
          semanaAbierta={activeWeekId}
          onVerSemana={onSelectWeek}
          onGuardar={(parcial) => actualizarSemana(activeWeekId, parcial)}
          onVerFlota={() => handleTabClick('logistics')}
        />
      )}

      {activeTab === 'schedule' && adminUnlocked && (
        <DisponibilidadSemana
          key={`disponibilidad-${activeWeekId}`}
          semana={activeWeekData}
          equipo={workersList}
          esBorrador={esBorrador(activeWeekData)}
          onGuardar={(parcial) => actualizarSemana(activeWeekId, parcial)}
          onModificar={onOpenTaskEditor}
        />
      )}

      {activeTab === 'schedule' && adminUnlocked && (
        <ActualizarDesdeCalendario
          key={`calendario-${activeWeekId}`}
          semana={activeWeekData}
          equipo={workersList}
          onGuardar={(parcial) => actualizarSemana(activeWeekId, parcial, { optimista: false })}
        />
      )}

      {activeTab === 'schedule' && adminUnlocked && activeWeekId && !esBorrador(activeWeekData) && (
        <RecogidasEnCuadrante key={activeWeekId} weekId={activeWeekId} semana={activeWeekData} equipo={workersList} />
      )}

      {activeTab === 'schedule' && (
        <ScheduleTab
          activeWeekData={activeWeekData}
          workersList={workersList}
          onToggleTask={onToggleTask}
          vispera={vispera}
        />
      )}

      {activeTab === 'graph' && (
        <TaskFlowGraphView activeWeekData={activeWeekData} workersList={workersList} onToggleTask={onToggleTask} />
      )}
      </Suspense>
      </div>

      <AdminClockEditModal
        isOpen={isAdminEditOpen}
        onClose={() => setIsAdminEditOpen(false)}
        entry={editingEntry}
        workersList={workersList}
        onUpdateEntry={onUpdateClockEntry}
        onDeleteEntry={onDeleteClockEntry}
        onClockEntryCreated={onClockEntryCreated}
      />

      <AlAbrir abierto={isAdminSettingsOpen}>
      <AdminSettingsModal
        isOpen={isAdminSettingsOpen}
        onClose={() => setIsAdminSettingsOpen(false)}
        onIrAFichajes={() => { setIsAdminSettingsOpen(false); handleTabClick('fichajes'); }}
        onSesionesCerradas={() => enlaceSocias.generar()}
        fichajes={clockEntries}
        borrados={deletedClockEntries}
        equipo={workersList}
        semanas={allWeeks}
        fichas={balancesData?.workers || []}
        onVaciarPapelera={onVaciarPapelera}
        onMoverAPapelera={onDeleteClockEntries}
      />
      </AlAbrir>

      <AlAbrir abierto={isAdminAiMemoryOpen}>
      <AdminAiMemoryModal
        isOpen={isAdminAiMemoryOpen}
        onClose={() => setIsAdminAiMemoryOpen(false)}
        workersList={workersList}
        allWeeks={allWeeks}
        aprendizaje={aprendizaje}
      />
      </AlAbrir>

      <MenuLateral
        abierto={isMobileDrawerOpen}
        onCerrar={() => setIsMobileDrawerOpen(false)}
        acciones={acciones}
        adminUnlocked={adminUnlocked}
        onSalir={handleSalir}
        onDesbloquear={handleDesbloquear}
      />

      <BarraInferior activa={activeTab} onSeleccionar={handleTabClick} onAbrirMenu={() => setIsMobileDrawerOpen(true)} />

      <AvisarCambiosModal
        abierto={aviso.abierto}
        onCerrar={aviso.cerrar}
        workersList={workersList}
        enviando={aviso.enviando}
        onEnviar={aviso.enviar}
      />

      <VistaPreviaPdf pdf={pdf.pdf} onCerrar={pdf.cerrar} />
    </div>
    </>
  );
}
