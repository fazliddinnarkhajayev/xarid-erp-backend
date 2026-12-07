import type { Knex } from 'knex';
import * as bcrypt from 'bcryptjs';
import { D, docTotals, dpOf } from '../../common/utils/money';
import { DEFAULT_COUNTRIES, DEFAULT_CURRENCIES, DEFAULT_EXPENSE_CATEGORIES, DEFAULT_PURCHASE_EXPENSE_TYPES, DEFAULT_ROLES, DEFAULT_UNITS, SYSTEM_EXPENSE_CATEGORIES } from '../reference-data';

/**
 * Seed ma’lumotlari ikki qatlam:
 *  - seedBase: ma’lumotnomalar (valyuta, birlik, mamlakat, moddalar, xarajat turlari), 2 kompaniya, rollar,
 *    faqat administrator (admin / demo1234), ta’minotchilar, mahsulotlar, omborlar va kassalar.
 *    `npm run seed` / `db:reset` shuni yuklaydi — hujjatlar yo‘q, toza boshlanadi.
 *  - seedDemo: e2e testlar uchun to‘liq demo stsenariy: qo‘shimcha 4 foydalanuvchi, 13 buyurtma,
 *    10 xarid, 13 kassa operatsiyasi va taqsimotlar (PO-001 stsenariysi). Ledger servislar qoidasi bo‘yicha.
 */
