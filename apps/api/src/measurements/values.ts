import { BadRequestException } from '@nestjs/common';
import { TemplateField } from './catalog';

export type Unit = 'INCH' | 'CM';
export interface InputValue { key?: string; label?: string; value: number }
export interface ResolvedValue { fieldKey: string; label: string; value: number; isCustom: boolean; position: number }
const MAX: Record<Unit, number> = { INCH: 120, CM: 305 };

export const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);

/** Checks submitted values against the garment template and returns rows ready to store. All problems are reported together. */
export function resolveValues(template: TemplateField[], unit: Unit, input: InputValue[]): ResolvedValue[] {
  const problems: string[] = [];
  const byKey = new Map(template.map((f) => [f.key, f]));
  const seen = new Set<string>();
  const rows: ResolvedValue[] = [];
  let custom = 0;
  for (const v of input) {
    if (!(v.value > 0) || v.value > MAX[unit]) { problems.push(`${v.key ?? v.label ?? 'value'}: must be between 0 and ${MAX[unit]} ${unit === 'INCH' ? 'inches' : 'cm'}`); continue; }
    const tf = v.key ? byKey.get(v.key) : undefined;
    let key: string, label: string, isCustom: boolean;
    if (tf) { key = tf.key; label = tf.label; isCustom = false; }
    else {
      const l = v.label?.trim();
      if (!l) { problems.push(`${v.key ?? 'field'}: not part of this garment's template; custom fields need a label`); continue; }
      const s = slug(l);
      if (!s) { problems.push(`custom label "${l}" must contain letters or digits`); continue; }
      key = `custom_${s}`; label = l; isCustom = true;
    }
    if (seen.has(key)) { problems.push(`${label}: given more than once`); continue; }
    seen.add(key);
    rows.push({ fieldKey: key, label, value: v.value, isCustom, position: isCustom ? 1000 + custom++ : template.findIndex((f) => f.key === key) });
  }
  for (const f of template) if (f.required && !seen.has(f.key)) problems.push(`${f.label} is required`);
  if (problems.length) throw new BadRequestException({ message: 'Invalid measurements', problems });
  return rows.sort((a, b) => a.position - b.position);
}

export function convert(value: number, from: Unit, to: Unit): number {
  if (from === to) return value;
  return Math.round((from === 'INCH' ? value * 2.54 : value / 2.54) * 100) / 100;
}
export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
