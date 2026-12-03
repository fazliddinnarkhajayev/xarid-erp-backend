import type { Knex } from 'knex';
import { seedBase } from '../fixtures/demo';

/**
 * Boshlang‘ich ma’lumotlar: ma’lumotnomalar, kompaniyalar, rollar, ta’minotchilar, mahsulotlar,
 * omborlar, kassalar va bitta foydalanuvchi — administrator (admin / demo1234, faqat dev).
 * Buyurtma, xarid va kassa hujjatlari YO‘Q. To‘liq demo stsenariy: fixtures/demo.ts → seedDemo (e2e testlar).
 */
export async function seed(knex: Knex): Promise<void> {
  await seedBase(knex);
}
