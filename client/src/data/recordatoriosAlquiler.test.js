import { describe, expect, it } from 'vitest';
import { eventosParaAlquiler, recordatoriosAlquiler } from './recordatoriosAlquiler';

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
});
