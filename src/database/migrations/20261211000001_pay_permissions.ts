import type { Knex } from 'knex';

/**
 * Xarid to‘lovi va xarid xarajatlari uchun alohida ruxsatlar:
 *  - purchases.pay, purchase_expenses.pay — ilgari payments.create bilan qilinardi;
 *  - purchase_expenses.manage — ilgari purchases.update bilan qilinardi.
 * Mavjud rollar avvalgi imkoniyatlarini yo‘qotmasligi uchun shu ruxsatlar avtomatik beriladi.
 */
const MAP: [from: string, to: string][] = [
  ['payments.create', 'purchases.pay'],
  ['payments.create', 'purchase_expenses.pay'],
  ['purchases.update', 'purchase_expenses.manage'],
];

export async function up(knex: Knex): Promise<void> {
  for (const [from, to] of MAP) {
    await knex.raw(
      `insert into role_permissions (role_id, permission)
       select role_id, ? from role_permissions where permission = ?
       on conflict do nothing`,
      [to, from],
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex('role_permissions').whereIn('permission', MAP.map((m) => m[1])).delete();
}
