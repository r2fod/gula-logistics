// Ajustes calculados localmente. El modelo propone tareas y nunca edita estos metadatos.
export function ajustesDePropuesta({ disponibilidad, limites, personasElegidas } = {}) {
  return {
    ...(Array.isArray(disponibilidad) ? { disponibilidad } : {}),
    ...(limites && typeof limites === 'object' && !Array.isArray(limites) ? { limites } : {}),
    ...(Array.isArray(personasElegidas) ? { personasElegidas } : {}),
  };
}

// El borrador aún no está guardado, pero sus tareas y ajustes sirven para seguir trabajando.
export function semanaConPropuesta(semana, borrador) {
  if (!borrador) return semana;
  return {
    ...semana,
    schedule: borrador.schedule ?? semana?.schedule,
    saturdaySpecial: borrador.saturdaySpecial ?? semana?.saturdaySpecial,
    sundayMonday: borrador.sundayMonday ?? semana?.sundayMonday,
    meta: { ...semana?.meta, ...ajustesDePropuesta(borrador) },
  };
}
