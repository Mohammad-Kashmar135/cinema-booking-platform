import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Loads api/.env (if present) using Node's built-in loader before any module reads process.env.
 * Real environment variables always take precedence over the file.
 */
const file = resolve(process.cwd(), process.env.ENV_FILE ?? '.env');
if (existsSync(file)) process.loadEnvFile(file);
