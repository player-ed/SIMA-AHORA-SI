import cors from 'cors';
import express from 'express';
import { env } from './config/env';
import { query } from './db/pool';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler';
import { simaRouter } from './routes/sima.routes';

export function createApp() {
  const app = express();

  app.use(cors({ origin: env.corsOrigins, credentials: false }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', async (_req, res) => {
    try {
      await query('SELECT 1 AS ok');
      res.json({ status: 'ok', db: true });
    } catch (error) {
      console.error('Falló la comprobación de conexión a SQL Server:', error);
      res.status(503).json({ status: 'error', db: false });
    }
  });

  app.use('/api/v1', simaRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}