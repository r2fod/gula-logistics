import { fechaLocal } from '../../data/fechasSemana';

const formatoFecha = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
const formatoHora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });

export const fechaDeRecogida = fecha => fecha ? formatoFecha.format(fechaLocal(fecha)) : '';
export const horaDeMarca = marca => marca ? formatoHora.format(new Date(marca)) : '';
export const recogidaConfirmada = item => item.estado === 'recogido' && !item.pendienteSync;
export const listaRevisable = items => items.length > 0 && items.every(item => !item.imprescindible || recogidaConfirmada(item));
