import type { Knex } from 'knex';
import { SYSTEM_EXPENSE_CATEGORIES } from '../reference-data';

/**
 * Kassa chiqimini xaridga bog‘lash.
 *  - expense_categories.system: dastur kod orqali tayanadigan moddalar (faolsizlantirilmaydi). PURCHASE — "Xarid uchun to‘lov".
 *  - cash_transactions.purchase_id: shunday chiqim SUPPLIER_PAYMENT sifatida saqlanadi (ta’minotchi qarzi kamayadi),
 *    postlanganda shu xaridga avtomatik taqsimlanadi, bekor qilinsa taqsimot ham qaytariladi.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('expense_categories', (t) => t.boolean('system').notNullable().defaultTo(false));
  for (const c of SYSTEM_EXPENSE_CATEGORIES) {
    const ex = await knex('expense_categories').where({ code: c.code }).first('id');
    if (ex) await knex('expense_categories').where({ id: ex.id }).update({ system: true, active: true });
    else await knex('expense_categories').insert(c);
  }
  await knex.schema.alterTable('cash_transactions', (t) => {
    t.uuid('purchase_id').references('purchases.id');
    t.index(['purchase_id']);
  });
  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE' and expense_category_id is not null and purchase_id is null)
    or (operation = 'SUPPLIER_PAYMENT' and (purchase_id is null) = (expense_category_id is null))
    or (operation not in ('GENERAL_EXPENSE', 'SUPPLIER_PAYMENT') and expense_category_id is null and purchase_id is null))`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  await knex('cash_transactions').whereNotNull('purchase_id').update({ expense_category_id: null });
  await knex.schema.alterTable('cash_transactions', (t) => t.dropColumn('purchase_id'));
  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE') = (expense_category_id is not null))`);
  await knex('expense_categories').where({ system: true }).whereNotExists(
    knex('cash_transactions').whereRaw('cash_transactions.expense_category_id = expense_categories.id'),
  ).del();
  await knex.schema.alterTable('expense_categories', (t) => t.dropColumn('system'));
}
