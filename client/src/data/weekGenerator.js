// Generador del BORRADOR de una semana a partir de los apuntes del calendario.
//
// Es una función pura (sin red ni reloj): recibe los apuntes ya leídos por el
// servidor (server/src/services/calendario.js), la plantilla del equipo y devuelve
// la semana lista para guardar como borrador, más un resumen con los avisos
// (lo que el calendario no decía y se ha propuesto, o lo que no se ha podido
// cubrir). Un humano lo revisa y lo acepta: nada de aquí llega a los
// trabajadores sin ese paso.
//
// Reglas de negocio aplicadas (ver CONTEXTO.md):
//   · texto de cada tarea "EVENTO - Tarea" (eventNaming.js);
//   · una sola persona en las recogidas; las de alquiler, por la mañana salvo hora;
//   · cargas/descargas las hacen conductores y apoyo; base/checklist prepara,
//     el jefe de logística supervisa y limpieza solo limpia (por el ROL del equipo);
//   · descargar implica montaje de estructura;
//   · nadie se asigna dos tareas a la vez ni en sus vacaciones, ni cuando el admin
//     dijo que no puede; se evita pasar de las horas al día y no descansar entre
//     jornadas (optimizadorPlanning.js, límites en disponibilidad.js).
// Los horarios se calculan desde la hora de inicio del evento cuando el
// calendario la trae; si no, son una PROPUESTA (con aviso).

import { EVENT_CATEGORIES } from './eventNaming';
import { enlaceMaps, LUGAR_BASE } from './mapas';
import { asignarEquipo } from './optimizadorPlanning';
import { candidatosDePerfil, clasificarEquipo } from './equipoRoles';
import { DIAS_SEMANA as DIAS, equipoParaReparto, LIMITES_POR_DEFECTO, restriccionesDelEquipo, restriccionQueBloquea } from './disponibilidad';
import { plano } from '../utils/texto';
import { nombreEnTexto } from './nombresTrabajadores';
import { PREFIJO_ID, aIso, fechaLocal, formatearRango, sumarDias } from './fechasSemana';
import { diaHabilCercano, festivoEn, festivosLocales } from './festivos';
import { eventosParaAlquiler } from './recordatoriosAlquiler';
import { esRecado, flotaSinRecados } from './flota';
import { aMinutos } from './horarios';
import { colocarPreparaciones, escalonarTrabajo, perfilOperativo } from './fasesEvento';

// Se siguen exportando desde aquí (tests y quien ya los importaba).
export { PREFIJO_ID, martesDeSemana, formatearRango, weekIdParaInicio } from './fechasSemana';

const JS_DIA = { 0: 'domingo', 1: 'lunes', 2: 'martes', 3: 'miercoles', 4: 'jueves', 5: 'viernes', 6: 'sabado' };
const NOMBRE_DIA = { martes: 'Martes', miercoles: 'Miércoles', jueves: 'Jueves', viernes: 'Viernes', sabado: 'Sábado', domingo: 'Domingo', lunes: 'Lunes' };
const [CAT_PREP, CAT_LIMPIEZA] = ['Logística Preparación', 'Limpieza Eventos'];

const MIN_INICIO = 6 * 60 + 30; // nadie empieza antes de las 06:30



// ─── Horas ─────────────────────────────────────────────────────────────────
const hhmm = (min) => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const redondear = (min) => Math.round(min / 30) * 30; // a medias horas
const rango = (ini, fin) => `${hhmm(ini)} - ${hhmm(fin)}`;

// ─── Nombres ───────────────────────────────────────────────────────────────
const capitalizar = (s) => s.toLowerCase().replace(/(^|[\s(])([a-záéíóúñü])/g, (m, a, b) => a + b.toUpperCase());

// "COFFE + COMIDA EMPRESA" -> "Evento Coffe + Comida Empresa"; "Boda Ana Y Luis" -> "Boda Ana y Luis"
export function nombreDeEvento(apunte) {
  // Se quitan los pax escritos en el título y las dudas del calendario: "(¿este día?)".
  let t = String(apunte.titulo || '').replace(/\([^)]*\?[^)]*\)/g, '').replace(/\b\d+\s*pax\b/gi, '').replace(/\s+/g, ' ').trim();
  if (t === t.toUpperCase() || t === t.toLowerCase()) t = capitalizar(t);
  t = t.replace(/\sY\s/g, ' y ');
  const prefijo = { boda: 'Boda', comunion: 'Comunión', cumpleanos: 'Cumpleaños', produccion: 'Producción' }[apunte.tipo] || 'Evento';
  return /^(boda|evento|comuni[oó]n|cumple\w*|produ\w*|rodaje)\b/i.test(t) ? t : `${prefijo} ${t}`;
}

// Lo que el calendario escribe en el título mientras un evento no está confirmado.
const POR_CONFIRMAR = /\b(?:posible|provisional|por confirmar)\b/;

