// Dibuja el informe de fichajes (informeDeFichajes) en PDF: cifras, gráficos, una fila por
// persona y, después, el detalle de turnos y apuntes de cada una. Se importa SOLO al pulsar
// «PDF». Comparte maqueta (márgenes, títulos y pie) con el PDF del planning.
import { autoTable } from 'jspdf-autotable';
import { formatDate, formatTimeShort, formatWeekdayShort } from '../utils/dateUtils';
import { TIPOS_CONCEPTO } from './conceptosSaldos';
import { formatearCantidad, formatearEuros, formatearHoras } from './formatoFinanciero';
import { AMBAR, ANCHO_PAGINA, GRIS, MARGEN, PIE, TINTA, UTIL, haySitio, nuevoDoc, piePaginas, titulo } from './pdfPlanningDoc';

const AZUL = [42, 120, 214];
const ROJO = [185, 28, 28];
const CLARO = [241, 245, 249];
const CREMA = [254, 243, 199];
const LINEA = [226, 232, 240];

// Helvetica solo trae los caracteres de Windows-1252: fuera emojis y demás (los apuntes
// llevan «🕒»), y el espacio que no se parte pasa a ser uno normal.
const limpio = (t) => String(t ?? '').replace(/\u00a0/g, ' ').replace(/[^\u0020-\u007e\u00a1-\u00ff€–—·…“”‘’•]/g, '').replace(/ {2,}/g, ' ').trim();
const euros = (n) => limpio(formatearEuros(n));
const horas = (n) => limpio(formatearHoras(n));
const dia = (d) => `${formatWeekdayShort(d)} ${formatDate(d)}`;

// Recorta un texto al ancho (mm) con «…».
function recortar(doc, t, ancho) {
  let s = limpio(t);
  if (doc.getTextWidth(s) <= ancho) return s;
  while (s && doc.getTextWidth(`${s}…`) > ancho) s = s.slice(0, -1);
  return `${s.trim()}…`;
}

function portada(doc, informe) {
  doc.setFillColor(...TINTA);
  doc.rect(0, 0, ANCHO_PAGINA, 34, 'F');
  doc.setFillColor(...AMBAR);
  doc.rect(0, 34, ANCHO_PAGINA, 1.4, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text(recortar(doc, informe.persona ? `Fichajes de ${informe.persona}` : 'Fichajes del equipo', UTIL), MARGEN, 16);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(limpio(informe.periodo), MARGEN, 24);
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(`Generado el ${informe.generado.toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}`, ANCHO_PAGINA - MARGEN, 24, { align: 'right' });
  doc.setTextColor(...TINTA);
  return 42;
}

function cifras(doc, y, { totales }) {
  const hueco = 4;
  const ancho = (UTIL - hueco * 3) / 4;
  [
    ['Horas trabajadas', horas(totales.horas), `${totales.turnos} ${totales.turnos === 1 ? 'turno' : 'turnos'}`],
    ['Importe fichado', euros(totales.importeTurnos), totales.apuntado ? `${totales.apuntado > 0 ? '+' : ''}${euros(totales.apuntado)} a mano` : 'en el periodo'],
    ['Pagado', euros(totales.pagado), 'en el periodo'],
    ['Se debe a hoy', euros(totales.aPagar), totales.aFavor ? `y ${euros(totales.aFavor)} a favor de Gula` : 'con todo el histórico'],
  ].forEach(([nombre, valor, pie], i) => {
    const x = MARGEN + i * (ancho + hueco);
    const destacada = i === 3;
    doc.setFillColor(...(destacada ? CREMA : CLARO));
    doc.roundedRect(x, y, ancho, 23, 2, 2, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(nombre, x + 3.5, y + 6);
    doc.text(recortar(doc, pie, ancho - 6), x + 3.5, y + 19.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...(destacada ? AMBAR : TINTA));
    doc.text(valor, x + 3.5, y + 13.5);
  });
  doc.setTextColor(...TINTA);
  return y + 31;
}

function tituloGrafico(doc, x, y, texto) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...TINTA);
  doc.text(texto, x, y);
}

// Barras horizontales, una por persona, con su cifra en la punta. Los negativos (quien
// debe) van a la izquierda del cero, en rojo.
function barras(doc, x, y, ancho, texto, filas, color, formato) {
  const PASO = 6;
  tituloGrafico(doc, x, y, texto);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const max = Math.max(0, ...filas.map(f => f.valor));
  const min = Math.min(0, ...filas.map(f => f.valor));
  const anchoNombre = 22;
  const anchoCifra = Math.max(...filas.map(f => doc.getTextWidth(formato(f.valor)))) + 2;
  const negativos = min < 0 ? anchoCifra : 0;
  const util = ancho - anchoNombre - anchoCifra - negativos;
  const escala = max - min > 0 ? util / (max - min) : 0;
  const cero = x + anchoNombre + negativos - min * escala;
  filas.forEach((f, i) => {
    const yy = y + 4 + i * PASO;
    const largo = Math.abs(f.valor) * escala;
    doc.setTextColor(...TINTA);
    doc.text(recortar(doc, f.nombre, anchoNombre - 2), x, yy + 3.2);
    doc.setFillColor(...(f.valor < 0 ? ROJO : color));
    if (largo > 0.1) doc.rect(f.valor < 0 ? cero - largo : cero, yy + 0.3, largo, 4, 'F');
    doc.text(formato(f.valor), f.valor < 0 ? cero - largo - 1.5 : cero + largo + 1.5, yy + 3.2, { align: f.valor < 0 ? 'right' : 'left' });
  });
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.2);
  doc.line(cero, y + 3.5, cero, y + 4 + filas.length * PASO);
  return y + 4 + filas.length * PASO;
}

