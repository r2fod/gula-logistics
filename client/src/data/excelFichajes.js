import ExcelJS from 'exceljs';
import { alCentimo } from './formatoFinanciero';
import { ponerGraficos } from './graficosExcel';
import { TIPOS_CONCEPTO } from './conceptosSaldos';

// El informe de fichajes (informeDeFichajes) en Excel: «Resumen» (cifras, gráficos y una
// fila por persona), «Turnos» (cada entrada y salida), «Apuntes» (lo puesto a mano en Saldos
// y los pagos) y «Evolución». El Resumen y la Evolución son FÓRMULAS sobre Turnos y Apuntes,
// con su resultado ya puesto. Lo único fijo es el saldo a hoy: sale de todo el histórico.
// Este archivo (con exceljs) solo se carga al pulsar «Excel» (ver ExportarFichajes).

const LETRA = 'Arial';
const TINTA = 'FF1E293B';
const GRIS = 'FF64748B';
const CLARO = 'FFF1F5F9';
const CEBRA = 'FFF8FAFC';
const AMBAR = 'FFB45309';
const CREMA = 'FFFEF3C7';
const BLANCO = 'FFFFFFFF';
const LINEA = { style: 'thin', color: { argb: 'FFE2E8F0' } };
const BORDES = { top: LINEA, left: LINEA, bottom: LINEA, right: LINEA };
// «_-» al final: un respiro entre la cifra y la raya (el sangrado a la derecha no lo pintan
// igual Excel y LibreOffice).
const EUROS = '#,##0.00 "€"_-;[Red]-#,##0.00 "€"_-;0.00 "€"_-';
const HORAS = '#,##0.0# "h"_-';
const FECHA = 'ddd dd/mm/yyyy';
const COLOR_HORAS = '2A78D6';
const COLOR_EUROS = 'B45309';

const relleno = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const letra = (n) => String.fromCharCode(64 + n); // 1 → A (ninguna hoja pasa de la Z)
// exceljs guarda las fechas en UTC: el día y la hora de aquí, tal cual se ven.
const diaExcel = (d) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
const horaExcel = (d) => (d.getHours() * 60 + d.getMinutes()) / 1440;

function celda(hoja, ref, valor, { formato, negrita = false, color = TINTA, fondo, alinear, ajustar = false, tam = 10, bordes = true } = {}) {
  const c = hoja.getCell(ref);
  c.value = valor;
  c.font = { name: LETRA, size: tam, bold: negrita, color: { argb: color } };
  const lado = alinear || (typeof valor === 'string' || valor === null ? 'left' : 'right');
  c.alignment = { vertical: 'middle', horizontal: lado, wrapText: ajustar, ...(lado === 'left' ? { indent: 1 } : {}) };
  if (bordes) c.border = BORDES;
  if (fondo) c.fill = relleno(fondo);
  if (formato) c.numFmt = formato;
  return c;
}

function portada(hoja, titulo, subtitulo, columnas) {
  for (let f = 1; f <= 2; f++) for (let k = 1; k <= columnas; k++) hoja.getCell(f, k).fill = relleno(TINTA);
  celda(hoja, 'A1', titulo, { negrita: true, tam: 16, color: BLANCO, bordes: false });
  celda(hoja, 'A2', subtitulo, { tam: 9, color: 'FFCBD5E1', bordes: false });
  hoja.getRow(1).height = 30;
  hoja.getRow(2).height = 18;
}

function cabecera(hoja, fila, titulos) {
  titulos.forEach((t, i) => celda(hoja, `${letra(i + 1)}${fila}`, t, { negrita: true, color: BLANCO, fondo: 'FF334155', alinear: 'center', ajustar: true }));
  hoja.getRow(fila).height = 30;
}

// `paginas`: alto al imprimir (0 = las que hagan falta; el ancho, siempre en una).
const nuevaHoja = (libro, nombre, color, anchos, { paginas = 0, ...vista } = {}) => {
  const hoja = libro.addWorksheet(nombre, {
    properties: { tabColor: { argb: color }, defaultRowHeight: 18 },
    views: [{ showGridLines: false, ...vista }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: paginas, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 } },
    headerFooter: { oddFooter: '&L&8Gula Logística&R&8&P / &N' },
  });
  anchos.forEach((a, i) => { hoja.getColumn(i + 1).width = a; });
  return hoja;
};

