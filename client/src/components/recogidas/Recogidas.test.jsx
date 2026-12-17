import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '../../test/render';
import RecogidasTrabajador from './RecogidasTrabajador';
import GestionRecogidas from './GestionRecogidas';

const lista = {
  id: 'lista-1', evento: 'Evento Jardín', fecha: '2026-12-04', permisos: { marcar: ['taxi'] },
  items: [
    { id: 'taxi', texto: 'Taxi de comida', responsable: 'Ana', imprescindible: true, lugar: 'Cocina', cantidad: '1', estado: 'pendiente' },
    { id: 'cajas', texto: 'Cajas térmicas', responsable: 'Luis', estado: 'recogido' },
  ],
};

describe('Recogidas', () => {
  it('confirma un artículo de una lista con un toque y muestra la sincronización pendiente', async () => {
    const mutar = vi.fn().mockResolvedValue(true);
    const { rerender } = render(<RecogidasTrabajador listas={[lista]} mutar={mutar} />);
    expect(screen.getAllByRole('button', { name: /recogido/i })).toHaveLength(1);
    const taxi = screen.getByText('Taxi de comida').closest('li');
    fireEvent.click(within(taxi).getByRole('button', { name: /recogido/i }));
    expect(mutar).toHaveBeenCalledWith('lista-1', expect.objectContaining({ accion: 'marcar', itemId: 'taxi', estado: 'recogido' }));
    rerender(<RecogidasTrabajador listas={[{ ...lista, items: [{ ...lista.items[0], estado: 'recogido', pendienteSync: true }] }]} mutar={mutar} />);
    expect(await screen.findByText(/pendiente de enviar/i)).toBeInTheDocument();
  });

  it('avisa de lo imprescindible que falta y evita aprobar antes de confirmarlo', () => {
    render(<GestionRecogidas listas={[{ ...lista, permisos: { aprobar: true } }]} equipo={[]} mutar={vi.fn()} />);
    expect(screen.getByText(/falta taxi de comida/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dar visto bueno' })).toBeDisabled();
  });

  it('permite publicar una recogida imprescindible con un responsable del evento', async () => {
    const mutar = vi.fn().mockResolvedValue(true);
    render(<GestionRecogidas listas={[{ ...lista, items: [], permisos: { gestionar: true } }]} mutar={mutar}
      equipo={[{ name: 'Ana' }, { name: 'Luis' }]}
      eventos={[{ evento: lista.evento, fecha: lista.fecha, asignados: ['Ana'] }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Añadir recogida' }));
    fireEvent.click(screen.getByRole('button', { name: /usar.*taxi de comida/i }));
    expect(screen.getByLabelText('Qué hay que recoger')).toHaveValue('Taxi de comida');
    expect(screen.getByLabelText('Imprescindible para el visto bueno')).toBeChecked();
    const responsable = screen.getByLabelText('Quién lo recoge');
    expect(within(responsable).queryByRole('option', { name: 'Luis' })).not.toBeInTheDocument();
    fireEvent.change(responsable, { target: { value: 'Ana' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar recogida' }));
    await waitFor(() => expect(mutar).toHaveBeenCalledWith(lista.id, {
      accion: 'agregar', item: { id: expect.any(String), texto: 'Taxi de comida', cantidad: '', lugar: '', imprescindible: true, responsable: 'Ana' },
    }));
    await waitFor(() => expect(screen.queryByLabelText('Qué hay que recoger')).not.toBeInTheDocument());
  });

  it('el supervisor puede dar el visto bueno al confirmar lo imprescindible', () => {
    const mutar = vi.fn().mockResolvedValue(true);
    const confirmada = { ...lista, items: lista.items.map(item => ({ ...item, estado: 'recogido' })), permisos: { aprobar: true } };
    render(<RecogidasTrabajador listas={[confirmada]} mutar={mutar} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dar visto bueno' }));
    expect(mutar).toHaveBeenCalledWith(lista.id, { accion: 'aprobar' });
  });

  it('administración corrige o quita una recogida mal apuntada', async () => {
    const mutar = vi.fn().mockResolvedValue(true);
    render(<GestionRecogidas listas={[{ ...lista, permisos: { gestionar: true } }]} mutar={mutar} equipo={[{ name: 'Ana' }, { name: 'Luis' }]} eventos={[{ evento: lista.evento, fecha: lista.fecha, asignados: ['Luis'] }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Editar Taxi de comida' }));
    expect(screen.getByLabelText('Quién lo recoge')).toHaveValue('Ana'); // aunque ya no esté asignada
    fireEvent.change(screen.getByLabelText('Qué hay que recoger'), { target: { value: 'Furgoneta de comida' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(mutar).toHaveBeenCalledWith(lista.id, {
      accion: 'editar', itemId: 'taxi', item: { texto: 'Furgoneta de comida', cantidad: '1', lugar: 'Cocina', responsable: 'Ana', imprescindible: true },
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Quitar Cajas térmicas' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar' }));
    await waitFor(() => expect(mutar).toHaveBeenCalledWith(lista.id, { accion: 'quitar', itemId: 'cajas' }));
  });
});