// La abreviatura «Boda Ana» admite «Boda Ana y Luis», pero no «Boda Anabel».
// Confirmar un evento no lo convierte en otro: «Posible Cena Ana» es «Cena Ana».
export function mismoEvento(a, b) {
  const clave = (nombre) => plano(nombre).replace(new RegExp(POR_CONFIRMAR, 'g'), ' ').replace(/[?¿()]/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^(evento|boda|comunion|cumpleanos|produccion)\s+/, '');
  const [corto, largo] = [clave(a), clave(b)].sort((x, y) => x.length - y.length);
  return !!corto && (corto === largo || (corto.length >= 3 && largo.startsWith(`${corto} y `)));
}

// ─── Lectura de los apuntes ────────────────────────────────────────────────
// Los cinco tipos que son evento en el calendario. Una producción (rodaje) se sirve cada
// día que dura: con `hasta`, un apunte por día; y apuntada día a día no se fusiona.
const TIPOS_EVENTO = ['boda', 'comunion', 'corporativo', 'cumpleanos', 'produccion'];

const porDias = (a) => {
  if (a.tipo !== 'produccion' || !a.hasta || a.hasta <= a.fecha) return [a];
  const dias = [];
  for (let f = fechaLocal(a.fecha); aIso(f) <= a.hasta && dias.length < 31; f = sumarDias(f, 1)) dias.push({ ...a, fecha: aIso(f), hasta: undefined });
  return dias;
};

// Eventos del calendario en [inicio, fin] (Date), fusionados como en el borrador:
// [{ nombre, tipo, fecha, pax, sitio, hora }]. Lo usa también actualizarDesdeCalendario.js.
export const eventosDelCalendario = (apuntes = [], inicio, fin) => extraerEventos(apuntes, inicio, fin).eventos;

function extraerEventos(apuntes, inicio, fin) {
  const dentro = (a) => a.fecha >= aIso(inicio) && a.fecha <= aIso(fin);
  const candidatos = apuntes.filter(a => TIPOS_EVENTO.includes(a.tipo) && !/^visita tecnica\b/.test(plano(a.titulo)))
    .flatMap(porDias).filter(dentro);

  // "DESCARGA ..." apuntada como boda: es una descarga de logística, no un evento.
  const descargas = candidatos.filter(a => /^descarga\b/i.test(a.titulo.trim()));
  const eventosBrutos = candidatos.filter(a => !/^descarga\b/i.test(a.titulo.trim()));

  // Duplicados: mismo día y un título es el principio del otro ("Boda Ana" / "Boda Ana Y Luis").
  const fusionados = [];
  for (const a of eventosBrutos) {
    const nombre = nombreDeEvento(a);
    const previo = fusionados.find(e => e.fecha === a.fecha && e.tipo === a.tipo && mismoEvento(e.nombre, nombre));
    if (previo) {
      if (nombre.length > previo.nombre.length) previo.nombre = nombre;
      previo.pax = previo.pax ?? a.pax;
      previo.sitio = previo.sitio ?? a.sitio;
      previo.hora = previo.hora ?? a.hora;
    } else {
      fusionados.push({ nombre, tipo: a.tipo, fecha: a.fecha, pax: a.pax, sitio: a.sitio, hora: a.hora });
    }
  }
  // El mismo evento apuntado en dos días distintos ("¿este día?"): se queda uno solo
  // (el que trae lugar; si empatan, el último) y se AVISA para que se revise la fecha.
  const avisosFusion = [];
  const unicos = [];
  fusionados.forEach(e => {
    const clave = plano(e.nombre);
    const igual = e.tipo !== 'produccion' && unicos.find(u => plano(u.nombre) === clave && u.fecha !== e.fecha);
    if (!igual) { unicos.push(e); return; }
    const gana = (e.sitio && !igual.sitio) ? e : (!e.sitio && igual.sitio) ? igual : e;
    const pierde = gana === e ? igual : e;
    gana.pax = gana.pax ?? pierde.pax; gana.sitio = gana.sitio ?? pierde.sitio; gana.hora = gana.hora ?? pierde.hora;
    unicos.splice(unicos.indexOf(igual), 1, gana);
    avisosFusion.push(`${gana.nombre}: aparece apuntada en dos días (${pierde.fecha.slice(8)} y ${gana.fecha.slice(8)}); se ha usado el ${gana.fecha.slice(8)}, revisa la fecha.`);
  });
  return { eventos: unicos.sort((x, y) => x.fecha.localeCompare(y.fecha)), descargas, avisosFusion };
}

