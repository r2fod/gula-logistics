import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Briefcase, Clock, Euro, Lock, Pin, Play, Square } from 'lucide-react';
import { pairShiftsFromEntries, turnoAbiertoDe } from '../data/shiftCalculations';
import { crearFichaje } from '../data/fichajes';
import { tarifaCorta, tarifaDe } from '../data/tarifas';
import { formatearEuros } from '../data/formatoFinanciero';
import { formatTime, formatDateLong, valorDatetimeLocal } from '../utils/dateUtils';
import Modal from './ui/Modal';
import CabeceraModal from './ui/CabeceraModal';
import { Campo, Input, Selector } from './ui/Campo';

// Se monta de nuevo cada vez que se abre: el trabajador y la tarea salen de las
// props de ese momento. Antes se fijaban al montar la ventana CERRADA (con el
// equipo aún sin cargar en un móvil nuevo: fichaba con el nombre vacío) y un
// efecto copiaba la tarea al abrir.
export default function ClockInModal(props) {
  if (!props.isOpen) return null;
  return <VentanaFichar {...props} />;
}

function VentanaFichar({
  onClose,
  workersList,
  initialWorkerName,
  initialTaskName,
  taskRef,
  clockEntries = [],
  turnosAbiertos = null,
  onClockEntryCreated,
  isAdmin
}) {
  const [elegido, setSelectedWorker] = useState(initialWorkerName || workersList[0]?.name || '');
  // Si se abrió con el equipo aún sin cargar (Render despertando), en cuanto llega se
  // toma el primero: antes se fichaba sin nombre (o la ventana reventaba).
  const selectedWorker = elegido || workersList[0]?.name || '';
  const [note, setNote] = useState(initialTaskName || '');
  const [currentTime, setCurrentTime] = useState(new Date());
  
  const [isEditingTime, setIsEditingTime] = useState(false);
  const [manualTimeStr, setManualTimeStr] = useState('');
  // Contra el doble toque.
  const [isProcessing, setIsProcessing] = useState(false);
  const desbloqueo = useRef(null);
  useEffect(() => () => clearTimeout(desbloqueo.current), []);

  // Live timer
  useEffect(() => {
    if (isEditingTime) return;
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, [isEditingTime]);

  // Si el trabajador está actualmente en turno, igual que en WorkerView —
  // se calcula de los fichajes reales (API/Mongo) en orden cronológico, no
  // de una copia propia en localStorage (podía quedar desincronizada si el
  // fichaje de entrada se hizo desde otro dispositivo, ej. un móvil
  // compartido en el evento) ni del orden del array tal cual (el servidor
  // devuelve los más recientes primero, así que "el último del array" no
  // es "el más reciente" — ver getActiveShiftForWorker). `turnosAbiertos` (App) ya
  // vienen emparejados; sin ellos, se emparejan aquí una vez, no en cada tic del reloj.
  const abiertos = useMemo(() => turnosAbiertos || pairShiftsFromEntries(clockEntries).activeShifts, [turnosAbiertos, clockEntries]);
  const activeShift = turnoAbiertoDe(abiertos, selectedWorker);

  const currentWorkerObj = workersList.find(w => w.name === selectedWorker) || workersList[0] || null;

  // Quien ficha: el elegido en el selector (con el rol y la tarifa de su ficha).
  const trabajadorElegido = { ...currentWorkerObj, name: selectedWorker };

  const handleClockIn = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      await onClockEntryCreated(crearFichaje({
        trabajador: trabajadorElegido,
        tipo: 'entrada',
        taskName: note.trim() || 'Inicio de Jornada Operativa',
        note: note.trim(),
        fecha: isEditingTime ? currentTime : new Date(),
        // Referencia a la tarea real del planning (día + índice) para poder
        // marcarla como hecha sola cuando se fiche la salida de este turno.
        taskRef: taskRef || null
      }));
      setNote('');
      setIsEditingTime(false);
    } finally {
      desbloqueo.current = setTimeout(() => setIsProcessing(false), 300);
    }
    onClose();
  };

  const handleClockOut = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      await onClockEntryCreated(crearFichaje({ 
        trabajador: trabajadorElegido, 
        tipo: 'salida', 
        note: note.trim(),
        fecha: isEditingTime ? currentTime : new Date() 
      }));
      setNote('');
      setIsEditingTime(false);
    } finally {
      desbloqueo.current = setTimeout(() => setIsProcessing(false), 300);
    }
    onClose();
  };

  return (
    <Modal onCerrar={onClose} ancho="md">
      <CabeceraModal icono={Clock} tono="emerald" titulo="Fichar Jornada Operativa" subtitulo="Registro de hora exacta de entrada y salida" className="mb-6" />

      {/* Live Clock Display (Editable by Admin) */}
      <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 text-center mb-5 relative group">
        {isEditingTime ? (
          <div className="flex flex-col items-center">
            <input 
              type="datetime-local" 
              className="bg-slate-900 border border-emerald-500/50 text-emerald-400 font-mono text-lg p-2 rounded-lg outline-none focus:ring-2 focus:ring-emerald-500/50"
              value={manualTimeStr}
              onChange={(e) => {
                setManualTimeStr(e.target.value);
                const d = new Date(e.target.value);
                if (!isNaN(d.getTime())) setCurrentTime(d);
              }}
            />
            <button 
              onClick={() => {
                setIsEditingTime(false);
                setCurrentTime(new Date());
              }} 
              className="mt-2 text-xs text-slate-400 hover:text-white underline"
            >
              Volver a la hora actual
            </button>
          </div>
        ) : (
          <div 
            onClick={() => {
              if (isAdmin) {
                setIsEditingTime(true);
                setManualTimeStr(valorDatetimeLocal(currentTime));
              }
            }}
            className={isAdmin ? "cursor-pointer hover:opacity-80" : ""}
            title={isAdmin ? "Haz clic para editar la hora manualmente" : ""}
          >
            <span className="text-3xl font-extrabold font-mono text-emerald-400 tracking-wider">
              {formatTime(currentTime)}
            </span>
            <p className="text-xs text-slate-400 mt-1 first-letter:uppercase">
              {formatDateLong(currentTime)}
            </p>
            {isAdmin && (
              <span className="absolute top-2 right-3 text-[11px] text-emerald-500/60 font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                ✎ Editar
              </span>
            )}
          </div>
        )}
      </div>

      {/* Worker Selector */}
      <div className="space-y-4 mb-6">
        <Campo etiqueta="Seleccionar Trabajador">
          <Selector
            value={selectedWorker}
            onChange={(e) => setSelectedWorker(e.target.value)}
            acento="emerald"
            className="w-full font-medium"
          >
            {workersList.map((w) => (
              <option key={w.name} value={w.name}>
                {w.avatar} {w.name} — {w.isPayroll ? "Nómina Fija" : `Extra ${tarifaCorta(w)}`}
              </option>
            ))}
          </Selector>
        </Campo>

        {!currentWorkerObj ? (
          <p role="status" className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-slate-400 text-center">Cargando equipo…</p>
        ) : (
        <div className="bg-slate-950/60 p-3 rounded-xl border border-slate-800 flex items-center justify-between text-xs">
          <span className="text-slate-400">Tipo de Contrato:</span>
          {currentWorkerObj.isPayroll ? (
            <span className="font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
              <Briefcase className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />Nómina fija
            </span>
          ) : (
            <span className="font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
              <Euro className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />Extra {formatearEuros(tarifaDe(currentWorkerObj))} / hora
            </span>
          )}
        </div>
        )}

        {/* Active Shift Status */}
        {activeShift ? (
          <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs space-y-1">
            <div className="flex items-center justify-between font-bold">
              <span className="flex items-center space-x-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
                <span>En Turno & Tarea Activa</span>
              </span>
              <span className="text-emerald-400 font-mono">{activeShift.timeFormatted}</span>
            </div>
            {activeShift.taskName && (
              <p className="text-[11px] text-slate-300 font-medium pt-1 border-t border-emerald-500/20">
                <Pin className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" /><b>Tarea:</b> {activeShift.taskName}
              </p>
            )}
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 text-xs text-center font-medium">
            ⚪ Actualmente fuera de turno
          </div>
        )}

        {/* Task Presets & Selection */}
        <Campo etiqueta="Tarea / Operativa a Realizar">
          <Selector
            value={note}
            onChange={(e) => setNote(e.target.value)}
            tamano="md"
            acento="emerald"
            className="w-full font-medium mb-2"
          >
            <option value="">Selecciona o escribe una tarea...</option>
            <option value="📋 Asignado en Operativa Activa">📋 Asignado en Operativa Activa</option>
          </Selector>

          <Input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="O escribe una tarea personalizada..."
            tamano="md"
            acento="emerald"
          />
        </Campo>
      </div>

      {/* Lock Security Notice */}
      <div className="mb-4 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[11px] flex items-start space-x-2">
        <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <span>
          <b>Aviso de Seguridad:</b> Una vez enviado el fichaje, queda registrado y <b>bloqueado</b>. Solo la Administración / Socias puede modificarlo.
        </span>
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={handleClockIn}
          disabled={!!activeShift || isProcessing || !currentWorkerObj}
          className={`py-3.5 px-4 rounded-xl text-xs font-extrabold flex items-center justify-center space-x-2 transition-all ${
            (activeShift || isProcessing || !currentWorkerObj)
              ? 'bg-slate-800 text-slate-500 cursor-not-allowed' 
              : 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20'
          }`}
        >
          <Play className="w-4 h-4 fill-current" />
          <span>Fichar Entrada</span>
        </button>

        <button
          onClick={handleClockOut}
          disabled={!activeShift || isProcessing}
          className={`py-3.5 px-4 rounded-xl text-xs font-extrabold flex items-center justify-center space-x-2 transition-all ${
            (!activeShift || isProcessing)
              ? 'bg-slate-800 text-slate-500 cursor-not-allowed' 
              : 'bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-400 hover:to-rose-500 text-white shadow-lg shadow-rose-500/20'
          }`}
        >
          <Square className="w-4 h-4 fill-current" />
          <span>Fichar Salida</span>
        </button>
      </div>
    </Modal>
  );
}
