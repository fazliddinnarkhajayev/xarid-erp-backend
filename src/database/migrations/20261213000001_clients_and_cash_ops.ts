import type { Knex } from 'knex';

/**
 * Mijozlar va yangi kassa operatsiyalari:
 *  - clients jadvali (ta’minotchilar kabi ma’lumotnoma) va cash_transactions.client_id;
 *  - CLIENT_PAYMENT (mijozdan to‘lov, kirim) — ledger’ga ta’sir qilmaydi;
 *  - SUPPLIER_REFUND (ta’minotchidan vozvrat, kirim) — yana yaratiladi, ledger’ga REFUND;
 *  - SUPPLIER_PAYMENT xaridsiz ham mumkin (ta’minotchi tanlanadi) — tizim moddasi SUPPLIER "Ta’minotchiga to‘lov";
 *  - clients.read / clients.manage ruxsatlari: ta’minotchilar ruxsati bor rollarga beriladi.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('clients', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('name').notNullable();
    t.string('contact').notNullable().defaultTo('');
    t.string('phone').notNullable().defaultTo('');
    t.string('email').notNullable().defaultTo('');
    t.string('address').notNullable().defaultTo('');
    t.text('comment').notNullable().defaultTo('');
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('create unique index clients_name_uq on clients (lower(name))');

  await knex.schema.alterTable('cash_transactions', (t) => {
    t.uuid('client_id').references('clients.id');
    t.index(['client_id']);
  });

  await knex('expense_categories').insert({ code: 'SUPPLIER', name: 'Ta’minotchiga to‘lov', system: true }).onConflict('code').ignore();
  const cat = (await knex('expense_categories').where({ code: 'SUPPLIER' }).first('id')).id;

  await knex.raw('alter table cash_transactions drop constraint ct_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND','PURCHASE_EXPENSE','CLIENT_PAYMENT')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null)
    and (operation not in ('GENERAL_INCOME','GENERAL_EXPENSE') or (supplier_id is null and btrim(comment) <> ''))
    and (operation <> 'PURCHASE_EXPENSE' or (direction = 'OUT' and supplier_id is null))
    and ((operation = 'CLIENT_PAYMENT') = (client_id is not null))
    and (operation <> 'CLIENT_PAYMENT' or (direction = 'IN' and supplier_id is null)))`);
  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  // Eski xaridsiz to‘lovlar (avans davridan) ham shu moddaga — eski cheklov olib tashlangach
  await knex('cash_transactions').where({ operation: 'SUPPLIER_PAYMENT' }).whereNull('purchase_id').whereNull('expense_category_id').update({ expense_category_id: cat });
  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE' and expense_category_id is not null and purchase_id is null and purchase_expense_type_id is null and purchase_expense_id is null)
    or (operation = 'SUPPLIER_PAYMENT' and expense_category_id is not null and purchase_expense_type_id is null and purchase_expense_id is null)
    or (operation = 'PURCHASE_EXPENSE' and purchase_expense_id is not null and purchase_id is not null and purchase_expense_type_id is not null and expense_category_id is not null)
    or (operation in ('GENERAL_INCOME', 'SUPPLIER_REFUND', 'CLIENT_PAYMENT') and expense_category_id is null and purchase_id is null and purchase_expense_type_id is null and purchase_expense_id is null))`);

  for (const [from, to] of [['suppliers.read', 'clients.read'], ['suppliers.manage', 'clients.manage']]) {
    await knex.raw(
      `insert into role_permissions (role_id, permission) select role_id, ? from role_permissions where permission = ? on conflict do nothing`,
      [to, from],
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex('cash_transactions').where({ operation: 'CLIENT_PAYMENT' }).first('id')) {
    throw new Error('Mijoz to‘lovlari bor — rollback qilinmaydi.');
  }
  await knex('role_permissions').whereIn('permission', ['clients.read', 'clients.manage']).delete();
  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  const cat = await knex('expense_categories').where({ code: 'SUPPLIER' }).first('id');
  if (cat) await knex('cash_transactions').where({ operation: 'SUPPLIER_PAYMENT', expense_category_id: cat.id }).whereNull('purchase_id').update({ expense_category_id: null });
  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE' and expense_category_id is not null and purchase_id is null and purchase_expense_type_id is null and purchase_expense_id is null)
    or (operation = 'SUPPLIER_PAYMENT' and (purchase_id is null) = (expense_category_id is null) and purchase_expense_type_id is null and purchase_expense_id is null)
    or (operation = 'PURCHASE_EXPENSE' and purchase_expense_id is not null and purchase_id is not null and purchase_expense_type_id is not null and expense_category_id is not null)
    or (operation in ('GENERAL_INCOME', 'SUPPLIER_REFUND') and expense_category_id is null and purchase_id is null and purchase_expense_type_id is null and purchase_expense_id is null))`);
  await knex.raw('alter table cash_transactions drop constraint ct_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND','PURCHASE_EXPENSE')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null)
    and (operation not in ('GENERAL_INCOME','GENERAL_EXPENSE') or (supplier_id is null and btrim(comment) <> ''))
    and (operation <> 'PURCHASE_EXPENSE' or (direction = 'OUT' and supplier_id is null)))`);
  if (cat && !(await knex('cash_transactions').where({ expense_category_id: cat.id }).first('id'))) await knex('expense_categories').where({ id: cat.id }).delete();
  await knex.schema.alterTable('cash_transactions', (t) => t.dropColumn('client_id'));
  await knex.schema.dropTable('clients');
}
