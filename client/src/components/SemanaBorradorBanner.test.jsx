import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import SemanaBorradorBanner from './SemanaBorradorBanner';

const semana = { meta: { status: 'Borrador', avisos: ['Evento X: sin hora en el calendario', 'Falta gente el martes'] } };

describe('SemanaBorradorBanner', () => {
  it('avisa de que es un borrador y lista los avisos del generador', () => {
    render(<SemanaBorradorBanner week={semana} adminUnlocked onAceptar={() => {}} />);
    expect(screen.getByText(/Semana en BORRADOR/)).toBeInTheDocument();
    expect(screen.getByText('Evento X: sin hora en el calendario')).toBeInTheDocument();
    expect(screen.getByText('Falta gente el martes')).toBeInTheDocument();
  });

  it('el admin puede aceptar, ver/modificar borrador y regenerar', async () => {
    const aceptar = vi.fn(); const revisar = vi.fn(); const regenerar = vi.fn();
    render(<SemanaBorradorBanner week={semana} adminUnlocked onAceptar={aceptar} onRevisar={revisar} onRegenerar={regenerar} />);
    fireEvent.click(screen.getByRole('button', { name: /Ver y modificar borrador/ }));
    fireEvent.click(screen.getByRole('button', { name: /Regenerar desde el calendario/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Regenerar desde el calendario/ }).then(() => screen.getByRole('button', { name: /Aceptar y activar/ })));
    expect(aceptar).toHaveBeenCalledTimes(1);
    expect(revisar).toHaveBeenCalledTimes(1);
    expect(regenerar).toHaveBeenCalledTimes(1);
  });

  it('quien no es admin no ve botones, solo el motivo', () => {
    render(<SemanaBorradorBanner week={semana} adminUnlocked={false} onAceptar={() => {}} onRegenerar={() => {}} />);
    expect(screen.queryByRole('button', { name: /Aceptar y activar/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Solo un administrador puede aceptarla/)).toBeInTheDocument();
  });

  it('sin avisos no pinta la lista', () => {
    render(<SemanaBorradorBanner week={{ meta: { status: 'Borrador' } }} adminUnlocked onAceptar={() => {}} />);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
});

it('regenera con las personas elegidas y guarda solo al aplicar', async () => {
  const propuesta = { ...semana };
  const regenerar = vi.fn().mockResolvedValue({ actual: semana, propuesta });
  const guardar = vi.fn().mockResolvedValue({ success: true });
  render(<SemanaBorradorBanner week={semana} adminUnlocked equipo={[{ name: 'Ana', role: 'Conductor' }]}
    onRegenerar={regenerar} onGuardarRegenerado={guardar} />);
  fireEvent.click(screen.getByRole('button', { name: 'Elegir personas' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ana' }));
  fireEvent.click(screen.getByRole('button', { name: /Regenerar desde el calendario/ }));
  expect(regenerar).toHaveBeenCalledWith({ personasElegidas: ['Ana'], maxPersonasLogistica: 0 });
  expect(guardar).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Aplicar', exact: true }));
  expect(guardar).toHaveBeenCalledWith(propuesta);
  expect(await screen.findByText('Borrador regenerado y guardado.')).toBeInTheDocument();
});

it('BUG evitado: si la semana cambia durante la revisión, la propuesta no se puede aplicar', async () => {
  const inicial = { ...semana, updatedAt: 'v1' };
  const guardar = vi.fn();
  const regenerar = vi.fn().mockResolvedValue({ actual: inicial, propuesta: inicial });
  const pintar = week => <SemanaBorradorBanner week={week} adminUnlocked onRegenerar={regenerar} onGuardarRegenerado={guardar} />;
  const { rerender } = render(pintar(inicial));
  fireEvent.click(screen.getByRole('button', { name: /Regenerar desde el calendario/ }));
  await screen.findByRole('button', { name: 'Aplicar', exact: true });
  rerender(pintar({ ...inicial, updatedAt: 'v2' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/La semana cambió/);
  expect(screen.queryByRole('button', { name: 'Aplicar', exact: true })).not.toBeInTheDocument();
  expect(guardar).not.toHaveBeenCalled();
});
