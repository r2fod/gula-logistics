import { aplicarTarifaDeBolsa, tieneBolsa } from './bolsaHoras';
import { conceptosDelPeriodo } from './conceptosSaldos';
import { aIso } from './fechasSemana';
import { alCentimo } from './formatoFinanciero';
import { fichaDePersona, personaDelFichaje } from './nombresTrabajadores';
import { serieDelPeriodo, turnosDelPeriodo } from './periodosFinancieros';
import { saldoDeTrabajador } from './saldoTrabajador';
import { HORAS_TURNO_LARGO } from './shiftCalculations';
import { mismoDia } from '../utils/dateUtils';
import { plano } from '../utils/texto';

// Datos del informe de fichajes (horas trabajadas y lo que se debe), de todo el equipo o de
// una persona. Lo pintan excelFichajes.js y pdfFichajesDoc.js; aquí no hay ningún formato.
//
// Las cuentas son las de siempre: la bolsa de horas con `aplicarTarifaDeBolsa` (como el
// Resumen), lo apuntado a mano con `conceptosDelPeriodo` y lo pendiente con
// `saldoDeTrabajador` (como Saldos). Dos importes que NO son lo mismo:
//   · `neto`: lo del PERIODO (turnos + apuntado a mano − pagado);
//   · `saldo`: lo que se le debe A DÍA DE HOY, con todo su histórico.
// Quien está en nómina fija lleva sus horas, pero no genera importe ni saldo.

const SIN_TAREA = 'Sin Asignar / General';

function tareasDelTurno(turno) {
  const nombres = [...new Set((turno.subTasks || []).map(t => t.taskName).filter(t => t && t !== SIN_TAREA && t !== 'Sin Asignar'))];
  return nombres.length ? nombres.join('; ') : 'Jornada';
}

function filaDeTurno(turno, { enNomina, conBolsa }) {
  const inicio = new Date(turno.startEntry.timestamp);
  const fin = new Date(turno.endEntry.timestamp);
  const notas = [
    mismoDia(inicio, fin) ? '' : 'Acaba al día siguiente',
    turno.durationHours > HORAS_TURNO_LARGO && !turno.endEntry.revisado && !turno.startEntry.revisado ? `Más de ${HORAS_TURNO_LARGO} h: revisar` : '',
    conBolsa && !enNomina ? 'Bolsa de horas: €/h medio' : '',
    enNomina ? 'Nómina fija' : '',
    !enNomina && !(turno.rate > 0) ? 'Sin tarifa' : '',
  ].filter(Boolean);
  return {
    inicio, fin,
    horas: turno.durationHours || 0,
    tarifa: enNomina ? null : turno.rate || 0,
    importe: enNomina ? 0 : turno.cost || 0,
    tarea: tareasDelTurno(turno),
    nota: notas.join('. '),
  };
}

const sumar = (lista, campo) => lista.reduce((s, x) => s + (Number(x[campo]) || 0), 0);

