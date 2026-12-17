import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText, TriangleAlert } from 'lucide-react';
import Boton from '../../ui/Boton';
import CabeceraModal from '../../ui/CabeceraModal';
import { Campo, Selector } from '../../ui/Campo';
import Modal from '../../ui/Modal';
import SelectorPeriodo from '../financiero/SelectorPeriodo';
import { descargarArchivo } from '../../../data/enlaces';
import { formatearEuros, formatearHoras } from '../../../data/formatoFinanciero';
import { informeDeFichajes, nombreDelInforme } from '../../../data/informeFichajes';
import { personaDelFichaje } from '../../../data/nombresTrabajadores';
import { moverPeriodo, rangoDePeriodo } from '../../../data/periodosFinancieros';

const TODOS = '__todos';

const Cifra = ({ titulo, valor, destacada = false }) => (
  <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-2.5 text-center">
    <p className="text-[11px] text-slate-400">{titulo}</p>
    <p className={`mt-0.5 break-words text-sm font-extrabold tabular-nums sm:text-base ${destacada ? 'text-amber-400' : 'text-white'}`}>{valor}</p>
  </div>
);

// Ventana para sacar los fichajes en Excel o PDF: de todo el equipo o de una persona, y del
// periodo que se elija, con las cifras a la vista antes de descargar. exceljs y jsPDF solo
// se cargan al pulsar. `personaInicial`: la del filtro de la pestaña, si hay una puesta.
function VentanaExportar({ onCerrar, turnos, turnosAbiertos, fichas, equipo, semanas, personaInicial }) {
  const nombresEquipo = equipo.map(w => w.name);
  const deFichaje = (nombre) => personaDelFichaje(nombresEquipo, nombre) || nombre;
  const [persona, setPersona] = useState(personaInicial ? deFichaje(personaInicial) : TODOS);
  const [modo, setModo] = useState('mes');
  const [ancla, setAncla] = useState(() => new Date());
  const [estado, setEstado] = useState(null); // null | 'xlsx' | 'pdf' (generando) | { error }

  const personas = [...new Set([...nombresEquipo, ...turnos.map(t => deFichaje(t.workerName)), ...(persona === TODOS ? [] : [persona])])].sort((a, b) => a.localeCompare(b, 'es'));
  const rango = useMemo(() => rangoDePeriodo(modo, ancla, semanas), [modo, ancla, semanas]);
  const informe = useMemo(
    () => informeDeFichajes({ turnos, turnosAbiertos, fichas, equipo, rango, persona: persona === TODOS ? null : persona }),
    [turnos, turnosAbiertos, fichas, equipo, rango, persona]
  );
  const { totales, avisos } = informe;
  const vacio = !informe.personas.some(p => p.turnos.length || p.apuntes.length || p.saldo);
  const generando = estado === 'xlsx' || estado === 'pdf';

  const descargar = async (extension) => {
    if (generando) return;
    setEstado(extension);
    try {
      const actual = { ...informe, generado: new Date() };
      const blob = extension === 'xlsx'
        ? await (await import('../../../data/excelFichajes')).excelDeFichajes(actual)
        : (await import('../../../data/pdfFichajesDoc')).pdfDeFichajes(actual);
      descargarArchivo(blob, nombreDelInforme(actual, extension));
      setEstado(null);
    } catch (err) {
      setEstado({ error: `No se pudo generar el archivo: ${err?.message || 'error desconocido'}` });
    }
  };

  return (
    <Modal onCerrar={onCerrar} ancho="2xl">
      <CabeceraModal icono={Download} tono="emerald" compacta titulo="Exportar fichajes" subtitulo="Horas trabajadas y lo que se debe, en Excel o PDF" className="mb-5" />
      <div className="space-y-4">
        <Campo etiqueta="Trabajador">
          <Selector value={persona} onChange={(e) => setPersona(e.target.value)} acento="emerald">
            <option value={TODOS}>Todos los trabajadores</option>
            {personas.map(p => <option key={p} value={p}>{p}</option>)}
          </Selector>
        </Campo>
        <SelectorPeriodo
          modo={modo}
          etiqueta={rango.etiqueta}
          onCambiarModo={setModo}
          onAnterior={() => setAncla(moverPeriodo(modo, ancla, -1))}
          onSiguiente={() => setAncla(moverPeriodo(modo, ancla, 1))}
          siguienteDeshabilitado={!!rango.hasta && rango.hasta > new Date()}
        />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Cifra titulo="Horas" valor={formatearHoras(totales.horas)} />
          <Cifra titulo="Importe fichado" valor={formatearEuros(totales.importeTurnos)} />
          <Cifra titulo="Pagado" valor={formatearEuros(totales.pagado)} />
          <Cifra titulo="Se debe a hoy" valor={formatearEuros(persona === TODOS ? totales.aPagar : totales.saldo)} destacada />
        </div>
        {avisos.map(a => (
          <p key={a} className="flex items-start gap-2 text-xs text-amber-200">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" /> <span className="min-w-0">{a}</span>
          </p>
        ))}
        {vacio && <p role="status" className="text-xs text-slate-400">No hay nada que exportar en este periodo.</p>}
        {estado?.error && <p role="alert" className="text-xs text-rose-300">{estado.error}</p>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Boton onClick={() => descargar('xlsx')} disabled={vacio || generando} className="min-h-11 text-sm">
            <FileSpreadsheet className="h-4 w-4 text-emerald-400" aria-hidden="true" /> {estado === 'xlsx' ? 'Generando…' : 'Descargar Excel'}
          </Boton>
          <Boton onClick={() => descargar('pdf')} disabled={vacio || generando} className="min-h-11 text-sm">
            <FileText className="h-4 w-4 text-rose-400" aria-hidden="true" /> {estado === 'pdf' ? 'Generando…' : 'Descargar PDF'}
          </Boton>
        </div>
      </div>
    </Modal>
  );
}

export default function ExportarFichajes(props) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Boton onClick={() => setAbierto(true)} className="py-2.5 text-xs">
        <Download className="h-4 w-4" aria-hidden="true" /> Exportar
      </Boton>
      {abierto && <VentanaExportar {...props} onCerrar={() => setAbierto(false)} />}
    </>
  );
}