export async function seedBase(knex: Knex) {
  await knex.raw(`truncate table audit_logs, purchase_expenses, supplier_ledger_entries, payment_allocations, cash_transactions, purchase_lines, purchases,
    purchase_order_lines, purchase_orders, document_counters, cash_accounts, warehouses, products, product_categories, suppliers, countries,
    clients, user_companies, users, role_permissions, roles, companies, units, expense_categories, purchase_expense_types, currencies
    restart identity cascade`);


  await knex('currencies').insert(DEFAULT_CURRENCIES);
  // Namunaviy kurslar (1 USD necha birlik) — prod’da Ma’lumotnomalar → Valyutalar’da kiritiladi
  for (const [code, usd_rate] of [['USD', 1], ['CNY', 7.2], ['UZS', 12800]] as const) await knex('currencies').where({ code }).update({ usd_rate });
  await knex('units').insert(DEFAULT_UNITS);
  await knex('countries').insert(DEFAULT_COUNTRIES.map(({ code, name }) => ({ code, name })));
  await knex('purchase_expense_types').insert(DEFAULT_PURCHASE_EXPENSE_TYPES);
  const expCat: Record<string, string> = {};
  for (const c of [...DEFAULT_EXPENSE_CATEGORIES, ...SYSTEM_EXPENSE_CATEGORIES]) {
    const [r] = await knex('expense_categories').insert(c).returning('id');
    expCat[c.name] = r.id;
  }

  const co: Record<string, string> = {};
  for (const [k, code, name] of [['vero', 'VT', 'VERO TOOLS'], ['gozo', 'GC', 'GOZO CERAMICS']]) {
    const [r] = await knex('companies').insert({ code, name }).returning('id');
    co[k] = r.id;
  }

  const role: Record<string, string> = {};
  for (const r of DEFAULT_ROLES) {
    const [row] = await knex('roles').insert({ name: r.name, description: r.description, system: !!r.system }).returning('id');
    role[r.key] = row.id;
    if (r.permissions.length) await knex('role_permissions').insert(r.permissions.map((permission) => ({ role_id: row.id, permission })));
  }


  const hash = bcrypt.hashSync('demo1234', 8);
  const u: Record<string, string> = {};
  /** Foydalanuvchi qo‘shish (bazaviy seed’da faqat administrator). */
  const addUser = async (name: string, login: string, roleKey: string, cos: string[]) => {
    const [r] = await knex('users').insert({ name, login, role_id: role[roleKey], password_hash: hash }).returning('id');
    u[name] = r.id;
    await knex('user_companies').insert(cos.map((c) => ({ user_id: r.id, company_id: co[c] })));
  };
  await addUser('Aziz Karimov', 'admin', 'ADMIN', ['vero', 'gozo']);

  const sup: Record<string, string> = {};
  const suppliers = [
    ['s1', 'Shanghai Tools', 'CN', 'Li Wei', '+86 21 5550 0101', 'sales@shanghaitools.cn', 'Shanghai, Pudong, Zhangjiang yo‘li 88', 'Asosiy elektr asboblar ta’minotchisi'],
    ['s2', 'Foshan Ceramics', 'CN', 'Chen Yu', '+86 757 8220 4410', 'export@foshanceramics.cn', 'Foshan, Chancheng, Jihua 5-ko‘cha 12', 'Kafel va santexnika'],
    ['s3', 'Istanbul Hardware', 'TR', 'Mehmet Yılmaz', '+90 212 555 7788', 'info@istanbulhardware.com.tr', 'İstanbul, Başakşehir, İkitelli OSB', 'Qo‘l asboblari'],
    ['s4', 'Ningbo Electric', 'CN', 'Wang Fang', '+86 574 8770 3321', 'trade@ningboelectric.cn', 'Ningbo, Yinzhou, Qiming yo‘li 300', ''],
    ['s5', 'Toshkent Metall Savdo', 'UZ', 'Jasur Ergashev', '+998 71 200 45 67', 'savdo@tms.uz', 'Toshkent, Yashnobod tumani, Maxtumquli 41', 'Mahalliy ta’minotchi, UZS'],
  ];
  for (const [k, name, country_code, contact, phone, email, address, comment] of suppliers) {
    const [r] = await knex('suppliers').insert({ name, country_code, contact, phone, email, address, comment }).returning('id');
    sup[k] = r.id;
  }

  // Xarid xarajati ta’minotchilari (logistika, bojxona, ombor xizmati)
  const serviceSuppliers = [
    ['x1', 'TransLogistik MChJ', 'UZ', 'Sherzod Aliyev', '+998 90 311 22 33', 'info@translogistik.uz', 'Toshkent, Sergeli tumani', 'Konteyner va avto tashish'],
    ['x2', 'Bojxona Broker Servis', 'UZ', 'Dilshod Rahimov', '+998 71 255 66 77', 'broker@bbs.uz', 'Toshkent, Chilonzor tumani', 'Bojxona rasmiylashtiruvi'],
    ['x3', 'China Freight Co.', 'CN', 'Zhang Min', '+86 21 6888 1200', 'ops@chinafreight.cn', 'Shanghai, Yangshan porti', 'Dengiz fraxti'],
  ];
  for (const [k, name, country_code, contact, phone, email, address, comment] of serviceSuppliers) {
    const [r] = await knex('suppliers').insert({ name, country_code, contact, phone, email, address, comment }).returning('id');
    sup[k] = r.id;
  }

  // Mijozlar (kassa: "Mijozdan to‘lov")
  await knex('clients').insert([
    { name: 'Qurilish Market MChJ', contact: 'Rustam Qodirov', phone: '+998 90 123 45 67', address: 'Toshkent, Olmazor tumani', comment: 'Ulgurji xaridor' },
    { name: 'Uy-Joy Servis', contact: 'Nodira Ismoilova', phone: '+998 93 555 11 22', address: 'Samarqand sh.' },
    { name: 'Asaka Remont', contact: 'Javlon Saidov', phone: '+998 97 700 80 90', address: 'Andijon, Asaka' },
  ]);

  const products: [string, string, string, string, string, number, string][] = [
    ['p1', 'Elektr drel', 'VT-DR-750', 'Elektr asboblar', 'pcs', 5, 'USD'],
    ['p2', 'Perforator 1200W', 'VT-PF-1200', 'Elektr asboblar', 'pcs', 18, 'USD'],
    ['p3', 'Burg‘u to‘plami (13 dona)', 'VT-BR-13', 'Sarf materiallari', 'box', 3.2, 'USD'],
    ['p4', 'Kalitlar to‘plami 24 dona', 'VT-KL-24', 'Qo‘l asboblari', 'box', 7.5, 'USD'],
    ['p5', 'Bolg‘a 500 g', 'VT-BG-500', 'Qo‘l asboblari', 'pcs', 2.1, 'USD'],
    ['p6', 'Elektr kabel 2,5 mm²', 'VT-KB-25', 'Elektr materiallari', 'm', 0.45, 'USD'],
    ['p7', 'Payvandlash elektrodi 3 mm', 'VT-EL-3', 'Sarf materiallari', 'kg', 28000, 'UZS'],
    ['p8', 'Shurupovert 18V', 'VT-SH-18', 'Elektr asboblar', 'pcs', 22, 'USD'],
    ['p9', 'Devor kafeli 30×60', 'GZ-KF-3060', 'Kafel', 'm2', 38, 'CNY'],
    ['p10', 'Pol plitkasi 60×60', 'GZ-PL-6060', 'Kafel', 'm2', 52, 'CNY'],
    ['p11', 'Mozaika “Aqua”', 'GZ-MZ-AQ', 'Kafel', 'm2', 95, 'CNY'],
    ['p12', 'Kafel yelimi', 'GZ-YL-25', 'Qurilish aralashmalari', 'kg', 2.4, 'CNY'],
    ['p13', 'Fuga (oq)', 'GZ-FG-W', 'Qurilish aralashmalari', 'kg', 6.5, 'CNY'],
    ['p14', 'Unitaz “Compact”', 'GZ-UN-CP', 'Santexnika', 'pcs', 420, 'CNY'],
    ['p15', 'Rakovina 60 sm', 'GZ-RK-60', 'Santexnika', 'pcs', 260, 'CNY'],
  ];
  const prod: Record<string, { id: string; name: string; sku: string; unit: string }> = {};
  const cat: Record<string, string> = {};
  for (const name of [...new Set(products.map((p) => p[3]))]) {
    const [r] = await knex('product_categories').insert({ name }).returning('id');
    cat[name] = r.id;
  }
  for (const [k, name, sku, category, unit, price, currency] of products) {
    const [r] = await knex('products').insert({ name, sku, category_id: cat[category], unit, price, currency, active: k !== 'p6' }).returning('id');
    prod[k] = { id: r.id, name, sku, unit };
  }

  const wh: Record<string, string> = {};
  for (const [k, c, name, address] of [
    ['w1', 'vero', 'Toshkent markaziy ombor', 'Sergeli, 6-mavze'],
    ['w2', 'vero', 'Chilonzor ombori', 'Chilonzor, Bunyodkor 15'],
    ['w3', 'gozo', 'Sergeli kafel ombori', 'Sergeli, Yangi Sergeli 3'],
  ]) {
    const [r] = await knex('warehouses').insert({ company_id: co[c], name, address }).returning('id');
    wh[k] = r.id;
  }

  const acc: Record<string, { id: string; company: string; currency: string }> = {};
  for (const [k, c, name, currency] of [
    ['c1', 'vero', 'Asosiy kassa USD', 'USD'],
    ['c2', 'vero', 'Kassa UZS', 'UZS'],
    ['c3', 'gozo', 'Kassa CNY', 'CNY'],
  ]) {
    const [r] = await knex('cash_accounts').insert({ company_id: co[c], name, currency }).returning('id');
    acc[k] = { id: r.id, company: co[c], currency };
  }

  return { knex, co, role, u, sup, prod, wh, acc, expCat, addUser };
}