// Columnas por tramo (día, semana o mes) con su cifra encima.
function columnas(doc, x, y, ancho, texto, serie, campo, color) {
  const ALTO = 34;
  tituloGrafico(doc, x, y, texto);
  const base = y + 9 + ALTO;
  const max = Math.max(...serie.map(t => t[campo]), 0);
  const paso = ancho / serie.length;
  const grosor = Math.min(8, paso * 0.6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(serie.length > 12 ? 6 : 7.5);
  const cada = Math.ceil(serie.length / 14); // con muchos meses, no todas las etiquetas
  serie.forEach((t, i) => {
    const centro = x + paso * (i + 0.5);
    const alto = max > 0 ? (t[campo] / max) * ALTO : 0;
    doc.setFillColor(...color);
    if (alto > 0.1) doc.rect(centro - grosor / 2, base - alto, grosor, alto, 'F');
    doc.setTextColor(...TINTA);
    if (i % cada) return;
    if (t[campo] > 0) doc.text(formatearCantidad(campo === 'coste' ? Math.round(t[campo]) : t[campo]), centro, base - alto - 1.2, { align: 'center' });
    doc.setTextColor(71, 85, 105);
    doc.text(limpio(t.etiqueta), centro, base + 4, { align: 'center' });
  });
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.2);
  doc.line(x, base, x + ancho, base);
  return base + 5;
}

function graficos(doc, y, informe) {
  const hueco = 10;
  const ancho = (UTIL - hueco) / 2;
  const x2 = MARGEN + ancho + hueco;
  const fin = (a, b) => { doc.setTextColor(...TINTA); return Math.max(a, b) + 9; };
  if (informe.persona) {
    if (!informe.serie.some(t => t.horas > 0)) return y;
    return fin(
      columnas(doc, MARGEN, y, ancho, 'Horas fichadas', informe.serie, 'horas', AZUL),
      columnas(doc, x2, y, ancho, 'Importe fichado (€)', informe.serie, 'coste', AMBAR),
    );
  }
  if (!informe.personas.length) return y;
  const filas = (campo) => informe.personas.map(p => ({ nombre: p.nombre, valor: p[campo] }));
  return fin(
    barras(doc, MARGEN, y, ancho, 'Horas trabajadas', filas('horas'), AZUL, horas),
    barras(doc, x2, y, ancho, 'Lo que se debe a día de hoy', filas('saldo'), AMBAR, euros),
  );
}

function continuacion(doc, nombre) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`${limpio(nombre)} · continuación`, MARGEN, 11);
  doc.setTextColor(...TINTA);
}

// Estilo común de las tablas. `derecha`: columnas de cifras; `destacada`: la del saldo.
const tabla = (doc, y, { derecha = [], destacada = null, rojos = [], sigue = null, ...resto }) => {
  autoTable(doc, {
    startY: y,
    margin: { left: MARGEN, right: MARGEN, top: 14, bottom: PIE },
    theme: 'grid',
    rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.7, textColor: TINTA, lineColor: LINEA, lineWidth: 0.2, valign: 'middle' },
    headStyles: { fillColor: CLARO, textColor: [71, 85, 105], fontStyle: 'bold', fontSize: 7.5 },
    footStyles: { fillColor: TINTA, textColor: 255, fontStyle: 'bold' },
    showFoot: 'lastPage',
    didParseCell: ({ section, column, cell }) => {
      if (derecha.includes(column.index)) cell.styles.halign = 'right';
      if (section !== 'body') return;
      if (column.index === destacada) { cell.styles.fillColor = CREMA; cell.styles.fontStyle = 'bold'; }
      if (rojos.includes(column.index) && String(cell.raw).startsWith('-')) cell.styles.textColor = ROJO;
    },
    // Si la tabla pasa de página, arriba se repite de quién es.
    willDrawPage: ({ pageNumber }) => { if (sigue && pageNumber > 1) continuacion(doc, sigue); },
    ...resto,
  });
  return doc.lastAutoTable.finalY;
};

