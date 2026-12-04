import { expect, it } from 'vitest';
import { eventosParaRecogidas } from './eventosRecogidas';

it('agrupa tareas del mismo servicio y mantiene independientes dos fechas del mismo evento', () => {
  const semana = {
    schedule: {
      viernes: { tasks: [{ event: 'Evento Jardín', fechaServicio: '2026-12-05', assigned: ['Ana'] }] },
    },
    saturdaySpecial: { weddings: [
      { event: 'Evento Jardín', fechaServicio: '2026-12-05', assigned: ['Eva'] },
      { event: 'Evento Jardín', fechaServicio: '2026-12-06', assigned: ['Luis'] },
    ] },
  };

  expect(eventosParaRecogidas(semana)).toEqual([
    { evento: 'Evento Jardín', fecha: '2026-12-05', asignados: ['Ana', 'Eva'] },
    { evento: 'Evento Jardín', fecha: '2026-12-06', asignados: ['Luis'] },
  ]);
});

it('BUG evitado: ofrece recogidas para una boda guardada sin nombre de evento', () => {
  const semana = {
    saturdaySpecial: { weddings: [
      { location: 'Finca Norte', fechaServicio: '2026-12-05', assigned: ['Ana'] },
    ] },
  };
  expect(eventosParaRecogidas(semana)).toEqual([
    { evento: 'Boda: Finca Norte', fecha: '2026-12-05', asignados: ['Ana'] },
  ]);
});
