import type { Knex } from 'knex';
import { DEFAULT_ROLES } from '../reference-data';

/**
 * RBAC: rollar bazada (roles) va ularning ruxsatlari (role_permissions).
 *  - Boshlang‘ich rollar eski kodlangan ROLES bilan bir xil ruxsatlar bilan yaratiladi
 *    (+ yangi "ko‘rish" ruxsatlari: ta’minotchilar, mahsulotlar, ma’lumotnomalar — avval hammaga ochiq edi).
 *  - Eski references.manage ruxsati endi ta’minotchi/mahsulotni ham boshqarardi — uni bor rollarga
 *    suppliers.manage va products.manage ham beriladi (xulq o‘zgarmaydi).
 *  - users.role (kod) → users.role_id (FK).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('roles', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('name', 64).notNullable();
    t.text('description').notNullable().defaultTo('');
    t.boolean('system').notNullable().defaultTo(false);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('create unique index roles_name_uq on roles (lower(name))');
  await knex.schema.createTable('role_permissions', (t) => {
    t.uuid('role_id').notNullable().references('id').inTable('roles').onDelete('CASCADE');
    t.string('permission', 64).notNullable();
    t.primary(['role_id', 'permission']);
  });

  const idByKey: Record<string, string> = {};
  for (const r of DEFAULT_ROLES) {
    const [row] = await knex('roles').insert({ name: r.name, description: r.description, system: !!r.system }).returning('id');
    idByKey[r.key] = row.id;
    const perms = new Set(r.permissions);
    if (perms.has('references.manage')) { perms.add('suppliers.manage'); perms.add('products.manage'); }
    if (perms.size) await knex('role_permissions').insert([...perms].map((permission) => ({ role_id: row.id, permission })));
  }

  await knex.schema.alterTable('users', (t) => {
    t.uuid('role_id').references('id').inTable('roles').onDelete('RESTRICT');
  });
  for (const [key, id] of Object.entries(idByKey)) await knex('users').where({ role: key }).update({ role_id: id });
  // Noma’lum kodli foydalanuvchi bo‘lsa — eng cheklangan rol
  await knex('users').whereNull('role_id').update({ role_id: idByKey.VIEWER });
  await knex.raw('alter table users drop constraint if exists users_role_chk');
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('role');
  });
  await knex.raw('alter table users alter column role_id set not null');
  await knex.raw('create index users_role_id_idx on users (role_id)');
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('users', (t) => {
    t.string('role', 32);
  });
  const roles = await knex('roles').select('id', 'name');
  for (const r of roles) {
    const key = DEFAULT_ROLES.find((d) => d.name === r.name)?.key ?? 'VIEWER';
    await knex('users').where({ role_id: r.id }).update({ role: key });
  }
  await knex.raw('alter table users alter column role set not null');
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('role_id');
  });
  await knex.raw(`alter table users add constraint users_role_chk check (role in (${DEFAULT_ROLES.map((r) => `'${r.key}'`).join(',')}))`);
  await knex.schema.dropTable('role_permissions');
  await knex.schema.dropTable('roles');
}
