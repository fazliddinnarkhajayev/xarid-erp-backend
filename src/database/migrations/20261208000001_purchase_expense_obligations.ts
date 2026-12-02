import type { Knex } from 'knex';

/**
 * Xarid xarajati endi majburiyat: xarid ichida yaratiladi (purchase_expenses, raqami XR-...), kassaga ta’sir qilmaydi.
 * Kassadan to‘lash: chiqim → "Xarid xarajati uchun to‘lov" (tizim moddasi) → xarajat tanlanadi → PURCHASE_EXPENSE
 * operatsiyasi purchase_expense_id bilan. Qisman to‘lash mumkin; to‘langan = postlangan to‘lovlar yig‘indisi.
 * Avvalgi (to‘g‘ridan-to‘g‘ri kassadan) PURCHASE_EXPENSE yozuvlari bo‘lsa — har biriga majburiyat yaratilib bog‘lanadi.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('purchase_expenses', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('number', 32).notNullable().unique();
    t.uuid('company_id').notNullable().references('companies.id');
    t.uuid('purchase_id').notNullable().references('purchases.id');
    t.uuid('type_id').notNullable().references('purchase_expense_types.id');
    t.date('date').notNullable();
    t.string('currency', 3).notNullable().references('currencies.code');
    t.decimal('amount', 20, 4).notNullable();
    t.text('comment').notNullable().defaultTo('');
    t.string('status', 16).notNullable().defaultTo('ACTIVE');
    t.uuid('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('cancelled_at', { useTz: true });
    t.uuid('cancelled_by').references('users.id');
    t.text('cancel_reason').notNullable().defaultTo('');
    t.index(['purchase_id']);
    t.index(['company_id', 'currency']);
  });
  await knex.raw(`alter table purchase_expenses add constraint pe_chk check (amount > 0 and status in ('ACTIVE','CANCELLED'))`);

  // tizim moddasi
  const ex = await knex('expense_categories').where({ code: 'PURCHASE_EXPENSE' }).first('id');
  if (ex) await knex('expense_categories').where({ id: ex.id }).update({ system: true, active: true });
  else await knex('expense_categories').insert({ code: 'PURCHASE_EXPENSE', name: 'Xarid xarajati uchun to‘lov', system: true });
  const cat = (await knex('expense_categories').where({ code: 'PURCHASE_EXPENSE' }).first('id')).id;

  await knex.schema.alterTable('cash_transactions', (t) => {
    t.uuid('purchase_expense_id').references('purchase_expenses.id');
    t.index(['purchase_expense_id']);
  });

  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  // eski to‘g‘ridan-to‘g‘ri xarajatlar → majburiyat + to‘lov
  const old = await knex('cash_transactions').where({ operation: 'PURCHASE_EXPENSE' }).orderBy('created_at');
  for (const t of old) {
    const { rows } = await knex.raw(`insert into document_counters (prefix, value) values ('XR', 1)
      on conflict (prefix) do update set value = document_counters.value + 1 returning value`);
    const number = `XR-${String(rows[0].value).padStart(3, '0')}`;
    const [e] = await knex('purchase_expenses').insert({
      number, company_id: t.company_id, purchase_id: t.purchase_id, type_id: t.purchase_expense_type_id, date: t.date,
      currency: t.currency, amount: t.amount, comment: t.comment, created_by: t.created_by,
      status: t.status === 'CANCELLED' ? 'CANCELLED' : 'ACTIVE', cancelled_at: t.cancelled_at, cancelled_by: t.cancelled_by, cancel_reason: t.cancel_reason ?? '',
    }).returning('id');
    await knex('cash_transactions').where({ id: t.id }).update({ purchase_expense_id: e.id, expense_category_id: cat });
  }

  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE' and expense_category_id is not null and purchase_id is null and purchase_expense_type_id is null and purchase_expense_id is null)
    or (operation = 'SUPPLIER_PAYMENT' and (purchase_id is null) = (expense_category_id is null) and purchase_expense_type_id is null and purchase_expense_id is null)
    or (operation = 'PURCHASE_EXPENSE' and purchase_expense_id is not null and purchase_id is not null and purchase_expense_type_id is not null and expense_category_id is not null)
    or (operation in ('GENERAL_INCOME', 'SUPPLIER_REFUND') and expense_category_id is null and purchase_id is null and purchase_expense_type_id is null and purchase_expense_id is null))`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  await knex('cash_transactions').where({ operation: 'PURCHASE_EXPENSE' }).update({ expense_category_id: null });
  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE' and expense_category_id is not null and purchase_id is null and purchase_expense_type_id is null)
    or (operation = 'SUPPLIER_PAYMENT' and (purchase_id is null) = (expense_category_id is null) and purchase_expense_type_id is null)
    or (operation = 'PURCHASE_EXPENSE' and purchase_id is not null and purchase_expense_type_id is not null and expense_category_id is null)
    or (operation in ('GENERAL_INCOME', 'SUPPLIER_REFUND') and expense_category_id is null and purchase_id is null and purchase_expense_type_id is null))`);
  await knex.schema.alterTable('cash_transactions', (t) => t.dropColumn('purchase_expense_id'));
  await knex.schema.dropTable('purchase_expenses');
  await knex('document_counters').where({ prefix: 'XR' }).del();
}
