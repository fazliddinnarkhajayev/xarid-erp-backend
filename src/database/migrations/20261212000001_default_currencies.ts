import type { Knex } from 'knex';
import { DEFAULT_CURRENCIES } from '../reference-data';

/**
 * Bo‘sh (prod) bazada ham standart valyutalar bo‘lsin: birliklar, moddalar va rollar kabi
 * migratsiya bilan keladi (ilgari faqat demo seed qo‘shardi). Mavjudlari o‘zgarmaydi.
 */
export async function up(knex: Knex): Promise<void> {
  await knex('currencies').insert(DEFAULT_CURRENCIES).onConflict('code').ignore();
}

export async function down(): Promise<void> {
  // Valyutalar hujjatlarda ishlatilgan bo‘lishi mumkin — o‘chirilmaydi.
}
