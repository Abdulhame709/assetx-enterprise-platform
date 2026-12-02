/**
 * Shared application factory.
 *
 * Kept separate from `main.ts` so the same fully configured Nest application can
 * run either as a long-lived HTTP server (Docker/Render) or as a serverless
 * handler (Vercel). Only transport concerns (listen, timeouts) stay in main.ts.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { AppModule } from '../app.module';
import { HttpExceptionFilter } from '../common/http/http-exception.filter';

export async function createApplication(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  const instance = app.getHttpAdapter().getInstance();

  // Vercel's Node runtime parses JSON bodies and exposes them on req.body. Mark
  // them as already read so Express' body-parser does not replace them with an
  // empty object. Harmless on hosts that leave the stream untouched.
  if (process.env.VERCEL) {
    instance.use(
      (req: { body?: unknown; _body?: boolean }, _res: unknown, next: () => void) => {
        if (req.body !== undefined) req._body = true;
        next();
      },
    );
  }

  // Production Caddy proxies /api directly; standalone/staging use Next's rewrite.
  // Each supported path has exactly one proxy hop, not Caddy -> Next -> API.
  // Set TRUST_PROXY_HOPS=0 only when the backend is reached directly.
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 1);
  if (proxyHops > 0) instance.set('trust proxy', proxyHops);
  // The API is JSON-only, so avoid advertising the framework.
  instance.disable('x-powered-by');
  // Logo uploads arrive as base64 JSON (max 300 KB image), above express's 100 KB default.
  app.useBodyParser('json', { limit: '600kb' });
  app.useBodyParser('urlencoded', { extended: false, limit: '100kb' });
  app.use(helmet());

  const origins = (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: origins,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  return app;
}
