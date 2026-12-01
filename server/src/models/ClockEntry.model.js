import mongoose from 'mongoose';

// Referencia a la tarea real del planning (día + índice en schedule[day].tasks)
// que este fichaje de entrada abrió — al fichar la salida correspondiente,
// el cliente la usa para marcar esa tarea como completada sola.
const TaskRefSchema = new mongoose.Schema({
  dayKey: { type: String, required: true },
  taskIndex: { type: Number, required: true },
  // Para encontrar la tarea aunque el día se reordene (refDeTareaFichada en el
  // cliente). Sin declararlos, Mongo los tiraba al guardar.
  weekId: { type: String },
  taskId: { type: String },
  taskText: { type: String }
}, { _id: false });

const ClockEntrySchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  workerName: { type: String, required: true, index: true },
  role: { type: String, default: '' },
  isPayroll: { type: Boolean, default: false },
  rate: { type: Number }, // la de su ficha del equipo; sin ella, la por defecto de la base (TeamRoster.tarifas)
  type: { type: String, enum: ['entrada', 'salida', 'pausa_inicio', 'pausa_fin', 'fichaje'], required: true },
  timestamp: { type: String, required: true },
  timeFormatted: { type: String, default: '' },
  dateFormatted: { type: String, default: '' },
  taskName: { type: String, default: 'Jornada Operativa' },
  note: { type: String, default: '' },
  durationHours: { type: Number, default: 0 },
  earnings: { type: Number, default: 0 },
  status: { type: String, default: 'completado' },
  deleted: { type: Boolean, default: false },
  // Turno largo que un admin ya revisó y dio por bueno: deja de avisar.
  revisado: { type: Boolean },
  // Llegó con el enlace personal de esa persona (cabecera X-Enlace). Lo pone el servidor.
  firmado: { type: Boolean },
  // Cuándo llegó el fichaje al servidor (lo pone el servidor, no el móvil) y si la hora
  // que traía iba por delante de ese momento: una entrada «de antes de llegar». La cola
  // sin conexión solo atrasa, nunca adelanta, así que adelantada = a revisar.
  recibidoEn: { type: String },
  horaAdelantada: { type: Boolean },
  taskRef: TaskRefSchema
}, {
  timestamps: true
});

// Para la sincronización por cambios (GET /api/clock?desde=).
ClockEntrySchema.index({ updatedAt: 1 });

export const ClockEntry = mongoose.models.ClockEntry || mongoose.model('ClockEntry', ClockEntrySchema);
