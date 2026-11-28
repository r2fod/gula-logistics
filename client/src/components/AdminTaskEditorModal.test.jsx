import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '../test/render';
import AdminTaskEditorModal from './AdminTaskEditorModal';

const semana = () => ({
  id: 'week_test',
  meta: { dateRange: 'Del 15 al 20 de Septiembre de 2026' },
  trucks: [],
  schedule: {
    martes: { title: 'Martes 15', tasks: [
      { id: 'm1', text: 'Boda Ana y Luis - Carga de material', timeFrame: '09:00-10:00', assigned: [], completed: false },
      { id: 'm2', text: 'Boda Eva y Pau - Supervisión', timeFrame: '10:00-11:00', assigned: [], completed: false },
      { id: 'm3', text: 'Recoger material Alquileres Norte', timeFrame: '11:00-12:00', assigned: [], completed: false },
    ] },
  },
  saturdaySpecial: { weddings: [] },
  sundayMonday: { title: 'D/L', tasks: [] },
});

let guardado;
beforeEach(() => {
  guardado = null;
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

describe('AdminTaskEditorModal — tarea de varios eventos', () => {
  it('los chips añaden y quitan eventos de una tarea, unidos con " + ", y se guardan', () => {
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={[]} onSaveWeekData={(w) => { guardado = w; }} />);

    // La tercera tarea (sin evento) pasa a ser de las dos bodas.
    const eventInputs = screen.getAllByPlaceholderText('Dejar vacío si es una Tarea General');
    expect(eventInputs).toHaveLength(3);
    const tercera = eventInputs[2].closest('div.flex.flex-col.gap-2');
    const chip = (nombre) => Array.from(tercera.querySelectorAll('button[aria-pressed]')).find(b => b.textContent === nombre);

    fireEvent.click(chip('Boda Ana y Luis'));
    fireEvent.click(chip('Boda Eva y Pau'));
    expect(eventInputs[2].value).toBe('Boda Ana y Luis + Boda Eva y Pau');
    expect(chip('Boda Ana y Luis').getAttribute('aria-pressed')).toBe('true');

    // Quitar uno lo deja con un solo evento.
    fireEvent.click(chip('Boda Ana y Luis'));
    expect(eventInputs[2].value).toBe('Boda Eva y Pau');

    fireEvent.click(chip('Boda Ana y Luis'));
    fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));
    expect(guardado.schedule.martes.tasks[2].text).toBe('Boda Eva y Pau + Boda Ana y Luis - Recoger material Alquileres Norte');
  });

  it('ofrece las tres categorías generales junto a los eventos ya usados', () => {
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={[]} onSaveWeekData={() => {}} />);
    const nombres = Array.from(document.querySelectorAll('button[aria-pressed]')).map(b => b.textContent);
    for (const n of ['Logística Preparación', 'Logística Carga', 'Limpieza Eventos', 'Boda Ana y Luis', 'Boda Eva y Pau']) expect(nombres).toContain(n);
  });
});

describe('AdminTaskEditorModal — pax por evento', () => {
  it('se anotan los pax de cada boda y se guardan en la semana; vaciarlos los quita', () => {
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={[]} onSaveWeekData={(w) => { guardado = w; }} />);

    fireEvent.change(screen.getByLabelText('Pax de Boda Ana y Luis'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Pax de Boda Eva y Pau'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Pax de Boda Eva y Pau'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));

    expect(guardado.events).toEqual([{ name: 'Boda Ana y Luis', pax: 150 }]);
  });

  it('las categorías generales no piden pax', () => {
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={[]} onSaveWeekData={() => {}} />);
    expect(screen.queryByLabelText('Pax de Logística Carga')).not.toBeInTheDocument();
  });
});

