import { describe, it, expect } from 'vitest';
import { dentroDeDias } from './fechasSemana';

describe('dentroDeDias', () => {
  it('BUG evitado: tres días naturales valen también en la semana del cambio de hora (antes se comparaban milisegundos y fallaba el 26/10)', () => {
    // 25/10/2026 a las 03:00 se vuelve a las 02:00: ese día dura 25 h (probado con TZ=Europe/Madrid).
    expect(dentroDeDias('2026-10-23', '2026-10-26', 3)).toBe(true);
    expect(dentroDeDias('2026-03-27', '2026-03-30', 3)).toBe(true);
    expect(dentroDeDias('2026-10-23', '2026-10-27', 3)).toBe(false);
    expect(dentroDeDias('2026-10-23', '2026-10-22', 3)).toBe(false);
  });
});
