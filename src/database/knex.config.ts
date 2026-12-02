import type { Knex } from 'knex';
import * as fs from 'fs';
import * as path from 'path';
import { types } from 'pg';

// numeric -> string (aniqlik yo‘qolmasin), date -> 'YYYY-MM-DD', bigint(count) -> number
types.setTypeParser(1700, (v) => v);
types.setTypeParser(1082, (v) => v);
types.setTypeParser(20, (v) => parseInt(v, 10));

/**
 * Migratsiya nomlari kengaytmasiz saqlanadi: dev (ts-node, .ts) va production (dist, .js)
 * bir xil bazada knex_migrations jadvalini "corrupt" deb hisoblamasligi uchun.
 */
class ExtensionlessMigrationSource implements Knex.MigrationSource<string> {
  constructor(private readonly dir: string, private readonly ext: string) {}
  async getMigrations() {
    return fs.readdirSync(this.dir).filter((f) => f.endsWith(`.${this.ext}`) && !f.endsWith('.d.ts')).sort();
  }
  getMigrationName(file: string) {
    return file.replace(/\.(ts|js)$/, '');
  }
  async getMigration(file: string) {
    return require(path.join(this.dir, file));
  }
}

export function buildKnexConfig(env: NodeJS.ProcessEnv): Knex.Config {
  const ext = __filename.endsWith('.ts') ? 'ts' : 'js';
  return {
    client: 'pg',
    connection: {
      host: env.DB_HOST ?? 'localhost',
      port: Number(env.DB_PORT ?? 5432),
      database: env.DB_NAME ?? 'xarid_erp',
      user: env.DB_USER ?? 'xarid',
      password: env.DB_PASSWORD ?? '',
    },
    pool: { min: 0, max: Number(env.DB_POOL_MAX ?? 10) },
    migrations: {
      tableName: 'knex_migrations',
      migrationSource: new ExtensionlessMigrationSource(path.join(__dirname, 'migrations'), ext),
    },
    seeds: { directory: path.join(__dirname, 'seeds'), loadExtensions: [`.${ext}`] },
  };
}
