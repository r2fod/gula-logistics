import { describe, it, expect } from 'vitest';
import { interpretarDisponibilidad, interpretarEquipoParaReparto } from './interpretarPeticion';

const equipo = [{ name: 'Tomás' }, { name: 'Ana' }, { name: 'Luis' }, { name: 'Eva' }, { name: 'Pau' }];
const leer = (texto) => (interpretarDisponibilidad(texto, equipo) || []).map(({ persona, dia, tipo, desde, hasta }) => [persona, dia, tipo, desde, hasta].filter(Boolean).join(' '));

describe('interpretarDisponibilidad (sin Gemini, 0 tokens)', () => {
  it('no puede / descansa un día', () => {
    expect(leer('Tomás no puede el jueves')).toEqual(['Tomás jueves no']);
    expect(leer('Ana descansa el sábado.')).toEqual(['Ana sabado descansa']);
    expect(leer('Luis está de vacaciones toda la semana')).toEqual(['Luis semana no']);
  });

  it('solo en un horario', () => {
    expect(leer('Luis solo puede de 9 a 14 el viernes')).toEqual(['Luis viernes solo 09:00 14:00']);
    expect(leer('Eva solo de 8:30 a 13 el miércoles')).toEqual(['Eva miercoles solo 08:30 13:00']);
    expect(leer('Pau hasta las 13 el lunes')).toEqual(['Pau lunes solo 06:00 13:00']);
    expect(leer('Ana a partir de las 16 el martes')).toEqual(['Ana martes solo 16:00 23:59']);
  });

  it('por la mañana / por la tarde', () => {
    expect(leer('Eva no puede el martes por la tarde')).toEqual(['Eva martes solo 06:00 14:00']);
    expect(leer('Tomás solo por la mañana el jueves')).toEqual(['Tomás jueves solo 06:00 14:00']);
    expect(leer('Luis no puede el viernes por la mañana')).toEqual(['Luis viernes solo 14:00 23:59']);
  });

  it('grupos de días: de lunes a viernes, entre semana, el fin de semana, en plural', () => {
    const entreSemana = ['martes', 'miercoles', 'jueves', 'viernes', 'lunes'];
    expect(leer('Luis solo puede a partir de las 15:00 de lunes a viernes')).toEqual(entreSemana.map(d => `Luis ${d} solo 15:00 23:59`));
    expect(leer('Pau no puede entre semana')).toEqual(entreSemana.map(d => `Pau ${d} no`));
    expect(leer('Eva descansa el fin de semana')).toEqual(['Eva sabado descansa', 'Eva domingo descansa']);
    expect(leer('Ana no puede los sábados')).toEqual(['Ana sabado no']);
    expect(leer('Tomás no puede de viernes a domingo')).toEqual(['Tomás viernes no', 'Tomás sabado no', 'Tomás domingo no']);
  });

  it('varias personas y varios días', () => {
    expect(leer('Ana y Luis no pueden el jueves ni el viernes')).toEqual(['Ana jueves no', 'Ana viernes no', 'Luis jueves no', 'Luis viernes no']);
  });

  it('si no lo tiene claro, no inventa (se le pasa a Gemini)', () => {
    expect(interpretarDisponibilidad('Pon a Luis en la carga del jueves', equipo)).toBeNull();
    expect(interpretarDisponibilidad('Tomás no puede el jueves, pon a Luis en su lugar', equipo)).toBeNull();
    expect(interpretarDisponibilidad('Alguien no puede el jueves', equipo)).toBeNull();
    expect(interpretarDisponibilidad('Tomás no puede', equipo)).toBeNull();
    expect(interpretarDisponibilidad('Tomás solo puede el jueves', equipo)).toBeNull();
    expect(interpretarDisponibilidad('Reorganiza las cargas del miércoles', equipo)).toBeNull();
  });

  it('BUG evitado: «no puede hasta las 15» se guardaba como «no puede en todo el día»; y «a partir de las 18», igual', () => {
    expect(leer('Tomás no puede hasta las 15:00 el jueves')).toEqual(['Tomás jueves solo 15:00 23:59']);
    expect(leer('Ana no puede a partir de las 18 el viernes')).toEqual(['Ana viernes solo 06:00 18:00']);
    expect(leer('Luis no está hasta las 10 el martes')).toEqual(['Luis martes solo 10:00 23:59']);
  });

  it('BUG evitado: «no puede de 9 a 14» se guardaba al revés («solo puede de 9 a 14»): ahora no se adivina', () => {
    expect(interpretarDisponibilidad('Luis no puede de 9 a 14 el viernes', equipo)).toBeNull();
  });

  describe('hoy, mañana y pasado mañana (el lunes 19, con la semana del 20 al 25 abierta)', () => {
    const semana = { meta: { dateRange: 'Del 20 al 25 de Octubre de 2026' } };
    const ahora = new Date(2026, 9, 19, 10);
    const conFecha = (texto, cuando = ahora) => (interpretarDisponibilidad(texto, equipo, { semana, ahora: cuando }) || []).map(({ persona, dia, tipo }) => `${persona} ${dia} ${tipo}`);

    it('«mañana» es el martes 20 y «pasado mañana» el miércoles 21', () => {
      expect(conFecha('Tomás no viene mañana')).toEqual(['Tomás martes no']);
      expect(conFecha('Ana no puede pasado mañana')).toEqual(['Ana miercoles no']);
      expect(conFecha('Luis no puede hoy', new Date(2026, 9, 22, 9))).toEqual(['Luis jueves no']);
    });

    it('«por la mañana» y «de la mañana» son una franja, no el día de mañana', () => {
      expect(conFecha('Eva no puede el jueves por la mañana')).toEqual(['Eva jueves solo']);
      expect(conFecha('Pau hasta las 11 de la mañana el viernes')).toEqual(['Pau viernes solo']);
    });

    it('si ese día cae fuera de la semana abierta, no se adivina', () => {
      expect(conFecha('Tomás no puede hoy')).toEqual([]); // el lunes 19 es de la semana anterior
      expect(interpretarDisponibilidad('Tomás no viene mañana', equipo)).toBeNull(); // sin semana
    });
  });
});


