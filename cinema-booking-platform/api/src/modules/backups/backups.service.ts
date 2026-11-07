import { Inject, Injectable, Logger } from '@nestjs/common';
import { BackupKind } from '@prisma/client';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { ROLES } from '../../common/constants/rbac';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { decryptFileToFile, encryptStreamToFile } from './backup-crypto';

interface Manifest {
  id: string;
  filename: string;
  kind: BackupKind;
  sizeBytes: number;
  checksum: string;
  createdAt: string;
  completedAt: string;
  createdById: string | null;
}

/**
 * Manual, encrypted PostgreSQL backups (pg_dump custom format + AES-256-GCM) with retention,
 * failure notifications, a pre-restore safety backup and post-restore verification.
 * Automated daily backups are intentionally not part of V1.
 */
@Injectable()
export class BackupsService {
  private readonly logger = new Logger(BackupsService.name);
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get dir() {
    return resolve(this.config.backups.dir);
  }

  private secret(): string {
    const key = this.config.backups.encryptionKey;
    if (!key || key.length < 32) throw AppError.unavailable('BACKUP_KEY_MISSING', 'BACKUP_ENCRYPTION_KEY (min 32 chars) must be configured');
    return key;
  }

  /** Connection details passed via PG* environment variables — the password never appears in argv. */
  private pgEnv() {
    const url = new URL(this.config.databaseUrl);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PGHOST: url.hostname,
      PGPORT: url.port || '5432',
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: url.pathname.replace(/^\//, ''),
    };
    const sslmode = url.searchParams.get('sslmode');
    if (sslmode) env.PGSSLMODE = sslmode;
    return env;
  }

