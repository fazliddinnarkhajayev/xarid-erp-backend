import type { Knex } from 'knex';

/**
 * Kassa operatsiyalari soddalashtirildi:
 *  - Kassa bo‘limidan faqat GENERAL_INCOME (umumiy kirim) va GENERAL_EXPENSE (umumiy chiqim), tavsif majburiy.
 *  - OPENING_BALANCE → GENERAL_INCOME (ledger’ga ta’siri yo‘q edi, ma’no saqlanadi: tavsif "Boshlang‘ich qoldiq").
 *  - counterparty (erkin matn) tavsifga qo‘shilib, ustun olib tashlanadi.
 *  - SUPPLIER_REFUND yangi yaratilmaydi; eski yozuvlari ledger bilan bog‘liq bo‘lgani uchun saqlanadi (legacy).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw('alter table cash_transactions drop constraint ct_chk');
  await knex('cash_transactions').where({ operation: 'OPENING_BALANCE' }).update({
    operation: 'GENERAL_INCOME',
    comment: knex.raw(`case when comment = '' then 'Boshlang‘ich qoldiq' else comment end`),
  });
  await knex.raw(`update cash_transactions
    set comment = case when comment = '' then counterparty else counterparty || ' — ' || comment end
    where counterparty <> ''`);
  await knex.raw(`update cash_transactions set comment = case operation when 'GENERAL_INCOME' then 'Umumiy kirim' else 'Umumiy chiqim' end
    where operation in ('GENERAL_INCOME','GENERAL_EXPENSE') and btrim(comment) = ''`);
  await knex.schema.alterTable('cash_transactions', (t) => t.dropColumn('counterparty'));
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null)
    and (operation not in ('GENERAL_INCOME','GENERAL_EXPENSE') or (supplier_id is null and btrim(comment) <> '')))`);
}

/** OPENING_BALANCE va counterparty qiymatlari tavsifga qo‘shilgan — ular avtomatik ajratib qaytarilmaydi. */
export async function down(knex: Knex): Promise<void> {
  await knex.raw('alter table cash_transactions drop constraint ct_chk');
  await knex.schema.alterTable('cash_transactions', (t) => t.string('counterparty').notNullable().defaultTo(''));
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('OPENING_BALANCE','GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null))`);
}
