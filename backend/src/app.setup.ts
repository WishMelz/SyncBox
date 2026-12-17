import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';

export function configureApp(app: NestExpressApplication) {
  app.disable('x-powered-by');
  app.set('trust proxy', app.get(ConfigService).get<boolean>('TRUST_PROXY') ? 1 : false);
  app.useBodyParser('json', { limit: '1mb' });
  app.use(
    (
      req: { path?: string; originalUrl?: string },
      res: { setHeader: (name: string, value: string) => void },
      next: () => void,
    ) => {
      const path = req.path ?? req.originalUrl ?? '';
      if (path === '/api' || path.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'same-origin');
      next();
    },
  );
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
}