const subtituloDe = (informe) => `${informe.periodo}  ·  generado el ${informe.generado.toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}`;

const TITULOS_TURNOS = ['Persona', 'Puesto', 'Fecha', 'Entrada', 'Salida', 'Horas', '€ / hora', 'Importe', 'Tarea', 'Nota'];

function hojaTurnos(libro, informe) {
  const hoja = nuevaHoja(libro, 'Turnos', 'FF2A78D6', [18, 24, 16, 10, 10, 10, 11, 13, 52, 34], { state: 'frozen', xSplit: 1, ySplit: 4 });
  portada(hoja, 'Turnos fichados', subtituloDe(informe), 10);
  cabecera(hoja, 4, TITULOS_TURNOS);
  let n = 5;
  informe.personas.forEach((p, i) => p.turnos.forEach(t => {
    const o = { fondo: i % 2 ? CEBRA : undefined };
    celda(hoja, `A${n}`, p.nombre, { ...o, negrita: true });
    celda(hoja, `B${n}`, p.rol, o);
    celda(hoja, `C${n}`, diaExcel(t.inicio), { ...o, formato: FECHA, alinear: 'center' });
    celda(hoja, `D${n}`, horaExcel(t.inicio), { ...o, formato: 'hh:mm', alinear: 'center' });
    celda(hoja, `E${n}`, horaExcel(t.fin), { ...o, formato: 'hh:mm', alinear: 'center' });
    celda(hoja, `F${n}`, t.horas, { ...o, formato: HORAS });
    celda(hoja, `G${n}`, t.tarifa, { ...o, formato: EUROS });
    celda(hoja, `H${n}`, { formula: `F${n}*G${n}`, result: alCentimo(t.importe) }, { ...o, formato: EUROS });
    celda(hoja, `I${n}`, t.tarea, { ...o, ajustar: true });
    celda(hoja, `J${n}`, t.nota, { ...o, ajustar: true, color: GRIS });
    n += 1;
  }));
  if (n === 5) { celda(hoja, 'A5', 'No hay turnos cerrados en este periodo.', { color: GRIS, bordes: false }); n += 1; }
  const ultima = n - 1;
  hoja.autoFilter = `A4:J${ultima}`;
  hoja.pageSetup.printTitlesRow = '4:4';
  // SUBTOTAL: al filtrar por una persona, el total es el de lo que se ve.
  celda(hoja, `A${n + 1}`, 'TOTAL (de lo filtrado)', { negrita: true, fondo: CREMA });
  ['B', 'C', 'D', 'E', 'G'].forEach(c => celda(hoja, `${c}${n + 1}`, null, { fondo: CREMA }));
  celda(hoja, `F${n + 1}`, { formula: `SUBTOTAL(109,F5:F${ultima})`, result: informe.totales.horasFichadas }, { negrita: true, fondo: CREMA, formato: HORAS });
  celda(hoja, `H${n + 1}`, { formula: `SUBTOTAL(109,H5:H${ultima})`, result: informe.totales.importeTurnos }, { negrita: true, fondo: CREMA, formato: EUROS });
  return ultima;
}

