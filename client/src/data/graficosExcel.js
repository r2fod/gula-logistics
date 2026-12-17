import JSZip from 'jszip';

// exceljs no sabe crear gráficos: se añaden al .xlsx ya escrito (es un zip con XML). Son
// gráficos NATIVOS de Excel: leen de las celdas, se actualizan al corregir un dato y se
// pueden editar. Cada hoja no puede traer ya un dibujo propio (imágenes de exceljs).

const xml = (t) => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const CABECERA = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PAQUETE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DIBUJO = 'http://schemas.openxmlformats.org/drawingml/2006';

const texto = (tam, color, negrita = false) => `<a:defRPr sz="${tam}" b="${negrita ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Arial"/></a:defRPr>`;
const formatoTexto = (tam, color) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${texto(tam, color)}</a:pPr><a:endParaRPr lang="es-ES"/></a:p></c:txPr>`;
const linea = (color) => `<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr>`;

// `g`: { tipo: 'barras' (horizontales) | 'columnas', titulo, color, formato,
//        categorias: { ref, valores }, valores: { ref, valores }, desde: [col, fila], hasta: [col, fila] }
function xmlDeGrafico(g) {
  const horizontal = g.tipo === 'barras';
  const puntos = (lista) => `<c:ptCount val="${lista.length}"/>${lista.map((v, i) => `<c:pt idx="${i}"><c:v>${xml(v)}</c:v></c:pt>`).join('')}`;
  return `${CABECERA}<c:chartSpace xmlns:c="${DIBUJO}/chart" xmlns:a="${DIBUJO}/main" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart>
<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${texto(1200, '1E293B', true)}</a:pPr><a:r><a:rPr lang="es-ES" sz="1200" b="1"><a:solidFill><a:srgbClr val="1E293B"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>${xml(g.titulo)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>
<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="${horizontal ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>
<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${xml(g.titulo)}</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="${g.color}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>
<c:dLbls><c:numFmt formatCode="${xml(g.formato)}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${formatoTexto(900, '334155')}<c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>
<c:cat><c:strRef><c:f>${xml(g.categorias.ref)}</c:f><c:strCache>${puntos(g.categorias.valores)}</c:strCache></c:strRef></c:cat>
<c:val><c:numRef><c:f>${xml(g.valores.ref)}</c:f><c:numCache><c:formatCode>General</c:formatCode>${puntos(g.valores.valores)}</c:numCache></c:numRef></c:val></c:ser>
<c:gapWidth val="60"/><c:axId val="111"/><c:axId val="222"/></c:barChart>
<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${horizontal ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${linea('94A3B8')}${formatoTexto(900, '334155')}<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx>
<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="${horizontal ? 't' : 'l'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>
<c:spPr><a:noFill/></c:spPr></c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>
<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}

const punto = (etiqueta, [col, fila]) => `<xdr:${etiqueta}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${fila}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${etiqueta}>`;
const anclaje = (g, i) => `<xdr:twoCellAnchor>${punto('from', g.desde)}${punto('to', g.hasta)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Gráfico ${i + 1}" descr="${xml(g.titulo)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${DIBUJO}/chart"><c:chart xmlns:c="${DIBUJO}/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;

const relaciones = (filas) => `${CABECERA}<Relationships xmlns="${PAQUETE}">${filas}</Relationships>`;
const atributo = (etiqueta, nombre) => new RegExp(`\\b${nombre}="([^"]*)"`).exec(etiqueta)?.[1];

// `datos`: el .xlsx escrito por exceljs. `hojas`: [{ hoja: 'Resumen', graficos: [g…] }].
// → Uint8Array con los gráficos puestos.
export async function ponerGraficos(datos, hojas) {
  const zip = await JSZip.loadAsync(datos);
  const leer = (ruta) => zip.file(ruta).async('string');
  const etiquetasHoja = (await leer('xl/workbook.xml')).match(/<sheet [^>]*>/g);
  const relsLibro = (await leer('xl/_rels/workbook.xml.rels')).match(/<Relationship [^>]*>/g);
  let tipos = '';
  let nGrafico = 0;

  for (const [k, { hoja, graficos }] of hojas.entries()) {
    const idHoja = atributo(etiquetasHoja.find(e => atributo(e, 'name') === xml(hoja)), 'r:id');
    const destino = atributo(relsLibro.find(r => atributo(r, 'Id') === idHoja), 'Target').replace(/^\/?(xl\/)?/, '');
    const archivo = destino.split('/').pop();
    const nDibujo = k + 1;

    let relsDibujo = '';
    graficos.forEach((g, i) => {
      nGrafico += 1;
      zip.file(`xl/charts/chart${nGrafico}.xml`, xmlDeGrafico(g));
      relsDibujo += `<Relationship Id="rId${i + 1}" Type="${REL}/chart" Target="../charts/chart${nGrafico}.xml"/>`;
      tipos += `<Override PartName="/xl/charts/chart${nGrafico}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`;
    });
    zip.file(`xl/drawings/drawing${nDibujo}.xml`, `${CABECERA}<xdr:wsDr xmlns:xdr="${DIBUJO}/spreadsheetDrawing" xmlns:a="${DIBUJO}/main" xmlns:r="${REL}">${graficos.map(anclaje).join('')}</xdr:wsDr>`);
    zip.file(`xl/drawings/_rels/drawing${nDibujo}.xml.rels`, relaciones(relsDibujo));
    tipos += `<Override PartName="/xl/drawings/drawing${nDibujo}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`;

    const rutaRels = `xl/worksheets/_rels/${archivo}.rels`;
    const relDibujo = `<Relationship Id="rIdGraficos" Type="${REL}/drawing" Target="../drawings/drawing${nDibujo}.xml"/>`;
    zip.file(rutaRels, zip.file(rutaRels) ? (await leer(rutaRels)).replace('</Relationships>', `${relDibujo}</Relationships>`) : relaciones(relDibujo));
    // <drawing> va después de la configuración de página y antes de estos (orden del esquema).
    const hojaXml = await leer(`xl/${destino}`);
    const corte = hojaXml.search(/<(legacyDrawing|tableParts|extLst)\b|<\/worksheet>/);
    zip.file(`xl/${destino}`, `${hojaXml.slice(0, corte)}<drawing xmlns:r="${REL}" r:id="rIdGraficos"/>${hojaXml.slice(corte)}`);
  }
  zip.file('[Content_Types].xml', (await leer('[Content_Types].xml')).replace('</Types>', `${tipos}</Types>`));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