  private run(cmd: string, args: string[], stdin?: 'ignore'): Promise<{ code: number; stderr: string }> {
    return new Promise((resolvePromise, reject) => {
      const child = spawn(cmd, args, { env: this.pgEnv(), stdio: [stdin ?? 'ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => resolvePromise({ code: code ?? 1, stderr }));
    });
  }

  /**
   * Writes a pg_restore TOC list without extension entries. With `--clean`, pg_restore would
   * otherwise DROP/CREATE extensions such as btree_gist, which only the extension owner (normally
   * the postgres superuser who installed it) may do — so restores failed for a regular
   * schema-owner role. The extension stays installed and the restored constraints keep using it.
   */
  private async restoreListWithoutExtensions(dumpPath: string): Promise<string> {
    const toc = await new Promise<string>((resolvePromise, reject) => {
      const child = spawn(this.config.backups.pgRestorePath, ['--list', dumpPath], { env: this.pgEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => (err += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolvePromise(out) : reject(new Error(`pg_restore --list exited with code ${code}: ${err.slice(0, 500)}`))));
    });
    // TOC lines look like "2; 3079 44530 EXTENSION - btree_gist" and "4321; 0 0 COMMENT - EXTENSION btree_gist".
    const kept = toc.split('\n').filter((line) => !/^\d+;\s+\d+\s+\d+\s+(EXTENSION|COMMENT\s+-\s+EXTENSION)\s/.test(line));
    const listPath = `${dumpPath}.list`;
    await writeFile(listPath, kept.join('\n'), { mode: 0o600 });
    return listPath;
  }

  private async sha256File(path: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
    return hash.digest('hex');
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw AppError.conflict('BACKUP_IN_PROGRESS', 'Another backup or restore is in progress');
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  list() {
    return this.prisma.backup.findMany({
      orderBy: { createdAt: 'desc' },
      include: { createdBy: { select: { name: true } }, restores: { orderBy: { startedAt: 'desc' }, take: 3 } },
    }).then((rows) => rows.map((r) => ({ ...r, sizeBytes: r.sizeBytes ? Number(r.sizeBytes) : null })));
  }

  create(actorId: string | null, kind: BackupKind = 'MANUAL') {
    return this.withLock(() => this.createUnlocked(actorId, kind));
  }

  private async createUnlocked(actorId: string | null, kind: BackupKind) {
    const secret = this.secret();
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${kind === 'MANUAL' ? 'backup' : 'pre-restore'}-${ts}-${randomUUID().slice(0, 8)}.dump.enc`;
    const path = join(this.dir, filename);
    const record = await this.prisma.backup.create({ data: { filename, kind, status: 'PENDING', createdById: actorId } });
    try {
      const child = spawn(this.config.backups.pgDumpPath, ['--format=custom', '--no-owner', '--no-privileges', '--compress=6'], {
        env: this.pgEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      const exit = new Promise<number>((res, rej) => {
        child.on('error', rej);
        child.on('close', (code) => res(code ?? 1));
      });
      await encryptStreamToFile(child.stdout, path, secret);
      const code = await exit;
      if (code !== 0) throw new Error(`pg_dump exited with code ${code}: ${stderr.slice(0, 500)}`);
      const { size } = await stat(path);
      const checksum = await this.sha256File(path);
      const completedAt = new Date();
      const manifest: Manifest = { id: record.id, filename, kind, sizeBytes: size, checksum, createdAt: record.createdAt.toISOString(), completedAt: completedAt.toISOString(), createdById: actorId };
      await writeFile(`${path}.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
      const done = await this.prisma.backup.update({ where: { id: record.id }, data: { status: 'COMPLETED', sizeBytes: BigInt(size), checksum, completedAt } });
      await this.audit.record({ action: kind === 'MANUAL' ? 'backup.create' : 'backup.pre_restore', entity: 'Backup', entityId: record.id, newValues: { filename, sizeBytes: size, checksum }, actorId });
      await this.applyRetention();
      return { ...done, sizeBytes: size };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await rm(path, { force: true });
      await this.prisma.backup.update({ where: { id: record.id }, data: { status: 'FAILED', error: error.slice(0, 1000) } });
      await this.audit.record({ action: 'backup.failed', entity: 'Backup', entityId: record.id, newValues: { filename, error: error.slice(0, 500) }, actorId });
      await this.notifyFailure(filename, error);
      this.logger.error({ msg: 'backup failed', filename, error });
      throw AppError.unavailable('BACKUP_FAILED', 'Backup failed; Super Admins have been notified');
    }
  }

  private async notifyFailure(filename: string, error: string) {
    const admins = await this.prisma.user.findMany({ where: { status: 'ACTIVE', roles: { some: { role: { code: ROLES.SUPER_ADMIN } } } }, select: { id: true } });
    for (const a of admins) await this.notifications.notify({ type: 'BACKUP_FAILED', userId: a.id, vars: { filename, error: error.slice(0, 300) } });
  }

  /** Keeps the newest N manual backups (and the newest 3 pre-restore backups). */
  async applyRetention() {
    const { retentionCount } = await this.settings.get('backups');
    for (const [kind, keep] of [['MANUAL', retentionCount], ['PRE_RESTORE', 3]] as const) {
      const old = await this.prisma.backup.findMany({ where: { kind, status: 'COMPLETED' }, orderBy: { createdAt: 'desc' }, skip: keep });
      for (const b of old) {
        await rm(join(this.dir, b.filename), { force: true });
        await rm(join(this.dir, `${b.filename}.json`), { force: true });
        await this.prisma.backup.delete({ where: { id: b.id } });
        await this.audit.record({ action: 'backup.retention_delete', entity: 'Backup', entityId: b.id, oldValues: { filename: b.filename }, actorId: null, actorLabel: 'system' });
      }
    }
  }

  async filePath(id: string) {
    const b = await this.prisma.backup.findUnique({ where: { id } });
    if (!b || b.status !== 'COMPLETED') throw AppError.notFound('BACKUP_NOT_FOUND', 'Backup not found');
    this.audit.recordAsync({ action: 'backup.download', entity: 'Backup', entityId: id });
    return { path: join(this.dir, b.filename), filename: b.filename };
  }

  /**
   * Restore: integrity check → automatic pre-restore safety backup → decrypt → pg_restore in a
   * single transaction → re-attach audit history and backup catalogue → verification.
   */
  restore(backupId: string, actorId: string) {
    return this.withLock(async () => {
      const backup = await this.prisma.backup.findUnique({ where: { id: backupId } });
      if (!backup || backup.status !== 'COMPLETED') throw AppError.notFound('BACKUP_NOT_FOUND', 'Backup not found');
      const path = join(this.dir, backup.filename);
      const checksum = await this.sha256File(path).catch(() => null);
      if (!checksum || checksum !== backup.checksum) throw AppError.conflict('BACKUP_CORRUPTED', 'Backup file is missing or its checksum does not match');

      const safety = await this.createUnlocked(actorId, 'PRE_RESTORE');
      const temp = join(this.dir, `.restore-${randomUUID()}.dump`);
      const startedAt = new Date();
      try {
        await decryptFileToFile(path, temp, this.secret());
        // Preserve the audit trail: logs written after the backup must survive the restore.
        await this.prisma.$executeRawUnsafe('DROP TABLE IF EXISTS audit_logs_restore_preserve');
        await this.prisma.$executeRawUnsafe('CREATE TABLE audit_logs_restore_preserve AS SELECT * FROM audit_logs');
        const listFile = await this.restoreListWithoutExtensions(temp);
        const { code, stderr } = await this.run(this.config.backups.pgRestorePath, [
          '--clean',
          '--if-exists',
          '--no-owner',
          '--no-privileges',
          '--single-transaction',
          `--use-list=${listFile}`,
          `--dbname=${this.pgEnv().PGDATABASE}`,
          temp,
        ]);
        if (code !== 0) throw new Error(`pg_restore exited with code ${code}: ${stderr.slice(0, 800)}`);
        await this.prisma.$executeRawUnsafe(`
          INSERT INTO audit_logs (id, "actorId", "actorLabel", action, entity, "entityId", "oldValues", "newValues", reason, ip, device, "createdAt")
          SELECT p.id, CASE WHEN EXISTS (SELECT 1 FROM users u WHERE u.id = p."actorId") THEN p."actorId" ELSE NULL END,
                 p."actorLabel", p.action, p.entity, p."entityId", p."oldValues", p."newValues", p.reason, p.ip, p.device, p."createdAt"
          FROM audit_logs_restore_preserve p
          WHERE NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.id = p.id)`);
        await this.prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('audit_logs','id'), GREATEST((SELECT COALESCE(MAX(id),1) FROM audit_logs), 1))`);
        await this.prisma.$executeRawUnsafe('DROP TABLE IF EXISTS audit_logs_restore_preserve');
        await this.reconcileCatalogue();
        const verification = await this.verify();
        const actorExists = await this.prisma.user.findUnique({ where: { id: actorId } });
        await this.prisma.backupRestore.create({
          data: { backupId, preRestoreBackup: safety.filename, status: verification.ok ? 'SUCCEEDED' : 'FAILED', verification: verification as object, startedAt, finishedAt: new Date(), performedById: actorExists ? actorId : null },
        });
        await this.audit.record({ action: 'backup.restore', entity: 'Backup', entityId: backupId, newValues: { filename: backup.filename, preRestoreBackup: safety.filename, verification }, actorId: actorExists ? actorId : null });
        this.settings.invalidate();
        await this.notifications.ensureDefaults();
        return { success: verification.ok, preRestoreBackup: safety.filename, verification };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        await this.prisma.$executeRawUnsafe('DROP TABLE IF EXISTS audit_logs_restore_preserve').catch(() => undefined);
        await this.audit.record({ action: 'backup.restore_failed', entity: 'Backup', entityId: backupId, newValues: { error: error.slice(0, 500), preRestoreBackup: safety.filename } });
        await this.notifyFailure(backup.filename, `Restore failed: ${error}`);
        throw AppError.unavailable('RESTORE_FAILED', 'Restore failed; the database was left unchanged (single transaction)');
      } finally {
        await rm(temp, { force: true });
        await rm(`${temp}.list`, { force: true });
      }
    });
  }

  /** After a restore the backups table reflects the past; rebuild it from on-disk manifests. */
  private async reconcileCatalogue() {
    const files = (await readdir(this.dir).catch(() => [] as string[])).filter((f) => f.endsWith('.dump.enc.json'));
    for (const f of files) {
      const m = JSON.parse(await readFile(join(this.dir, f), 'utf8')) as Manifest;
      const creator = m.createdById ? await this.prisma.user.findUnique({ where: { id: m.createdById } }) : null;
      await this.prisma.backup.upsert({
        where: { filename: m.filename },
        create: { id: m.id, filename: m.filename, kind: m.kind, status: 'COMPLETED', sizeBytes: BigInt(m.sizeBytes), checksum: m.checksum, createdAt: new Date(m.createdAt), completedAt: new Date(m.completedAt), createdById: creator ? m.createdById : null },
        update: { status: 'COMPLETED', sizeBytes: BigInt(m.sizeBytes), checksum: m.checksum, completedAt: new Date(m.completedAt) },
      });
    }
  }

  /** Post-restore checks: connectivity, migrations, core tables and the audit immutability trigger. */
  async verify() {
    const checks: Record<string, boolean | number | string> = {};
    const [ping] = await this.prisma.$queryRawUnsafe<{ ok: number }[]>('SELECT 1 AS ok');
    checks.connection = ping?.ok === 1;
    const applied = await this.prisma.$queryRawUnsafe<{ migration_name: string }[]>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name',
    ).catch(() => []);
    const expected = await readdir(resolve('prisma/migrations')).catch(() => [] as string[]);
    const expectedNames = expected.filter((d) => /^\d+_/.test(d));
    const missing = expectedNames.filter((m) => !applied.some((a) => a.migration_name === m));
    checks.migrationsApplied = applied.length;
    checks.migrationsMissing = missing.join(',') || 'none';
    checks.users = await this.prisma.user.count();
    checks.seats = await this.prisma.seat.count();
    checks.roles = await this.prisma.role.count();
    const [trigger] = await this.prisma.$queryRawUnsafe<{ n: bigint }[]>(
      "SELECT COUNT(*)::bigint AS n FROM pg_trigger WHERE tgname IN ('audit_logs_no_update_delete','audit_logs_no_truncate')",
    );
    checks.auditTriggers = Number(trigger?.n ?? 0);
    const ok = checks.connection === true && Number(checks.roles) > 0 && checks.auditTriggers === 2;
    return { ok, checks, note: missing.length ? 'Backup schema is older than the code: run `npm run db:migrate`.' : undefined };
  }
}
