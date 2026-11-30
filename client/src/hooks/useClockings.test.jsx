import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, screen, waitFor } from '../test/render';

vi.mock('../data/apiService', () => ({
  saveClockEntryToAPI: vi.fn(),
  updateClockEntryInAPI: vi.fn().mockResolvedValue(true),
  deleteClockEntryInAPI: vi.fn().mockResolvedValue(true),
  restoreClockEntryInAPI: vi.fn().mockResolvedValue(true),
  vaciarPapeleraEnAPI: vi.fn().mockResolvedValue({ ok: true, borrados: 2 }),
}));

import { useClockings } from './useClockings';
import { deleteClockEntryInAPI, updateClockEntryInAPI, saveClockEntryToAPI } from '../data/apiService';

const f = (id, extra = {}) => ({ id, workerName: 'Ana', type: 'entrada', timestamp: '2026-09-20T08:00:00.000Z', ...extra });
const montar = (fichajes, marcar) => {
  localStorage.setItem('gula_clock_entries_v1', JSON.stringify(fichajes));
  return renderHook(() => useClockings(marcar));
};

describe('useClockings', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    saveClockEntryToAPI.mockResolvedValue({ id: 'guardado' });
  });

  it('BUG evitado: borrar varios seguidos los deja todos en la papelera (antes solo quedaba el último)', async () => {
    const { result } = montar([f('a'), f('b'), f('c')]);
    const { handleDeleteClockEntry } = result.current; // los dos con los fichajes del mismo render
    await act(async () => { await Promise.all([handleDeleteClockEntry('a'), handleDeleteClockEntry('b')]); });
    expect(result.current.deletedClockEntries.map(e => e.id)).toEqual(['a', 'b']);
    expect(JSON.parse(localStorage.getItem('gula_clock_entries_v1')).filter(e => e.deleted)).toHaveLength(2);
  });

  it('mueve varios a la papelera de una vez (la revisión de fichajes)', async () => {
    const { result } = montar([f('a'), f('b'), f('c')]);
    await act(async () => { await result.current.handleDeleteClockEntries(['a', 'c']); });
    expect(deleteClockEntryInAPI).toHaveBeenCalledTimes(2);
    expect(result.current.activeClockEntries.map(e => e.id)).toEqual(['b']);
  });

  it('vaciar la papelera quita lo borrado y dice cuántos se han borrado para siempre', async () => {
    const { result } = montar([f('a', { deleted: true }), f('b', { deleted: true }), f('c')]);
    act(() => { result.current.handleVaciarPapelera(); });
    await waitFor(() => expect(result.current.clockEntries.map(e => e.id)).toEqual(['c']));
    expect(await screen.findByText('Papelera vaciada: 2 fichajes borrados para siempre.')).toBeTruthy();
  });

  it('«Está bien» en un turno largo marca su entrada como revisada en el servidor', async () => {
    const { result } = montar([f('a')]);
    await act(async () => { await result.current.handleMarcarRevisado(result.current.clockEntries[0]); });
    expect(updateClockEntryInAPI).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', revisado: true }));
    expect(result.current.clockEntries[0].revisado).toBe(true);
  });

  it('BUG evitado: «Marcar como completada» (fichaje de tarea con su taskRef) marca la tarea en el planning (antes solo se guardaba el fichaje y la tarea seguía pendiente)', async () => {
    const marcar = vi.fn();
    const { result } = montar([f('e', { taskName: 'JORNADA' })], marcar);
    const taskRef = { dayKey: 'miercoles', taskIndex: 1, weekId: 'week_1', taskId: 'mi2', taskText: 'Evento - Carga' };
    act(() => { result.current.handleClockEntryCreated(f('x', { type: 'fichaje', taskName: 'Evento - Carga', taskRef })); });
    await waitFor(() => expect(marcar).toHaveBeenCalledTimes(1));
    expect(marcar).toHaveBeenCalledWith(taskRef);
  });

  it('un fichaje sin tarea concreta (sin taskRef), una entrada o una salida de jornada no marcan nada', () => {
    const marcar = vi.fn();
    const { result } = montar([f('e', { taskName: 'JORNADA' })], marcar);
    act(() => { result.current.handleClockEntryCreated(f('x', { type: 'fichaje', taskName: 'Algo libre' })); });
    act(() => { result.current.handleClockEntryCreated(f('y', { type: 'entrada' })); });
    act(() => { result.current.handleClockEntryCreated(f('z', { type: 'salida' })); });
    expect(marcar).not.toHaveBeenCalled();
  });

  it('al fichar la salida de un turno con su tarea (entrada con taskRef) se marca, como siempre', async () => {
    const marcar = vi.fn();
    const taskRef = { dayKey: 'martes', taskIndex: 0, weekId: 'week_1', taskId: 'm1', taskText: 'Evento - Carga' };
    const { result } = montar([f('e', { taskRef })], marcar);
    act(() => { result.current.handleClockEntryCreated(f('s', { type: 'salida', timestamp: '2026-09-20T12:00:00.000Z' })); });
    await waitFor(() => expect(marcar).toHaveBeenCalledWith(taskRef));
  });

  it('BUG evitado: en StrictMode la salida marca su tarea UNA vez (antes se marcaba dentro del actualizador de estado, que React ejecuta dos veces)', async () => {
    const marcar = vi.fn();
    const taskRef = { dayKey: 'martes', taskIndex: 0, weekId: 'week_1', taskId: 'm1', taskText: 'Evento - Carga' };
    localStorage.setItem('gula_clock_entries_v1', JSON.stringify([f('e', { taskRef })]));
    const { result } = renderHook(() => useClockings(marcar), { reactStrictMode: true });
    act(() => { result.current.handleClockEntryCreated(f('s', { type: 'salida', timestamp: '2026-09-20T12:00:00.000Z' })); });
    await waitFor(() => expect(marcar).toHaveBeenCalledTimes(1));
    expect(result.current.clockEntries.map(e => e.id)).toEqual(['e', 's']);
  });

  it('activeClockEntries y deletedClockEntries no cambian de referencia si no cambian los fichajes', () => {
    const { result, rerender } = montar([f('a'), f('b', { deleted: true })]);
    const { activeClockEntries, deletedClockEntries } = result.current;
    rerender();
    expect(result.current.activeClockEntries).toBe(activeClockEntries);
    expect(result.current.deletedClockEntries).toBe(deletedClockEntries);
  });

  it('si el servidor exige el enlace personal y este móvil no lo tiene, el fichaje se quita y se avisa', async () => {
    saveClockEntryToAPI.mockResolvedValueOnce({ rechazado: 'Para fichar usa tu enlace personal: pídeselo al administrador.' });
    const { result } = montar([]);
    act(() => { result.current.handleClockEntryCreated(f('nuevo')); });
    expect(await screen.findByText(/No se ha fichado\. Para fichar usa tu enlace personal/)).toBeTruthy();
    expect(result.current.clockEntries).toEqual([]);
  });

  it('BUG evitado: una salida rechazada no completa su tarea en el cuadrante', async () => {
    saveClockEntryToAPI.mockResolvedValueOnce({ rechazado: 'Para fichar usa tu enlace personal.' });
    const marcar = vi.fn();
    const taskRef = { dayKey: 'martes', taskIndex: 0, weekId: 'week_1', taskId: 'm1' };
    const { result } = montar([f('entrada', { taskRef })], marcar);
    act(() => { result.current.handleClockEntryCreated(f('salida', { type: 'salida' })); });

    expect(await screen.findByText(/No se ha fichado/)).toBeTruthy();
    expect(marcar).not.toHaveBeenCalled();
    expect(result.current.clockEntries.map(e => e.id)).toEqual(['entrada']);
  });

  it('BUG evitado: editar un fichaje no le quita lo que la ventana de edición no toca (taskRef, firmado, revisado)', async () => {
    const taskRef = { day: 'tuesday', index: 0, weekId: 'week_1', taskId: 'm1', taskText: 'Boda A - Carga' };
    const { result } = montar([f('a', { taskRef, firmado: true, revisado: true })]);
    // Lo que manda AdminClockEditModal: el fichaje rehecho con crearFichaje, sin esos campos.
    const editado = { id: 'a', workerName: 'Ana', type: 'entrada', timestamp: '2026-09-20T09:00:00.000Z', editedByAdmin: true };
    await act(async () => { await result.current.handleUpdateClockEntry(editado); });
    expect(result.current.clockEntries[0]).toMatchObject({ timestamp: '2026-09-20T09:00:00.000Z', editedByAdmin: true, taskRef, firmado: true, revisado: true });
  });

  it('otra tarifa para varios fichajes: solo viaja la tarifa y en pantalla cambian los que se guardaron', async () => {
    const { result } = montar([f('a', { rate: 10, firmado: true }), f('b', { rate: 10 }), f('c', { rate: 10 })]);
    updateClockEntryInAPI.mockResolvedValueOnce(true).mockResolvedValueOnce(null); // el segundo falla
    let todos;
    await act(async () => { todos = await result.current.handleCambiarTarifa(['a', 'b'], 12); });
    expect(updateClockEntryInAPI.mock.calls.map(c => c[0])).toEqual([{ id: 'a', rate: 12 }, { id: 'b', rate: 12 }]);
    expect(todos).toBe(false);
    expect(result.current.clockEntries.map(e => e.rate)).toEqual([12, 10, 10]);
    expect(result.current.clockEntries[0].firmado).toBe(true);
  });
});
