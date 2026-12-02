import 'dotenv/config';
import knex from 'knex';
import { buildKnexConfig } from './knex.config';

/** Production/Docker uchun: `node dist/database/migrate.js [--seed]` (ts-node talab qilinmaydi). */
async function main() {
  const db = knex(buildKnexConfig(process.env));
  try {
    const [batch, files] = await db.migrate.latest();
    console.log(files.length ? `Migratsiya (batch ${batch}): ${files.join(', ')}` : 'Migratsiyalar yangi.');
    if (process.argv.includes('--seed')) {
      const hasData = await db('companies').first('id');
      if (hasData && !process.argv.includes('--force')) console.log('Seed o‘tkazib yuborildi: bazada ma’lumot bor (--force bilan qayta yozish).');
      else {
        await db.seed.run();
        console.log('Demo seed yuklandi.');
      }
    }
  } finally {
    await db.destroy();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
