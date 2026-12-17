import { useCallback, useEffect, useRef, useState } from 'react';
import { authHeaders, tokenTrabajador } from '../data/accesos';
import { API_BASE, fetchConLimite } from '../data/servidor';

const INTERVALO_MS = 20000;
const ESTADO_INICIAL = { listas: [], cargando: true, error: '' };

function leerLocal(clave, defecto) {
  try { return JSON.parse(localStorage.getItem(clave)) ?? defecto; }
  catch { return defecto; }
}

function guardarLocal(clave, valor) {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
    return true;
  } catch { return false; }
}

async function pedir(ruta, headers, cuerpo) {
  const res = await fetchConLimite(`${API_BASE}/recogidas${ruta}`, cuerpo ? {
    method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
  } : { headers }, 10000);
  const datos = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Error(datos?.error || 'No se pudieron guardar o cargar las recogidas.'), { estado: res.status });
  }
  return datos;
}

function overlay(listas, pendientes) {
  return listas.map(lista => ({
    ...lista,
    items: lista.items.map(item => pendientes.some(p => p.id === lista.id && p.cambio.itemId === item.id)
      ? { ...item, pendienteSync: true } : item),
  }));
}

export function useRecogidas({ weekId, trabajador, activo = true }) {
  const [estado, fijarEstado] = useState(ESTADO_INICIAL);
  const operacion = useRef(false);
  const clave = trabajador ? `gula_recogidas_v1:${weekId}:${trabajador}` : null;
  const cola = `${clave}:cola`;
  const token = trabajador && tokenTrabajador(trabajador);
  const habilitado = !!(activo && weekId && (!trabajador || token));

  const cabeceras = useCallback(() => trabajador ? { 'X-Enlace': token } : authHeaders(), [trabajador, token]);
  const leer = useCallback(async () => {
    const datos = await pedir(`?weekId=${encodeURIComponent(weekId)}`, cabeceras());
    const listas = datos?.listas || [];
    if (clave) guardarLocal(clave, listas);
    return listas;
  }, [weekId, cabeceras, clave]);

  useEffect(() => {
    if (!habilitado) return;
    let vigente = true;
    const refrescar = async () => {
      if (operacion.current || document.hidden) return;
      operacion.current = true;
      let error = '';
      try {
        let listas = await leer();
        if (clave) {
          for (const p of leerLocal(cola, [])) {
            const lista = listas.find(l => l.id === p.id);
            const item = lista?.items.find(i => i.id === p.cambio.itemId);
            try {
              if (!item || item.estado !== p.estadoAnterior || item.confirmadoEn !== p.confirmadoEn) {
                if (item?.estado !== p.cambio.estado || (item.nota || '') !== (p.cambio.nota || '')) {
                  error = 'Una recogida pendiente cambió. Revisa la lista y vuelve a confirmarla.';
                }
              } else {
                await pedir(`/${encodeURIComponent(p.id)}`, cabeceras(), { ...p.cambio, marcadoEn: p.marcadoEn, revision: lista.revision });
                listas = await leer();
              }
              guardarLocal(cola, leerLocal(cola, []).filter(q => q.id !== p.id || q.cambio.itemId !== p.cambio.itemId));
            } catch (fallo) {
              // Sin permiso todavía: puede faltar por llegar su fichaje, que también esperaba
              // red. Se guarda y se reintenta; el servidor la rechaza a las 48 h.
              if (fallo.estado === 403 && p.marcadoEn) {
                error = 'Hay una recogida sin enviar: se reintentará al registrarse tu fichaje.';
                continue;
              }
              if (fallo.estado && fallo.estado < 500 && ![409, 429].includes(fallo.estado)) {
                error = fallo.message;
                guardarLocal(cola, leerLocal(cola, []).filter(q => q.id !== p.id || q.cambio.itemId !== p.cambio.itemId));
              }
              break;
            }
          }
        }
        if (vigente) fijarEstado({ listas, cargando: false, error });
      } catch (fallo) {
        const sinPermiso = [401, 403].includes(fallo.estado);
        if (sinPermiso && clave) guardarLocal(clave, []);
        if (vigente) fijarEstado({
          listas: clave && !sinPermiso ? leerLocal(clave, []) : [],
          cargando: false,
          error: fallo.estado ? fallo.message : 'Sin conexión con las recogidas.',
        });
      } finally {
        operacion.current = false;
      }
    };
    refrescar();
    const reloj = setInterval(refrescar, INTERVALO_MS);
    window.addEventListener('online', refrescar);
    document.addEventListener('visibilitychange', refrescar);
    return () => {
      vigente = false;
      clearInterval(reloj);
      window.removeEventListener('online', refrescar);
      document.removeEventListener('visibilitychange', refrescar);
    };
  }, [habilitado, leer, clave, cola, cabeceras]);

  const mutar = async (id, cambio) => {
    if (!habilitado) return false;
    if (operacion.current) {
      fijarEstado(previo => ({ ...previo, error: 'Actualizando recogidas. Inténtalo en un momento.' }));
      return false;
    }
    operacion.current = true;
    const lista = estado.listas.find(l => l.id === id);
    try {
      const datos = await pedir(`/${encodeURIComponent(id)}`, cabeceras(), { ...cambio, weekId, revision: lista?.revision });
      const listas = [...estado.listas.filter(l => l.id !== id), datos.lista];
      if (clave) guardarLocal(clave, listas);
      fijarEstado({ listas, cargando: false, error: '' });
      return true;
    } catch (fallo) {
      const item = lista?.items.find(i => i.id === cambio.itemId);
      if (clave && item && cambio.accion === 'marcar' && (!fallo.estado || fallo.estado >= 500 || fallo.estado === 429)) {
        const pendientes = leerLocal(cola, []).filter(p => p.id !== id || p.cambio.itemId !== item.id);
        const guardado = guardarLocal(cola, [...pendientes, { id, cambio, estadoAnterior: item.estado, confirmadoEn: item.confirmadoEn, marcadoEn: new Date().toISOString() }]);
        fijarEstado(previo => ({ ...previo, error: guardado ? '' : 'No se pudo guardar en este móvil. Reinténtalo con conexión.' }));
        return guardado;
      }
      const recargar = [401, 403, 409].includes(fallo.estado);
      const listas = recargar ? await leer().catch(error => {
        if (![401, 403].includes(error.estado)) return estado.listas;
        if (clave) guardarLocal(clave, []);
        return [];
      }) : estado.listas;
      fijarEstado({ listas, cargando: false, error: fallo.estado ? fallo.message : 'Sin conexión. Vuelve a intentarlo.' });
      return false;
    } finally {
      operacion.current = false;
    }
  };

  return {
    ...estado,
    listas: habilitado ? overlay(estado.listas, clave ? leerLocal(cola, []) : []) : [],
    habilitado,
    mutar,
  };
}
