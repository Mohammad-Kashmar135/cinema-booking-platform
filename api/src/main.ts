import './load-env';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { JsonLogger } from './common/logging/json-logger';
import { APP_CONFIG, AppConfig } from './config/configuration';

async function bootstrap() {
  const logger = new JsonLogger(process.env.LOG_LEVEL === 'debug' ? 'debug' : 'log');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger, rawBody: true, bufferLogs: true });
  const config = app.get<AppConfig>(APP_CONFIG);
  configureApp(app, config);
  await app.listen(config.port, '0.0.0.0');
  logger.log({ msg: 'API listening', port: config.port, prefix: config.apiPrefix, env: config.env, swagger: config.swaggerEnabled ? `/${config.apiPrefix}/docs` : 'disabled' }, 'Bootstrap');
}

void bootstrap();
