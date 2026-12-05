import { migrate } from 'drizzle-orm/neon-serverless/migrator';
import { db, pool } from '../src/config/db';

await migrate(db, { migrationsFolder: './drizzle' });
console.log('migrations applied');
await pool.end();