function hojaApuntes(libro, informe) {
  const hoja = nuevaHoja(libro, 'Apuntes', 'FF64748B', [18, 16, 36, 66, 10, 14], { state: 'frozen', xSplit: 1, ySplit: 4 });
  portada(hoja, 'Apuntes a mano y pagos', `${subtituloDe(informe)}  ·  de Saldos & Acuerdos`, 6);
  cabecera(hoja, 4, ['Persona', 'Fecha', 'Tipo', 'Concepto', 'Horas', 'Importe']);
  let n = 5;
  informe.personas.forEach((p, i) => p.apuntes.forEach(a => {
    const o = { fondo: i % 2 ? CEBRA : undefined };
    celda(hoja, `A${n}`, p.nombre, { ...o, negrita: true });
    celda(hoja, `B${n}`, a.fecha ? diaExcel(a.fecha) : 'sin fecha', { ...o, formato: FECHA, alinear: 'center' });
    celda(hoja, `C${n}`, TIPOS_CONCEPTO[a.tipo], { ...o, ajustar: true });
    celda(hoja, `D${n}`, a.concepto, { ...o, ajustar: true });
    celda(hoja, `E${n}`, a.horas || null, { ...o, formato: HORAS });
    celda(hoja, `F${n}`, alCentimo(a.importe), { ...o, formato: EUROS });
    n += 1;
  }));
  if (n === 5) { celda(hoja, 'A5', 'No hay apuntes ni pagos en este periodo.', { color: GRIS, bordes: false }); n += 1; }
  hoja.autoFilter = `A4:F${n - 1}`;
  hoja.pageSetup.printTitlesRow = '4:4';
  return n - 1;
}

function hojaEvolucion(libro, informe, ultimaTurnos) {
  const hoja = nuevaHoja(libro, 'Evolución', 'FF059669', [18, 16, 16, 14, 16, 4, 14, 14, 14, 14, 14, 14], { paginas: 1 });
  portada(hoja, 'Evolución de las horas fichadas', subtituloDe(informe), 12);
  cabecera(hoja, 4, ['Tramo', 'Desde', 'Hasta', 'Horas', 'Importe']);
  const suma = (col, n) => `SUMIFS(Turnos!$${col}$5:$${col}$${ultimaTurnos},Turnos!$C$5:$C$${ultimaTurnos},">="&B${n},Turnos!$C$5:$C$${ultimaTurnos},"<="&C${n})`;
  informe.serie.forEach((t, i) => {
    const n = 5 + i;
    celda(hoja, `A${n}`, t.etiqueta, { negrita: true });
    celda(hoja, `B${n}`, diaExcel(t.desde), { formato: FECHA, alinear: 'center' });
    celda(hoja, `C${n}`, diaExcel(t.hasta), { formato: FECHA, alinear: 'center' });
    celda(hoja, `D${n}`, { formula: suma('F', n), result: t.horas }, { formato: HORAS });
    celda(hoja, `E${n}`, { formula: suma('H', n), result: alCentimo(t.coste) }, { formato: EUROS });
  });
}

const COLUMNAS_RESUMEN = [
  // [título, ancho, formato, valor, fórmula(fila, ultimaTurnos, ultimaApuntes)]
  ['Persona', 20, null, p => p.nombre],
  ['Puesto', 26, null, p => (p.enNomina ? `${p.rol} · nómina` : p.rol)],
  ['Turnos', 9, '0', p => p.turnos.length, (n, t) => `COUNTIFS(Turnos!$A$5:$A$${t},$A${n})`],
  ['Horas fichadas', 12, HORAS, p => p.horasFichadas, (n, t) => `SUMIFS(Turnos!$F$5:$F$${t},Turnos!$A$5:$A$${t},$A${n})`],
  ['Horas a mano', 12, HORAS, p => p.horasAMano, (n, t, a) => `SUMIFS(Apuntes!$E$5:$E$${a},Apuntes!$A$5:$A$${a},$A${n})`],
  ['Horas totales', 13, HORAS, p => p.horas, n => `D${n}+E${n}`],
  ['Importe fichado', 15, EUROS, p => p.importeTurnos, (n, t) => `SUMIFS(Turnos!$H$5:$H$${t},Turnos!$A$5:$A$${t},$A${n})`],
  ['Apuntado a mano', 14, EUROS, p => p.apuntado, (n, t, a) => `SUMIFS(Apuntes!$F$5:$F$${a},Apuntes!$A$5:$A$${a},$A${n},Apuntes!$C$5:$C$${a},"<>${TIPOS_CONCEPTO.pago}")`],
  ['Pagado', 14, EUROS, p => p.pagado, (n, t, a) => `-SUMIFS(Apuntes!$F$5:$F$${a},Apuntes!$A$5:$A$${a},$A${n},Apuntes!$C$5:$C$${a},"${TIPOS_CONCEPTO.pago}")`],
  ['Neto del periodo', 17, EUROS, p => p.neto, n => `G${n}+H${n}-I${n}`],
  ['Se le debe a hoy', 18, EUROS, p => p.saldo],
];
const CAMPOS_TOTAL = [null, null, 'turnos', 'horasFichadas', 'horasAMano', 'horas', 'importeTurnos', 'apuntado', 'pagado', 'neto', 'saldo'];

