import type { Knex } from 'knex';

/**
 * Xarid buyurtmasiz ham bo‘lishi mumkin: purchases.order_id va purchase_lines.order_line_id ixtiyoriy.
 * Buyurtmasiz xarid qatori mahsulotga bog‘lanadi (product_id baribir majburiy).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('purchases', (t) => {
    t.uuid('order_id').nullable().alter();
  });
  await knex.schema.alterTable('purchase_lines', (t) => {
    t.uuid('order_line_id').nullable().alter();
  });
}

export async function down(knex: Knex): Promise<void> {
  const orphan = await knex('purchases').whereNull('order_id').first('number');
  if (orphan) throw new Error(`Buyurtmasiz xarid bor (${orphan.number}) — rollback qilib bo‘lmaydi.`);
  await knex.schema.alterTable('purchase_lines', (t) => {
    t.uuid('order_line_id').notNullable().alter();
  });
  await knex.schema.alterTable('purchases', (t) => {
    t.uuid('order_id').notNullable().alter();
  });
}