describe('AdminTaskEditorModal — tareas anteriores al formato (evento en el campo event)', () => {
  const legado = () => ({
    ...semana(),
    events: [{ name: 'Boda Ana y Luis', pax: 100 }],
    schedule: { martes: { title: 'Martes 15', tasks: [{ id: 'm1', text: 'Recoger sillas Proveedor', event: 'Logística Preparación', timeFrame: '11:00-12:00', assigned: [], completed: false }] } },
  });

  it('BUG evitado: tocar un chip NO reescribe el texto de la tarea (desligaba sus fichajes): cambia solo el campo event', () => {
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={legado()} workersList={[]} onSaveWeekData={(w) => { guardado = w; }} />);
    const entrada = screen.getByPlaceholderText('Dejar vacío si es una Tarea General');
    expect(entrada.value).toBe('Logística Preparación'); // muestra el evento del campo
    const contenedor = entrada.closest('div.flex.flex-col.gap-2');
    fireEvent.click(Array.from(contenedor.querySelectorAll('button[aria-pressed]')).find(b => b.textContent === 'Logística Preparación')); // quitarlo
    fireEvent.click(Array.from(contenedor.querySelectorAll('button[aria-pressed]')).find(b => b.textContent === 'Boda Ana y Luis')); // ponerlo
    fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));

    const tarea = guardado.schedule.martes.tasks[0];
    expect(tarea.text).toBe('Recoger sillas Proveedor'); // el texto NO cambia
    expect(tarea.event).toBe('Boda Ana y Luis');
  });

  it('editar la descripción de una de estas tareas cambia el texto pero no le mete el evento delante', () => {
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={legado()} workersList={[]} onSaveWeekData={(w) => { guardado = w; }} />);
    fireEvent.change(screen.getByPlaceholderText(/Carga de camión y montaje/), { target: { value: 'Recoger sillas nuevas' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));
    expect(guardado.schedule.martes.tasks[0]).toMatchObject({ text: 'Recoger sillas nuevas', event: 'Logística Preparación' });
  });
});

describe('AdminTaskEditorModal — el evento también se elige el sábado y en domingo/lunes', () => {
  const conFinDeSemana = () => ({
    ...semana(),
    saturdaySpecial: { title: 'Sábado', weddings: [{ location: 'Finca Sur', truck: 'Camión Gula', details: 'Montaje', timeFrame: '10:00-12:00', assigned: [] }] },
    sundayMonday: { title: 'D/L', tasks: [
      { id: 'sl1', text: 'Devolver sillas', timeFrame: '09:30-10:30', targetDay: 'Lunes', assigned: [] },
      { id: 'sl2', text: 'Limpieza de vajilla', event: 'Limpieza Eventos', timeFrame: '10:00-12:00', assigned: [] },
    ] },
  });
  const abrir = () => render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={conFinDeSemana()} workersList={[]} onSaveWeekData={(w) => { guardado = w; }} />);
  const guardar = () => fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));
  const botonDe = (seccion, nombre) => Array.from(seccion.querySelectorAll('button[aria-pressed]')).find(b => b.textContent === nombre);

  it('BUG evitado: en domingo/lunes no se podía decir de qué evento es una tarea (solo había el texto)', () => {
    abrir();
    const cola = document.getElementById('editor-day-sundayMonday');
    const campos = cola.querySelectorAll('input[aria-label="Evento"]');
    expect(campos).toHaveLength(2);
    // La primera no tenía evento: al elegirlo, el texto pasa a "EVENTO - Tarea".
    fireEvent.click(botonDe(campos[0].closest('div.flex.flex-col.gap-2'), 'Boda Ana y Luis'));
    // La segunda lo lleva en su campo `event`: se cambia ahí y su texto no se toca.
    fireEvent.click(botonDe(campos[1].closest('div.flex.flex-col.gap-2'), 'Boda Eva y Pau'));
    guardar();
    const [primera, segunda] = guardado.sundayMonday.tasks;
    expect(primera.text).toBe('Boda Ana y Luis - Devolver sillas');
    expect(primera.targetDay).toBe('Lunes');
    expect(segunda).toMatchObject({ text: 'Limpieza de vajilla', event: 'Limpieza Eventos + Boda Eva y Pau' });
  });

  it('BUG evitado: el sábado tampoco: ahora el evento se guarda en su campo, sin tocar lo demás', () => {
    abrir();
    const sabado = document.getElementById('editor-day-sabado');
    const campo = sabado.querySelector('input[aria-label="Evento"]');
    expect(campo).not.toBeNull();
    expect(sabado.querySelector('textarea[aria-label="Descripción de la tarea"]')).toHaveValue('Montaje');
    fireEvent.click(botonDe(campo.closest('div').parentElement, 'Boda Ana y Luis'));
    guardar();
    expect(guardado.saturdaySpecial.weddings[0]).toMatchObject({ location: 'Finca Sur', details: 'Montaje', event: 'Boda Ana y Luis' });
  });
});