// Un alquiler continuo es un VEHÍCULO («Camión X») apuntado varios días; un recado de
// varios días («recoger furgo por la tarde, recoger generador», «X recoger 105 sillas») es
// una tarea el día que empieza: antes entraba en la flota como si fuera un camión.
const esVehiculo = (titulo) => /\b(cami[oó]n|furgo(neta)?|van)\b/i.test(titulo) && !esRecado(titulo);
export const esAlquilerContinuo = (a) => a?.tipo === 'recogida' && !!a.hasta && esVehiculo(a.titulo);
// El título de un recado sin su hora ni comas sueltas («Recoger mesas 18:00,» → «Recoger mesas»).
export const tituloDeRecado = (titulo) => String(titulo || '').replace(/\b\d{1,2}:\d{2}\b/g, '').replace(/[,\s]+$/g, '').replace(/^\s*(?:a las\s*)?/i, '').trim();
export const horaDeRecado = (a) => aMinutos(String(a.titulo || '').match(/\b\d{1,2}:\d{2}\b/)?.[0]) ?? aMinutos(a.hora);
export const claveDeRecado = (a) => JSON.stringify([a.fecha, plano(tituloDeRecado(a.titulo)), horaDeRecado(a)]);

function extraerAlquileres(apuntes, inicio, fin) {
  // Los alquileres continuos ("Camión X" con `hasta`) son disponibilidad, no tareas semanales.
  const tareas = apuntes
    .filter(a => a.tipo === 'recogida' && !esAlquilerContinuo(a) && a.fecha >= aIso(inicio) && a.fecha <= aIso(fin))
    .map(a => {
      const esDevolucion = /devolv|devoluc/i.test(a.titulo);
      const limpio = tituloDeRecado(a.titulo);
      return { titulo: limpio, fecha: a.fecha, hora: horaDeRecado(a), esDevolucion, claveOrigen: claveDeRecado(a) };
    });

  const mensualesMap = new Map();
  apuntes
    .filter(a => esAlquilerContinuo(a) && a.hasta >= aIso(inicio) && a.fecha <= aIso(fin))
    .forEach(a => {
      const nombre = tituloDeRecado(a.titulo);
      if (!mensualesMap.has(nombre.toLowerCase())) {
        mensualesMap.set(nombre.toLowerCase(), { nombre, desde: a.fecha, hasta: a.hasta });
      }
    });

  return { tareas, mensuales: Array.from(mensualesMap.values()) };
}

function extraerVacaciones(apuntes, roster) {
  // vacaciones: el título lleva el nombre de la persona; `hasta` marca el rango.
  const mapa = []; // { nombre, desde, hasta }
  apuntes.filter(a => a.tipo === 'vacaciones').forEach(a => {
    roster.forEach(p => { if (nombreEnTexto(p.name, a.titulo)) mapa.push({ nombre: p.name, desde: a.fecha, hasta: a.hasta || a.fecha }); });
  });
  return mapa;
}

