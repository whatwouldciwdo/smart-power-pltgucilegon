import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const config = {
  port: Number(process.env.PORT ?? 3001),
  host: process.env.HOST ?? '0.0.0.0',
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgresql://smartpower:smartpower_dev_change_me@127.0.0.1:5432/smartpower',
  sessionSecret: process.env.SESSION_SECRET ?? 'smartpower-cilegon-dev-secret',
  loggerIntervalMs: Number(process.env.LOGGER_INTERVAL_MS ?? 30000),
  historyMaxRows: Number(process.env.HISTORY_MAX_ROWS ?? 50000),
  uploadDir: path.resolve(
    path.dirname(__dirname),
    process.env.UPLOAD_DIR ?? './uploads'
  ),
  frontendDistDir: path.resolve(path.dirname(__dirname), '../frontend/dist'),
  serveFrontend: (process.env.SERVE_FRONTEND ?? 'true').toLowerCase() === 'true',
  u1RatedCurrentA: Number(process.env.U1_RATED_CURRENT_A ?? 100),
  u2RatedCurrentA: Number(process.env.U2_RATED_CURRENT_A ?? 226),
  dcApiKeys: (process.env.DC_API_KEY ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
};

export const LEVEL_LABELS: Record<number, string> = {
  2: 'Admin',
  3: 'DH Produksi',
  4: 'DH Engineering',
  5: 'DH Packaging',
  6: 'DH Utility',
  7: 'User',
};

export type MeterCode =
  | 'U1'
  | 'U2'
  | 'DAMKAR'
  | 'KOMPOS'
  | 'WORKSHOP'
  | 'ENGINEERING'
  | 'ADMIN';

export const METER_CODES: MeterCode[] = [
  'U1',
  'U2',
  'DAMKAR',
  'KOMPOS',
  'WORKSHOP',
  'ENGINEERING',
  'ADMIN',
];
