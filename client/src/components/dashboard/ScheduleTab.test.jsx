import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ScheduleTab from './ScheduleTab';

// Semana real de producción: martes 15 -> domingo 20, con el lunes 21 de cola.
const semana = (tasks) => ({
  id: 'week_test',
  meta: { dateRange: 'Del 15 al 20 de Septiembre de 2026' },
  trucks: [],
  schedule: {},
  saturdaySpecial: { weddings: [] },
  sundayMonday: { title: 'Domingo 20 & Lunes 21 — Logística Inversa y Limpieza', tasks },
});

const tareas = [
  { text: 'Recogida en finca', timeFrame: '15:00-17:00', targetDay: 'Domingo', assigned: ['Ana'], completed: false },
  { text: 'Devolución camión', timeFrame: '13:00-13:30', targetDay: 'Lunes', assigned: ['Ana'], completed: false },
  { text: 'Tarea sin día', timeFrame: '09:00-10:00', assigned: ['Ana'], completed: false },
];

const renderTab = (week) => render(<ScheduleTab activeWeekData={week} workersList={[]} onToggleTask={() => {}} onUpdateWeek={() => {}} />);
const cardOf = (text) => screen.getByText(text).closest('.rounded-2xl');

describe('ScheduleTab — bloque domingo/lunes', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('separa las tareas por "Día Específico" y aparte las que no tienen día', () => {
    vi.setSystemTime(new Date(2026, 8, 20, 12, 0));
    renderTab(semana(tareas));

    expect(screen.getByText('Domingo 20')).toBeInTheDocument();
    expect(screen.getByText('Lunes 21')).toBeInTheDocument();
    expect(screen.getByText('Sin día fijado (domingo o lunes)')).toBeInTheDocument();
  });

  it('BUG evitado (25/09): aunque haya pasado su hora, solo se tacha lo que alguien marcó', () => {
    vi.setSystemTime(new Date(2026, 8, 21, 20, 0)); // lunes por la noche: ya pasaron todas
    const conUnaHecha = tareas.map(t => (t.text === 'Recogida en finca' ? { ...t, completed: true } : t));
    renderTab(semana(conUnaHecha));

    expect(cardOf('Recogida en finca').className).toContain('line-through');
    expect(cardOf('Devolución camión').className).not.toContain('line-through');
    expect(cardOf('Tarea sin día').className).not.toContain('line-through');
  });

  it('una semana futura no tacha nada aunque hoy sea domingo por la noche', () => {
    vi.setSystemTime(new Date(2026, 8, 20, 20, 39));
    const futura = { ...semana(tareas), meta: { dateRange: 'Del 22 al 27 de Septiembre de 2026' } };
    renderTab(futura);

    for (const t of tareas) expect(cardOf(t.text).className).not.toContain('line-through');
  });

  it('sin tareas etiquetadas no se pintan grupos vacíos', () => {
    vi.setSystemTime(new Date(2026, 8, 20, 12, 0));
    renderTab(semana([tareas[2]]));

    expect(screen.queryByText('Domingo 20')).not.toBeInTheDocument();
    expect(screen.queryByText('Lunes 21')).not.toBeInTheDocument();
  });
});

describe('ScheduleTab — evento de cada tarea', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('una tarea "Evento - Tarea" muestra el evento como etiqueta y la tarea aparte; sin evento se ve tal cual', () => {
    vi.setSystemTime(new Date(2026, 8, 20, 12, 0));
    const week = semana([
      { text: 'Boda Ana y Luis - Descarga + Montaje Estructura', timeFrame: '09:00-11:00', targetDay: 'Domingo', assigned: ['Ana'], completed: false },
      { text: 'Recoger material sin evento', timeFrame: '12:00-13:00', targetDay: 'Domingo', assigned: ['Ana'], completed: false },
    ]);
    renderTab(week);

    expect(screen.getByText('Boda Ana y Luis')).toBeInTheDocument(); // etiqueta del evento
    expect(screen.getByText(/Descarga \+ Montaje Estructura/)).toBeInTheDocument();
    expect(screen.queryByText(/Boda Ana y Luis - Descarga/)).not.toBeInTheDocument(); // el " - " ya no se ve en bruto
    expect(screen.getByText('Recoger material sin evento')).toBeInTheDocument();
  });
});

