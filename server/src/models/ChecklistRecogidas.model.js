import mongoose from 'mongoose';

const RecogidaSchema = new mongoose.Schema({
  id: { type: String, required: true },
  texto: { type: String, required: true },
  cantidad: { type: String, default: '' },
  lugar: { type: String, default: '' },
  responsable: { type: String, required: true },
  imprescindible: { type: Boolean, default: false },
  estado: { type: String, enum: ['pendiente', 'recogido', 'problema'], default: 'pendiente' },
  nota: { type: String, default: '' },
  confirmadoPor: { type: String, default: '' },
  confirmadoEn: { type: String, default: '' },
}, { _id: false });

const ChecklistRecogidasSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  weekId: { type: String, required: true, index: true },
  evento: { type: String, required: true },
  fecha: { type: String, required: true },
  titular: { type: String, required: true },
  suplente: { type: String, required: true },
  suplencia: { type: Boolean, default: false },
  revision: { type: Number, default: 0 },
  items: { type: [RecogidaSchema], default: [] },
  aprobacion: { type: new mongoose.Schema({ por: String, en: String }, { _id: false }), default: null },
}, { timestamps: true });

export const ChecklistRecogidas = mongoose.models.ChecklistRecogidas || mongoose.model('ChecklistRecogidas', ChecklistRecogidasSchema);
