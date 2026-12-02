#!/usr/bin/env node
/**
 * Administrator yaratish yoki parolini tiklash (prod’da seed yo‘q — birinchi kirish shu bilan).
 *
 * Faqat production bog‘liqliklari (dotenv, knex, pg, bcryptjs) bilan oddiy CommonJS — konteyner ichida ham ishlaydi:
 *   sudo docker exec -it -e ADMIN_PASSWORD='KuchliParol123' xarid-erp-backend \
 *     node scripts/create-admin.js --login admin --name "Administrator"
 *
 * Bayroqlar:
 *   --list             foydalanuvchilar ro‘yxati (parolsiz) va chiqish
 *   --login <login>    administrator logini (majburiy)
 *   --name <ism>       ism (yangi foydalanuvchi uchun, default: Administrator)
 *   --password <p>     yangi parol; ADMIN_PASSWORD orqali bergan ma’qul (shell tarixida qolmaydi)
 *   --yes              5 soniyalik kutishsiz
 *
 * Foydalanuvchi bo‘lsa — paroli yangilanadi, tizim roli (Administrator) beriladi va faollashtiriladi.
 * Yo‘q bo‘lsa — yaratiladi. Har ikki holda barcha kompaniyalarga biriktiriladi.
 * DB_* qayerga qarasa (env / .env) — o‘sha bazaga yozadi; yozishdan oldin manzil ko‘rsatiladi.
 */
require('dotenv/config');
const knexFactory = require('knex');
const bcrypt = require('bcryptjs');

const MIN_PASSWORD_LENGTH = 8;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (!t.startsWith('--')) continue;
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) args[t.slice(2)] = true;
    else { args[t.slice(2)] = next; i++; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const conn = {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || 'xarid_erp',
    user: process.env.DB_USER || 'xarid',
    password: process.env.DB_PASSWORD || '',
  };
  const db = knexFactory({ client: 'pg', connection: conn, pool: { min: 0, max: 2 } });
  try {
    if (args.list) {
      const rows = await db('users as u').join('roles as r', 'r.id', 'u.role_id').orderBy('u.login').select('u.login', 'u.name', 'r.name as role', 'u.active');
      console.table(rows);
      return;
    }
    const login = typeof args.login === 'string' ? args.login.trim().toLowerCase() : '';
    const password = typeof args.password === 'string' ? args.password : process.env.ADMIN_PASSWORD || '';
    if (!/^[a-z0-9._-]{3,}$/.test(login)) throw new Error('--login kerak (kamida 3 belgi: lotin harf, raqam, . _ -).');
    if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`Parol kamida ${MIN_PASSWORD_LENGTH} belgi bo‘lsin (ADMIN_PASSWORD yoki --password).`);

    const role = await db('roles').where({ system: true }).first('id', 'name');
    if (!role) throw new Error('Tizim roli topilmadi — avval migratsiyalarni qo‘llang.');
    const existing = await db('users').whereRaw('lower(login) = ?', [login]).first('id');

    console.log(`Baza: ${conn.user}@${conn.host}:${conn.port}/${conn.database}`);
    console.log(existing ? `“${login}” bor — paroli yangilanadi, rol: ${role.name}.` : `“${login}” yaratiladi, rol: ${role.name}.`);
    if (!args.yes) {
      console.log('5 soniyada yoziladi (bekor qilish: Ctrl+C)...');
      await new Promise((r) => setTimeout(r, 5000));
    }

    const hash = await bcrypt.hash(password, 10);
    await db.transaction(async (trx) => {
      let id = existing && existing.id;
      if (id) {
        await trx('users').where({ id }).update({ password_hash: hash, role_id: role.id, active: true, updated_at: trx.fn.now() });
      } else {
        const name = typeof args.name === 'string' && args.name.trim().length >= 2 ? args.name.trim() : 'Administrator';
        [{ id }] = await trx('users').insert({ name, login, role_id: role.id, active: true, password_hash: hash }).returning('id');
      }
      const companies = await trx('companies').pluck('id');
      if (companies.length) {
        await trx('user_companies').insert(companies.map((c) => ({ user_id: id, company_id: c }))).onConflict(['user_id', 'company_id']).ignore();
      }
      await trx('audit_logs').insert({ entity: 'user', entity_id: id, action: existing ? 'Parol tiklandi (CLI)' : 'Administrator yaratildi (CLI)', note: login }).catch(() => undefined);
    });
    console.log('Tayyor. Kompaniya bo‘lmasa — kirgach Ma’lumotnomalar → Kompaniyalar bo‘limida yarating (sizga avtomatik biriktiriladi).');
  } finally {
    await db.destroy();
  }
}

main().catch((e) => {
  console.error('Xato:', e.message);
  process.exit(1);
});