describe('ScheduleTab — tarea de varios eventos', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('muestra una etiqueta por evento', () => {
    vi.setSystemTime(new Date(2026, 8, 20, 12, 0));
    renderTab(semana([{ text: 'Boda Ana y Luis + Boda Eva y Pau - Recoger material Alquileres Norte', timeFrame: '09:00-10:00', targetDay: 'Domingo', assigned: ['Ana'], completed: false }]));
    expect(screen.getByText('Boda Ana y Luis')).toBeInTheDocument();
    expect(screen.getByText('Boda Eva y Pau')).toBeInTheDocument();
    expect(screen.getByText(/Recoger material Alquileres Norte/)).toBeInTheDocument();
  });
});

describe('ScheduleTab — evento anotado aparte (planning anterior al formato)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('una tarea con task.event muestra su etiqueta y conserva su texto tal cual', () => {
    vi.setSystemTime(new Date(2026, 8, 20, 12, 0));
    renderTab(semana([{ text: 'Recoger material Alquileres Norte', event: 'Boda Ana y Luis + Boda Eva y Pau', timeFrame: '09:00-10:00', targetDay: 'Domingo', assigned: ['Ana'], completed: false }]));
    expect(screen.getByText('Boda Ana y Luis')).toBeInTheDocument();
    expect(screen.getByText('Boda Eva y Pau')).toBeInTheDocument();
    expect(screen.getByText(/Recoger material Alquileres Norte/)).toBeInTheDocument();
  });
});

describe('ScheduleTab — víspera (lunes anterior a la semana)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const previa = { name: 'Semana anterior', meta: { dateRange: 'Del 8 al 13 de Septiembre de 2026' } };
  const carga = { text: 'Evento Uno - Carga camión', timeFrame: '17:00-17:30', targetDay: 'Lunes', assigned: ['Ana'], completed: true };

  it('enseña el lunes con sus preparativos y dice en qué semana están guardados', () => {
    vi.setSystemTime(new Date(2026, 8, 21, 20, 0));
    render(<ScheduleTab activeWeekData={semana([])} workersList={[]} onToggleTask={() => {}} onUpdateWeek={() => {}} vispera={{ fecha: new Date(2026, 8, 14), semana: previa, tareas: [{ task: carga, idx: 0 }] }} />);
    expect(screen.getByText('Lunes 14')).toBeTruthy();
    expect(screen.getByText('Víspera')).toBeTruthy();
    expect(screen.getByText(/guardado en la Semana anterior/)).toBeTruthy();
    expect(screen.getByText(/Carga camión/)).toBeTruthy();
  });

  it('enseña quién fichó ese día y cuántas horas', () => {
    vi.setSystemTime(new Date(2026, 8, 21, 20, 0));
    render(<ScheduleTab activeWeekData={semana([])} workersList={[]} onToggleTask={() => {}} onUpdateWeek={() => {}} vispera={{ fecha: new Date(2026, 8, 14), semana: previa, tareas: [{ task: carga, idx: 0 }], fichados: [{ nombre: 'Ana', horas: 5.5 }, { nombre: 'Luis', horas: 2.5 }] }} />);
    expect(screen.getByText('Fichados ese día')).toBeTruthy();
    expect(screen.getByText('5,5 h')).toBeTruthy();
    expect(screen.getByText('2,5 h')).toBeTruthy();
  });

  it('sin víspera no pinta nada', () => {
    vi.setSystemTime(new Date(2026, 8, 21, 20, 0));
    render(<ScheduleTab activeWeekData={semana([])} workersList={[]} onToggleTask={() => {}} onUpdateWeek={() => {}} />);
    expect(screen.queryByText('Víspera')).toBeNull();
  });
});