// Rellena el Resumen (ya creado, para que vaya delante) → sus gráficos.
function rellenarResumen(hoja, informe, ultimaTurnos, ultimaApuntes) {
  const { personas, totales, persona, serie } = informe;
  portada(hoja, persona ? `Fichajes de ${persona}` : 'Fichajes del equipo', subtituloDe(informe), 11);

  // Los gráficos van entre las cifras y la tabla; con más gente, más altos.
  const filasGrafico = persona ? 15 : Math.max(15, Math.ceil(personas.length * 1.3) + 4);
  const filaCabecera = 8 + filasGrafico + 1;
  const primera = filaCabecera + 1;
  const ultima = primera + Math.max(1, personas.length) - 1;
  const rango = (c) => `${c}${primera}:${c}${ultima}`;

  [
    ['A', 'B', 'HORAS TRABAJADAS', `SUM(${rango('F')})`, totales.horas, HORAS, TINTA],
    ['C', 'E', 'IMPORTE FICHADO', `SUM(${rango('G')})`, totales.importeTurnos, EUROS, TINTA],
    ['F', 'H', 'PAGADO EN EL PERIODO', `SUM(${rango('I')})`, totales.pagado, EUROS, TINTA],
    ['I', 'K', 'SE DEBE A DÍA DE HOY', `SUMIF(${rango('K')},">0")`, totales.aPagar, EUROS, AMBAR],
  ].forEach(([c1, c2, titulo, formula, result, formato, color]) => {
    const fondo = color === AMBAR ? CREMA : CLARO;
    [[4, 4], [5, 6]].forEach(([f1, f2]) => hoja.mergeCells(`${c1}${f1}:${c2}${f2}`));
    celda(hoja, `${c1}4`, titulo, { tam: 8, negrita: true, color: GRIS, fondo, alinear: 'center', bordes: false });
    celda(hoja, `${c1}5`, { formula, result }, { tam: 18, negrita: true, color, fondo, alinear: 'center', formato, bordes: false });
    // Una raya blanca gruesa entre tarjeta y tarjeta.
    if (c1 !== 'A') [4, 5, 6].forEach(f => { hoja.getCell(`${c1}${f}`).border = { left: { style: 'thick', color: { argb: BLANCO } } }; });
  });
  hoja.getRow(4).height = 20;

  cabecera(hoja, filaCabecera, COLUMNAS_RESUMEN.map(([t]) => t));
  personas.forEach((p, i) => {
    const n = primera + i;
    COLUMNAS_RESUMEN.forEach(([, , formato, valor, formula], k) => {
      const v = valor(p);
      celda(hoja, `${letra(k + 1)}${n}`, formula ? { formula: formula(n, ultimaTurnos, ultimaApuntes), result: v } : v, {
        formato, negrita: k === 0 || k === 10, fondo: k === 10 ? CREMA : i % 2 ? CEBRA : undefined, ajustar: k === 1, alinear: k === 2 ? 'center' : undefined,
      });
    });
    if (p.rol.length > 22) hoja.getRow(n).height = 26;
  });
  if (!personas.length) celda(hoja, `A${primera}`, 'Sin fichajes ni saldos en este periodo.', { color: GRIS, bordes: false });

  let n = ultima + 1;
  if (!persona && personas.length) {
    COLUMNAS_RESUMEN.forEach(([, , formato], k) => {
      const c = letra(k + 1);
      celda(hoja, `${c}${n}`, k === 0 ? 'TOTAL' : k === 1 ? null : { formula: `SUM(${rango(c)})`, result: totales[CAMPOS_TOTAL[k]] }, { formato, negrita: true, color: BLANCO, fondo: TINTA, alinear: k === 2 ? 'center' : undefined });
      // El rojo de los negativos no se lee sobre el fondo oscuro.
      if (formato === EUROS) hoja.getCell(`${c}${n}`).numFmt = '#,##0.00 "€"_-';
    });
    n += 1;
  }
  n += 1;
  informe.avisos.forEach(a => { celda(hoja, `A${n}`, `Atención: ${a}`, { color: AMBAR, negrita: true, tam: 9, bordes: false }); n += 1; });
  [
    'Horas fichadas: de la entrada a la salida, redondeadas a la media hora (como se pagan). Horas a mano: las apuntadas en Saldos sin fichaje.',
    'Neto del periodo = importe fichado + apuntado a mano − pagado. Solo cuenta lo de estas fechas.',
    'Se le debe a hoy: su saldo completo en la app, con todo el histórico (no cambia con el periodo). En negativo, la persona debe a la empresa.',
    'Nómina fija: sus horas cuentan, pero no generan importe ni saldo.',
  ].forEach(t => { celda(hoja, `A${n}`, t, { color: GRIS, tam: 9, bordes: false }); n += 1; });

  const de = (nombreHoja, col, a, b) => `${nombreHoja}!$${col}$${a}:$${col}$${b}`;
  const grafico = (izquierda, resto) => ({ desde: [izquierda ? 0 : 5, 7], hasta: [izquierda ? 5 : 11, 7 + filasGrafico], ...resto });
  if (!personas.length) return [];
  if (persona) return graficosDeSerie(serie, (izquierda) => grafico(izquierda, {}));
  const nombres = { ref: de('Resumen', 'A', primera, ultima), valores: personas.map(p => p.nombre) };
  return [
    grafico(true, { tipo: 'barras', titulo: 'Horas trabajadas por persona', color: COLOR_HORAS, formato: '#,##0.# "h"', categorias: nombres, valores: { ref: de('Resumen', 'F', primera, ultima), valores: personas.map(p => p.horas) } }),
    grafico(false, { tipo: 'barras', titulo: 'Lo que se debe a día de hoy', color: COLOR_EUROS, formato: '#,##0 "€"', categorias: nombres, valores: { ref: de('Resumen', 'K', primera, ultima), valores: personas.map(p => p.saldo) } }),
  ];
}

