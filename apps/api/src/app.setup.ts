import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppEnv } from './config/env';

export function configureApp(app: INestApplication, env: AppEnv) {
  (app as NestExpressApplication).set('trust proxy', 1); // behind Nginx: use X-Forwarded-For for client IPs
  app.use(helmet());
  app.enableCors({ origin: env.corsOrigins, credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
}