// `turnos`: TODOS los de pairShiftsFromEntries (la bolsa se gasta con el histórico).
// `fichas`: las de Saldos tal como llegan del servidor. `rango`: rangoDePeriodo().
// `persona`: nombre del equipo (o de quien fichó y ya no está); null = todos.
export function informeDeFichajes({ turnos = [], turnosAbiertos = {}, fichas = [], equipo = [], rango, persona = null, ahora = new Date() }) {
  const nombresEquipo = equipo.map(w => w.name);
  const personaDe = (nombre) => personaDelFichaje(nombresEquipo, nombre) || nombre;
  const turnosDe = new Map(nombresEquipo.map(n => [n, []]));
  turnos.forEach(t => {
    const nombre = personaDe(t.workerName);
    if (!turnosDe.has(nombre)) turnosDe.set(nombre, []);
    turnosDe.get(nombre).push(t);
  });
  const todos = [...turnosDe.keys()];
  const enPeriodo = new Set(turnosDelPeriodo(turnos, rango));
  // Mismo orden que `turnos`: cada uno con su coste ya con la regla de la bolsa.
  const conTarifa = new Map(aplicarTarifaDeBolsa(turnos, fichas).map((t, i) => [turnos[i], t]));

  let sinFecha = 0;
  const turnosSerie = [];
  const personas = todos.filter(n => !persona || n === persona).map(nombre => {
    const trabajador = equipo.find(w => w.name === nombre);
    const ficha = fichaDePersona(nombre, fichas, todos);
    const suyos = [...turnosDe.get(nombre)].sort((a, b) => new Date(a.startEntry.timestamp) - new Date(b.startEntry.timestamp));
    const enNomina = ficha?.statusType === 'payroll' || (trabajador ? !!trabajador.isPayroll : suyos.some(t => t.isSalaried));
    const conBolsa = tieneBolsa(ficha);

    const delPeriodo = suyos.filter(t => enPeriodo.has(t)).map(t => conTarifa.get(t));
    const filas = delPeriodo.map(t => filaDeTurno(t, { enNomina, conBolsa }));
    turnosSerie.push(...delPeriodo.map(t => (enNomina ? { ...t, cost: 0 } : t)));

    const conceptos = conceptosDelPeriodo(ficha && !enNomina ? [ficha] : [], rango, { incluirSinFecha: !rango?.desde, ahora });
    sinFecha += conceptos.sinFechaFuera;
    const apuntes = conceptos.items
      .map(({ fecha, tipo, concepto, importe, horas }) => ({ fecha, tipo, concepto, importe, horas: horas || 0 }))
      .sort((a, b) => (a.fecha?.getTime() ?? 0) - (b.fecha?.getTime() ?? 0));

    const importeTurnos = sumar(filas, 'importe');
    const horasFichadas = sumar(filas, 'horas');
    const horasAMano = sumar(apuntes, 'horas');
    return {
      nombre,
      rol: trabajador?.role || ficha?.role || 'Ya no está en el equipo',
      enNomina,
      turnos: filas,
      apuntes,
      horasFichadas,
      horasAMano,
      horas: horasFichadas + horasAMano,
      importeTurnos: alCentimo(importeTurnos),
      apuntado: alCentimo(conceptos.total),
      pagado: alCentimo(conceptos.pagado),
      neto: alCentimo(importeTurnos + conceptos.total - conceptos.pagado),
      saldo: enNomina ? 0 : alCentimo(saldoDeTrabajador({ ficha, horas: { shifts: suyos } }).cerrado),
    };
  })
    // Con todo el equipo, solo quien tiene algo que enseñar.
    .filter(p => persona || p.turnos.length || p.apuntes.length || Math.abs(p.saldo) >= 0.01)
    .sort((a, b) => b.horas - a.horas || a.nombre.localeCompare(b.nombre, 'es'));

  const abiertos = Object.values(turnosAbiertos || {}).filter(e => {
    const t = new Date(e.timestamp);
    return (!persona || personaDe(e.workerName) === persona) && (!rango?.desde || (t >= rango.desde && t < rango.hasta));
  });
  const sinTarifa = personas.filter(p => !p.enNomina && p.turnos.some(t => !(t.tarifa > 0))).map(p => p.nombre);
  const plural = (n, uno, varios) => (n === 1 ? uno : varios);
  const avisos = [
    !fichas.length && 'No se han podido cargar los Saldos: lo que se debe NO incluye pagos, adelantos ni apuntes a mano.',
    abiertos.length && `${plural(abiertos.length, 'Turno abierto sin salida, no incluido', 'Turnos abiertos sin salida, no incluidos')}: ${abiertos.map(e => e.workerName).join(', ')}.`,
    sinTarifa.length && `Con turnos sin tarifa (cuentan a 0 €): ${sinTarifa.join(', ')}.`,
    sinFecha && `${sinFecha} ${plural(sinFecha, 'apunte antiguo sin fecha no sale', 'apuntes antiguos sin fecha no salen')} en este periodo (sí en «Todo» y en el saldo a hoy).`,
  ].filter(Boolean);

  const total = (campo) => alCentimo(sumar(personas, campo));
  return {
    persona,
    rango,
    periodo: rango?.etiqueta || 'Todo el histórico',
    generado: ahora,
    personas,
    serie: serieDelPeriodo(turnosSerie, rango).map(t => ({ ...t, ...limitesDeTramo(t.clave, rango?.modo) })),
    totales: {
      turnos: personas.reduce((s, p) => s + p.turnos.length, 0),
      horas: total('horas'), horasFichadas: total('horasFichadas'), horasAMano: total('horasAMano'),
      importeTurnos: total('importeTurnos'), apuntado: total('apuntado'), pagado: total('pagado'), neto: total('neto'),
      saldo: total('saldo'),
      // Lo que hay que pagar, sin que quien debe a la empresa lo rebaje.
      aPagar: alCentimo(personas.reduce((s, p) => s + Math.max(0, p.saldo), 0)),
      aFavor: alCentimo(personas.reduce((s, p) => s + Math.max(0, -p.saldo), 0)),
    },
    avisos,
  };
}

// Primer y último día de un tramo de la serie, por su clave («2026-10-13» o «2026-10»).
function limitesDeTramo(clave, modo) {
  const [a, m, d = 1] = clave.split('-').map(Number);
  const desde = new Date(a, m - 1, d);
  if (modo === 'semana') return { desde, hasta: desde };
  if (modo === 'mes') return { desde, hasta: new Date(a, m - 1, d + 6) };
  return { desde, hasta: new Date(a, m, 0) };
}

// «Fichajes_ana_octubre_de_2026_2026-11-02.xlsx»
export const nombreDelInforme = (informe, extension) => {
  const parte = (t) => plano(t).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `Fichajes_${parte(informe.persona || 'equipo')}_${parte(informe.periodo)}_${aIso(informe.generado)}.${extension}`;
};
