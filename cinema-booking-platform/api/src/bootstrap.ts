import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import hpp from 'hpp';
import { resolve } from 'node:path';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppConfig } from './config/configuration';

export function buildOpenApi(app: INestApplication, _config?: AppConfig): OpenAPIObject {
  const doc = new DocumentBuilder()
    .setTitle('Cinema Booking Platform API')
    .setDescription(
      'REST API for customers, box-office staff, scanners and administrators. Currency: SYP. ' +
        'Errors use a stable `code` field for localisation. Authenticate with `Authorization: Bearer <accessToken>`.',
    )
    .setVersion('1.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .addServer(`/`)
    .build();
  return SwaggerModule.createDocument(app, doc, { operationIdFactory: (controller, method) => `${controller.replace(/Controller$/, '')}_${method}` });
}

/** Shared HTTP hardening + pipes, used by main.ts and the E2E test harness. */
export function configureApp(app: NestExpressApplication, config: AppConfig): void {
  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.setGlobalPrefix(config.apiPrefix, { exclude: [] });
  app.use(
    helmet({
      contentSecurityPolicy: config.env === 'production' ? undefined : false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(hpp());
  app.use(cookieParser());
  app.enableCors({
    origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Device-Id', 'X-Request-Id', 'X-Auth-Mode', 'Accept-Language'],
    exposedHeaders: ['X-Request-Id', 'Content-Disposition'],
    maxAge: 600,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      stopAtFirstError: false,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useBodyParser('json', { limit: '1mb' });
  // Uploaded media served with nosniff; files are stored under random names after magic-byte validation.
  app.useStaticAssets(resolve(config.storage.localDir), {
    prefix: config.storage.publicBaseUrl,
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    },
  });
  if (config.swaggerEnabled) {
    SwaggerModule.setup(`${config.apiPrefix}/docs`, app, buildOpenApi(app, config), {
      jsonDocumentUrl: `${config.apiPrefix}/docs-json`,
      swaggerOptions: { persistAuthorization: true },
    });
  }
  app.enableShutdownHooks();
}
