import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '../../test/render';
import ActualizarDesdeCalendario from './ActualizarDesdeCalendario';

const EQUIPO = [
  { name: 'Bruno', role: 'Conductor Flota (Veterano)' },
  { name: 'Carlos', role: 'Conductor Flota (Veterano)' },
  { name: 'Elena', role: 'Ayudante Logística / Prepara Eventos / Verifica Checklist' },
  { name: 'Lara', role: 'Gula Limpieza Eventos' },
];
const semana = {
  meta: { dateRange: 'Del 6 al 11 de Octubre de 2026', status: 'Operativa Activa' },
  events: [],
  schedule: { martes: { tasks: [] }, miercoles: { tasks: [] }, jueves: { tasks: [] }, viernes: { tasks: [] } },
  saturdaySpecial: { weddings: [] },
  sundayMonday: { tasks: [] },
};
const PRODU = { id: 'p', fecha: '2026-10-08', tipo: 'produccion', titulo: 'Produ Faro', pax: 40, hora: '13:00' };

afterEach(cleanup);

const pintar = (leerApuntes, onGuardar = vi.fn().mockResolvedValue({ success: true })) => {
  render(<ActualizarDesdeCalendario semana={semana} equipo={EQUIPO} onGuardar={onGuardar} leerApuntes={leerApuntes} />);
  fireEvent.click(screen.getByRole('button', { name: /Actualizar desde calendario/ }));
  return onGuardar;
};