function resumen(doc, y, { personas, totales, persona }) {
  const fila = (p) => [horas(p.horas), euros(p.importeTurnos), euros(p.apuntado), euros(p.pagado), euros(p.neto), euros(p.saldo)];
  y = titulo(doc, haySitio(doc, y, 30), 'Resumen');
  return tabla(doc, y, {
    derecha: [1, 2, 3, 4, 5, 6, 7], destacada: 7, rojos: [4, 6, 7],
    head: [['Persona', 'Turnos', 'Horas', 'Fichado', 'A mano', 'Pagado', 'Neto periodo', 'Se debe a hoy']],
    body: personas.map(p => [`${limpio(p.nombre)}${p.enNomina ? ' (nómina)' : ''}`, String(p.turnos.length), ...fila(p)]),
    foot: persona ? undefined : [['TOTAL', String(totales.turnos), ...fila(totales)]],
    columnStyles: { 0: { fontStyle: 'bold' } },
  }) + 5;
}

function notas(doc, y, { avisos }) {
  const pintar = (texto, color, estilo) => {
    doc.setFont('helvetica', estilo);
    doc.setFontSize(7.5);
    const lineas = doc.splitTextToSize(limpio(texto), UTIL);
    y = haySitio(doc, y, lineas.length * 3.4);
    doc.setTextColor(...color);
    doc.text(lineas, MARGEN, y);
    y += lineas.length * 3.4 + 0.6;
  };
  avisos.forEach(a => pintar(`Atención: ${a}`, AMBAR, 'bold'));
  pintar('Horas redondeadas a la media hora, como se pagan. Neto = fichado + a mano - pagado, solo de estas fechas. «Se debe a hoy» es el saldo completo, con todo el histórico; en negativo, la persona debe a la empresa. La nómina fija no genera importe ni saldo.', GRIS, 'normal');
  doc.setTextColor(...TINTA);
  return y + 5;
}

function detalle(doc, y, p, conBanda) {
  if (!p.turnos.length && !p.apuntes.length) return y;
  y = haySitio(doc, y, 34);
  if (conBanda) {
    doc.setFillColor(...TINTA);
    doc.roundedRect(MARGEN, y, UTIL, 8, 1.2, 1.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(255, 255, 255);
    doc.text(recortar(doc, p.nombre, 60), MARGEN + 3, y + 5.4);
    doc.setFontSize(8.5);
    doc.text(`${horas(p.horas)}  ·  ${p.enNomina ? 'nómina fija' : `neto ${euros(p.neto)}  ·  se debe a hoy ${euros(p.saldo)}`}`, ANCHO_PAGINA - MARGEN - 3, y + 5.3, { align: 'right' });
    doc.setTextColor(...TINTA);
    y += 9.5;
  } else {
    y = titulo(doc, y, 'Detalle');
  }
  if (p.turnos.length) {
    y = tabla(doc, y, {
      derecha: [3, 4, 5], sigue: p.nombre,
      head: [['Día', 'Entrada', 'Salida', 'Horas', '€ / hora', 'Importe', 'Tarea']],
      body: p.turnos.map(t => [dia(t.inicio), formatTimeShort(t.inicio), formatTimeShort(t.fin), horas(t.horas), t.tarifa === null ? '-' : euros(t.tarifa), p.enNomina ? '-' : euros(t.importe), limpio([t.tarea, t.nota && `(${t.nota})`].filter(Boolean).join(' '))]),
      columnStyles: { 0: { cellWidth: 27 }, 1: { cellWidth: 15 }, 2: { cellWidth: 14 }, 3: { cellWidth: 15 }, 4: { cellWidth: 17 }, 5: { cellWidth: 20 } },
    }) + 3;
  }
  if (p.apuntes.length) {
    const antes = y;
    y = haySitio(doc, y, 16);
    if (y < antes) continuacion(doc, p.nombre);
    y = tabla(doc, y, {
      derecha: [3], rojos: [3], sigue: p.nombre,
      head: [['Día', 'Apuntado a mano', 'Concepto', 'Importe']],
      body: p.apuntes.map(a => [a.fecha ? dia(a.fecha) : 'sin fecha', TIPOS_CONCEPTO[a.tipo], limpio(a.concepto), euros(a.importe)]),
      columnStyles: { 0: { cellWidth: 27 }, 1: { cellWidth: 44 }, 3: { cellWidth: 24 } },
    }) + 3;
  }
  return y + 5;
}

// → Blob application/pdf
export function pdfDeFichajes(informe) {
  const doc = nuevoDoc();
  doc.setProperties({ title: limpio(`Fichajes · ${informe.persona || 'equipo'} · ${informe.periodo}`), author: 'Gula Logística' });
  let y = portada(doc, informe);
  y = cifras(doc, y, informe);
  y = graficos(doc, haySitio(doc, y, informe.persona ? 50 : 10 + informe.personas.length * 6), informe);
  if (informe.personas.length) y = resumen(doc, y, informe);
  y = notas(doc, y, informe);
  informe.personas.forEach(p => { y = detalle(doc, y, p, !informe.persona); });
  piePaginas(doc);
  return doc.output('blob');
}
