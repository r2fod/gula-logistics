import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../../../test/render';
import ExportarFichajes from './ExportarFichajes';
import { descargarArchivo } from '../../../data/enlaces';
import { pairShiftsFromEntries } from '../../../data/shiftCalculations';

vi.mock('../../../data/enlaces', async (original) => ({ ...(await original()), descargarArchivo: vi.fn() }));

const f = (id, workerName, type, dia, h) => ({ id, workerName, type, timestamp: new Date(2026, 9, dia, h).toISOString(), taskName: 'Boda Uno - Carga', rate: 10, isPayroll: false });
const { shifts } = pairShiftsFromEntries([f('1', 'Ana', 'entrada', 6, 9), f('2', 'Ana', 'salida', 6, 14), f('3', 'Luis', 'entrada', 7, 9), f('4', 'Luis', 'salida', 7, 12)]);
const abrir = (props = {}) => {
  render(<ExportarFichajes turnos={shifts} turnosAbiertos={{}} fichas={[{ name: 'Ana Gula', breakdown: [], currentBalance: 0 }]} equipo={[{ name: 'Ana', rate: 10 }, { name: 'Luis', rate: 10 }]} semanas={{}} {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Exportar' }));
};

describe('ExportarFichajes', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 9, 21, 12)); descargarArchivo.mockClear(); });
  afterEach(() => vi.useRealTimers());

  it('enseña las cifras de todos y cambia al elegir a una persona', () => {
    abrir();
    expect(screen.getByText(/^8\sh$/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Trabajador'), { target: { value: 'Ana' } });
    expect(screen.getByText(/^5\sh$/)).toBeTruthy();
  });

  it('abre con la persona del filtro y descarga en Excel y en PDF', async () => {
    abrir({ personaInicial: 'Luis' });
    expect(screen.getByLabelText('Trabajador').value).toBe('Luis');
    fireEvent.click(screen.getByRole('button', { name: 'Descargar Excel' }));
    await waitFor(() => expect(descargarArchivo).toHaveBeenCalledWith(expect.any(Blob), 'Fichajes_luis_octubre_de_2026_2026-10-21.xlsx'), { timeout: 8000 });
    fireEvent.click(await screen.findByRole('button', { name: 'Descargar PDF' }));
    await waitFor(() => expect(descargarArchivo).toHaveBeenLastCalledWith(expect.any(Blob), 'Fichajes_luis_octubre_de_2026_2026-10-21.pdf'), { timeout: 8000 });
  }, 20000);

  it('sin nada en el periodo no deja descargar', () => {
    abrir({ turnos: [] });
    expect(screen.getByRole('button', { name: 'Descargar PDF' }).disabled).toBe(true);
  });
});
