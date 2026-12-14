import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createPgRepository } from './repos/pgRepo.js';
import type { CoreRepository } from './repos/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface DatabaseClient {
  repo: CoreRepository;
  checkReady(): Promise<{ postgres: boolean; postgis: boolean }>;
  migrate(): Promise<void>;
  close(): Promise<void>;
}

export function createDatabase(connectionString: string): DatabaseClient {
  const pool = new Pool({ connectionString, max: 10 });
  const repo = createPgRepository(pool);

  return {
    repo,

    async checkReady() {
      const res = await pool.query<{ postgis_version: string | null }>(
        'SELECT PostGIS_Lib_Version() AS postgis_version'
      );
      return {
        postgres: true,
        postgis: Boolean(res.rows[0]?.postgis_version)
      };
    },

    async migrate() {
      const migrationsDir = path.resolve(__dirname, '../migrations');
      const files = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.sql'))
        .sort();

      for (const file of files) {
        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        await pool.query(sql);
      }
    },

    async close() {
      await pool.end();
    }
  };
}
