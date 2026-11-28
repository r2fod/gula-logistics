import { DIAS_SEMANA } from './disponibilidad';
import { plano } from '../utils/texto';

const perfiles = {
  boda: { hora: 18 * 60 + 30, margenMontaje: 330, montaje: 180, servicio: 240, retorno: 120 },
  comunion: { hora: 12 * 60, margenMontaje: 60, montaje: 120, servicio: 180, retorno: 90 },
  corporativo: { hora: 12 * 60, margenMontaje: 60, montaje: 120, servicio: 210, retorno: 90 },
  cumpleanos: { hora: 12 * 60, margenMontaje: 60, montaje: 90, servicio: 180, retorno: 60 },
  produccion: { hora: 12 * 60, margenMontaje: 60, montaje: 120, servicio: 210, retorno: 90 },
};

// Una entrega sin servicio o sin montaje se reconoce solo si se indica en el título.
export function perfilOperativo(evento) {
  const titulo = plano(evento.nombre);
  const soloEntrega = /\bsolo (?:entrega|reparto)\b/.test(titulo);
  const montaje = !soloEntrega && !/\bsin montaje\b/.test(titulo);
  const recogida = !soloEntrega && !/\bsin recogida\b/.test(titulo);
  const vajilla = !soloEntrega && !/\bsin vajilla\b/.test(titulo);
  const aforo = Number(evento.pax);
  const grande = aforo >= 150;
  const mediano = aforo >= 100;
  const boda = evento.tipo === 'boda';
  const pequeno = !boda && aforo > 0 && aforo <= 30;
  const personas = !montaje ? 1 : grande ? 3 : 2;
  const base = perfiles[evento.tipo] || perfiles.corporativo;
  return {
    ...base, grande, mediano, montaje, recogida, vajilla, personas,
    preparadores: pequeno || soloEntrega ? 2 : 3,
    tiempoPrep: grande ? 180 : pequeno || soloEntrega ? 60 : 90,
    tiempoCarga: grande ? 120 : mediano ? 90 : pequeno || soloEntrega ? 30 : 60,
    tiempoMontaje: montaje ? base.montaje + (!boda && mediano ? 30 : 0) : 30,
    llevaSupervisor: montaje && (boda || aforo >= 50),
    personasRecogida: boda || grande ? 2 : 1,
    descargar: boda || mediano ? 60 : 30,
    lavar: grande ? 60 : 30,
  };
}

// Adelanta un bloque flexible si coincide con otro y no hay equipo para los dos.
// Si sigue sin caber, se conserva la propuesta para que el reparto avise.
export function escalonarTrabajo(trabajo, previos, { primeraHora, adelanto, capacidad }) {
  const duracion = trabajo.fin - trabajo.ini;
  const ultimaOpcion = Math.max(primeraHora, trabajo.ini - adelanto);
  const mismoDia = previos.filter(otro => otro.dia === trabajo.dia);
  for (let ini = trabajo.ini; ini >= ultimaOpcion; ini -= 30) {
    const fin = ini + duracion;
    const libres = capacidad(trabajo.dia, ini, fin);
    const cabe = Array.from({ length: duracion / 30 }, (_, i) => ini + i * 30).every(bloque => {
      const ocupadas = mismoDia.filter(t => t.ini <= bloque && bloque < t.fin)
        .reduce((total, t) => total + t.n, 0);
      return ocupadas + trabajo.n <= libres;
    });
    if (cabe) return { ...trabajo, ini, fin };
  }
  return trabajo;
}

// Primero se prepara lo que debe salir antes. Se reserva un bloque por evento y se
// equilibra el trabajo entre martes y miércoles cuando hay margen.
export function colocarPreparaciones(cargas, { primeraHora, nueva, avisar, diasConEvento, capacidad }) {
  const ocupacion = new Map();
  const delMartes = t => DIAS_SEMANA.indexOf(t.dia) * 1440 + t.ini;
  const ordenadas = [...cargas].sort((a, b) => delMartes(a) - delMartes(b));
  const preparadas = new Set();
  for (const carga of ordenadas) {
    const { evento, fechaServicio, perfil, ini } = carga;
    if (preparadas.has(evento)) continue;
    preparadas.add(evento);
    const indice = DIAS_SEMANA.indexOf(carga.dia);
    const miercoles = DIAS_SEMANA.indexOf('miercoles');
    const minutosOcupados = i => (ocupacion.get(DIAS_SEMANA[i]) || []).reduce((total, t) => total + t.fin - t.ini, 0);
    const primeros = [0, miercoles].filter(i => i < indice).sort((a, b) => Number(diasConEvento.has(DIAS_SEMANA[a])) - Number(diasConEvento.has(DIAS_SEMANA[b])) || minutosOcupados(a) - minutosOcupados(b));
    const dias = [...new Set([...primeros, indice - 1, indice, ...Array.from({ length: indice }, (_, i) => i)])].filter(i => i >= 0);
    const opciones = dias.flatMap(i => {
      const dia = DIAS_SEMANA[i];
      const inicio = i === indice ? primeraHora : 9 * 60;
      const limite = i === indice ? ini : 18 * 60;
      const tramos = ocupacion.get(dia) || [];
      const huecos = [];
      for (let ini = inicio; ini + perfil.tiempoPrep <= limite; ini += 30) {
        const fin = ini + perfil.tiempoPrep;
        if (!tramos.some(t => t.ini < fin && ini < t.fin)) huecos.push({ dia, ini, fin, tramos, disponibles: capacidad(dia, ini, fin) });
      }
      return huecos;
    });
    const hueco = opciones.find(t => t.disponibles >= perfil.preparadores) || opciones.sort((a, b) => b.disponibles - a.disponibles)[0];
    if (!hueco) {
      avisar(`${evento}: no cabe la preparación de material antes de la carga; confirma cuándo se prepara.`);
      continue;
    }
    const { dia, fin, ini: inicio, tramos } = hueco;
    ocupacion.set(dia, [...tramos, { ini: inicio, fin }].sort((a, b) => a.ini - b.ini));
    nueva({ dia, ini: inicio, fin, evento, fechaServicio, accion: 'Preparación y organización de material (checklist)', n: perfil.preparadores, pool: 'prepEquipo' });
  }
}
