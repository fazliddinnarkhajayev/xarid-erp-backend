import type { Knex } from 'knex';
import {
  DEFAULT_COUNTRIES, DEFAULT_EXPENSE_CATEGORIES, DEFAULT_UNITS, FALLBACK_EXPENSE_CATEGORY, ROLE_CODES_DB,
} from '../reference-data';

/**
 * Ma’lumotnomalar normalizatsiyasi:
 *  1. currencies.active (valyuta CRUD; aniqlik endi koddan emas, bazadan)
 *  2. companies — sxema o‘zgarmaydi (CRUD API’da)
 *  3. units — o‘lchov birliklari; products/purchase_order_lines/purchase_lines.unit → FK
 *  4. product_categories — products.category (matn) → products.category_id
 *  5. countries — suppliers.country (matn) → suppliers.country_code
 *  6. expense_categories — cash_transactions.expense_category_id (umumiy chiqimda majburiy)
 *  7. users.role CHECK
 */
export async function up(knex: Knex): Promise<void> {
  const id = (t: Knex.CreateTableBuilder) => t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
  const ts = (t: Knex.CreateTableBuilder) => {
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  };

  // 1. Valyutalar
  await knex.schema.alterTable('currencies', (t) => t.boolean('active').notNullable().defaultTo(true));
  await knex.raw('alter table currencies add constraint cur_chk check (code ~ \'^[A-Z]{3}$\' and decimals between 0 and 4)');

  // 3. O‘lchov birliklari
  await knex.schema.createTable('units', (t) => {
    t.string('code', 16).primary();
    t.string('name', 32).notNullable();
    t.smallint('decimals').notNullable();
    t.boolean('active').notNullable().defaultTo(true);
  });
  await knex.raw('alter table units add constraint unit_chk check (code ~ \'^[a-z0-9]{1,16}$\' and decimals between 0 and 3)');
  await knex('units').insert(DEFAULT_UNITS);
  const usedUnits = await knex.raw(`select unit from products union select unit from purchase_order_lines union select unit from purchase_lines`);
  const known = new Set(DEFAULT_UNITS.map((u) => u.code));
  const extra = (usedUnits.rows as { unit: string }[]).map((r) => r.unit).filter((u) => !known.has(u));
  if (extra.length) await knex('units').insert(extra.map((u) => ({ code: u, name: u, decimals: 3 })));
  for (const table of ['products', 'purchase_order_lines', 'purchase_lines']) {
    await knex.schema.alterTable(table, (t) => t.foreign('unit').references('units.code'));
  }

  // 4. Mahsulot kategoriyalari
  await knex.schema.createTable('product_categories', (t) => {
    id(t);
    t.string('name', 100).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
  });
  await knex.raw('create unique index product_categories_name_uq on product_categories (lower(name))');
  await knex.raw(`insert into product_categories (name)
    select min(btrim(category)) from products where btrim(category) <> '' group by lower(btrim(category))`);
  await knex.schema.alterTable('products', (t) => t.uuid('category_id').references('product_categories.id'));
  await knex.raw(`update products p set category_id = c.id from product_categories c where lower(btrim(p.category)) = lower(c.name)`);
  await knex.schema.alterTable('products', (t) => t.dropColumn('category'));
  await knex.schema.alterTable('products', (t) => t.index(['category_id']));

  // 5. Mamlakatlar
  await knex.schema.createTable('countries', (t) => {
    t.string('code', 2).primary();
    t.string('name', 100).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
  });
  await knex.raw('alter table countries add constraint country_chk check (code ~ \'^[A-Z]{2}$\')');
  await knex.raw('create unique index countries_name_uq on countries (lower(name))');
  await knex('countries').insert(DEFAULT_COUNTRIES.map(({ code, name }) => ({ code, name })));
  await knex.schema.alterTable('suppliers', (t) => t.string('country_code', 2).references('countries.code'));
  const sups = await knex('suppliers').whereNot('country', '').select('id', 'country', 'comment');
  for (const s of sups) {
    const key = s.country.trim().toLowerCase().replace(/[‘’`ʻ]/g, "'");
    const plain = key.replace(/'/g, '');
    const hit = DEFAULT_COUNTRIES.find((c) => [c.name.toLowerCase().replace(/[‘’`ʻ]/g, "'"), c.code.toLowerCase(), ...(c.aliases ?? [])]
      .some((a) => a === key || a.replace(/'/g, '') === plain));
    if (hit) await knex('suppliers').where({ id: s.id }).update({ country_code: hit.code });
    else await knex('suppliers').where({ id: s.id }).update({ comment: [s.comment, `Mamlakat: ${s.country}`].filter(Boolean).join('\n') });
  }
  await knex.schema.alterTable('suppliers', (t) => t.dropColumn('country'));

  // 6. Xarajat moddalari
  await knex.schema.createTable('expense_categories', (t) => {
    id(t);
    t.string('name', 100).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
  });
  await knex.raw('create unique index expense_categories_name_uq on expense_categories (lower(name))');
  await knex('expense_categories').insert(DEFAULT_EXPENSE_CATEGORIES.map(({ name }) => ({ name })));
  await knex.schema.alterTable('cash_transactions', (t) => {
    t.uuid('expense_category_id').references('expense_categories.id');
    t.index(['expense_category_id']);
  });
  const fb = await knex('expense_categories').where({ name: FALLBACK_EXPENSE_CATEGORY }).first('id');
  await knex('cash_transactions').where({ operation: 'GENERAL_EXPENSE' }).update({ expense_category_id: fb.id });
  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE') = (expense_category_id is not null))`);

  // Kod bilan kalitlangan ma’lumotnomalar (valyuta, birlik, mamlakat) auditida uuid yo‘q
  await knex.schema.alterTable('audit_logs', (t) => t.uuid('entity_id').nullable().alter());

  // 7. Rollar
  await knex.raw(`alter table users add constraint users_role_chk check (role in (${ROLE_CODES_DB.map((r) => `'${r}'`).join(',')}))`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('alter table users drop constraint users_role_chk');
  await knex('audit_logs').whereNull('entity_id').delete();
  await knex.schema.alterTable('audit_logs', (t) => t.uuid('entity_id').notNullable().alter());

  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  await knex.schema.alterTable('cash_transactions', (t) => t.dropColumn('expense_category_id'));
  await knex.schema.dropTable('expense_categories');

  await knex.schema.alterTable('suppliers', (t) => t.string('country').notNullable().defaultTo(''));
  await knex.raw('update suppliers s set country = c.name from countries c where c.code = s.country_code');
  await knex.schema.alterTable('suppliers', (t) => t.dropColumn('country_code'));
  await knex.schema.dropTable('countries');

  await knex.schema.alterTable('products', (t) => t.string('category').notNullable().defaultTo(''));
  await knex.raw('update products p set category = c.name from product_categories c where c.id = p.category_id');
  await knex.schema.alterTable('products', (t) => t.dropColumn('category_id'));
  await knex.schema.dropTable('product_categories');

  for (const table of ['products', 'purchase_order_lines', 'purchase_lines']) {
    await knex.schema.alterTable(table, (t) => t.dropForeign(['unit']));
  }
  await knex.schema.dropTable('units');

  await knex.raw('alter table currencies drop constraint cur_chk');
  await knex.schema.alterTable('currencies', (t) => t.dropColumn('active'));
}
