import { plano } from '../utils/texto';
import { aIso, sumarDias } from './fechasSemana';
import { getWeekRange } from './taskPlanning';

export function eventosParaAlquiler(eventos) {
  const porNombre = new Map();
  for (const { nombre, tipo, pax } of eventos) {
    if (!nombre || (tipo !== 'boda' && tipo !== 'produccion')) continue;
    const clave = plano(nombre);
    const anterior = porNombre.get(clave);
    const invitados = Math.max(Number(pax) || 0, anterior?.pax || 0);
    porNombre.set(clave, { nombre, tipo, ...(invitados ? { pax: invitados } : {}) });
  }
  return [...porNombre.values()];
}

function tipoPorNombre(nombre) {
  const clave = plano(nombre);
  if (/^boda\b/.test(clave)) return 'boda';
  if (/^(rodaje|produ\w*)\b/.test(clave)) return 'produccion';
  return null;
}

function eventosDeSemana(semana) {
  const guardados = semana?.meta?.eventosParaAlquiler || [];
  const porNombre = new Map(guardados.map(e => [plano(e.nombre), e]));
  for (const { name, pax } of semana?.events || []) {
    const clave = plano(name);
    const previo = porNombre.get(clave);
    const tipo = previo?.tipo || tipoPorNombre(name);
    if (tipo) porNombre.set(clave, { nombre: name, tipo, pax });
  }
  return porNombre;
}

export function generadoresOpcionalesDeBoda(semana) {
  return [...eventosDeSemana(semana)].flatMap(([clave, { nombre, tipo }]) => {
    const id = `generadorBoda:${clave}`;
    return tipo === 'boda' && !semana?.meta?.alquileresRevisados?.[id] ? [{ id, nombre }] : [];
  });
}

export function recordatoriosAlquiler(semana) {
  const decisiones = semana?.meta?.alquileresRevisados || {};
  return [...eventosDeSemana(semana)].flatMap(([clave, { nombre, tipo, pax }]) => {
    const equipos = tipo === 'produccion' ? ['furgoneta', 'generador'] : Number(pax) > 80 ? ['segundoCamion'] : [];
    if (tipo === 'boda' && decisiones[`generadorBoda:${clave}`]) equipos.push('generadorBoda');
    return equipos.map(equipo => {
      const id = `${equipo}:${clave}`;
      return { id, nombre, equipo, pax, estado: decisiones[id] || 'pendiente' };
    });
  });
}

export function proximosAlquileres(semanas, semanaAbierta, hoy = new Date()) {
  const desde = aIso(hoy);
  const hasta = aIso(sumarDias(hoy, 14));
  return Object.entries(semanas || {}).flatMap(([id, semana]) => {
    if (id === semanaAbierta || semana.archivada) return [];
    const rango = getWeekRange(semana, hoy);
    if (!rango || aIso(rango.start) > hasta || aIso(sumarDias(rango.start, 6)) < desde) return [];
    const pendientes = recordatoriosAlquiler(semana).filter(a => a.estado === 'pendiente');
    const nombres = [...new Set(pendientes.map(a => a.nombre))];
    return pendientes.length ? [{ id, inicio: aIso(rango.start), nombre: semana.name, pendientes: pendientes.length, nombres }] : [];
  }).sort((a, b) => a.inicio.localeCompare(b.inicio));
}
