// @vitest-environment node
import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { excelDeFichajes } from './excelFichajes';
import { informeDeFichajes, nombreDelInforme } from './informeFichajes';
import { pdfDeFichajes } from './pdfFichajesDoc';
import { rangoDePeriodo } from './periodosFinancieros';
import { saldoDeTrabajador } from './saldoTrabajador';
import { aggregateShiftsByWorker, pairShiftsFromEntries } from './shiftCalculations';

const d = (mes, dia, h, m = 0) => new Date(2026, mes - 1, dia, h, m);
let n = 0;
const turno = (workerName, entrada, salida, extra = {}) => ['entrada', 'salida'].map((type, i) => ({
  id: `f${++n}`, workerName, type, timestamp: (i ? salida : entrada).toISOString(), taskName: 'Boda Uno - Carga', rate: 10, isPayroll: false, ...extra,
}));
const equipo = [{ name: 'Ana', role: 'Conductora', rate: 10 }, { name: 'Luis', role: 'Apoyo', rate: 10 }, { name: 'Pau', role: 'Jefe', isPayroll: true, rate: 15 }];
const ficha = (name, breakdown, extra = {}) => ({ id: name, name: `${name} Gula`, statusType: 'neutral', breakdown, currentBalance: breakdown.reduce((s, b) => s + b.amount, 0), ...extra });
const fichas = [
  ficha('Ana', [
    { concept: '🕒 12/10 (16:00 a 20:00 - 4h a 10€/h)', amount: 40, tipo: 'turno', date: '2026-10-12' },
    { concept: 'Adelanto', amount: -100, tipo: 'pago', date: '2026-10-20' },
  ]),
  ficha('Luis', [], { isSpecialPurse: true, purseInfo: { totalHours: 6, consumedHours: 0, hourlyRate: 8, extraRateAfter80h: 12 } }),
  ficha('Pau', [], { statusType: 'payroll' }),
];
const fichajes = [
  ...turno('Ana', d(9, 15, 9), d(9, 15, 14)), // 5 h, septiembre
  ...turno('Ana', d(10, 17, 18), d(10, 18, 2, 30)), // 8,5 h, cruza la medianoche
  ...turno('Luis', d(9, 16, 9), d(9, 16, 13)), // 4 h de bolsa
  ...turno('Luis', d(10, 6, 9), d(10, 6, 14)), // 2 h de bolsa + 3 h extra = 52 €
  ...turno('Pau', d(10, 7, 9), d(10, 7, 17), { isPayroll: true, rate: 15 }),
  turno('Luis', d(10, 30, 9), d(10, 30, 10))[0], // abierto
];
const { shifts, activeShifts } = pairShiftsFromEntries(fichajes);
const octubre = rangoDePeriodo('mes', d(10, 1, 0));
const informe = (extra = {}) => informeDeFichajes({ turnos: shifts, turnosAbiertos: activeShifts, fichas, equipo, rango: octubre, ahora: d(11, 2, 10), ...extra });
const de = (inf, nombre) => inf.personas.find(p => p.nombre === nombre);