describe('ActualizarDesdeCalendario', () => {
  it('deja sustituir a una persona en una tarea antes de confirmar y conserva los avisos que cruzan la semana', async () => {
    const evento = { ...PRODU, fecha: '2026-10-12', hora: '20:00' };
    const onGuardar = pintar(vi.fn().mockResolvedValue({ configurado: true, apuntes: [evento] }));
    const fila = (await screen.findByText('Produ Faro - Recogida y vuelta a base')).closest('li');
    fireEvent.click(within(fila).getByText('Cambiar asignación'));
    const marcada = within(fila).getByRole('button', { pressed: true });
    const sustituta = within(fila).getByRole('button', { pressed: false });
    fireEvent.click(marcada);
    fireEvent.click(sustituta);
    expect(onGuardar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Añadir \d+ tareas al planning/ }));
    const cambios = onGuardar.mock.calls[0][0];
    const recogida = cambios.sundayMonday.tasks.find(t => /vuelta a base/.test(t.text));
    expect(recogida.assigned).toEqual([sustituta.textContent]);
    expect(cambios.meta.avisos).toContain('Produ Faro: la descarga en base y la limpieza del vehículo y de la vajilla quedan para la semana siguiente (martes 13).');
  });

  it('BUG evitado: permite cambiar el equipo de una propuesta ya abierta sin añadir tareas', async () => {
    const leer = vi.fn().mockResolvedValue({ configurado: true, apuntes: [PRODU] });
    const onGuardar = pintar(leer);
    await screen.findByText('Produ Faro');
    fireEvent.click(screen.getByText('Equipo para el reparto'));
    fireEvent.click(screen.getByRole('button', { name: 'Elegir personas' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bruno' }));
    fireEvent.click(screen.getByRole('button', { name: /Añadir \d+ tareas al planning/ }));
    const asignados = Object.values(onGuardar.mock.calls[0][0].schedule).flatMap(d => d.tasks.flatMap(t => t.assigned));
    expect(asignados.length).toBeGreaterThan(0);
    expect(new Set(asignados)).toEqual(new Set(['Bruno']));
    expect(leer).toHaveBeenCalledTimes(1);
  });

  it('pide al calendario la semana (martes a lunes), enseña lo que falta y añade solo lo marcado', async () => {
    const leer = vi.fn().mockResolvedValue({ configurado: true, apuntes: [PRODU] });
    const onGuardar = pintar(leer);
    expect(leer).toHaveBeenCalledWith('2026-10-06', '2026-10-12');
    expect(await screen.findByText('Produ Faro')).toBeInTheDocument();
    expect(screen.getByText('Producción')).toBeInTheDocument();
    const casillas = screen.getAllByRole('checkbox');
    expect(casillas.length).toBeGreaterThan(1);
    fireEvent.click(casillas[0]); // se quita una
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Añadir ${casillas.length - 1} tareas al planning`) }));
    expect(onGuardar).toHaveBeenCalledTimes(1);
    const parcial = onGuardar.mock.calls[0][0];
    const anadidas = Object.values(parcial.schedule).flatMap(d => d.tasks);
    expect(anadidas).toHaveLength(casillas.length - 1);
    expect(parcial.events).toEqual([{ name: 'Produ Faro', pax: 40 }]);
    expect(parcial.meta).toMatchObject({
      status: 'Operativa Activa',
      eventosParaAlquiler: [{ nombre: 'Produ Faro', tipo: 'produccion', pax: 40 }],
    });
    expect(await screen.findByRole('status')).toHaveTextContent(/Añadidas \d+ tareas de Produ Faro/);
  });

  it('si no falta nada, lo dice y no guarda', async () => {
    const onGuardar = pintar(vi.fn().mockResolvedValue({ configurado: true, apuntes: [] }));
    expect(await screen.findByRole('status')).toHaveTextContent('El planning ya tiene todos los eventos y recados del calendario de esta semana.');
    expect(onGuardar).not.toHaveBeenCalled();
  });

  it('BUG evitado: espera confirmación y permite reintentar con la misma selección si falla', async () => {
    let responder;
    const guardar = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { responder = resolve; }))
      .mockResolvedValueOnce({ success: true });
    pintar(vi.fn().mockResolvedValue({ configurado: true, apuntes: [PRODU] }), guardar);
    await screen.findByText('Produ Faro');
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('button', { name: /Añadir \d+ tareas al planning/ }));
    expect(screen.getByRole('button', { name: /Guardando/ })).toBeDisabled();
    expect(screen.queryByText(/Añadidas .* tareas de Produ Faro/)).not.toBeInTheDocument();
    responder(null);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo guardar');
    expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: /Añadir \d+ tareas al planning/ }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Añadidas .* tareas de Produ Faro/);
    expect(guardar.mock.calls[0]).toEqual(guardar.mock.calls[1]);
  });

  it('BUG evitado: avisa de un evento movido de día aunque no falte nada que añadir', async () => {
    const conRodaje = { ...semana, schedule: { ...semana.schedule, jueves: { tasks: [
      { id: 'j1', text: 'Produ Faro - Supervisión', event: 'Produ Faro', fechaServicio: '2026-10-09', timeFrame: '12:00 - 14:00', assigned: [] },
    ] } } };
    render(<ActualizarDesdeCalendario semana={conRodaje} equipo={EQUIPO} onGuardar={vi.fn()} leerApuntes={vi.fn().mockResolvedValue({ configurado: true, apuntes: [{ ...PRODU, tipo: 'corporativo' }] })} />);
    fireEvent.click(screen.getByRole('button', { name: /Actualizar desde calendario/ }));
    const aviso = await screen.findByRole('region', { name: 'Cambios en el calendario' });
    expect(aviso).toHaveTextContent('en el calendario es el jueves 8 y en el planning sigue el viernes 9');
    expect(screen.queryByText(/ya tiene todos los eventos/)).toBeInTheDocument();
  });

  it('sin el calendario configurado o con error, lo explica', async () => {
    pintar(vi.fn().mockResolvedValue({ configurado: false, apuntes: [] }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no está configurado/);
    cleanup();
    pintar(vi.fn().mockResolvedValue({ configurado: true, apuntes: [], error: 'HTTP 502' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo leer el calendario: HTTP 502.');
  });

  it('«Descartar» cierra la propuesta sin guardar', async () => {
    const onGuardar = pintar(vi.fn().mockResolvedValue({ configurado: true, apuntes: [PRODU] }));
    await screen.findByText('Produ Faro');
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.queryByText('Produ Faro')).toBeNull();
    expect(onGuardar).not.toHaveBeenCalled();
  });
});