// ─── Generador ─────────────────────────────────────────────────────────────
// { inicio: Date (martes), apuntes, roster: [{name, role}], plantilla: {team, trucks}, nombre,
//   restricciones (disponibilidad.js), limites, fijas (tareas ya asignadas que el reparto
//   respeta como ocupadas: asignarEquipo) }
export function generarBorrador({ inicio, apuntes = [], roster = [], plantilla = {}, nombre = 'Semana', ahora = new Date(), restricciones = [], limites = LIMITES_POR_DEFECTO, personasElegidas = [], fijas = [], festivos = festivosLocales() }) {
  const inicioMartes = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate());
  const fechas = {};
  DIAS.forEach((d, i) => { fechas[d] = sumarDias(inicioMartes, i); });
  const finSemana = fechas.lunes;

  const { eventos, descargas, avisosFusion } = extraerEventos(apuntes, inicioMartes, finSemana);
  const { tareas: alquileres, mensuales: alquileresMensuales } = extraerAlquileres(apuntes, inicioMartes, finSemana);
  const rosterActivo = equipoParaReparto(roster, { meta: { limites, personasElegidas } });
  const vacaciones = extraerVacaciones(apuntes, rosterActivo);
  const pools = clasificarEquipo(rosterActivo);
  const restriccionesActivas = [...restriccionesDelEquipo(rosterActivo), ...restricciones];
  const avisos = [...avisosFusion];

  const diaDeFecha = (iso) => JS_DIA[fechaLocal(iso).getDay()];
  const camiones = flotaSinRecados(plantilla.trucks).map(t => t.name);

  // ── 1. Lista de tareas a colocar ──
  // t: { dia, ini, fin, accion, evento, n, pool, lugar, extra, tipoTarea }
  const tareas = [];
  const enSemana = (iso) => iso >= aIso(inicioMartes) && iso <= aIso(finSemana);
  const nueva = (t) => { tareas.push({ n: 1, lugar: LUGAR_BASE, maps: '', ...t }); };
  const mapa = enlaceMaps;

  const cargas = [];
  const retornosConVajilla = [];
  const avisosCruceSemana = [];
  const aviso = (texto) => { avisos.push(texto); };
  const avisarCruce = (evento, fase) => {
    const mensaje = `${evento.nombre}: ${fase} quedan para la semana siguiente (martes ${sumarDias(finSemana, 1).getDate()}).`;
    avisosCruceSemana.push({ evento: evento.nombre, fechaServicio: evento.fecha, mensaje });
    aviso(mensaje);
  };
  const capacidadPara = perfil => {
    const candidatos = candidatosDePerfil(pools, perfil).map(p => p.name);
    return (dia, ini, fin) => {
      const fecha = aIso(fechas[dia]);
      return candidatos.filter(nombre => !restriccionQueBloquea(restriccionesActivas, nombre, dia, ini, fin)
        && !vacaciones.some(v => v.nombre === nombre && v.desde <= fecha && fecha <= v.hasta)
        && !fijas.some(t => t.dia === dia && t.ini < fin && ini < t.fin && t.personas?.includes(nombre))).length;
    };
  };
  const capacidad = capacidadPara('carga');
  const escalonar = (propuesta, adelanto, primeraHora = MIN_INICIO) => escalonarTrabajo(
    propuesta, tareas.filter(t => t.pool === 'carga'), { primeraHora, adelanto, capacidad },
  );

  const cierreEnBase = (evento, perfil, dia, finRecogida) => {
    const alDiaSiguiente = finRecogida + perfil.descargar + perfil.lavar > 23 * 60;
    const indice = DIAS.indexOf(dia) + (alDiaSiguiente ? 1 : 0);
    const diaBase = DIAS[indice];
    if (!diaBase) {
      avisarCruce(evento, perfil.vajilla ? 'la descarga en base y la limpieza del vehículo y de la vajilla' : 'la descarga en base y la limpieza del vehículo');
      return;
    }
    const ini = alDiaSiguiente ? 9 * 60 : finRecogida;
    const finDescarga = ini + perfil.descargar;
    const comun = { dia: diaBase, evento: evento.nombre, fechaServicio: evento.fecha };
    nueva({ ...comun, ini, fin: finDescarga, accion: 'Descarga del vehículo en base', n: perfil.personas, pool: 'carga' });
    const indiceLimpieza = Math.max(indice, DIAS.indexOf(diaDeFecha(evento.fecha)) + 1);
    const diaLimpieza = DIAS[indiceLimpieza];
    if (!diaLimpieza) {
      avisarCruce(evento, perfil.vajilla ? 'la limpieza del vehículo y de la vajilla' : 'la limpieza del vehículo');
      return;
    }
    const inicioLimpieza = Math.max(9 * 60, indiceLimpieza === indice ? finDescarga : 0);
    if (perfil.vajilla) retornosConVajilla.push({ evento, indice: indiceLimpieza, fin: inicioLimpieza });
    nueva({ ...comun, dia: diaLimpieza, ini: inicioLimpieza, fin: inicioLimpieza + perfil.lavar, accion: 'Limpieza del vehículo', pool: 'conductores' });
  };

  eventos.forEach(e => {
    const dia = diaDeFecha(e.fecha);
    const idx = DIAS.indexOf(dia);
    const perfil = perfilOperativo(e);
    const esBoda = e.tipo === 'boda';
    const datosEvento = { evento: e.nombre, fechaServicio: e.fecha };
    const hora = aMinutos(e.hora);
    if (hora === null) aviso(`${e.nombre}: el calendario no trae la hora de inicio, horario propuesto.`);
    if (!e.pax) aviso(`${e.nombre}: sin pax en el calendario (los costes compartidos se repartirán a partes iguales).`);
    if (perfil.recogida) aviso(`${e.nombre}: la recogida y la vuelta a base tienen horario estimado; confirma el fin del servicio.`);
    const H = hora ?? perfil.hora;
    const lugar = e.sitio || 'Por confirmar';
    if (POR_CONFIRMAR.test(plano(e.nombre))) aviso(`${e.nombre}: el calendario indica que está por confirmar; valida el evento antes de aceptar el planning.`);

    const cargar = (diaCarga, ini, fin) => {
      const propuesta = escalonar({ ...datosEvento, dia: diaCarga, ini, fin, n: perfil.personas }, 120);
      cargas.push({ ...propuesta, perfil });
      nueva({ ...propuesta, accion: 'Carga de material', pool: 'carga' });
    };

    if (dia === 'sabado' && esBoda && perfil.montaje && H >= 12 * 60) {
      // Bodas del sábado: carga anticipada y remate el domingo si se recoge en el sitio.
      const vispera = DIAS[idx - 1];
      const diaCarga = vispera;
      const cargaIni = perfil.grande ? 15 * 60 : 8 * 60;
      cargar(diaCarga, cargaIni, cargaIni + Math.max(90, perfil.tiempoCarga));
      if (perfil.mediano) {
        nueva({ ...datosEvento, dia: vispera, ini: 10 * 60 + 30, fin: 16 * 60, accion: 'Descarga adelantada de material y estructura', n: perfil.personas, pool: 'conductores', lugar });
      }
      nueva({ ...datosEvento, dia, ini: 7 * 60, fin: 12 * 60, accion: perfil.mediano ? 'Comida y montaje final' : 'Descarga + Montaje Estructura', n: perfil.grande ? 4 : 3, pool: 'equipo', lugar, extra: { pax: e.pax } });
      if (perfil.recogida) {
        const recogidaIni = Math.max(20 * 60 + 30, Math.ceil((H + perfil.servicio) / 30) * 30);
        const domingo = DIAS[idx + 1];
        const esMadrugada = recogidaIni >= 1440;
        nueva({ ...datosEvento, dia: esMadrugada ? domingo : dia, ini: recogidaIni % 1440, fin: recogidaIni % 1440 + 240, accion: 'Recogida del evento', n: perfil.grande ? 3 : perfil.personasRecogida, pool: 'conductores', lugar, extra: { pax: e.pax } });
        nueva({ ...datosEvento, dia: domingo, ini: 10 * 60, fin: 14 * 60, accion: 'Terminar de recoger en el sitio', n: perfil.mediano ? 3 : 2, pool: 'conductores', lugar });
        cierreEnBase(e, perfil, domingo, 14 * 60);
      }
      return;
    }

    const margen = perfil.montaje ? perfil.margenMontaje : 30;
    let finMontaje = Math.floor((H - margen) / 30) * 30;
    let inicioMontaje = Math.max(MIN_INICIO, finMontaje - perfil.tiempoMontaje);
    const duracionMinima = perfil.montaje ? 60 : 30;
    const noCabeMontaje = inicioMontaje + duracionMinima > finMontaje;
    if (perfil.montaje && !noCabeMontaje) {
      const montaje = escalonar({ dia, ini: inicioMontaje, fin: finMontaje, n: perfil.personas }, 4 * 60, Math.min(inicioMontaje, MIN_INICIO + 30 + perfil.tiempoCarga));
      if (montaje.ini !== inicioMontaje) aviso(`${e.nombre}: montaje adelantado a las ${hhmm(montaje.ini)} para poder repartir el equipo; confirma el acceso al recinto.`);
      inicioMontaje = montaje.ini;
      finMontaje = montaje.fin;
    }
    const vispera = DIAS[idx - 1];
    const accion = perfil.montaje ? 'Descarga + Montaje Estructura' : 'Entrega y descarga de material';
    if (vispera) cargar(vispera, 16 * 60, 16 * 60 + perfil.tiempoCarga);
    else aviso(`${e.nombre}: la carga corresponde al lunes ${sumarDias(inicioMartes, -1).getDate()} (víspera), en la semana anterior.`);

    if (noCabeMontaje) {
      if (vispera) {
        inicioMontaje = Math.max(18 * 60, 16 * 60 + perfil.tiempoCarga + 30);
        nueva({ ...datosEvento, dia: vispera, ini: inicioMontaje, fin: inicioMontaje + perfil.tiempoMontaje, accion, n: perfil.personas, pool: 'carga', lugar });
      }
      aviso(`${e.nombre}: la ${perfil.montaje ? 'descarga y el montaje no caben' : 'entrega no cabe'} antes del servicio; confirma el acceso al recinto la víspera.`);
    } else {
      nueva({ ...datosEvento, dia, ini: inicioMontaje, fin: finMontaje, accion, n: perfil.personas, pool: 'carga', lugar });
    }
    if (perfil.llevaSupervisor) nueva({ ...datosEvento, dia, ini: noCabeMontaje ? H : inicioMontaje, fin: esBoda && !noCabeMontaje ? H : H + 120, accion: 'Supervisión', n: 1, pool: 'supervisor', lugar });
    if (!perfil.recogida) return;

    const recogidaIni = Math.ceil((H + perfil.servicio) / 30) * 30;
    const diaRecogida = DIAS[idx + Math.floor(recogidaIni / 1440)];
    if (!diaRecogida) {
      avisarCruce(e, 'la recogida, la descarga en base y la limpieza del vehículo');
      return;
    }
    const ini = recogidaIni % 1440;
    const fin = ini + perfil.retorno;
    nueva({ ...datosEvento, dia: diaRecogida, ini, fin, accion: 'Recogida y vuelta a base', n: perfil.personasRecogida, pool: 'conductores', lugar });
    cierreEnBase(e, perfil, diaRecogida, fin);
  });
  // La carga del martes siguiente se guarda en este lunes de cola.
  const inicioSiguiente = sumarDias(finSemana, 1);
  const eventosSiguientes = eventosDelCalendario(apuntes, inicioSiguiente, sumarDias(inicioSiguiente, 6));
  for (const evento of eventosSiguientes.filter(e => e.fecha === aIso(inicioSiguiente))) {
    const perfil = perfilOperativo(evento);
    const bloque = escalonar({ evento: evento.nombre, fechaServicio: evento.fecha, dia: 'lunes', ini: 16 * 60, fin: 16 * 60 + perfil.tiempoCarga, n: perfil.personas }, 120);
    cargas.push({ ...bloque, perfil });
    nueva({ ...bloque, accion: 'Carga de material', pool: 'carga' });
  }
  colocarPreparaciones(cargas, {
    primeraHora: MIN_INICIO, nueva, avisar: aviso, capacidad: capacidadPara('prepEquipo'),
    diasConEvento: new Set([...eventos, ...alquileres].map(e => diaDeFecha(e.fecha))),
  });

  if (eventos.length && !festivoEn(aIso(inicioMartes), festivos)) {
    const bloque = { dia: 'martes', evento: CAT_PREP, pool: 'prepEquipo', fechaServicio: eventos[0].fecha };
    nueva({ ...bloque, ini: 10 * 60, fin: 10 * 60 + 30, accion: 'Comprobar bebidas y pedidos pendientes para los eventos' });
    nueva({ ...bloque, ini: 10 * 60 + 30, fin: 11 * 60, accion: 'Confirmar o completar el pedido al proveedor de bebidas' });
  }

  // El lunes pertenece a la semana que termina y abastece los eventos que vienen.
  if (eventosSiguientes.length) {
    const lunes = aIso(finSemana);
    const fechaPedido = festivoEn(lunes, festivos) ? diaHabilCercano(lunes, -1, festivos) : lunes;
    const bloque = { dia: diaDeFecha(fechaPedido), evento: CAT_PREP, pool: 'prepEquipo', fechaServicio: eventosSiguientes[0].fecha };
    nueva({ ...bloque, ini: 9 * 60, fin: 10 * 60, accion: 'Revisar stock de bebidas en almacén para próximos eventos' });
    nueva({ ...bloque, ini: 10 * 60, fin: 10 * 60 + 30, accion: 'Preparar pedido al proveedor de bebidas' });
  }

  // ── Descargas apuntadas como "boda": descarga adelantada de la boda más cercana ──
  descargas.forEach(a => {
    const dia = diaDeFecha(a.fecha);
    // Las descargas adelantadas son de bodas grandes: entre las bodas de los 3 días
    // siguientes se prefiere la más cercana con 100 pax o más; si no, la más cercana.
    const cercanas = eventos.filter(e => e.tipo === 'boda' && e.fecha >= a.fecha && (fechaLocal(e.fecha) - fechaLocal(a.fecha)) <= 3 * 86400000);
    const siguiente = cercanas.find(e => (e.pax || 0) >= 100) || cercanas[0];
    const detalle = a.titulo.replace(/^descarga\s*/i, '').trim();
    nueva({
      dia, ini: 10 * 60, fin: 13 * 60, n: 2, pool: 'conductores', lugar: detalle ? capitalizar(detalle) : 'Por confirmar',
      evento: siguiente ? siguiente.nombre : CAT_PREP,
      accion: `Descarga adelantada${detalle ? ` (${capitalizar(detalle)})` : ''}`,
    });
  });

  // La vajilla se lava en base a partir de su descarga, en orden de llegada.
  const finLimpieza = new Map();
  retornosConVajilla.sort((a, b) => a.indice - b.indice || a.fin - b.fin).forEach(({ evento, indice, fin }) => {
    const duracion = 180;
    let dia = DIAS[indice];
    let ini = Math.max(9 * 60, redondear(fin), finLimpieza.get(dia) || 0);
    while (dia && ini + duracion > 22 * 60) {
      dia = DIAS[++indice];
      ini = Math.max(9 * 60, finLimpieza.get(dia) || 0);
    }
    if (!dia) {
      avisarCruce(evento, 'la limpieza de vajilla y utensilios');
      return;
    }
    finLimpieza.set(dia, ini + duracion);
    nueva({ dia, ini, fin: ini + duracion, evento: CAT_LIMPIEZA, fechaServicio: evento.fecha, accion: `Limpieza de vajilla y utensilios (${evento.nombre.replace(/^(Evento|Boda|Comunión)\s+/i, '')})`, n: 2, pool: 'limpieza' });
  });

  // ── Alquileres: recogidas y devoluciones (una persona, por la mañana salvo hora) ──
  // Las del mismo día y hora van JUNTAS en una tarea de una sola persona (recoge la furgo
  // y con ella el generador), con media hora más por parada. Antes salía una tarea por
  // cosa a la vez y cada una se llevaba a alguien distinto.
  // En festivo los alquileres cierran: la devolución pasa al primer día que abren y la
  // recogida, al último anterior (hay que tenerlo antes del evento). Si ese día ya no
  // es de esta semana, se deja donde estaba y se avisa (antes salía en el festivo sin más).
  const elDia = (iso) => `${NOMBRE_DIA[diaDeFecha(iso)].toLowerCase()} ${fechaLocal(iso).getDate()}`;
  const alquileresEnDiaHabil = alquileres.map(r => {
    const festivo = festivoEn(r.fecha, festivos);
    if (!festivo) return r;
    const otroDia = diaHabilCercano(r.fecha, r.esDevolucion ? 1 : -1, festivos);
    const que = `${r.esDevolucion ? 'La devolución' : 'La recogida'}${r.titulo ? ` «${r.titulo}»` : ' de alquiler'}`;
    if (enSemana(otroDia)) {
      avisos.push(`${que} estaba el ${elDia(r.fecha)}, festivo (${festivo.nombre}): se ha pasado al ${elDia(otroDia)}.`);
      return { ...r, fecha: otroDia };
    }
    avisos.push(`${que} está el ${elDia(r.fecha)}, festivo (${festivo.nombre}), y los alquileres cierran: hazla el ${elDia(otroDia)}, que ya es de otra semana.`);
    return r;
  });
  const grupos = new Map();
  alquileresEnDiaHabil.forEach(r => {
    const clave = `${r.fecha}|${r.hora ?? ''}|${r.esDevolucion ? 'devolver' : 'recoger'}`;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(r);
  });
  grupos.forEach(lista => {
    const [r] = lista;
    const dia = diaDeFecha(r.fecha);
    const ini = r.hora ?? 9 * 60;
    const accion = lista.map(x => x.titulo).filter(Boolean).join(' y ') || (r.esDevolucion ? 'Devolución de alquiler' : 'Recogida de alquiler');
    nueva({
      dia, ini, fin: ini + 60 + 30 * (lista.length - 1), evento: CAT_PREP, accion,
      n: 1, pool: 'conductores', lugar: 'Por confirmar', extra: { recadosCalendario: lista.map(x => x.claveOrigen) },
    });
  });
  // La devolución tras un evento: si hay alquiler recogido esta semana y no hay devolución apuntada, se avisa.
  if (alquileres.some(r => !r.esDevolucion) && !alquileres.some(r => r.esDevolucion)) {
    avisos.push('Hay recogidas de alquiler esta semana pero ninguna devolución apuntada en el calendario: revisa cuándo hay que devolverlo.');
  }

  // ── 2. Asignación de personas (optimizadorPlanning.js) ──
  tareas.sort((a, b) => DIAS.indexOf(a.dia) - DIAS.indexOf(b.dia) || a.ini - b.ini);
  const fechasIso = Object.fromEntries(DIAS.map(d => [d, aIso(fechas[d])]));
  const { asignados, horas, avisos: avisosReparto } = asignarEquipo({
    // La disponibilidad fija de cada persona (su ficha) cuenta igual que la de la semana.
    equipo: rosterActivo, restricciones: restriccionesActivas, limites, vacaciones, fechas: fechasIso, fijas,
    tareas: tareas.map((t, i) => ({
      clave: i, dia: t.dia, ini: t.ini, fin: t.fin <= t.ini ? t.fin + 1440 : t.fin, n: t.n,
      candidatos: candidatosDePerfil(pools, t.pool).map(p => p.name),
      etiqueta: `${NOMBRE_DIA[t.dia]}: ${t.evento} - ${t.accion}`,
    })),
  });
  avisos.push(...avisosReparto);
  const colocadas = tareas.map((t, i) => ({ ...t, assigned: asignados[i] || [] }));

  // ── 3. Montaje del objeto semana ──
  const escribirTexto = (t) => `${t.evento} - ${t.accion}`;
  const schedule = {};
  ['martes', 'miercoles', 'jueves', 'viernes'].forEach(d => { schedule[d] = { title: `${NOMBRE_DIA[d]} ${fechas[d].getDate()}`, badge: '', tasks: [] }; });
  const weddings = [];
  const compartidas = [];
  const trucksTexto = camiones.length >= 2 ? `${camiones[1]} + ${camiones[0]}` : (camiones[0] || 'Camión');

  colocadas.forEach(t => {
    const fechaServicio = t.fechaServicio ? { fechaServicio: t.fechaServicio } : {};
    // El origen de un recado viaja con la tarea, caiga el día que caiga: sin él se vuelve a proponer.
    const origenRecado = t.extra?.recadosCalendario && { recadosCalendario: t.extra.recadosCalendario };
    if (t.dia === 'sabado') {
      weddings.push({
        location: t.lugar, truck: trucksTexto, details: `${t.evento} — ${t.accion}${t.extra?.pax ? ` (${t.extra.pax} pax)` : ''}`,
        timeFrame: rango(t.ini, t.fin), mapsUrl: mapa(t.lugar), assigned: t.assigned, completed: false, event: t.evento, perfil: t.pool, personas: t.n, ...fechaServicio, ...origenRecado, _ini: t.ini,
      });
      return;
    }
    // perfil y personas: para poder reajustarla luego sin adivinar quién puede hacerla.
    const base = { text: escribirTexto(t), location: t.lugar, timeFrame: rango(t.ini, t.fin), mapsUrl: mapa(t.lugar), assigned: t.assigned, completed: false, event: t.evento, perfil: t.pool, personas: t.n, ...fechaServicio,
      ...origenRecado,
    };
    if (t.dia === 'domingo' || t.dia === 'lunes') compartidas.push({ ...base, targetDay: t.extra?.targetDay || (t.dia === 'lunes' ? 'Lunes' : 'Domingo'), _dia: t.dia, _ini: t.ini });
    else if (schedule[t.dia]) schedule[t.dia].tasks.push({ ...base, _ini: t.ini });
  });

  // IDs por día y limpieza de campos internos
  Object.entries(schedule).forEach(([dia, d]) => {
    d.tasks.sort((a, b) => a._ini - b._ini);
    d.tasks = d.tasks.map((t, i) => { const { _ini, ...resto } = t; return { id: `${PREFIJO_ID[dia]}${i + 1}`, ...resto }; });
    const evs = [...new Set(d.tasks.map(t => t.event).filter(e => !EVENT_CATEGORIES.includes(e)))];
    d.badge = evs.length ? evs.map(e => e.replace(/^(Evento|Boda|Comunión)\s+/i, '')).join(' & ').slice(0, 60) : 'Preparación & Carga';
  });
  weddings.sort((a, b) => a._ini - b._ini);
  const bodasFinal = weddings.map(({ _ini, ...w }) => w);
  compartidas.sort((a, b) => DIAS.indexOf(a._dia) - DIAS.indexOf(b._dia) || a._ini - b._ini);
  const sundayMonday = compartidas.map(({ _dia, _ini, ...t }, i) => ({ id: `sl${i + 1}`, ...t }));

  const evSabado = eventos.filter(e => diaDeFecha(e.fecha) === 'sabado');
  const semana = {
    name: nombre,
    meta: {
      week: nombre,
      dateRange: formatearRango(inicioMartes),
      status: 'Borrador',
      generadoDesde: 'calendario',
      generadoEl: ahora.toISOString(),
      avisos: [...new Set(avisos)],
      eventosParaAlquiler: eventosParaAlquiler(eventos),
      ...(restricciones.length ? { disponibilidad: restricciones } : {}),
      ...(personasElegidas.length ? { personasElegidas } : {}),
      ...(limites !== LIMITES_POR_DEFECTO ? { limites } : {}),
    },
    trucks: (() => {
      const trucksBase = flotaSinRecados(plantilla.trucks).map(t => ({ ...t, pickupCompleted: false, returnCompleted: false }));
      // Agregar los alquileres continuos del calendario si no están ya en la lista
      alquileresMensuales.forEach(m => {
        if (!trucksBase.some(t => t.name.toLowerCase() === m.nombre.toLowerCase())) {
          trucksBase.push({ name: m.nombre, tag: 'ALQUILER', isContinuousRental: true, continuousStart: m.desde, continuousEnd: m.hasta, status: 'Operativo', pickupCompleted: false, returnCompleted: false });
        } else {
          // Si ya existe, nos aseguramos de que esté marcado como alquiler continuo y actualizamos las fechas
          const t = trucksBase.find(t => t.name.toLowerCase() === m.nombre.toLowerCase());
          t.isContinuousRental = true;
          t.continuousStart = m.desde;
          t.continuousEnd = m.hasta;
          t.tag = 'ALQUILER';
        }
      });
      return trucksBase;
    })(),
    // Una vez por evento (una producción de cuatro días salía cuatro veces).
    events: eventos.filter((e, i) => e.pax && eventos.findIndex(o => o.pax && plano(o.nombre) === plano(e.nombre)) === i).map(e => ({ name: e.nombre, pax: e.pax })),
    schedule,
    saturdaySpecial: {
      title: evSabado.length ? `Sábado ${fechas.sabado.getDate()} — ${evSabado.map(e => e.nombre).join(' + ')}${evSabado[0].pax ? ` (${evSabado.reduce((a, e) => a + (e.pax || 0), 0)} pax)` : ''}` : `Sábado ${fechas.sabado.getDate()}`,
      weddings: bodasFinal,
    },
    sundayMonday: {
      title: `Domingo ${fechas.domingo.getDate()} & Lunes ${fechas.lunes.getDate()} — Logística Inversa y Limpieza`,
      tasks: sundayMonday,
    },
  };

  const resumen = {
    pedidoBebidas: eventosSiguientes.length > 0,
    eventos: eventos.length,
    alquileres: alquileres.length,
    descargas: descargas.length,
    tareas: Object.values(schedule).reduce((a, d) => a + d.tasks.length, 0) + bodasFinal.length + sundayMonday.length,
    avisos: semana.meta.avisos,
    avisosCruceSemana,
    horasPorPersona: horas,
  };
  return { week: semana, resumen };
}
