import type { Knex } from 'knex';

/**
 * purchases.transport_fee olib tashlanadi: u faqat ma’lumot uchun edi va endi
 * xarid xarajatlari (purchase_expenses, XR-…) bilan takrorlanadi.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('purchases', (t) => t.dropColumn('transport_fee'));
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('purchases', (t) => {
    t.decimal('transport_fee', 20, 4).notNullable().defaultTo(0);
  });
}
