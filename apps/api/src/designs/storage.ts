import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { join, resolve } from 'path';
import { APP_ENV, AppEnv } from '../config/env';

export const KEY_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
export type ImageType = { mime: string; ext: 'jpg' | 'png' | 'webp' };

/** Identifies an image by its content (magic bytes), never by the client-supplied name or content-type. */
export function sniffImage(b: Buffer): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

@Injectable()
export class FileStorage {
  private dir: string;
  constructor(@Inject(APP_ENV) env: AppEnv) { this.dir = resolve(env.uploadDir); }

  /** Keys are random server-generated names; anything else is refused before touching the filesystem. */
  private path(key: string) {
    if (!KEY_RE.test(key)) throw new Error('Invalid storage key');
    return join(this.dir, key);
  }
  async save(data: Buffer, ext: string): Promise<string> {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o750 });
    const key = `${randomBytes(16).toString('hex')}.${ext}`;
    await fs.writeFile(this.path(key), data, { flag: 'wx', mode: 0o640 });
    return key;
  }
  read(key: string) { return fs.readFile(this.path(key)); }
  async remove(key: string) { await fs.rm(this.path(key), { force: true }); }
}
