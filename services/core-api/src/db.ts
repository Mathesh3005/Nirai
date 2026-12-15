import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createPgRepository } from './repos/pgRepo.js';
import type { CoreRepository } from './repos/types.js';
import { hashPassword } from './security/crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface DatabaseClient {
  repo: CoreRepository;
  checkReady(): Promise<{ postgres: boolean; postgis: boolean }>;
  migrate(): Promise<void>;
  bootstrapAdmin(params: { email: string; displayName: string; password: string; jurisdiction: string }): Promise<boolean>;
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

    async bootstrapAdmin(params) {
      const result = await pool.query(
        `INSERT INTO users (email, phone_number, display_name, role, password_hash, jurisdiction)
         SELECT $1, NULL, $2, 'admin', $3, $4
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
         ON CONFLICT (email) DO NOTHING
         RETURNING id`,
        [params.email, params.displayName, hashPassword(params.password), params.jurisdiction]
      );
      return result.rowCount === 1;
    },

    async close() {
      await pool.end();
    }
  };
}
