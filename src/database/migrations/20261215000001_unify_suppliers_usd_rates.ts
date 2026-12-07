import type { Knex } from 'knex';

/**
 *  1. Ta’minotchilar yagona: suppliers.kind olib tashlanadi — bitta ta’minotchi ham tovar, ham xarid xarajati uchun
 *     ishlatiladi. expense_suppliers.* ruxsatlari o‘chiriladi (suppliers.* yetadi).
 *  2. Valyuta kursi USD ga nisbatan: currencies.usd_rate = 1 USD necha birlik (UZS: 12 800, USD: doim 1).
 *     Bo‘sh bo‘lsa — USD ekvivalenti ko‘rsatilmaydi.
 *  3. Xarid va xarid xarajatida usd_rate — yaratilgan paytdagi kurs (snapshot). Eski hujjatlarda bo‘sh:
 *     ko‘rsatishda valyutaning joriy kursi olinadi.
 *  4. Mahsulot SKU va tavsiya narxi ixtiyoriy.
 */
export async function up(knex: Knex): Promise<void> {
  await knex('role_permissions').whereIn('permission', ['expense_suppliers.read', 'expense_suppliers.manage']).delete();
  await knex.raw('alter table suppliers drop constraint if exists suppliers_kind_chk');
  await knex.schema.alterTable('suppliers', (t) => t.dropColumn('kind'));

  await knex.schema.alterTable('currencies', (t) => t.decimal('usd_rate', 20, 6));
  await knex('currencies').where({ code: 'USD' }).update({ usd_rate: 1 });
  await knex.raw(`alter table currencies add constraint cur_usd_rate_chk check (usd_rate is null or usd_rate > 0) `);
  await knex.raw(`alter table currencies add constraint cur_usd_one_chk check (code <> 'USD' or usd_rate = 1)`);
  await knex.schema.alterTable('purchases', (t) => t.decimal('usd_rate', 20, 6));
  await knex.schema.alterTable('purchase_expenses', (t) => t.decimal('usd_rate', 20, 6));

  await knex.schema.alterTable('products', (t) => {
    t.string('sku', 64).nullable().alter();
    t.decimal('price', 20, 4).nullable().defaultTo(null).alter();
  });
  await knex('products').where({ sku: '' }).update({ sku: null });
}

export async function down(knex: Knex): Promise<void> {
  await knex('products').whereNull('price').update({ price: 0 });
  await knex.raw(`update products set sku = 'P-' || left(id::text, 8) where sku is null`);
  await knex.schema.alterTable('products', (t) => {
    t.string('sku', 64).notNullable().alter();
    t.decimal('price', 20, 4).notNullable().defaultTo(0).alter();
  });
  await knex.schema.alterTable('purchase_expenses', (t) => t.dropColumn('usd_rate'));
  await knex.schema.alterTable('purchases', (t) => t.dropColumn('usd_rate'));
  await knex.raw('alter table currencies drop constraint cur_usd_one_chk');
  await knex.raw('alter table currencies drop constraint cur_usd_rate_chk');
  await knex.schema.alterTable('currencies', (t) => t.dropColumn('usd_rate'));

  // Hammasi tovar ta’minotchisi bo‘lib qaytadi
  await knex.schema.alterTable('suppliers', (t) => t.string('kind', 16).notNullable().defaultTo('GOODS'));
  await knex.raw(`alter table suppliers add constraint suppliers_kind_chk check (kind in ('GOODS','SERVICE'))`);
  for (const [from, to] of [['suppliers.read', 'expense_suppliers.read'], ['suppliers.manage', 'expense_suppliers.manage']]) {
    await knex.raw(`insert into role_permissions (role_id, permission) select role_id, ? from role_permissions where permission = ? on conflict do nothing`, [to, from]);
  }
}