describe('de quién se habla', () => {
  it('BUG evitado: «Luis no puede el jueves, que lo haga Ana» no marca a Ana como no disponible (va a Gemini como cambio)', () => {
    expect(interpretarDisponibilidad('Luis no puede el jueves, que lo haga Ana', equipo)).toBeNull();
  });

  it('BUG evitado: solo cuenta quien va antes de «no puede»; «Ana y Luis no pueden» siguen siendo los dos', () => {
    expect(interpretarDisponibilidad('Luis no puede el jueves por la boda de Eva', equipo).map(r => r.persona)).toEqual(['Luis']);
    expect(interpretarDisponibilidad('Ana y Luis no pueden el jueves', equipo).map(r => r.persona)).toEqual(['Ana', 'Luis']);
  });

  it('interpreta "solo hazlo con estas personas" o "solo con 2 o 3 personas de logística" sin Gemini', () => {
    expect(interpretarEquipoParaReparto('Genera el planing con Ana y Luis', equipo)).toEqual({ personasElegidas: ['Ana', 'Luis'] });
    expect(interpretarEquipoParaReparto('Solo hazlo con Ana y Luis', equipo)).toEqual({ personasElegidas: ['Ana', 'Luis'] });
    expect(interpretarEquipoParaReparto('Solo con 2 personas de logística', equipo)).toEqual({ maxPersonasLogistica: 2 });
    expect(interpretarEquipoParaReparto('Máximo tres de logística', equipo)).toEqual({ maxPersonasLogistica: 3 });
    expect(interpretarEquipoParaReparto('Pon a Luis en la carga del jueves', equipo)).toBeNull();
  });
});
