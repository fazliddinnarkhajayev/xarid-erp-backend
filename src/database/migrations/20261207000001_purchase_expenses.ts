import type { Knex } from 'knex';
import { DEFAULT_PURCHASE_EXPENSE_TYPES, EXPENSE_CODE_RE } from '../reference-data';

/**
 * Xarid xarajatlari.
 *  - purchase_expense_types: alohida ma’lumotnoma (kod o‘zgarmas — trigger, nomi noyob, faolsizlantiriladi).
 *  - cash_transactions: yangi PURCHASE_EXPENSE (chiqim) — purchase_id + purchase_expense_type_id majburiy.
 *    Ta’minotchi qarziga va xaridning to‘lov holatiga ta’sir qilmaydi, faqat kassa qoldig‘ini kamaytiradi.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('purchase_expense_types', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('code', 32).notNullable().unique();
    t.string('name', 100).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('create unique index purchase_expense_types_name_uq on purchase_expense_types (lower(name))');
  await knex.raw(`alter table purchase_expense_types add constraint pet_code_chk check (code ~ '${EXPENSE_CODE_RE.source}')`);
  await knex.raw(`create or replace function purchase_expense_types_code_immutable() returns trigger as $fn$
    begin
      if new.code is distinct from old.code then
        raise exception 'purchase_expense_types.code o‘zgartirilmaydi (%)', old.code using errcode = 'check_violation';
      end if;
      return new;
    end $fn$ language plpgsql`);
  await knex.raw(`create trigger purchase_expense_types_code_immutable before update of code on purchase_expense_types
    for each row execute function purchase_expense_types_code_immutable()`);
  await knex('purchase_expense_types').insert(DEFAULT_PURCHASE_EXPENSE_TYPES);

  await knex.schema.alterTable('cash_transactions', (t) => {
    t.uuid('purchase_expense_type_id').references('purchase_expense_types.id');
    t.index(['purchase_expense_type_id']);
  });
  await knex.raw('alter table cash_transactions drop constraint ct_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND','PURCHASE_EXPENSE')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null)
    and (operation not in ('GENERAL_INCOME','GENERAL_EXPENSE') or (supplier_id is null and btrim(comment) <> ''))
    and (operation <> 'PURCHASE_EXPENSE' or (direction = 'OUT' and supplier_id is null)))`);
  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE' and expense_category_id is not null and purchase_id is null and purchase_expense_type_id is null)
    or (operation = 'SUPPLIER_PAYMENT' and (purchase_id is null) = (expense_category_id is null) and purchase_expense_type_id is null)
    or (operation = 'PURCHASE_EXPENSE' and purchase_id is not null and purchase_expense_type_id is not null and expense_category_id is null)
    or (operation in ('GENERAL_INCOME', 'SUPPLIER_REFUND') and expense_category_id is null and purchase_id is null and purchase_expense_type_id is null))`);
}

export async function down(knex: Knex): Promise<void> {
  const used = await knex('cash_transactions').where({ operation: 'PURCHASE_EXPENSE' }).first('id');
  if (used) throw new Error('PURCHASE_EXPENSE yozuvlari bor — down xavfli, avval ularni ko‘chiring.');
  await knex.raw('alter table cash_transactions drop constraint ct_expcat_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_expcat_chk check (
    (operation = 'GENERAL_EXPENSE' and expense_category_id is not null and purchase_id is null)
    or (operation = 'SUPPLIER_PAYMENT' and (purchase_id is null) = (expense_category_id is null))
    or (operation not in ('GENERAL_EXPENSE', 'SUPPLIER_PAYMENT') and expense_category_id is null and purchase_id is null))`);
  await knex.raw('alter table cash_transactions drop constraint ct_chk');
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null)
    and (operation not in ('GENERAL_INCOME','GENERAL_EXPENSE') or (supplier_id is null and btrim(comment) <> '')))`);
  await knex.schema.alterTable('cash_transactions', (t) => t.dropColumn('purchase_expense_type_id'));
  await knex.raw('drop trigger if exists purchase_expense_types_code_immutable on purchase_expense_types');
  await knex.raw('drop function if exists purchase_expense_types_code_immutable()');
  await knex.schema.dropTable('purchase_expense_types');
}
