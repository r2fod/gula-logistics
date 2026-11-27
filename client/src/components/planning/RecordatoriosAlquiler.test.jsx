import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '../../test/render';
import RecordatoriosAlquiler from './RecordatoriosAlquiler';

it('agrupa la furgoneta y el generador por producción, y deja el camión en su boda', async () => {
  const semana = { meta: { eventosParaAlquiler: [
    { nombre: 'Rodaje Faro', tipo: 'produccion' },
    { nombre: 'Boda Sur', tipo: 'boda', pax: 81 },
  ] } };
  const onGuardar = vi.fn().mockResolvedValue({ success: true });
  render(<RecordatoriosAlquiler semana={semana} onGuardar={onGuardar} />);

  const rodaje = within(screen.getByRole('article', { name: 'Rodaje Faro' }));
  const boda = within(screen.getByRole('article', { name: 'Boda Sur' }));
  expect(rodaje.getAllByRole('combobox')).toHaveLength(2);
  expect(boda.getAllByRole('combobox')).toHaveLength(1);
  expect(boda.getByText('81 pax')).toBeInTheDocument();
  fireEvent.change(rodaje.getByRole('combobox', { name: /generador/ }), { target: { value: 'innecesario' } });
  await vi.waitFor(() => expect(onGuardar).toHaveBeenCalledWith({ meta: {
    ...semana.meta, alquileresRevisados: { 'generador:rodaje faro': 'innecesario' },
  } }));
  await vi.waitFor(() => expect(rodaje.getByRole('combobox', { name: /generador/ })).toBeEnabled());
});
