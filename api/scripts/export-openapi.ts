/* eslint-disable no-console */
/**
 * Writes the OpenAPI 3 document to ../docs/openapi.json without needing a running server.
 * Usage: npm run openapi:export
 */
import '../src/load-env';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppModule } from '../src/app.module';
import { buildOpenApi } from '../src/bootstrap';
import { APP_CONFIG, AppConfig } from '../src/config/configuration';

async function main() {
  process.env.JOBS_ENABLED = 'false';
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error'] });
  const config = app.get<AppConfig>(APP_CONFIG);
  app.setGlobalPrefix(config.apiPrefix);
  await app.init();
  const doc = buildOpenApi(app, config);
  const out = resolve(__dirname, '../../docs/openapi.json');
  writeFileSync(out, JSON.stringify(doc, null, 2));
  console.log(`OpenAPI written to ${out} (${Object.keys(doc.paths).length} paths)`);
  await app.close();
}

void main();
