import { sql } from 'drizzle-orm';
import express, { type NextFunction, type Request, type Response } from 'express';
import { db } from '../config/db';
import { alertsRouter } from './routes/alerts';

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/health', async (_req, res) => {
  try {
    await db.execute(sql`select 1`);
    res.json({ status: 'ok' });
  } catch (err) {
    console.error(err);
    res.status(503).json({ status: 'db_unreachable' });
  }
});

app.use(alertsRouter);

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'invalid JSON' });
  }
  console.error(err);
  res.status(503).json({ error: 'temporarily unavailable, retry' });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`api listening on :${port}`));
