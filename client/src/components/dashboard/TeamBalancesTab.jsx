import React, { useState } from 'react';
import { AlertTriangle, Banknote, BarChart3, Bus, Clock, Edit3, Lightbulb, MessageCircle, Plus, ScrollText, Share2, TrendingUp } from 'lucide-react';
import { formatearCantidad, formatearEuros, formatearEurosConSigno, formatearHoras } from '../../data/formatoFinanciero';
import { Input } from '../ui/Campo';
import { useDialog } from '../../contexts/DialogContext';
import { estadoBolsa, tieneBolsa } from '../../data/bolsaHoras';
import GrupoConceptos from './saldos/GrupoConceptos';
import FormularioConcepto from './saldos/FormularioConcepto';
import { conFecha, diasSugeridos, fechaDeConcepto, llevaFechaAparte, ordenarPorFecha, saldoDeApuntes } from '../../data/conceptosSaldos';
import EnVivo from '../ui/EnVivo';
import { duracionEnCurso } from '../../data/costeEnVivo';
import { saldoDeTrabajador } from '../../data/saldoTrabajador';
import { personaDeFicha, turnoAbiertoDeFicha } from '../../data/saldosEquipo';
import { tarifaDe, transporteDia } from '../../data/tarifas';
import { aIso } from '../../data/fechasSemana';
import EnviarSaldoModal from './saldos/EnviarSaldoModal';
import PanelBolsa from './saldos/PanelBolsa';
import EstadoVacio from '../ui/EstadoVacio';

// Horas tal como se escriben DENTRO del texto de un concepto ("4,5" → "4.5", sin ceros de
// sobra). Ese texto se guarda en Mongo: no cambiar el formato, o los conceptos nuevos
// dejarían de parecerse a los ya guardados.
const fmtHours = (h) => (Number.isInteger(h) ? `${h}` : parseFloat(h.toFixed(2)).toString());

