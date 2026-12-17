import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useRecogidas } from './useRecogidas';

vi.mock('../data/accesos', () => ({
  authHeaders: () => ({}),
  tokenTrabajador: nombre => nombre === 'Ana' ? 'enlace-de-prueba' : null,
}));

const lista = {
  id: 'lista1', revision: 1,
  items: [{ id: 'item1', estado: 'pendiente', confirmadoEn: null }],
};

function respuesta(datos) {
  return { ok: true, json: async () => datos };
}

describe('useRecogidas', () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('solo consulta las recogidas de un trabajador con enlace personal', () => {
    vi.stubGlobal('fetch', vi.fn());
    const { result } = renderHook(() => useRecogidas({ weekId: 'w1', trabajador: 'Eva' }));
    expect(result.current.habilitado).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('conserva una confirmación sin conexión y envía la revisión vigente al volver', async () => {
    const confirmada = { ...lista, revision: 3, items: [{ ...lista.items[0], estado: 'recogido' }] };
    const peticion = vi.fn()
      .mockResolvedValueOnce(respuesta({ listas: [lista] }))
      .mockRejectedValueOnce(new TypeError('Sin conexión'))
      .mockResolvedValueOnce(respuesta({ listas: [{ ...lista, revision: 2 }] }))
      .mockResolvedValueOnce(respuesta({ lista: confirmada }))
      .mockResolvedValueOnce(respuesta({ listas: [confirmada] }));
    vi.stubGlobal('fetch', peticion);
    const { result } = renderHook(() => useRecogidas({ weekId: 'w1', trabajador: 'Ana' }));
    await waitFor(() => expect(result.current.listas).toHaveLength(1));

    await act(async () => {
      expect(await result.current.mutar('lista1', { accion: 'marcar', itemId: 'item1', estado: 'recogido' })).toBe(true);
    });
    expect(result.current.listas[0].items[0]).toMatchObject({ pendienteSync: true, estado: 'pendiente' });

    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(result.current.listas[0].items[0]).toEqual(confirmada.items[0]));
    expect(peticion.mock.calls[3][1].headers['X-Enlace']).toBe('enlace-de-prueba');
    expect(JSON.parse(peticion.mock.calls[3][1].body)).toMatchObject({ revision: 2, estado: 'recogido', marcadoEn: expect.any(String) });
  });

  it('BUG evitado: una marca en cola que el servidor aún no admite (falta su fichaje) no se pierde', async () => {
    const rechazo = { ok: false, status: 403, json: async () => ({ error: 'Sin turno' }) };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(respuesta({ listas: [lista] }))
      .mockRejectedValueOnce(new TypeError('Sin conexión'))
      .mockResolvedValueOnce(respuesta({ listas: [lista] }))
      .mockResolvedValueOnce(rechazo));
    const { result } = renderHook(() => useRecogidas({ weekId: 'w1', trabajador: 'Ana' }));
    await waitFor(() => expect(result.current.listas).toHaveLength(1));
    await act(async () => { await result.current.mutar('lista1', { accion: 'marcar', itemId: 'item1', estado: 'recogido' }); });
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(result.current.error).toMatch(/se reintentará/));
    expect(result.current.listas[0].items[0].pendienteSync).toBe(true);
    expect(JSON.parse(localStorage.getItem('gula_recogidas_v1:w1:Ana:cola'))).toHaveLength(1);
  });
});
