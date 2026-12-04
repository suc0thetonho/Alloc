import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { closeDatabasePool, query } from './client';

const schemaDirectory = path.resolve(
  process.cwd(),
  '..',
  'database',
  'Banco de Dados',
  'banco de dados',
);

const migrationNames = [
  '01_estrutura_inicial.sql',
  '05_ped08_maquinas_terceiros.sql',
  '06_ped11_solicitacoes.sql',
  '07_ped13_rate_limit.sql',
];

async function main(): Promise<void> {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const availableFiles = new Set(await readdir(schemaDirectory));
    for (const name of migrationNames) {
      if (!availableFiles.has(name)) throw new Error(`Migration nao encontrada: ${name}`);
      const applied = await query<{ name: string }>('SELECT name FROM schema_migrations WHERE name = $1', [name]);
      if (applied.rows[0]) {
        console.log(`Migration ja aplicada: ${name}`);
        continue;
      }

      if (name === '01_estrutura_inicial.sql') {
        const existingSchema = await query<{ exists: boolean }>("SELECT to_regclass('public.empresas') IS NOT NULL AS exists");
        if (existingSchema.rows[0]?.exists) {
          await query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
          console.log(`Esquema existente reconhecido: ${name}`);
          continue;
        }
      }

      const migrationPath = path.join(schemaDirectory, name);
      const migration = await readFile(migrationPath, 'utf8');
      await query(migration);
      await query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      console.log(`Migration aplicada: ${name}`);
    }
  } catch (error) {
    console.error('Falha ao aplicar migrations:', error);
    process.exitCode = 1;
  } finally {
    await closeDatabasePool();
  }
}

void main();