describe('ScheduleTab — marcar tareas de sábado, domingo y lunes', () => {
  const conBodas = () => ({
    ...semana(tareas),
    saturdaySpecial: { title: 'Sábado — Eventos', weddings: [{ location: 'Finca Sur', truck: 'Camión Uno', timeFrame: '10:00 - 03:00', assigned: ['Ana'], completed: false }] },
  });

  it('BUG evitado: las tareas de domingo y lunes se marcan con un clic (antes salían bloqueadas y solo se podían marcar de martes a viernes)', () => {
    const onToggleTask = vi.fn();
    render(<ScheduleTab activeWeekData={semana(tareas)} workersList={[]} onToggleTask={onToggleTask} />);
    fireEvent.click(screen.getByText('Devolución camión'));
    expect(onToggleTask).toHaveBeenCalledWith('domingo', 1); // su posición real en sundayMonday.tasks, no la del grupo
  });

  it('BUG evitado: una boda del sábado se marca con un clic', () => {
    const onToggleTask = vi.fn();
    render(<ScheduleTab activeWeekData={conBodas()} workersList={[]} onToggleTask={onToggleTask} />);
    fireEvent.click(screen.getByText('Finca Sur'));
    expect(onToggleTask).toHaveBeenCalledWith('sabado', 0);
  });

  it('muestra los eventos del sábado en las mismas tarjetas que los otros días y conserva el vehículo', () => {
    const week = conBodas();
    week.saturdaySpecial.weddings[0] = { ...week.saturdaySpecial.weddings[0], event: 'Rodaje Faro', details: 'Preparar rodaje' };
    renderTab(week);
    expect(screen.queryByText('Día Clave')).not.toBeInTheDocument();
    expect(screen.getByText('Rodaje Faro')).toBeInTheDocument();
    expect(screen.getByText('Preparar rodaje').closest('li')).toHaveTextContent('Camión Uno');
  });

  it('también con el teclado (Enter y Espacio) y diciendo si está marcada', () => {
    const onToggleTask = vi.fn();
    render(<ScheduleTab activeWeekData={semana([{ ...tareas[0], completed: true }, tareas[1]])} workersList={[]} onToggleTask={onToggleTask} />);
    const hecha = screen.getByText('Recogida en finca').closest('[role="button"]');
    expect(hecha).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(hecha, { key: 'Enter' });
    fireEvent.keyDown(hecha, { key: ' ' });
    expect(onToggleTask).toHaveBeenCalledTimes(2);
  });

  it('sin función de marcar (solo lectura) no se pintan como botones', () => {
    render(<ScheduleTab activeWeekData={conBodas()} workersList={[]} />);
    expect(screen.queryByRole('button', { name: /Finca Sur/ })).toBeNull();
    expect(screen.getByText('Recogida en finca').closest('[role="button"]')).toBeNull();
  });

  it('BUG evitado: las tareas de martes a viernes se marcan con teclado y el filtro por trabajador ignora tildes', () => {
    const onToggleTask = vi.fn();
    const week = {
      ...semana([]),
      schedule: {
        martes: {
          title: 'Martes 15',
          tasks: [
            { text: 'Carga con tilde', timeFrame: '09:00-10:00', assigned: ['Ines'], completed: false },
            { text: 'Carga de otro', timeFrame: '10:00-11:00', assigned: ['Luis'], completed: false },
          ],
        },
      },
    };
    render(<ScheduleTab activeWeekData={week} workersList={[{ name: 'Inés', role: 'Conductora', avatar: '🚚', rate: 10 }]} onToggleTask={onToggleTask} />);
    const item = screen.getByText('Carga con tilde').closest('[role="button"]');
    expect(item).not.toBeNull();
    fireEvent.keyDown(item, { key: 'Enter' });
    expect(onToggleTask).toHaveBeenCalledWith('martes', 0);

    fireEvent.click(screen.getByRole('button', { name: /Inés/ }));
    expect(item.className).toContain('ring-amber-500');
    expect(screen.getByText('Carga de otro').closest('li').className).toContain('opacity-30');
  });
});
