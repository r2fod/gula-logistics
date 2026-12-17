import { useRecogidas } from '../../hooks/useRecogidas';
import RecogidasTrabajador from './RecogidasTrabajador';

const fechaMadrid = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', dateStyle: 'short' });

export default function RecogidasEnTurno({ weekId, trabajador, turno, ahora }) {
  const datos = useRecogidas({ weekId, trabajador });
  const fecha = fechaMadrid.format(ahora);
  // De madrugada, el evento de ayer sigue siendo suyo: lo dice el servidor (permisos.marcar).
  const listas = datos.listas.filter(lista =>
    (turno && (lista.fecha === fecha || lista.permisos.marcar?.length > 0)) || (lista.fecha <= fecha && lista.permisos.aprobar && !lista.aprobacion)
  );
  if (!datos.habilitado || !listas.length) return datos.error && turno && datos.habilitado
    ? <p role="status" className="text-sm text-amber-300">{datos.error}</p> : null;
  return <RecogidasTrabajador {...datos} listas={listas} />;
}
