import { PrismaClient } from '@prisma/client';

export type Category = 'GENTS' | 'LADIES';
export type TemplateField = { key: string; label: string; required: boolean };

export const GARMENTS: Record<string, { category: Category; label: string }> = {
  SHIRT: { category: 'GENTS', label: 'Shirt' }, PANT: { category: 'GENTS', label: 'Pant' }, COAT: { category: 'GENTS', label: 'Coat' },
  SUIT: { category: 'GENTS', label: 'Suit' }, WAISTCOAT: { category: 'GENTS', label: 'Waistcoat' }, BLAZER: { category: 'GENTS', label: 'Blazer' },
  KURTA: { category: 'GENTS', label: 'Kurta' }, DAURA_SURUWAL: { category: 'GENTS', label: 'Daura Suruwal' }, DHAKA_TOPI: { category: 'GENTS', label: 'Dhaka Topi' },
  BLOUSE: { category: 'LADIES', label: 'Blouse' }, KURTI: { category: 'LADIES', label: 'Kurti' }, SALWAR: { category: 'LADIES', label: 'Salwar' },
  KAMEEZ: { category: 'LADIES', label: 'Kameez' }, LEHENGA: { category: 'LADIES', label: 'Lehenga' }, CHOLI: { category: 'LADIES', label: 'Choli' },
  GOWN: { category: 'LADIES', label: 'Gown' }, SAREE_BLOUSE: { category: 'LADIES', label: 'Saree Blouse' }, FROCK: { category: 'LADIES', label: 'Frock' },
  DRESS: { category: 'LADIES', label: 'Dress' }, JACKET: { category: 'LADIES', label: 'Jacket' },
};
export const GARMENT_CODES = Object.keys(GARMENTS);

export const LABELS: Record<string, string> = {
  shoulder: 'Shoulder', chest: 'Chest', bust: 'Bust', waist: 'Waist', hip: 'Hip', neck: 'Neck', sleeve: 'Sleeve', armhole: 'Armhole',
  length: 'Length', inseam: 'Inseam', thigh: 'Thigh', knee: 'Knee', bottom: 'Bottom', cuff: 'Cuff', head: 'Head circumference',
};
/** "chest!" marks a field as required. */
const t = (...keys: string[]): TemplateField[] =>
  keys.map((k) => { const required = k.endsWith('!'); const key = required ? k.slice(0, -1) : k; return { key, label: LABELS[key], required }; });

const TOP_GENTS = t('neck', 'shoulder!', 'chest!', 'waist', 'hip', 'sleeve!', 'cuff', 'armhole', 'length!');
const JACKET_GENTS = t('shoulder!', 'chest!', 'waist', 'hip', 'sleeve!', 'armhole', 'neck', 'length!');
const BLOUSE = t('shoulder!', 'bust!', 'waist!', 'armhole', 'sleeve!', 'neck', 'length!');
const LONG_TOP_LADIES = t('shoulder!', 'bust!', 'waist!', 'hip!', 'sleeve', 'armhole', 'neck', 'length!');

export const SYSTEM_TEMPLATES: Record<string, TemplateField[]> = {
  SHIRT: TOP_GENTS,
  PANT: t('waist!', 'hip!', 'thigh', 'knee', 'bottom', 'inseam!', 'length!'),
  COAT: JACKET_GENTS,
  SUIT: t('shoulder!', 'chest!', 'waist!', 'hip', 'neck', 'sleeve!', 'armhole', 'length!', 'inseam!', 'thigh', 'knee', 'bottom'),
  WAISTCOAT: t('shoulder!', 'chest!', 'waist!', 'neck', 'armhole', 'length!'),
  BLAZER: JACKET_GENTS,
  KURTA: t('shoulder!', 'chest!', 'waist', 'hip', 'sleeve!', 'neck', 'armhole', 'length!', 'bottom'),
  DAURA_SURUWAL: t('neck', 'shoulder', 'chest!', 'waist!', 'hip', 'sleeve', 'armhole', 'length!', 'inseam', 'thigh', 'knee', 'bottom'),
  DHAKA_TOPI: t('head!'),
  BLOUSE, CHOLI: BLOUSE, SAREE_BLOUSE: BLOUSE,
  KURTI: LONG_TOP_LADIES, KAMEEZ: LONG_TOP_LADIES, GOWN: LONG_TOP_LADIES, DRESS: LONG_TOP_LADIES, FROCK: LONG_TOP_LADIES,
  SALWAR: t('waist!', 'hip!', 'thigh', 'knee', 'bottom!', 'length!'),
  LEHENGA: t('waist!', 'hip!', 'length!'),
  JACKET: t('shoulder!', 'bust!', 'waist', 'hip', 'sleeve!', 'armhole', 'neck', 'length!'),
};

const KEY_RE = /^[a-z][a-z0-9_]{0,29}$/;
/** Validates the field list of a (company) template. Throws a plain Error with a readable message. */
export function validateTemplateFields(fields: unknown): TemplateField[] {
  if (!Array.isArray(fields) || fields.length < 1 || fields.length > 40) throw new Error('fields must be a list of 1-40 entries');
  const seen = new Set<string>();
  return fields.map((raw) => {
    const f = raw as Partial<TemplateField>;
    if (!f || typeof f.key !== 'string' || !KEY_RE.test(f.key)) throw new Error(`invalid field key: ${JSON.stringify(f?.key)}`);
    if (f.key.startsWith('custom_')) throw new Error('keys starting with "custom_" are reserved for per-customer custom fields');
    if (typeof f.label !== 'string' || !f.label.trim() || f.label.length > 40) throw new Error(`invalid label for ${f.key}`);
    if (seen.has(f.key)) throw new Error(`duplicate field key: ${f.key}`);
    seen.add(f.key);
    return { key: f.key, label: f.label.trim(), required: f.required === true };
  });
}

/** Idempotent: keeps built-in templates in sync with the code on every start. */
export async function ensureSystemTemplates(db: Pick<PrismaClient, 'measurementTemplate'>) {
  for (const [garmentType, fields] of Object.entries(SYSTEM_TEMPLATES)) {
    const existing = await db.measurementTemplate.findFirst({ where: { companyId: null, garmentType, isSystem: true } });
    if (existing) await db.measurementTemplate.update({ where: { id: existing.id }, data: { fields, name: `${GARMENTS[garmentType].label} (standard)` } });
    else await db.measurementTemplate.create({ data: { companyId: null, garmentType, isSystem: true, name: `${GARMENTS[garmentType].label} (standard)`, fields } });
  }
}
