import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, normalize, resolve, sep } from 'node:path';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { DetectedFile, FileKind, validateUpload } from './file-validation';

export interface StoredFile {
  key: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
}

/** Storage driver contract — swap the local driver for S3/MinIO/etc. without touching callers. */
export interface StorageDriver {
  put(key: string, data: Buffer, mimeType: string): Promise<void>;
  remove(key: string): Promise<void>;
  publicUrl(key: string): string;
}

class LocalDiskDriver implements StorageDriver {
  private readonly root: string;
  constructor(dir: string, private readonly baseUrl: string) {
    this.root = resolve(dir);
  }
  private pathFor(key: string): string {
    const full = resolve(join(this.root, normalize(key)));
    if (!full.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return full;
  }
  async put(key: string, data: Buffer): Promise<void> {
    const full = this.pathFor(key);
    await mkdir(resolve(full, '..'), { recursive: true });
    await writeFile(full, data, { mode: 0o640 });
  }
  async remove(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
  publicUrl(key: string): string {
    return `${this.baseUrl.replace(/\/$/, '')}/${key}`;
  }
}

@Injectable()
export class StorageService {
  private readonly driver: StorageDriver;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.driver = new LocalDiskDriver(config.storage.localDir, config.storage.publicBaseUrl);
  }

  get localRoot(): string {
    return resolve(this.config.storage.localDir);
  }

  /** Validates (magic bytes, MIME, size) and stores an uploaded file under a random name. */
  async storeUpload(
    folder: 'posters' | 'movie-media' | 'banners' | 'avatars' | 'branding',
    file: { buffer: Buffer; mimetype: string; size: number } | undefined,
    allowed: FileKind[] = ['image'],
  ): Promise<StoredFile> {
    const detected: DetectedFile = validateUpload(file, allowed, this.config.storage);
    const key = `${folder}/${randomUUID()}.${detected.ext}`;
    await this.driver.put(key, file!.buffer, detected.mime);
    return { key, url: this.driver.publicUrl(key), mimeType: detected.mime, sizeBytes: file!.size };
  }

  async remove(key?: string | null): Promise<void> {
    if (key) await this.driver.remove(key).catch(() => undefined);
  }
}