export default function TeamBalancesTab({
  balancesData,
  onOpenShareModal,
  adminUnlocked,
  onDeleteClockEntry,
  persistWorkerBalance,
  findWorkerHours,
  onVerEnResumen = null,
  turnosAbiertos = {},
  equipo = []
}) {
  const { alert, confirm } = useDialog();
  // La ayuda de transporte por día la pone el admin (Gestionar equipo → Tarifas por defecto);
  // sin importe, no se ofrece ni se suma nada (0).
  const transporte = transporteDia() || 0;
  const [enviandoSaldo, setEnviandoSaldo] = useState(null); // { ficha, saldo, turnos, turnosHoras } del WhatsApp
  const [expandedWorkerId, setExpandedWorkerId] = useState(null);
  const [addingConceptFor, setAddingConceptFor] = useState(null);
  const [newConceptMode, setNewConceptMode] = useState('turno');
  const [newConceptText, setNewConceptText] = useState('');
  const [newConceptAmount, setNewConceptAmount] = useState('');
  const [newShiftDate, setNewShiftDate] = useState('');
  const [newShiftStart, setNewShiftStart] = useState('');
  const [newShiftEnd, setNewShiftEnd] = useState('');
  const [newShiftIncludeTransport, setNewShiftIncludeTransport] = useState(true);
  const [savingBalanceId, setSavingBalanceId] = useState(null);

  const parseHM = (hm) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hm || '');
    if (!m) return null;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  };

  const parseSpanishDate = (str) => {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((str || '').trim());
    if (!m) return null;
    return { day: parseInt(m[1], 10), month: parseInt(m[2], 10), year: parseInt(m[3], 10) };
  };

  // Riesgo de doble contabilidad: si ya hay fichajes reales de este
  // trabajador ese mismo día, un concepto/turno metido a mano para la
  // MISMA fecha se sumaría por duplicado (una vez aquí, otra vez ya
  // calculado automáticamente sobre los fichajes). No se puede bloquear —
  // a veces es un concepto legítimo aparte (ej. una rotura, un adelanto)
  // que solo coincide en fecha por casualidad — así que solo se avisa,
  // la decisión final la toma quien lo está guardando.
  const hasRealShiftOnDate = (worker, isoDateStr) => {
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDateStr || '');
    if (!iso) return false;
    const target = { day: parseInt(iso[3], 10), month: parseInt(iso[2], 10), year: parseInt(iso[1], 10) };
    const shifts = findWorkerHours(worker.name)?.shifts || [];
    return shifts.some(s => {
      const d = parseSpanishDate(s.startDate);
      return d && d.day === target.day && d.month === target.month && d.year === target.year;
    });
  };

  // Si otro trabajador con ayuda de transporte ya tiene un turno con el
  // transporte metido ese mismo día, es buena señal de que pudieron ir en el
  // mismo coche — solo un aviso, la decisión de si de verdad compartieron
  // coche la sabe quien está guardando esto, no la puede adivinar la app.
  const findOtherTransportBonusOnDate = (worker, dateLabel) => {
    if (!dateLabel) return null;
    return (balancesData.workers || []).find(w =>
      w.id !== worker.id &&
      w.hasTransportBonus &&
      (w.breakdown || []).some(it => it.concept?.startsWith(`🕒 ${dateLabel}`) && it.concept.includes('transporte'))
    );
  };

  const computeShiftPreview = (worker) => {
    const startMin = parseHM(newShiftStart);
    const endMin = parseHM(newShiftEnd);
    if (startMin === null || endMin === null || !newShiftDate) return null;

    let diffMin = endMin - startMin;
    if (diffMin <= 0) diffMin += 24 * 60;
    const hours = diffMin / 60;

    const dateObj = new Date(`${newShiftDate}T00:00:00`);
    const dateLabel = Number.isNaN(dateObj.getTime())
      ? newShiftDate
      : `${String(dateObj.getDate()).padStart(2, '0')}/${String(dateObj.getMonth() + 1).padStart(2, '0')}`;

    // Solo se ofrece incluir el transporte si el trabajador tiene la ayuda activada
    // (hasTransportBonus), hay un importe puesto Y no se ha desmarcado en el formulario
    // (ej. porque hoy compartió coche con otro compañero).
    const includeTransport = !!worker.hasTransportBonus && transporte > 0 && newShiftIncludeTransport;
    const transportAmount = includeTransport ? transporte : 0;
    const transportSuffix = includeTransport ? ` + ${formatearCantidad(transporte)}€ transporte` : '';

    if (worker.isSpecialPurse && worker.purseInfo) {
      const p = worker.purseInfo;
      // Lo que queda de bolsa en el mes del turno (con lo fichado). Con un acuerdo por
      // meses, un turno de un mes que no es el primero va en su propio concepto con
      // fecha y `horasBolsa`: las horas a mano de siempre (consumedHours) son del primero.
      const bolsa = estadoBolsa(worker, findWorkerHours(worker.name)?.shifts || [], new Date(`${newShiftDate}T12:00:00`));
      const remaining = bolsa.libres;
      const otroMes = bolsa.porMeses && bolsa.mes !== p.desde;
      const purseHours = Math.min(hours, remaining);
      const extraHours = Math.max(0, hours - purseHours);
      const amount = purseHours * p.hourlyRate + extraHours * p.extraRateAfter80h + transportAmount;

      let concept;
      if (extraHours === 0) {
        concept = `🕒 ${dateLabel} (${newShiftStart} a ${newShiftEnd} - ${fmtHours(hours)}h a ${p.hourlyRate}€/h${transportSuffix} · Bolsa)`;
      } else if (purseHours === 0) {
        concept = `🕒 ${dateLabel} (${newShiftStart} a ${newShiftEnd} - ${fmtHours(hours)}h a ${p.extraRateAfter80h}€/h${transportSuffix} · Extra tras bolsa)`;
      } else {
        concept = `🕒 ${dateLabel} (${newShiftStart} a ${newShiftEnd} - ${fmtHours(purseHours)}h a ${p.hourlyRate}€/h + ${fmtHours(extraHours)}h a ${p.extraRateAfter80h}€/h${transportSuffix})`;
      }

      return { hours, purseHours, extraHours, amount, concept, dateLabel, isPurse: !otroMes, horasBolsa: otroMes ? purseHours : 0, includeTransport };
    }

    // Sin tarifa en la ficha de Saldos, la de su ficha del equipo; sin ficha del equipo, la
    // por defecto de su tipo (de la base: antes la de nómina era un 14 escrito aquí).
    const rate = worker.hourlyRate || tarifaDe(personaDeFicha(worker, equipo) || { isPayroll: worker.statusType === 'payroll' });
    const amount = hours * rate + transportAmount;
    const concept = `🕒 ${dateLabel} (${newShiftStart} a ${newShiftEnd} - ${fmtHours(hours)}h a ${rate}€/h${transportSuffix})`;

    return { hours, rate, amount, concept, dateLabel, isPurse: false, includeTransport };
  };

  const resetAddConceptForm = () => {
    setAddingConceptFor(null);
    setNewConceptText('');
    setNewConceptAmount('');
    setNewShiftDate('');
    setNewShiftStart('');
    setNewShiftEnd('');
    setNewShiftIncludeTransport(true);
  };

  const handleAddShift = async (worker) => {
    const preview = computeShiftPreview(worker);
    if (!preview) return;
    setSavingBalanceId(worker.id);

    try {
      // Cada concepto nuevo lleva su tipo y su fecha (el Resumen Financiero los
      // coloca en su semana; los antiguos se deducen del texto, ver conceptosSaldos.js).
      if (!preview.isPurse) {
        const newItem = { concept: preview.concept, amount: preview.amount, isPositive: true, tipo: 'turno', date: newShiftDate, ...(preview.horasBolsa ? { horasBolsa: preview.horasBolsa } : {}) };
        const newBreakdown = [...(worker.breakdown || []), newItem];
        const newBalance = saldoDeApuntes(newBreakdown);

        if (await persistWorkerBalance(worker.id, { breakdown: newBreakdown, currentBalance: newBalance }, worker)) resetAddConceptForm();
        return;
      }

      let newBreakdown = [...(worker.breakdown || [])];
      const updates = {};
      const p = worker.purseInfo;

      if (preview.purseHours > 0) {
        const newConsumedHours = p.consumedHours + preview.purseHours;
        const newConsumedValue = newConsumedHours * p.hourlyRate;
        updates.purseInfo = {
          ...p,
          consumedHours: newConsumedHours,
          consumedValue: newConsumedValue,
          remainingHoursForExtra: Math.max(0, p.totalHours - newConsumedHours),
          shifts: [...(p.shifts || []), { date: preview.dateLabel, hours: preview.purseHours, range: `${newShiftStart} a ${newShiftEnd}` }]
        };

        const bolsaLine = {
          concept: `Valor Acumulado Horas Bolsa (${newConsumedHours}h a ${p.hourlyRate}€/h)`,
          amount: newConsumedValue,
          isPositive: true,
          tipo: 'bolsa' // acumulado: sin fecha
        };
        const bolsaLineIdx = newBreakdown.findIndex(it => it.concept.startsWith('Valor Acumulado Horas Bolsa'));
        if (bolsaLineIdx !== -1) newBreakdown[bolsaLineIdx] = bolsaLine;
        else newBreakdown = [bolsaLine, ...newBreakdown];
      }

      if (preview.extraHours > 0) {
        newBreakdown.push({
          concept: `🕒 ${preview.dateLabel} (${newShiftStart} a ${newShiftEnd} - ${fmtHours(preview.extraHours)}h a ${p.extraRateAfter80h}€/h · Extra tras bolsa)`,
          amount: preview.extraHours * p.extraRateAfter80h,
          isPositive: true,
          tipo: 'turno',
          date: newShiftDate
        });
      }

      // La bolsa (bolsaLine) y las horas extra tras bolsa se calculan aparte
      // arriba, sin pasar por preview.concept/preview.amount — así que el
      // transporte que sí lleva ese preview (para el aviso en
      // pantalla) se perdería al guardar si no se añade aquí como su propia
      // línea, aparte de las horas de bolsa (el transporte no consume horas
      // de la bolsa, es un concepto distinto).
      if (preview.includeTransport) {
        newBreakdown.push({
          concept: `🕒 ${preview.dateLabel} — ${formatearCantidad(transporte)}€ ayuda transporte`,
          amount: transporte,
          isPositive: true,
          tipo: 'transporte',
          date: newShiftDate
        });
      }

      updates.breakdown = newBreakdown;
      updates.currentBalance = saldoDeApuntes(newBreakdown);

      if (await persistWorkerBalance(worker.id, updates, worker)) resetAddConceptForm();
    } finally {
      setSavingBalanceId(null);
    }
  };

  // Meses del acuerdo de bolsa (AAAA-MM). Si el servidor aún no los conoce (Render tarda
  // en desplegar y Mongoose tira lo que el esquema no declara), lo dice.
  const handleGuardarMesesBolsa = async (worker, { desde, hasta }) => {
    setSavingBalanceId(worker.id);
    try {
      const guardado = await persistWorkerBalance(worker.id, { purseInfo: { ...worker.purseInfo, desde, hasta } }, worker);
      if (guardado && (guardado.purseInfo?.desde || '') !== desde) {
        await alert('El servidor todavía no guarda los meses de la bolsa (se está actualizando). Vuelve a guardarlos dentro de un rato.', { type: 'warning' });
      }
    } finally {
      setSavingBalanceId(null);
    }
  };

  // `amount` llega ya con su signo (FormularioConcepto).
  const handleAddConcept = async (worker, amount) => {
    if (!newConceptText.trim() || Number.isNaN(amount)) return;
    setSavingBalanceId(worker.id);

    try {
      // "Adelanto" = dinero ya entregado (efectivo, Bizum…): resta del saldo como
      // siempre, y con `tipo: 'pago'` el Resumen no lo toma por un coste. La fecha es la
      // del día al que corresponde (la elegida en el formulario; por defecto, hoy).
      const newItem = { concept: newConceptText.trim(), amount, isPositive: amount >= 0, tipo: newConceptMode === 'pago' ? 'pago' : 'ajuste', date: newShiftDate || aIso(new Date()) };
      const newBreakdown = [...(worker.breakdown || []), newItem];
      const newBalance = saldoDeApuntes(newBreakdown);

      if (await persistWorkerBalance(worker.id, { breakdown: newBreakdown, currentBalance: newBalance }, worker)) resetAddConceptForm();
    } finally {
      setSavingBalanceId(null);
    }
  };

  // Otra fecha para un concepto ya apuntado (no cambia el saldo; sí la semana en la que
  // lo cuenta el Resumen).
  const handleFecharConcepto = async (worker, idx, fecha) => {
    setSavingBalanceId(worker.id);
    try {
      await persistWorkerBalance(worker.id, { breakdown: (worker.breakdown || []).map((it, i) => (i === idx ? conFecha(it, fecha) : it)) }, worker);
    } finally {
      setSavingBalanceId(null);
    }
  };

  const handleDeleteConcept = async (worker, idx) => {
    const deletedItem = (worker.breakdown || [])[idx];
    // Es dinero y no se puede deshacer: antes se borraba con un solo toque.
    const reinicia = worker.isSpecialPurse && deletedItem?.concept?.startsWith('Valor Acumulado Horas Bolsa');
    if (!(await confirm(`¿Borrar «${deletedItem?.concept || 'este apunte'}» de ${worker.name}?${reinicia ? '\n\nEs el acumulado de su bolsa de horas: la bolsa vuelve a empezar de cero.' : ''}`, { type: 'delete', title: 'Borrar apunte', confirmText: 'Borrar' }))) return;
    setSavingBalanceId(worker.id);
    try {
      const newBreakdown = (worker.breakdown || []).filter((_, i) => i !== idx);
      const newBalance = saldoDeApuntes(newBreakdown);
      const updates = { breakdown: newBreakdown, currentBalance: newBalance };

      // "Valor Acumulado Horas Bolsa" es una línea ÚNICA que se sobrescribe
      // (no se añade una por turno, ver handleAddShift) con el total
      // acumulado de la bolsa. Si se borra sin más, purseInfo.consumedHours
      // se queda con el valor viejo para siempre, desconectado del
      // desglose — el próximo turno de bolsa que se añadiera partiría de
      // ese valor fantasma en vez de reiniciar desde cero.
      if (worker.isSpecialPurse && worker.purseInfo && deletedItem?.concept?.startsWith('Valor Acumulado Horas Bolsa')) {
        updates.purseInfo = {
          ...worker.purseInfo,
          consumedHours: 0,
          consumedValue: 0,
          remainingHoursForExtra: worker.purseInfo.totalHours,
          shifts: []
        };
      }

      await persistWorkerBalance(worker.id, updates, worker);
    } finally {
      setSavingBalanceId(null);
    }
  };

  const handleDeleteDynamicShift = async (entryIds) => {
    if (await confirm('¿Estás seguro de que quieres borrar este fichaje? Esta acción eliminará los registros de entrada y salida asociados.', { type: 'warning' })) {
      if (onDeleteClockEntry) {
        for (const id of entryIds) {
          await onDeleteClockEntry(id);
        }
      }
    }
  };


  return (
    <div className="space-y-6 animate-fadeIn">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-xl font-extrabold text-white font-outfit flex items-center space-x-2">
                <TrendingUp className="w-5 h-5 text-amber-400" />
                <span>Control de Saldos & Acuerdos de Personal</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Desglose individual de turnos, bolsas de horas, roturas de vajilla y botones de WhatsApp.
              </p>
            </div>

            <div className="flex items-center space-x-2 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={onOpenShareModal}
                className="py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-extrabold text-xs flex items-center space-x-2 shadow-lg shadow-blue-600/30 transition-all active:scale-95"
              >
                <Share2 className="w-4 h-4" aria-hidden="true" />
                <span>Generar Enlaces (WhatsApp)</span>
              </button>

              <span className="text-xs text-slate-400 font-semibold bg-slate-900 px-3 py-2 rounded-xl border border-slate-800 hidden md:inline">
                Actualizado: {balancesData.lastUpdated || '—'}
              </span>
            </div>
          </div>

          {(balancesData.workers || []).length === 0 ? (
            <EstadoVacio icono={TrendingUp} titulo="No hay fichas de saldos registradas todavía." detalle="Las fichas del equipo aparecerán aquí en cuanto se carguen." />
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {(balancesData.workers || []).map((worker) => {
              const isExpanded = expandedWorkerId === worker.id;

              const hours = findWorkerHours(worker.name);
              // El saldo sale de saldoDeTrabajador (la misma cuenta que ve el trabajador
              // en su vista). Quien tiene bolsa paga sus fichajes con la misma regla que el
              // Resumen Financiero (bolsaHoras.js): arranca desde lo YA consumido a mano.
              // Turno abierto ahora mismo: su dinero se suma al saldo en directo (sin
              // redondear; al fichar la salida se paga a la media hora). Con más de 16 h
              // abierto es una salida olvidada: se avisa y no se suma.
              const abierto = turnoAbiertoDeFicha(turnosAbiertos, worker, equipo);
              const saldo = saldoDeTrabajador({ ficha: worker, horas: hours, abierto });
              const { enNomina, olvidado, cobraEnDirecto, enCurso } = saldo;
              const dynamicCost = saldo.fichado;
              const dynamicShifts = [];
              const turnosDia = hours?.shifts || [];

              turnosDia.forEach((s, i) => {
                const timeRangeText = s.ranges ? s.ranges.join(' y ') : `${s.startTime} a ${s.endTime}`;
                const computedCost = saldo.costes[i].coste;
                let computedConcept = `🕒 ${s.startDate} [${timeRangeText}] - ${fmtHours(s.durationHours)}h a ${s.rate}€/h`;

                if (tieneBolsa(worker)) {
                  const p = worker.purseInfo;
                  const { horasBolsa: purseHours, horasExtra: extraHours } = saldo.costes[i];
                  if (extraHours === 0) {
                    computedConcept = `🕒 ${s.startDate} [${timeRangeText}] - ${fmtHours(s.durationHours)}h a ${p.hourlyRate}€/h (Bolsa)`;
                  } else if (purseHours === 0) {
                    computedConcept = `🕒 ${s.startDate} [${timeRangeText}] - ${fmtHours(s.durationHours)}h a ${p.extraRateAfter80h}€/h (Extra)`;
                  } else {
                    computedConcept = `🕒 ${s.startDate} [${timeRangeText}] - ${fmtHours(purseHours)}h a ${p.hourlyRate}€/h + ${fmtHours(extraHours)}h a ${p.extraRateAfter80h}€/h`;
                  }
                }

                dynamicShifts.push({
                  concept: computedConcept,
                  amount: computedCost,
                  isDynamic: true,
                  entryIds: s.entryIds || [],
                  timestamp: s.startEntry?.timestamp || s.startDate || 0
                });
              });

              const displayBalance = saldo.cerrado;
              const colorSaldo = (valor) => (valor > 0 ? 'text-emerald-400' : valor < 0 ? 'text-rose-400' : 'text-slate-400');
              const derivedStatusType = worker.statusType === 'payroll' 
                ? 'payroll'
                : (displayBalance > 0 ? 'success' : (displayBalance < 0 ? 'danger' : 'neutral'));

              return (
                <div 
                  key={worker.id}
                  className={`border rounded-3xl p-4 sm:p-6 transition-all shadow-xl flex flex-col justify-between space-y-4 h-full ${
                    derivedStatusType === 'danger'
                      ? 'border-rose-500/40 bg-gradient-to-br from-slate-800 via-slate-800 to-rose-900/30'
                      : derivedStatusType === 'payroll'
                      ? 'border-indigo-500/40 bg-slate-800'
                      : 'border-slate-700 bg-slate-800 hover:border-slate-600'
                  }`}
                >
                  <div className="flex-1 flex flex-col">
                    {/* flex-wrap: en tarjetas estrechas (3 columnas a ~1024 px) el saldo baja de línea en vez de salirse */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center space-x-3">
                        <div className="w-12 h-12 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-center text-2xl shrink-0 shadow-inner">
                          {worker.avatar}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-extrabold text-white text-lg font-outfit break-words">{worker.name}</h4>
                            {derivedStatusType === 'success' && (
                              <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                                🟢 A favor
                              </span>
                            )}
                            {derivedStatusType === 'danger' && (
                              <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/30">
                                🔴 Deuda Pendiente
                              </span>
                            )}
                            {derivedStatusType === 'payroll' && (
                              <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30">
                                ⭐ Nómina Fija
                              </span>
                            )}
                            {derivedStatusType === 'neutral' && (
                              <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-slate-900 text-slate-300 border border-slate-700">
                                ⚪ Sin Saldo
                              </span>
                            )}
                            {worker.hasTransportBonus && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30 flex items-center space-x-1">
                                <Bus className="w-3 h-3" />
                                <span>{transporte > 0 ? `+${formatearCantidad(transporte)}€ transport/día` : 'Transporte'}</span>
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5">{worker.role}</p>
                        </div>
                      </div>

                      <div className="ml-auto text-right shrink-0">
                        <span className="text-[11px] text-slate-500 block uppercase font-bold tracking-wider">
                          {worker.statusType === 'payroll' ? 'Coste Extra' : 'Saldo Actual'}
                        </span>
                        {enNomina ? (
                          <span className="text-xl font-extrabold text-amber-400 font-mono">0,00 €</span>
                        ) : cobraEnDirecto ? (
                          <EnVivo>{(ahora) => {
                            const total = displayBalance + enCurso(ahora);
                            return (
                              <span className={`block text-2xl xl:text-3xl font-extrabold font-mono tabular-nums whitespace-nowrap ${colorSaldo(total)}`}>
                                {formatearEurosConSigno(total)}
                              </span>
                            );
                          }}</EnVivo>
                        ) : (
                          <span className={`text-2xl xl:text-3xl font-extrabold font-mono whitespace-nowrap ${colorSaldo(displayBalance)}`}>
                            {formatearEurosConSigno(displayBalance)}
                          </span>
                        )}
                        {cobraEnDirecto && (
                          <span className="block text-[11px] text-slate-500 font-mono tabular-nums">Cerrado: {formatearEurosConSigno(displayBalance)}</span>
                        )}
                      </div>
                    </div>

                    {/* Turno abierto: cronómetro y lo que lleva (ya sumado al saldo de arriba). */}
                    {abierto && (olvidado ? (
                      <div role="status" className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                        <span>Turno abierto hace más de 16 h: seguramente olvidó fichar la salida. Revísalo en Fichajes; no se suma al saldo.</span>
                      </div>
                    ) : (
                      <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <span className="flex items-center gap-1.5 font-semibold text-emerald-200">
                            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
                            En turno · <span className="font-mono tabular-nums"><EnVivo>{(ahora) => duracionEnCurso(abierto, ahora)}</EnVivo></span>
                          </span>
                          {cobraEnDirecto && (
                            <span className="whitespace-nowrap font-mono font-extrabold tabular-nums text-emerald-300">
                              +<EnVivo>{(ahora) => formatearEuros(enCurso(ahora))}</EnVivo>
                            </span>
                          )}
                        </div>
                        {cobraEnDirecto && (
                          <p className="mt-1 text-[11px] text-emerald-200/70">Ya va en el saldo. Al fichar la salida se redondea a la media hora.</p>
                        )}
                      </div>
                    ))}

                    {/* Horas reales fichadas sumadas al balance */}
                    {hours && hours.completedShifts > 0 && (
                      <div className="mt-3 flex items-center gap-2 text-xs bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2">
                        <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="text-emerald-100">
                          <b className="text-emerald-400 font-mono">{formatearHoras(hours.totalHours)}</b> fichadas automáticamente y sumadas al saldo
                        </span>
                      </div>
                    )}

                    {/* Bolsa de horas */}
                    {worker.isSpecialPurse && worker.purseInfo && (
                      <PanelBolsa
                        ficha={worker}
                        turnos={hours?.shifts || []}
                        admin={adminUnlocked}
                        abierto={isExpanded}
                        onAlternar={() => setExpandedWorkerId(isExpanded ? null : worker.id)}
                        onGuardarMeses={(meses) => handleGuardarMesesBolsa(worker, meses)}
                        guardando={savingBalanceId === worker.id}
                      />
                    )}

                    {/* Agreements */}
                    {worker.agreements && worker.agreements.length > 0 && (
                      <div className="mt-3.5 p-3 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-1">
                        <span className="text-[11px] font-bold text-amber-400/90 uppercase tracking-wider block">
                          <ScrollText className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />Acuerdos & Condiciones
                        </span>
                        {worker.agreements.map((agr, aIdx) => (
                          <p key={aIdx} className="text-xs text-slate-300 flex items-start gap-1.5 leading-snug">
                            <span className="text-amber-400 text-xs leading-4">•</span>
                            <span>{agr}</span>
                          </p>
                        ))}
                      </div>
                    )}

                    {/* Desglose: lo que se suma solo (fichajes) y lo apuntado a mano, por separado */}
                    <div className="mt-4 space-y-4">
                      <GrupoConceptos
                        titulo="Turnos fichados"
                        ayuda="Se suman solos desde los fichajes."
                        items={[...dynamicShifts].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))}
                        total={dynamicCost}
                        fichado
                        vacio="Sin fichajes todavía."
                        onBorrar={adminUnlocked ? (item) => handleDeleteDynamicShift(item.entryIds) : null}
                        borrando={savingBalanceId === worker.id}
                        tituloBorrar="Borrar jornada fichada"
                        accion={onVerEnResumen && dynamicShifts.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onVerEnResumen(worker.name)}
                            aria-label={`Ver las horas de ${worker.name} por evento en el Resumen Financiero`}
                            className="flex items-center gap-1 py-1.5 text-[11px] font-semibold text-amber-400 hover:text-amber-300 focus:outline-none focus-visible:underline"
                          >
                            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" /> Ver sus horas por evento en el Resumen Financiero
                          </button>
                        )}
                      />
                      <GrupoConceptos
                        titulo="Apuntado a mano"
                        ayuda="Turnos a mano, transporte, bolsa y ajustes (roturas, adelantos…)."
                        items={ordenarPorFecha(worker.breakdown)}
                        total={(worker.breakdown || []).reduce((suma, it) => suma + (Number(it.amount) || 0), 0)}
                        vacio="Nada apuntado a mano."
                        onBorrar={adminUnlocked ? (item) => handleDeleteConcept(worker, (worker.breakdown || []).indexOf(item)) : null}
                        borrando={savingBalanceId === worker.id}
                        tituloBorrar="Eliminar concepto manual"
                        fechaDe={(item) => (llevaFechaAparte(item) ? fechaDeConcepto(item) : undefined)}
                        onFechar={adminUnlocked ? (item, _idx, fecha) => handleFecharConcepto(worker, (worker.breakdown || []).indexOf(item), fecha) : null}
                        sugerirDias={(item) => diasSugeridos(item, worker, hours?.shifts || [])}
                      />

                      {adminUnlocked && (
                        addingConceptFor === worker.id ? (
                          <div className="p-3 rounded-xl border border-amber-500/30 bg-slate-950/80 space-y-2.5">
                            <div className="flex bg-slate-900 p-1 rounded-lg border border-slate-800 space-x-1">
                              <button
                                type="button"
                                onClick={() => setNewConceptMode('turno')}
                                className={`flex-1 py-1.5 rounded-md text-[11px] font-bold transition-all ${
                                  newConceptMode === 'turno' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                }`}
                              >
                                <Clock className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />Turno
                              </button>
                              <button
                                type="button"
                                onClick={() => setNewConceptMode('manual')}
                                className={`flex-1 py-1.5 rounded-md text-[11px] font-bold transition-all ${
                                  newConceptMode === 'manual' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                }`}
                              >
                                <Edit3 className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />Ajuste
                              </button>
                              <button
                                type="button"
                                onClick={() => setNewConceptMode('pago')}
                                className={`flex-1 py-1.5 rounded-md text-[11px] font-bold transition-all ${
                                  newConceptMode === 'pago' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
                                }`}
                              >
                                <Banknote className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />Adelanto
                              </button>
                            </div>

                            {newConceptMode === 'turno' ? (
                              (() => {
                                const preview = computeShiftPreview(worker);
                                return (
                                  <>
                                    <Input
                                      type="date"
                                      value={newShiftDate}
                                      onChange={(e) => setNewShiftDate(e.target.value)}
                                      tamano="xs" fondo="medio" borde="marcado" className="w-full [color-scheme:dark]"
                                    />
                                    <div className="flex gap-2">
                                      <Input
                                        type="time"
                                        value={newShiftStart}
                                        onChange={(e) => setNewShiftStart(e.target.value)}
                                        placeholder="Entrada"
                                        tamano="xs" fondo="medio" borde="marcado" className="flex-1 min-w-0 [color-scheme:dark]"
                                      />
                                      <Input
                                        type="time"
                                        value={newShiftEnd}
                                        onChange={(e) => setNewShiftEnd(e.target.value)}
                                        placeholder="Salida"
                                        tamano="xs" fondo="medio" borde="marcado" className="flex-1 min-w-0 [color-scheme:dark]"
                                      />
                                    </div>
                                    {worker.hasTransportBonus && transporte <= 0 && (
                                      <div role="status" className="text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2">
                                        <AlertTriangle className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />Falta el importe de la ayuda de transporte: ponlo en Gestionar equipo → Tarifas por defecto.
                                      </div>
                                    )}
                                    {worker.hasTransportBonus && transporte > 0 && (
                                      <label className="flex items-center gap-2 text-[11px] text-slate-300 bg-slate-900 border border-slate-700 rounded-lg p-2 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={newShiftIncludeTransport}
                                          onChange={(e) => setNewShiftIncludeTransport(e.target.checked)}
                                          className="accent-amber-500"
                                        />
                                        <Bus className="w-3.5 h-3.5 text-blue-300 shrink-0" />
                                        <span>Incluir +{formatearCantidad(transporte)}€ ayuda transporte este día</span>
                                      </label>
                                    )}
                                    {worker.hasTransportBonus && transporte > 0 && newShiftIncludeTransport && (() => {
                                      const other = findOtherTransportBonusOnDate(worker, preview?.dateLabel);
                                      return other ? (
                                        <div className="text-[11px] text-blue-300 bg-blue-500/10 border border-blue-500/20 rounded-lg p-2">
                                          <Bus className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" /><b>{other.name}</b> también tiene transporte añadido ese mismo día — si fuisteis en el mismo coche, desmarca la casilla de arriba para no pagarlo dos veces.
                                        </div>
                                      ) : null;
                                    })()}
                                    {preview && (
                                      <div className="text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-2 font-mono">
                                        {preview.concept} → <b>+{formatearEuros(preview.amount)}</b>
                                      </div>
                                    )}
                                    {preview && hasRealShiftOnDate(worker, newShiftDate) && (
                                      <div className="text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2">
                                        <AlertTriangle className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />Ya hay fichajes reales de {worker.name} ese mismo día — si son las mismas horas, esto las sumaría por duplicado. Revisa el desglose antes de guardar.
                                      </div>
                                    )}
                                    <div className="flex gap-2">
                                      <button
                                        type="button"
                                        onClick={() => handleAddShift(worker)}
                                        disabled={savingBalanceId === worker.id || !preview}
                                        className="flex-1 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-all disabled:opacity-50"
                                      >
                                        {savingBalanceId === worker.id ? 'Guardando...' : 'Guardar'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={resetAddConceptForm}
                                        className="flex-1 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition-all"
                                      >
                                        Cancelar
                                      </button>
                                    </div>
                                  </>
                                );
                              })()
                            ) : (
                              <FormularioConcepto
                                pago={newConceptMode === 'pago'}
                                texto={newConceptText}
                                importe={newConceptAmount}
                                fecha={newShiftDate}
                                onTexto={setNewConceptText}
                                onImporte={setNewConceptAmount}
                                onFecha={setNewShiftDate}
                                onGuardar={(importe) => handleAddConcept(worker, importe)}
                                onCancelar={resetAddConceptForm}
                                guardando={savingBalanceId === worker.id}
                              />
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setAddingConceptFor(worker.id);
                              setNewShiftDate(aIso(new Date())); // hoy en hora de aquí (en UTC, de madrugada era ayer)
                            }}
                            className="w-full py-2 rounded-xl border border-dashed border-slate-700 hover:border-amber-500/50 text-slate-400 hover:text-amber-400 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Añadir concepto / horas manual</span>
                          </button>
                        )
                      )}
                    </div>

                    {/* Worker Notes */}
                    {worker.notes && (
                      <div className="mt-2.5 px-2 py-1.5 rounded-xl bg-slate-950/40 border border-slate-800/60">
                        <p className="text-[11px] text-slate-400 italic">
                          <Lightbulb className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" aria-hidden="true" />{worker.notes}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-800 flex items-center justify-end mt-auto">
                    <button
                      type="button"
                      onClick={() => setEnviandoSaldo({ ficha: worker, saldo, turnos: [...dynamicShifts].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)), turnosHoras: hours?.shifts || [] })}
                      className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center justify-center space-x-2 shadow-lg shadow-emerald-600/20 transition-all active:scale-95"
                    >
                      <MessageCircle className="w-4 h-4" aria-hidden="true" />
                      <span>Enviar por WhatsApp</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          )}
          {enviandoSaldo && (
            <EnviarSaldoModal key={enviandoSaldo.ficha.id} datos={enviandoSaldo} admin={adminUnlocked} equipo={equipo} onCerrar={() => setEnviandoSaldo(null)} />
          )}
        </div>
      
  );
}
