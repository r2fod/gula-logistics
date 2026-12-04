import { useMemo } from 'react';
import { eventosParaRecogidas } from '../../data/eventosRecogidas';
import { useRecogidas } from '../../hooks/useRecogidas';
import GestionRecogidas from './GestionRecogidas';

export default function RecogidasEnCuadrante({ weekId, semana, equipo }) {
  const eventos = useMemo(() => eventosParaRecogidas(semana), [semana]);
  const datos = useRecogidas({ weekId });
  if (!eventos.length && !datos.listas.length && !datos.error) return null;
  return <GestionRecogidas {...datos} weekId={weekId} eventos={eventos} equipo={equipo} />;
}
