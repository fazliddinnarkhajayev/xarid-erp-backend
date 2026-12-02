import type { Knex } from 'knex';
import { DEFAULT_EXPENSE_CATEGORIES } from '../reference-data';

/**
 * Xarajat moddalariga o‘zgarmas `code` (enum) — dasturdagi shartlar nomga emas, kodga tayansin.
 * Standart moddalar nomi bo‘yicha kod oladi; foydalanuvchi qo‘shganlari nomidan yasaladi (EXP_<NOM>, takrorlansa _2, _3...).
 * Kod o‘zgarmasligi trigger bilan baza darajasida ham kafolatlanadi.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('expense_categories', (t) => t.string('code', 32));
  const byName = new Map(DEFAULT_EXPENSE_CATEGORIES.map((c) => [c.name.toLowerCase(), c.code as string]));
  const rows: { id: string; name: string }[] = await knex('expense_categories').select('id', 'name').orderBy('created_at');
  const taken = new Set<string>();
  const pending: { id: string; name: string }[] = [];
  for (const r of rows) {
    const code = byName.get(r.name.toLowerCase());
    if (code && !taken.has(code)) {
      taken.add(code);
      await knex('expense_categories').where({ id: r.id }).update({ code });
    } else pending.push(r);
  }
  for (const r of pending) {
    const slug = r.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'X';
    const base = `EXP_${slug}`;
    let code = base;
    for (let i = 2; taken.has(code); i++) code = `${base}_${i}`;
    taken.add(code);
    await knex('expense_categories').where({ id: r.id }).update({ code });
  }
  await knex.raw('alter table expense_categories alter column code set not null');
  await knex.raw('alter table expense_categories add constraint expense_categories_code_uq unique (code)');
  await knex.raw(`alter table expense_categories add constraint expense_categories_code_chk check (code ~ '^[A-Z][A-Z0-9_]{1,31}$')`);
  await knex.raw(`create or replace function expense_categories_code_immutable() returns trigger as $fn$
    begin
      if new.code is distinct from old.code then
        raise exception 'expense_categories.code o‘zgartirilmaydi (%)', old.code using errcode = 'check_violation';
      end if;
      return new;
    end $fn$ language plpgsql`);
  await knex.raw(`create trigger expense_categories_code_immutable before update of code on expense_categories
    for each row execute function expense_categories_code_immutable()`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('drop trigger if exists expense_categories_code_immutable on expense_categories');
  await knex.raw('drop function if exists expense_categories_code_immutable()');
  await knex.schema.alterTable('expense_categories', (t) => t.dropColumn('code'));
}
