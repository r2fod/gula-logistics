import { crearRestriccion, DIAS_SEMANA, diasDeOpcion, diasEntre } from './disponibilidad';
import { plano } from '../utils/texto';
import { diaDeLaFecha } from './taskPlanning';

// Entiende SIN Gemini (0 tokens) lo que se pide a menudo sobre el equipo:
//   "Tomás no puede el jueves", "Ana descansa el sábado",
//   "Luis solo puede de 9 a 14 el viernes", "Eva no puede el martes por la tarde",
//   "Pau hasta las 13 el lunes", "Ana y Luis no pueden el jueves ni el viernes",
//   "Luis no viene mañana", "Ana no puede hasta las 15 el jueves".
// Devuelve las restricciones (disponibilidad.js) o null si no lo tiene claro: entonces
// se le pregunta a Gemini. Mejor no entender que entender mal.

const DIA_TEXTO = { martes: 'martes', miercoles: 'miercoles', jueves: 'jueves', viernes: 'viernes', sabado: 'sabado', domingo: 'domingo', lunes: 'lunes' };
const FRANJAS = { manana: ['06:00', '14:00'], tarde: ['14:00', '22:00'], noche: ['20:00', '02:00'] };
const hora = (h, m) => `${String(Number(h)).padStart(2, '0')}:${m || '00'}`;

// ¿Es una frase sobre cuándo puede o no alguien? (para no mandarla a Gemini)
export const PARECE_DISPONIBILIDAD = /\b(no puede[n]?|no esta[n]?|no viene[n]?|no trabaja[n]?|descansa[n]?|libra[n]?|de vacaciones|de baja|solo puede[n]?|solo (?:de|por|hasta|a partir)|unicamente|hasta las|a partir de las|desde las)\b/;

// Los días que nombra: "el jueves", "los sábados", "de lunes a viernes", "entre semana",
// "el fin de semana", "toda la semana" (['semana']).
const NOMBRES_DIA = DIAS_SEMANA.map(d => DIA_TEXTO[d]).join('|');
function diasDelTexto(t) {
  if (/\b(toda la semana|esta semana|todos los dias)\b/.test(t)) return ['semana'];
  const dias = new Set(DIAS_SEMANA.filter(d => new RegExp(`\\b${DIA_TEXTO[d]}s?\\b`).test(t)));
  const rango = new RegExp(`\\bde (${NOMBRES_DIA}) a (${NOMBRES_DIA})\\b`).exec(t);
  if (rango) diasEntre(rango[1], rango[2]).forEach(d => dias.add(d));
  if (/\bentre semana\b/.test(t)) diasDeOpcion('entresemana').forEach(d => dias.add(d));
  if (/\bfin(es)? de semana\b|\bfinde\b/.test(t)) diasDeOpcion('finde').forEach(d => dias.add(d));
  return DIAS_SEMANA.filter(d => dias.has(d));
}

// «hoy», «mañana», «pasado mañana» → el día de la semana abierta en que cae esa fecha;
// null si cae fuera de ella (no se adivina) y undefined si no nombra ninguno. «Por la
// mañana» o «a las 9 de la mañana» son una franja, no el día de mañana. Sin lookbehind en
// la expresión: los iPhone con Safari viejo no lo entienden y no cargaría la app.
function diaRelativo(t, semana, ahora) {
  const sinFranja = t.replace(/\b(por|de|en) la manana\b/g, ' ');
  const salto = /\bpasado manana\b/.test(sinFranja) ? 2 : /\bhoy\b/.test(sinFranja) ? 0 : /\bmanana\b/.test(sinFranja) ? 1 : null;
  if (salto === null) return undefined;
  return diaDeLaFecha(semana, new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + salto));
}

