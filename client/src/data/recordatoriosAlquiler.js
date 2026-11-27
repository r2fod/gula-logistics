import { plano } from '../utils/texto';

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

export function recordatoriosAlquiler(semana) {
  const guardados = semana?.meta?.eventosParaAlquiler || [];
  const decisiones = semana?.meta?.alquileresRevisados || {};
  const porNombre = new Map(guardados.map(e => [plano(e.nombre), e]));
  for (const { name, pax } of semana?.events || []) {
    const clave = plano(name);
    const previo = porNombre.get(clave);
    const tipo = previo?.tipo || tipoPorNombre(name);
    if (tipo) porNombre.set(clave, { nombre: name, tipo, pax });
  }
  return [...porNombre.entries()].flatMap(([clave, { nombre, tipo, pax }]) => {
    const equipos = tipo === 'produccion' ? ['furgoneta', 'generador'] : Number(pax) > 80 ? ['segundoCamion'] : [];
    return equipos.map(equipo => {
      const id = `${equipo}:${clave}`;
      return { id, nombre, equipo, pax, estado: decisiones[id] || 'pendiente' };
    });
  });
}
