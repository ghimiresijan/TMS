import { BadRequestException } from '@nestjs/common';
import { GARMENTS, GARMENT_CODES, SYSTEM_TEMPLATES, validateTemplateFields } from './catalog';
import { convert, escapeHtml, resolveValues, slug } from './values';
import { KEY_RE, sniffImage } from '../designs/storage';

describe('garment catalog', () => {
  it('has all 20 garments from the brief, split 9 gents / 11 ladies', () => {
    expect(GARMENT_CODES).toHaveLength(20);
    expect(GARMENT_CODES.filter((c) => GARMENTS[c].category === 'GENTS')).toHaveLength(9);
    expect(GARMENT_CODES.filter((c) => GARMENTS[c].category === 'LADIES')).toHaveLength(11);
  });
  it.each(GARMENT_CODES)('%s has a valid template with at least one required field', (code) => {
    const fields = SYSTEM_TEMPLATES[code];
    expect(fields).toBeDefined();
    expect(() => validateTemplateFields(fields)).not.toThrow();
    expect(fields.some((f) => f.required)).toBe(true);
    expect(fields.every((f) => f.label)).toBe(true);
  });
});

describe('validateTemplateFields', () => {
  it.each([[[]], ['x'], [[{ key: 'Chest', label: 'C' }]], [[{ key: 'a', label: '' }]], [[{ key: 'a', label: 'A' }, { key: 'a', label: 'B' }]], [[{ key: 'custom_x', label: 'X' }]]])('rejects %j', (f) =>
    expect(() => validateTemplateFields(f)).toThrow());
  it('normalises required to boolean', () => expect(validateTemplateFields([{ key: 'chest', label: ' Chest ' }])).toEqual([{ key: 'chest', label: 'Chest', required: false }]));
});

describe('resolveValues', () => {
  const tpl = SYSTEM_TEMPLATES.SHIRT;
  const ok = [{ key: 'shoulder', value: 17.5 }, { key: 'chest', value: 38 }, { key: 'sleeve', value: 25 }, { key: 'length', value: 29 }];
  it('accepts a complete set and orders by template position', () => {
    const r = resolveValues(tpl, 'INCH', [...ok].reverse());
    expect(r.map((x) => x.fieldKey)).toEqual(['shoulder', 'chest', 'sleeve', 'length']);
  });
  it('adds custom fields with a derived key, after template fields', () => {
    const r = resolveValues(tpl, 'INCH', [{ label: 'Shoulder Pad!', value: 1 }, ...ok]);
    expect(r[r.length - 1]).toMatchObject({ fieldKey: 'custom_shoulder_pad', label: 'Shoulder Pad!', isCustom: true });
  });
  it('reports every problem at once', () => {
    try { resolveValues(tpl, 'INCH', [{ key: 'chest', value: 500 }, { key: 'bogus', value: 3 }]); fail('should throw'); }
    catch (e) {
      const body = (e as BadRequestException).getResponse() as { problems: string[] };
      expect(body.problems.length).toBeGreaterThanOrEqual(4); // chest range, bogus unknown, shoulder/sleeve/length missing
    }
  });
  it('rejects duplicates, zero/negative and values beyond the unit limit', () => {
    expect(() => resolveValues(tpl, 'INCH', [...ok, { key: 'chest', value: 40 }])).toThrow();
    expect(() => resolveValues(tpl, 'INCH', [{ ...ok[0], value: 0 }, ...ok.slice(1)])).toThrow();
    expect(() => resolveValues(tpl, 'INCH', [{ ...ok[0], value: 121 }, ...ok.slice(1)])).toThrow();
    expect(() => resolveValues(tpl, 'CM', [{ ...ok[0], value: 121 }, ...ok.slice(1)])).not.toThrow(); // 121 cm is fine
  });
  it('rejects a custom label that has no letters or digits', () => expect(() => resolveValues(tpl, 'INCH', [{ label: '!!!', value: 1 }, ...ok])).toThrow());
  it('a template key beats a supplied label (labels cannot be spoofed)', () => {
    const r = resolveValues(tpl, 'INCH', ok.map((x) => (x.key === 'chest' ? { ...x, label: 'Hacked' } : x)));
    expect(r.find((x) => x.fieldKey === 'chest')?.label).toBe('Chest');
  });
});

describe('helpers', () => {
  it('converts units with 2-decimal rounding and round-trips closely', () => {
    expect(convert(38, 'INCH', 'CM')).toBe(96.52);
    expect(convert(96.52, 'CM', 'INCH')).toBe(38);
    expect(convert(10, 'CM', 'CM')).toBe(10);
  });
  it('slug is safe and bounded', () => { expect(slug('  Back  Width (cm) ')).toBe('back_width_cm'); expect(slug('x'.repeat(100))).toHaveLength(30); });
  it('escapeHtml neutralises markup', () => expect(escapeHtml(`<script>alert("x")</script>&'`)).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;'));
});

describe('image sniffing and storage keys', () => {
  it('recognises JPEG, PNG and WebP by content', () => {
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))?.ext).toBe('jpg');
    expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))?.ext).toBe('png');
    expect(sniffImage(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]))?.ext).toBe('webp');
  });
  it.each([Buffer.from('GIF89a'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('MZ\x90\x00'), Buffer.alloc(0), Buffer.from('%PDF-1.4')])('rejects non-image content %#', (b) =>
    expect(sniffImage(b)).toBeNull());
  it('storage keys only match server-generated names (no traversal)', () => {
    expect(KEY_RE.test('a'.repeat(32) + '.png')).toBe(true);
    for (const bad of ['../etc/passwd', '..%2f', 'a'.repeat(32) + '.svg', 'a'.repeat(32) + '.png/../x', '/abs/path.png', '']) expect(KEY_RE.test(bad)).toBe(false);
  });
});