describe('informeDeFichajes — horas y lo que se debe', () => {
  it('cuenta el periodo aparte del saldo a hoy', () => {
    expect(de(informe(), 'Ana')).toMatchObject({ horasFichadas: 8.5, horasAMano: 4, horas: 12.5, importeTurnos: 85, apuntado: 40, pagado: 100, neto: 25, saldo: 75 });
  });

  it('la bolsa se gasta con el histórico, no solo con lo del periodo', () => {
    expect(de(informe(), 'Luis')).toMatchObject({ importeTurnos: 52, saldo: 84 });
  });

  it('el saldo es el mismo que enseña Saldos & Acuerdos', () => {
    const porPersona = aggregateShiftsByWorker(shifts, equipo);
    fichas.slice(0, 2).forEach((f, i) => {
      expect(de(informe(), equipo[i].name).saldo).toBeCloseTo(saldoDeTrabajador({ ficha: f, horas: porPersona[equipo[i].name] }).cerrado, 2);
    });
  });

  it('en «Todo», el neto y el saldo coinciden', () => {
    informe({ rango: rangoDePeriodo('todo') }).personas.forEach(p => expect(p.neto).toBe(p.saldo));
  });

  it('nómina fija: lleva horas, pero ni importe ni saldo', () => {
    expect(de(informe(), 'Pau')).toMatchObject({ horas: 8, importeTurnos: 0, saldo: 0 });
  });

  it('de una persona, solo lo suyo', () => {
    const uno = informe({ persona: 'Ana' });
    expect(uno.personas.map(p => p.nombre)).toEqual(['Ana']);
    expect(uno.totales.horas).toBe(12.5);
    expect(uno.avisos).toEqual([]); // el turno abierto es de Luis
  });

  it('quien ya no está en el equipo no se pierde, y lo abierto o sin Saldos se avisa', () => {
    const sinAna = informe({ equipo: equipo.slice(1), fichas: [] });
    expect(de(sinAna, 'Ana').rol).toBe('Ya no está en el equipo');
    expect(sinAna.avisos.join(' ')).toMatch(/NO incluye pagos.*Turno abierto sin salida, no incluido: Luis/);
  });

  it('lo que debe una persona a la empresa no rebaja lo que hay que pagar a los demás', () => {
    const { totales } = informe({ fichas: [ficha('Ana', [{ concept: 'Adelanto', amount: -500, tipo: 'pago', date: '2026-10-20' }]), ...fichas.slice(1)] });
    expect(totales).toMatchObject({ aPagar: 84, aFavor: 365, saldo: -281 });
  });

  it('nombre del archivo, sin tildes ni espacios', () => {
    expect(nombreDelInforme(informe({ persona: 'Ana' }), 'xlsx')).toBe('Fichajes_ana_octubre_de_2026_2026-11-02.xlsx');
  });
});

describe('los archivos', () => {
  const abrir = async (inf) => {
    const datos = Buffer.from(await (await excelDeFichajes(inf)).arrayBuffer());
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(datos);
    return { libro, zip: await JSZip.loadAsync(datos) };
  };

  it('Excel: hojas, resumen con fórmulas y gráficos nativos que leen de las celdas', async () => {
    const { libro, zip } = await abrir(informe());
    expect(libro.worksheets.map(h => h.name)).toEqual(['Resumen', 'Turnos', 'Apuntes', 'Evolución']);
    const hoja = libro.getWorksheet('Resumen');
    const fila = [...Array(40).keys()].map(i => i + 1).find(i => hoja.getCell(`A${i}`).value === 'Ana');
    expect(hoja.getCell(`D${fila}`).value).toMatchObject({ result: 8.5, formula: expect.stringMatching(/^SUMIFS\(Turnos!/) });
    expect(hoja.getCell(`J${fila}`).value.result).toBe(25);
    expect(Object.keys(zip.files).filter(f => /charts\/chart\d+\.xml$/.test(f))).toHaveLength(4);
    expect(await zip.file('xl/charts/chart1.xml').async('string')).toContain(`Resumen!$F$${fila}`);
  });

  it('un periodo vacío también da un Excel y un PDF válidos', async () => {
    const vacio = informe({ turnos: [], turnosAbiertos: {}, fichas: [], rango: rangoDePeriodo('todo') });
    expect((await abrir(vacio)).libro.worksheets).toHaveLength(4);
    expect(pdfDeFichajes(vacio).size).toBeGreaterThan(500);
  });

  it('PDF de todo el equipo y de una persona', async () => {
    for (const inf of [informe(), informe({ persona: 'Ana' })]) {
      const blob = pdfDeFichajes(inf);
      expect(blob.type).toBe('application/pdf');
      expect((await blob.text()).slice(0, 5)).toBe('%PDF-');
    }
  });
});