type BaseCtx = Awaited<ReturnType<typeof seedBase>>;

/** Bazaviy seed + demo hujjatlar (faqat testlar va lokal namoyish uchun). */
export async function seedDemo(knex: Knex) {
  const { co, sup, prod, wh, acc, expCat, u, addUser }: BaseCtx = await seedBase(knex);
  // Demo foydalanuvchilar (har bir boshlang‘ich rol uchun bittadan)
  const users: [string, string, string, string[]][] = [
    ['Dilnoza Rahimova', 'dilnoza', 'PURCHASE_MANAGER', ['vero']],
    ['Bekzod Tursunov', 'bekzod', 'CASHIER', ['vero', 'gozo']],
    ['Malika Yusupova', 'malika', 'ACCOUNTANT', ['vero', 'gozo']],
    ['Sardor Aliyev', 'sardor', 'VIEWER', ['gozo']],
  ];
  for (const [name, login, roleKey, cos] of users) await addUser(name, login, roleKey, cos);

  const audit = (entity: string, entityId: string, action: string, at: string, actor: string, note = '') =>
    knex('audit_logs').insert({ entity, entity_id: entityId, action, actor_id: u[actor], note, created_at: at });
  const ledger = (e: Record<string, unknown>) => knex('supplier_ledger_entries').insert(e);

  // ---------------- Buyurtmalar ----------------
  type OL = { id: string; product_id: string; name: string; unit: string; price: number };
  const orders: Record<string, { id: string; company: string; supplier: string; currency: string; date: string; lines: OL[] }> = {};
  const O = async (
    number: string, c: string, s: string, currency: string, date: string, expected: string, status: string,
    lines: [string, number, number, number?][], x: { disc?: number; comment?: string; by?: string; cancelledAt?: string; reason?: string } = {},
  ) => {
    const by = x.by ?? 'Dilnoza Rahimova';
    const ls = lines.map(([pk, qty, price, disc]) => ({ qty, price, discount: disc ?? 0, p: prod[pk] }));
    const totals = docTotals(ls, x.disc ?? 0, dpOf(currency));
    const [r] = await knex('purchase_orders').insert({
      number, company_id: co[c], supplier_id: sup[s], currency, date, expected_date: expected, status,
      overall_discount: x.disc ?? 0, total: totals.total.toString(), comment: x.comment ?? '', created_by: u[by],
      confirmed_at: status !== 'DRAFT' ? `${date} 10:05+05` : null, confirmed_by: status !== 'DRAFT' ? u[by] : null,
      cancelled_at: x.cancelledAt ? `${x.cancelledAt} 15:40+05` : null, cancelled_by: x.cancelledAt ? u['Aziz Karimov'] : null, cancel_reason: x.reason ?? '',
      created_at: `${date} 09:20+05`,
    }).returning('id');
    const inserted: OL[] = [];
    for (const [i, l] of ls.entries()) {
      const [lr] = await knex('purchase_order_lines').insert({
        order_id: r.id, line_no: i + 1, product_id: l.p.id, name: l.p.name, sku: l.p.sku, unit: l.p.unit, qty: l.qty, price: l.price, discount: l.discount,
      }).returning('id');
      inserted.push({ id: lr.id, product_id: l.p.id, name: l.p.name, unit: l.p.unit, price: l.price });
    }
    orders[number] = { id: r.id, company: co[c], supplier: sup[s], currency, date, lines: inserted };
    await audit('order', r.id, 'Yaratildi (qoralama)', `${date} 09:20+05`, by);
    if (status !== 'DRAFT') await audit('order', r.id, 'Tasdiqlandi', `${date} 10:05+05`, by);
    if (status === 'CANCELLED') await audit('order', r.id, 'Bekor qilindi', `${x.cancelledAt} 15:40+05`, 'Aziz Karimov', x.reason);
  };
  await O('PO-001', 'vero', 's1', 'USD', '2026-10-02', '2026-11-30', 'CONFIRMED', [['p1', 1000, 5]], { comment: 'Yangi yil mavsumi uchun drel partiyasi. 3 bosqichda yetkaziladi.' });
  await O('PO-002', 'vero', 's4', 'USD', '2026-10-18', '2026-12-20', 'CONFIRMED', [['p2', 120, 18], ['p8', 80, 22, 40]], { disc: 60, comment: 'Ningbo bilan kelishilgan: 80 dona shurupovertga 40 USD chegirma.' });
  await O('PO-003', 'vero', 's3', 'USD', '2026-10-05', '2026-10-25', 'CONFIRMED', [['p5', 500, 2.1], ['p4', 200, 7.5]], { disc: 50 });
  await O('PO-004', 'vero', 's1', 'USD', '2026-11-25', '2027-01-10', 'DRAFT', [['p3', 300, 3.2]]);
  await O('PO-005', 'vero', 's4', 'USD', '2026-09-20', '2026-10-20', 'CANCELLED', [['p6', 5000, 0.45]], { cancelledAt: '2026-09-24', reason: 'Ta’minotchi narxni 20% ga oshirdi, kelishuv bekor qilindi.' });
  await O('PO-006', 'vero', 's5', 'UZS', '2026-10-08', '2026-11-10', 'CONFIRMED', [['p7', 400, 28000]]);
  await O('PO-007', 'gozo', 's2', 'CNY', '2026-10-12', '2026-12-05', 'CONFIRMED', [['p9', 1200, 38], ['p11', 150, 95]], { by: 'Aziz Karimov' });
  await O('PO-008', 'gozo', 's2', 'CNY', '2026-09-28', '2026-10-30', 'CONFIRMED', [['p10', 900, 52]], { by: 'Aziz Karimov' });
  await O('PO-009', 'gozo', 's2', 'CNY', '2026-11-27', '2027-01-20', 'DRAFT', [['p14', 40, 420], ['p15', 40, 260]], { by: 'Aziz Karimov' });
  await O('PO-010', 'gozo', 's2', 'CNY', '2026-11-15', '2027-01-15', 'CONFIRMED', [['p12', 3000, 2.4], ['p13', 600, 6.5]], { by: 'Aziz Karimov' });
  await O('PO-011', 'vero', 's3', 'USD', '2026-10-22', '2026-11-20', 'CONFIRMED', [['p8', 60, 22]]);
  await O('PO-012', 'gozo', 's2', 'CNY', '2026-10-01', '2026-11-01', 'CANCELLED', [['p11', 300, 98]], { by: 'Aziz Karimov', cancelledAt: '2026-10-03', reason: 'Rang namunasi mos kelmadi.' });
  await O('PO-013', 'vero', 's1', 'USD', '2026-11-20', '2026-12-28', 'CONFIRMED', [['p2', 50, 17.5], ['p3', 400, 3.1]]);

  // ---------------- Xaridlar ----------------
  const pur: Record<string, { id: string; total: string }> = {};
  const P = async (
    number: string, poNum: string, date: string, w: string, status: string, lines: [number, number, number?, number?][],
    x: { tno?: string; disc?: number; comment?: string; by?: string; cancelledAt?: string; reason?: string } = {},
  ) => {
    const o = orders[poNum];
    const by = x.by ?? 'Dilnoza Rahimova';
    const ls = lines.map(([i, qty, price, disc]) => ({ ol: o.lines[i], qty, price: price ?? o.lines[i].price, discount: disc ?? 0 }));
    const totals = docTotals(ls, x.disc ?? 0, dpOf(o.currency));
    const posted = status === 'POSTED' || !!x.cancelledAt;
    const [r] = await knex('purchases').insert({
      number, order_id: o.id, company_id: o.company, supplier_id: o.supplier, currency: o.currency, warehouse_id: wh[w], date, status,
      transport_no: x.tno ?? '', overall_discount: x.disc ?? 0, total: totals.total.toString(), comment: x.comment ?? '',
      created_by: u[by], posted_at: posted ? `${date} 11:12+05` : null, posted_by: posted ? u[by] : null,
      cancelled_at: x.cancelledAt ? `${x.cancelledAt} 14:30+05` : null, cancelled_by: x.cancelledAt ? u['Malika Yusupova'] : null, cancel_reason: x.reason ?? '',
      created_at: `${date} 11:00+05`,
    }).returning('id');
    await knex('purchase_lines').insert(ls.map((l) => ({
      purchase_id: r.id, order_line_id: l.ol.id, product_id: l.ol.product_id, name: l.ol.name, unit: l.ol.unit, qty: l.qty, price: l.price, discount: l.discount,
    })));
    pur[number] = { id: r.id, total: totals.total.toString() };
    await audit('purchase', r.id, 'Yaratildi (qoralama)', `${date} 11:00+05`, by);
    if (posted) {
      await ledger({ company_id: o.company, supplier_id: o.supplier, currency: o.currency, date, entry_type: 'PURCHASE', doc_type: 'purchase', doc_id: r.id, doc_number: number, amount: totals.total.negated().toString() });
      await audit('purchase', r.id, 'Postlandi: ta’minotchi qarzi yozildi', `${date} 11:12+05`, by);
      await audit('order', o.id, `${number} xaridi postlandi`, `${date} 11:12+05`, by);
    }
    if (status === 'CANCELLED') {
      await ledger({ company_id: o.company, supplier_id: o.supplier, currency: o.currency, date: x.cancelledAt, entry_type: 'PURCHASE_REVERSAL', doc_type: 'purchase', doc_id: r.id, doc_number: number, amount: totals.total.toString() });
      await audit('purchase', r.id, 'Bekor qilindi: storno yozuvi yaratildi', `${x.cancelledAt} 14:30+05`, 'Malika Yusupova', x.reason);
      await audit('order', o.id, `${number} xaridi bekor qilindi`, `${x.cancelledAt} 14:30+05`, 'Malika Yusupova');
    }
  };
  await P('IN-001', 'PO-001', '2026-10-10', 'w1', 'POSTED', [[0, 300]], { tno: '01 A 777 AA', comment: 'Birinchi partiya.' });
  await P('IN-002', 'PO-001', '2026-10-28', 'w1', 'POSTED', [[0, 500]], { tno: '01 B 245 CA' });
  await P('IN-003', 'PO-003', '2026-10-20', 'w2', 'POSTED', [[0, 500], [1, 200]], { disc: 50 });
  await P('IN-004', 'PO-006', '2026-10-25', 'w1', 'POSTED', [[0, 250]]);
  await P('IN-005', 'PO-007', '2026-11-05', 'w3', 'POSTED', [[0, 800], [1, 150, 95, 250]], { by: 'Aziz Karimov', tno: 'Konteyner MSKU 403118' });
  await P('IN-006', 'PO-008', '2026-10-24', 'w3', 'POSTED', [[0, 900]], { by: 'Aziz Karimov' });
  await P('IN-007', 'PO-011', '2026-11-12', 'w1', 'POSTED', [[0, 60]]);
  await P('IN-008', 'PO-007', '2026-11-29', 'w3', 'DRAFT', [[0, 200]], { by: 'Aziz Karimov', comment: 'Ikkinchi konteyner, hali yetib kelmagan.' });
  await P('IN-009', 'PO-011', '2026-11-03', 'w2', 'CANCELLED', [[0, 60]], { cancelledAt: '2026-11-04', reason: 'Noto‘g‘ri ombor tanlangan, IN-007 bilan qayta kiritildi.' });
  await P('IN-010', 'PO-013', '2026-11-26', 'w2', 'POSTED', [[1, 400]]);

  // ---------------- Kassa ----------------
  const OPS: Record<string, 'IN' | 'OUT'> = { GENERAL_INCOME: 'IN', GENERAL_EXPENSE: 'OUT', SUPPLIER_PAYMENT: 'OUT', SUPPLIER_REFUND: 'IN' };
  const cash: Record<string, string> = {};
  const purchaseCat = (await knex('expense_categories').where({ code: 'PURCHASE' }).first('id')).id as string;
  const C = async (number: string, a: string, date: string, operation: string, amount: number, status: string, x: { s?: string; p?: string; comment?: string; by?: string; exp?: string } = {}) => {
    const ac = acc[a];
    const by = x.by ?? 'Bekzod Tursunov';
    const [r] = await knex('cash_transactions').insert({
      number, company_id: ac.company, account_id: ac.id, currency: ac.currency, date, operation, direction: OPS[operation], amount, status,
      supplier_id: x.s ? sup[x.s] : null, comment: x.comment ?? '', purchase_id: x.p ? pur[x.p].id : null,
      expense_category_id: operation === 'GENERAL_EXPENSE' ? expCat[x.exp ?? 'Boshqa xarajatlar'] : x.p ? purchaseCat : null, created_by: u[by],
      posted_at: status === 'POSTED' ? `${date} 12:00+05` : null, posted_by: status === 'POSTED' ? u[by] : null, created_at: `${date} 12:00+05`,
    }).returning('id');
    cash[number] = r.id;
    await audit('cash', r.id, status === 'DRAFT' ? 'Yaratildi (qoralama)' : 'Postlandi', `${date} 12:00+05`, by);
    if (status === 'POSTED' && x.s) {
      const pay = operation === 'SUPPLIER_PAYMENT';
      await ledger({ company_id: ac.company, supplier_id: sup[x.s], currency: ac.currency, date, entry_type: pay ? 'PAYMENT' : 'REFUND', doc_type: 'cash', doc_id: r.id, doc_number: number, amount: pay ? amount : -amount });
    }
  };
  await C('KS-001', 'c1', '2026-09-01', 'GENERAL_INCOME', 20000, 'POSTED', { comment: 'Boshlang‘ich qoldiq', by: 'Aziz Karimov' });
  await C('KS-002', 'c1', '2026-10-12', 'SUPPLIER_PAYMENT', 1500, 'POSTED', { s: 's1', p: 'IN-001', comment: 'IN-001 uchun to‘lov' });
  await C('KS-003', 'c1', '2026-10-22', 'SUPPLIER_PAYMENT', 1500, 'POSTED', { s: 's3', p: 'IN-003' });
  await C('KS-004', 'c1', '2026-10-11', 'GENERAL_EXPENSE', 120, 'POSTED', { comment: 'Trans Logistic MChJ — IN-001 transport xarajati', exp: 'Transport va logistika' });
  await C('KS-005', 'c2', '2026-09-01', 'GENERAL_INCOME', 50000000, 'POSTED', { comment: 'Boshlang‘ich qoldiq', by: 'Aziz Karimov' });
  await C('KS-006', 'c2', '2026-10-27', 'SUPPLIER_PAYMENT', 4000000, 'POSTED', { s: 's5', p: 'IN-004' });
  await C('KS-007', 'c3', '2026-09-01', 'GENERAL_INCOME', 200000, 'POSTED', { comment: 'Boshlang‘ich qoldiq', by: 'Aziz Karimov' });
  await C('KS-008', 'c3', '2026-10-24', 'SUPPLIER_PAYMENT', 46800, 'POSTED', { s: 's2', p: 'IN-006' });
  await C('KS-009', 'c1', '2026-10-28', 'SUPPLIER_PAYMENT', 500, 'POSTED', { s: 's1', p: 'IN-002', comment: 'IN-002 uchun qisman to‘lov' });
  await C('KS-010', 'c1', '2026-11-14', 'GENERAL_INCOME', 100, 'POSTED', { comment: 'Istanbul Hardware — nuqsonli kalit to‘plamlari uchun qaytim' });
  await C('KS-011', 'c2', '2026-11-18', 'GENERAL_INCOME', 5000000, 'POSTED', { comment: 'Ta’sischi — aylanma mablag‘' });
  await C('KS-012', 'c1', '2026-11-30', 'GENERAL_EXPENSE', 85, 'DRAFT', { comment: 'Bojxona broker — deklaratsiya xizmati', exp: 'Bojxona va deklaratsiya' });
  await C('KS-013', 'c3', '2026-11-10', 'SUPPLIER_PAYMENT', 20000, 'POSTED', { s: 's2', p: 'IN-005' });

  // ---------------- Taqsimotlar ----------------
  const A = async (cashNo: string, purNo: string, amount: number, date: string) => {
    if (D(amount).gt(pur[purNo].total)) throw new Error(`Seed: ${purNo} dan ortiq taqsimot`);
    await knex('payment_allocations').insert({ payment_id: cash[cashNo], purchase_id: pur[purNo].id, amount, date, created_by: u['Bekzod Tursunov'], created_at: `${date} 12:10+05` });
    await audit('purchase', pur[purNo].id, `To‘lov taqsimlandi: ${cashNo}`, `${date} 12:10+05`, 'Bekzod Tursunov');
  };
  // Har bir to‘lov bitta xaridga bog‘langan va to‘liq taqsimlangan (avans yo‘q)
  await A('KS-002', 'IN-001', 1500, '2026-10-12');
  await A('KS-009', 'IN-002', 500, '2026-10-28');
  await A('KS-003', 'IN-003', 1500, '2026-10-22');
  await A('KS-006', 'IN-004', 4000000, '2026-10-27');
  await A('KS-008', 'IN-006', 46800, '2026-10-24');
  await A('KS-013', 'IN-005', 20000, '2026-11-10');


  await knex('document_counters').insert([{ prefix: 'PO', value: 13 }, { prefix: 'IN', value: 10 }, { prefix: 'KS', value: 13 }]);
}
