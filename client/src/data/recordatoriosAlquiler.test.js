import { describe, expect, it } from 'vitest';
import { eventosParaAlquiler, generadoresOpcionalesDeBoda, proximosAlquileres, recordatoriosAlquiler } from './recordatoriosAlquiler';

describe('recordatorios de alquiler del Cuadrante', () => {
  it('avisa del segundo camión a partir de 81 pax y propone furgo y generador solo en producción', () => {
    const eventos = eventosParaAlquiler([
      { tipo: 'boda', nombre: 'Boda Norte', pax: 80 },
      { tipo: 'boda', nombre: 'Boda Sur', pax: 81 },
      { tipo: 'produccion', nombre: 'Rodaje Faro', fecha: '2026-12-02' },
      { tipo: 'produccion', nombre: 'Rodaje Faro', fecha: '2026-12-03' },
      { tipo: 'corporativo', nombre: 'Comida Centro', pax: 150 },
    ]);

    const filas = recordatoriosAlquiler({ meta: { eventosParaAlquiler: eventos } });
    expect(filas.map(({ nombre, equipo }) => [nombre, equipo])).toEqual([
      ['Boda Sur', 'segundoCamion'], ['Rodaje Faro', 'furgoneta'], ['Rodaje Faro', 'generador'],
    ]);
    expect(filas.every(fila => fila.estado === 'pendiente')).toBe(true);
  });

  it('conserva decisiones y admite semanas antiguas; usa los pax editados en el planning', () => {
    const semana = {
      events: [{ name: 'Boda Sur', pax: 80 }, { name: 'Rodaje Faro', pax: 30 }],
      meta: {
        eventosParaAlquiler: [{ nombre: 'Boda Sur', tipo: 'boda', pax: 99 }],
        alquileresRevisados: { 'generador:rodaje faro': 'innecesario' },
      },
    };
    expect(recordatoriosAlquiler(semana).map(({ equipo, estado }) => [equipo, estado])).toEqual([
      ['furgoneta', 'pendiente'], ['generador', 'innecesario'],
    ]);
  });

  it('permite añadir un generador a una boda pequeña solo cuando se pide', () => {
    const meta = { eventosParaAlquiler: [{ nombre: 'Boda Norte', tipo: 'boda', pax: 63 }] };
    expect(recordatoriosAlquiler({ meta })).toEqual([]);
    expect(generadoresOpcionalesDeBoda({ meta })).toEqual([{ id: 'generadorBoda:boda norte', nombre: 'Boda Norte' }]);
    const semana = { meta: { ...meta, alquileresRevisados: { 'generadorBoda:boda norte': 'pendiente' } } };
    expect(generadoresOpcionalesDeBoda(semana)).toEqual([]);
    expect(recordatoriosAlquiler(semana)).toEqual([expect.objectContaining({ equipo: 'generadorBoda', estado: 'pendiente' })]);
  });

  it('anticipa decisiones pendientes en borradores próximos y omite la semana abierta o archivada', () => {
    const eventosParaAlquiler = [{ nombre: 'Rodaje Faro', tipo: 'produccion' }];
    const semana = { name: 'Semana 12', meta: { dateRange: 'Del 1 al 6 de Diciembre de 2026', status: 'Borrador', eventosParaAlquiler } };
    const semanas = {
      anterior: { meta: { ...semana.meta, dateRange: 'Del 17 al 22 de Noviembre de 2026' } },
      archivada: { ...semana, archivada: true },
      abierta: semana,
      proxima: semana,
      lejana: { meta: { ...semana.meta, dateRange: 'Del 15 al 20 de Diciembre de 2026' } },
    };
    expect(proximosAlquileres(semanas, 'abierta', new Date(2026, 10, 27))).toEqual([
      { id: 'proxima', inicio: '2026-12-01', nombre: 'Semana 12', pendientes: 2, nombres: ['Rodaje Faro'] },
    ]);
  });
});