function graficosDeSerie(serie, sitio) {
  if (!serie.length) return [];
  const ref = (c) => `'Evolución'!$${c}$5:$${c}$${4 + serie.length}`;
  const categorias = { ref: ref('A'), valores: serie.map(t => t.etiqueta) };
  return [
    { tipo: 'columnas', titulo: 'Horas fichadas', color: COLOR_HORAS, formato: '#,##0.#', categorias, valores: { ref: ref('D'), valores: serie.map(t => t.horas) }, ...sitio(true) },
    { tipo: 'columnas', titulo: 'Importe fichado (€)', color: COLOR_EUROS, formato: '#,##0', categorias, valores: { ref: ref('E'), valores: serie.map(t => alCentimo(t.coste)) }, ...sitio(false) },
  ];
}

// → Blob .xlsx
export async function excelDeFichajes(informe) {
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Gula Logística';
  libro.created = informe.generado;
  const resumen = nuevaHoja(libro, 'Resumen', 'FFB45309', COLUMNAS_RESUMEN.map(([, ancho]) => ancho), { paginas: 1 });
  const ultimaTurnos = hojaTurnos(libro, informe);
  const ultimaApuntes = hojaApuntes(libro, informe);
  hojaEvolucion(libro, informe, ultimaTurnos);
  const graficos = [{ hoja: 'Resumen', graficos: rellenarResumen(resumen, informe, ultimaTurnos, ultimaApuntes) }];
  // Con una persona, los de evolución ya están en el Resumen.
  if (!informe.persona) graficos.push({ hoja: 'Evolución', graficos: graficosDeSerie(informe.serie, (arriba) => ({ desde: [6, arriba ? 3 : 19], hasta: [12, arriba ? 18 : 34] })) });
  libro.calcProperties.fullCalcOnLoad = true;
  const datos = await ponerGraficos(await libro.xlsx.writeBuffer(), graficos.filter(h => h.graficos.length));
  return new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