describe('AdminTaskEditorModal — vehículo y persona nuevos desde la tarea', () => {
  it('añadir un vehículo desde el selector lo mete en la flota de la semana y se guarda con ella', () => {
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={[]} onSaveWeekData={(w) => { guardado = w; }} />);
    const selector = screen.getAllByRole('combobox').find(s => [...s.options].some(o => /Añadir vehículo/.test(o.textContent)));
    fireEvent.change(selector, { target: { value: '__nuevo_vehiculo__' } });
    const campo = screen.getByLabelText('Nombre del vehículo nuevo');
    fireEvent.change(campo, { target: { value: 'Furgoneta B' } });
    fireEvent.keyDown(campo, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));
    expect(guardado.trucks).toEqual([{ name: 'Furgoneta B', tag: 'PROPIO', status: 'Operativo' }]);
  });

  it('«+ Nueva persona» llama a onAddWorker (la misma función de Gestionar equipo) y asigna a la tarea; sin onAddWorker no sale', () => {
    const onAddWorker = vi.fn();
    const equipo = [{ name: 'Ana', role: 'Conductora', avatar: '🚚' }];
    const { unmount } = render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={equipo} onSaveWeekData={(w) => { guardado = w; }} onAddWorker={onAddWorker} />);
    fireEvent.click(screen.getAllByText('+ Nueva persona')[0]);
    fireEvent.change(screen.getByLabelText('Nombre de la persona nueva'), { target: { value: 'Marcos' } });
    fireEvent.keyDown(screen.getByLabelText('Nombre de la persona nueva'), { key: 'Enter' });
    expect(onAddWorker).toHaveBeenCalledWith(expect.objectContaining({ name: 'Marcos' }));
    fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));
    expect(guardado.schedule.martes.tasks[0].assigned).toContain('Marcos');
    unmount();
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={equipo} onSaveWeekData={() => {}} />);
    expect(screen.queryByText('+ Nueva persona')).toBeNull();
  });
});


describe('AdminTaskEditorModal — atajos a la flota y al equipo', () => {
  it('«Flota» abre la flota de la semana que se edita y lo que se añade se guarda con la semana', () => {
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={[]} onSaveWeekData={(w) => { guardado = w; }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Gestionar la flota de esta semana' }));
    expect(screen.getByText(/se guardan con la semana al pulsar Guardar/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Añadir Camión/i }));
    expect(guardado).toBeNull(); // todavía no: va con la semana
    fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));
    expect(guardado.trucks).toHaveLength(1);
  });

  it('«Equipo» abre Gestionar equipo (lo pone App); sin esa función no sale', () => {
    const onGestionarEquipo = vi.fn();
    const { unmount } = render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={[]} onSaveWeekData={() => {}} onGestionarEquipo={onGestionarEquipo} />);
    fireEvent.click(screen.getByRole('button', { name: 'Gestionar el equipo' }));
    expect(onGestionarEquipo).toHaveBeenCalledTimes(1);
    unmount();
    render(<AdminTaskEditorModal isOpen onClose={() => {}} activeWeekData={semana()} workersList={[]} onSaveWeekData={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Gestionar el equipo' })).toBeNull();
  });
});

it('BUG evitado: conserva el editor abierto si el guardado no se confirma', async () => {
  const cerrar = vi.fn();
  const guardar = vi.fn().mockResolvedValue(undefined);
  render(<AdminTaskEditorModal isOpen onClose={cerrar} activeWeekData={semana()} onSaveWeekData={guardar} />);
  fireEvent.click(screen.getByRole('button', { name: /Guardar y Actualizar Planning/ }));
  expect(await screen.findByText(/No se guardaron los cambios/)).toBeInTheDocument();
  expect(cerrar).not.toHaveBeenCalled();
});
