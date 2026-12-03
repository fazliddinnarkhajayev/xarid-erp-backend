import type { Knex } from 'knex';

/**
 * Xarid xarajati ta’minotchilari (logistika, bojxona brokeri, ombor xizmati va h.k.):
 *  - suppliers.kind: GOODS (tovar ta’minotchisi — buyurtma/xarid) yoki SERVICE (xarajat ta’minotchisi);
 *  - purchase_expenses.supplier_id: xarajat kimga to‘lanishi kerak. Xarajat yaratilsa ledger’da EXPENSE (−, qarzimiz),
 *    "Xarid xarajati uchun to‘lov" postlansa PAYMENT (+). Eski (ta’minotchisiz) xarajatlar ledger’ga ta’sir qilmaydi;
 *  - PURCHASE_EXPENSE kassa operatsiyasida supplier_id = xarajat ta’minotchisi (bo‘lsa);
 *  - expense_suppliers.read / .manage ruxsatlari ta’minotchilar ruxsati bor rollarga beriladi.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('suppliers', (t) => {
    t.string('kind', 16).notNullable().defaultTo('GOODS');
    t.index(['kind']);
  });
  await knex.raw(`alter table suppliers add constraint suppliers_kind_chk check (kind in ('GOODS','SERVICE'))`);

  await knex.schema.alterTable('purchase_expenses', (t) => {
    t.uuid('supplier_id').references('suppliers.id');
    t.index(['supplier_id']);
  });

  await knex.raw('alter table cash_transactions drop constraint ct_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND','PURCHASE_EXPENSE','CLIENT_PAYMENT')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null)
    and (operation not in ('GENERAL_INCOME','GENERAL_EXPENSE') or (supplier_id is null and btrim(comment) <> ''))
    and (operation <> 'PURCHASE_EXPENSE' or direction = 'OUT')
    and ((operation = 'CLIENT_PAYMENT') = (client_id is not null))
    and (operation <> 'CLIENT_PAYMENT' or (direction = 'IN' and supplier_id is null)))`);

  for (const [from, to] of [['suppliers.read', 'expense_suppliers.read'], ['suppliers.manage', 'expense_suppliers.manage']]) {
    await knex.raw(
      `insert into role_permissions (role_id, permission) select role_id, ? from role_permissions where permission = ? on conflict do nothing`,
      [to, from],
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex('suppliers').where({ kind: 'SERVICE' }).first('id')) {
    throw new Error('Xarajat ta’minotchilari bor — rollback qilinmaydi.');
  }
  await knex('role_permissions').whereIn('permission', ['expense_suppliers.read', 'expense_suppliers.manage']).delete();
  await knex('cash_transactions').where({ operation: 'PURCHASE_EXPENSE' }).update({ supplier_id: null });
  await knex.raw('alter table cash_transactions drop constraint ct_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND','PURCHASE_EXPENSE','CLIENT_PAYMENT')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null)
    and (operation not in ('GENERAL_INCOME','GENERAL_EXPENSE') or (supplier_id is null and btrim(comment) <> ''))
    and (operation <> 'PURCHASE_EXPENSE' or (direction = 'OUT' and supplier_id is null))
    and ((operation = 'CLIENT_PAYMENT') = (client_id is not null))
    and (operation <> 'CLIENT_PAYMENT' or (direction = 'IN' and supplier_id is null)))`);
  await knex.schema.alterTable('purchase_expenses', (t) => t.dropColumn('supplier_id'));
  await knex.raw('alter table suppliers drop constraint suppliers_kind_chk');
  await knex.schema.alterTable('suppliers', (t) => t.dropColumn('kind'));
}