// `semana` y `ahora` solo hacen falta para «hoy» y «mañana».
export function interpretarEquipoParaReparto(texto, equipo = []) {
  const t = ` ${plano(texto).replace(/[.,;!¡?¿]/g, ' ')} `;
  const generaConEquipo = /\b(?:genera|regenera|planifica|rehaz)(?:r)?\s+(?:(?:el|la)\s+)?(?:planning|planing|plan|semana|borrador)\s+con\b/.test(t);
  if (!generaConEquipo && !/\b(solo|unicamente|maximo|max)\b/.test(t)) return null;
  if (PARECE_DISPONIBILIDAD.test(t) || /\b(pon|cambia|mueve|quita|anade|asigna|sustituye|carga|descarga|recogida|montaje|boda)\b/.test(t)) return null;

  const numTexto = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };
  const mMax = /\b(?:solo|unicamente|maximo|max)\s+(?:con\s+)?(\d+|dos|tres|cuatro|cinco|seis)\s+(?:personas?(?:\s+de\s+logistica)?|de\s+logistica)\b/.exec(t);
  const maxPersonasLogistica = mMax ? (Number(mMax[1]) || numTexto[mMax[1]] || 0) : 0;

  const personasElegidas = equipo.map(w => w.name).filter(n => {
    const primero = plano(n.split(/\s+/)[0]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${primero}\\b`).test(t);
  });

  if (maxPersonasLogistica > 0 || ((generaConEquipo || /\b(?:solo|unicamente)\s+(?:hazlo\s+|reparte(?:lo)?\s+|planifica(?:lo)?\s+)?con\b/.test(t)) && personasElegidas.length > 0)) {
    return {
      ...(personasElegidas.length > 0 ? { personasElegidas } : {}),
      ...(maxPersonasLogistica > 0 ? { maxPersonasLogistica } : {}),
    };
  }
  return null;
}

export function interpretarDisponibilidad(texto, equipo = [], { semana = null, ahora = new Date() } = {}) {
  const t = ` ${plano(texto).replace(/[.,;!¡?¿]/g, ' ')} `;
  if (!PARECE_DISPONIBILIDAD.test(t)) return null;
  // Algo que cambia tareas ("y pon a Luis en su lugar") ya no es solo disponibilidad.
  // «… que lo haga Ana» / «lo cubre Luis» también.
  if (/\b(pon|cambia|mueve|quita|anade|asigna|sustituye|que lo hagan?|que la hagan?|lo hacen?|la hacen?|lo cubren?|la cubren?|que lo cubran?|en su lugar)\b/.test(t)) return null;

  // Solo quien se nombra ANTES de «no puede», «descansa»…: es de quien se habla. Antes
  // cualquier nombre de la frase quedaba como no disponible.
  const verbo = t.search(PARECE_DISPONIBILIDAD);
  const personas = equipo.map(w => w.name).filter(n => {
    const m = new RegExp(`\\b${plano(n.split(/\s+/)[0]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).exec(t);
    return m && m.index < verbo;
  });
  if (!personas.length) return null;

  const relativo = diaRelativo(t, semana, ahora);
  if (relativo === null) return null;
  const dias = relativo ? DIAS_SEMANA.filter(d => d === relativo || diasDelTexto(t).includes(d)) : diasDelTexto(t);
  if (!dias.length) return null;

  const ausente = /\b(no puede[n]?|no esta[n]?|no viene[n]?|no trabaja[n]?|de vacaciones|de baja)\b/.test(t);
  let tipo = /\bdescansa|\blibra/.test(t) ? 'descansa' : 'no';
  let desde = '';
  let hasta = '';
  const rango = /\b(?:de|entre las?)\s+(\d{1,2})(?:[:h.](\d{2}))?\s+(?:a|y)\s+(?:las?\s+)?(\d{1,2})(?:[:h.](\d{2}))?\b/.exec(t);
  const hastaLas = /\bhasta las?\s+(\d{1,2})(?:[:h.](\d{2}))?\b/.exec(t);
  const desdeLas = /\b(?:a partir de|desde) las?\s+(\d{1,2})(?:[:h.](\d{2}))?\b/.exec(t);
  const franja = /\bpor la (manana|tarde|noche)\b/.exec(t);
  // "Pau hasta las 13 el lunes" (sin "no") dice cuándo SÍ puede.
  const soloPuede = /\bsolo\b|\bunicamente\b/.test(t) || (!ausente && tipo !== 'descansa');

  // «No puede de 9 a 14» son dos franjas (antes y después): no cabe en una, que lo vea
  // Gemini. Antes se guardaba al revés, como «solo puede de 9 a 14».
  if (rango && ausente) return null;
  if (rango) { tipo = 'solo'; [desde, hasta] = [hora(rango[1], rango[2]), hora(rango[3], rango[4])]; }
  // «No puede hasta las 15» = puede desde las 15; «no puede a partir de las 18» = hasta las
  // 18. Antes los dos se guardaban como «no puede en todo el día».
  else if (hastaLas && ausente) { tipo = 'solo'; [desde, hasta] = [hora(hastaLas[1], hastaLas[2]), '23:59']; }
  else if (desdeLas && ausente) { tipo = 'solo'; [desde, hasta] = ['06:00', hora(desdeLas[1], desdeLas[2])]; }
  else if (hastaLas && soloPuede) { tipo = 'solo'; [desde, hasta] = ['06:00', hora(hastaLas[1], hastaLas[2])]; }
  else if (desdeLas && soloPuede) { tipo = 'solo'; [desde, hasta] = [hora(desdeLas[1], desdeLas[2]), '23:59']; }
  else if (franja) {
    // "solo por la mañana" = puede por la mañana; "no puede por la tarde" = solo por la mañana.
    if (soloPuede) { tipo = 'solo'; [desde, hasta] = FRANJAS[franja[1]]; }
    else if (franja[1] === 'tarde' || franja[1] === 'noche') { tipo = 'solo'; [desde, hasta] = franja[1] === 'tarde' ? ['06:00', '14:00'] : ['06:00', '20:00']; }
    else { tipo = 'solo'; [desde, hasta] = ['14:00', '23:59']; }
  } else if (soloPuede && tipo === 'no') {
    return null; // "solo puede el jueves" (qué días sí) no se interpreta sin Gemini
  }

  const restricciones = [];
  for (const persona of personas) {
    for (const dia of dias) {
      const { restriccion, error } = crearRestriccion({ persona, dia, tipo, desde, hasta });
      if (error) return null;
      restricciones.push(restriccion);
    }
  }
  return restricciones;
}
