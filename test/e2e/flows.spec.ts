import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import knexLib, { Knex } from 'knex';
import request from 'supertest';

// Test bazasi: DB_NAME_TEST (default: <DB_NAME>_test). Har ishga tushishda qayta migratsiya + demo ma’lumotlar (fixtures/demo).
process.env.DB_NAME = process.env.DB_NAME_TEST || `${process.env.DB_NAME || 'xarid_erp'}_test`;
process.env.JWT_SECRET = 'test-secret';

import { buildKnexConfig } from '../../src/database/knex.config';
import { seedDemo } from '../../src/database/fixtures/demo';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/main';

jest.setTimeout(60000);

let app: INestApplication;
let db: Knex;
const tokens: Record<string, string> = {};

const api = (login = 'admin') => {
  const agent = request(app.getHttpServer());
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${tokens[login]}`);
  return {
    get: (url: string) => auth(agent.get(`/api${url}`)),
    post: (url: string, body: object = {}) => auth(agent.post(`/api${url}`).send(body)),
    patch: (url: string, body: object = {}) => auth(agent.patch(`/api${url}`).send(body)),
    delete: (url: string) => auth(agent.delete(`/api${url}`)),
  };
};
const id = async (table: string, number: string) => (await db(table).where({ number }).first('id')).id as string;
const expCat = async (name: string) => (await db('expense_categories').where({ name }).first('id')).id as string;
const companyId = async (code: string) => (await db('companies').where({ code }).first('id')).id as string;
const supplierId = async (name: string) => (await db('suppliers').where({ name }).first('id')).id as string;
const balance = async (co: string, sup: string, cur: string) => {
  const [{ s }] = await db('supplier_ledger_entries').where({ company_id: co, supplier_id: sup, currency: cur }).sum({ s: 'amount' });
  return Number(s);
};

beforeAll(async () => {
  db = knexLib(buildKnexConfig(process.env));
  await db.raw('drop schema public cascade; create schema public'); // rollback emas: down-migratsiyalar ma’lumotni himoya qiladi
  await db.migrate.latest();
  await seedDemo(db); // bazaviy seed + demo hujjatlar (PO-001 stsenariysi)
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await configureApp(app);
  await app.init();
  for (const login of ['admin', 'dilnoza', 'bekzod', 'malika', 'sardor']) {
    const r = await request(app.getHttpServer()).post('/api/auth/login').send({ login, password: 'demo1234' });
    tokens[login] = r.body.token;
  }
});

afterAll(async () => {
  await app?.close();
  await db?.destroy();
});

describe('auth', () => {
  it('noto‘g‘ri parol → 401, token bo‘lmasa → 401', async () => {
    const r = await request(app.getHttpServer()).post('/api/auth/login').send({ login: 'admin', password: 'xato' });
    expect(r.status).toBe(401);
    expect((await request(app.getHttpServer()).get('/api/purchase-orders')).status).toBe(401);
  });
  it('me: rol, huquqlar va kompaniyalar', async () => {
    const r = await api('sardor').get('/auth/me');
    expect(r.body.roleLabel).toBe('Kuzatuvchi');
    expect(r.body.companies.map((c: any) => c.code)).toEqual(['GC']);
    expect(r.body.permissions).not.toContain('orders.create');
  });
});

describe('ro‘yxatlar', () => {
  it('buyurtmalar: stats, xarid holati filtri, saralash', async () => {
    const r = await api().get('/purchase-orders?size=50');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(13);
    expect(r.body.stats).toMatchObject({ total: 13, draft: 2, cancelled: 2 });
    const po1 = r.body.items.find((o: any) => o.number === 'PO-001');
    expect(po1.fulfillment).toBe('PARTIALLY_PURCHASED');
    expect(po1.progress).toBeCloseTo(0.8);
    const full = await api().get('/purchase-orders?fulfillment=FULLY_PURCHASED');
    expect(full.body.items.every((o: any) => o.fulfillment === 'FULLY_PURCHASED')).toBe(true);
    const byTotal = await api().get('/purchase-orders?sort=number:asc&size=3');
    expect(byTotal.body.items.map((o: any) => o.number)).toEqual(['PO-001', 'PO-002', 'PO-003']);
  });

  it('xaridlar: to‘lov holati va qoldiq qarz', async () => {
    const r = await api().get('/purchases?size=50');
    const in1 = r.body.items.find((p: any) => p.number === 'IN-001');
    expect(in1).toMatchObject({ total: 1500, paid: 1500, outstanding: 0, payStatus: 'PAID' });
    const in2 = r.body.items.find((p: any) => p.number === 'IN-002');
    expect(in2).toMatchObject({ total: 2500, paid: 500, outstanding: 2000, payStatus: 'PARTIALLY_PAID' });
    const unpaid = await api().get('/purchases?pay=UNPAID&companyId=' + (await companyId('VT')));
    expect(unpaid.body.items.map((p: any) => p.number).sort()).toEqual(['IN-007', 'IN-010']);
  });

  it('kassa: qoldiqlar', async () => {
    const r = await api().get('/cash/accounts');
    const usd = r.body.find((a: any) => a.name === 'Asosiy kassa USD');
    expect(usd.balance).toBe(20000 - 1500 - 500 - 1500 - 120 + 100);
  });

  it('ta’minotchilar: qarz filtri', async () => {
    const r = await api().get('/suppliers?bal=debt');
    expect(r.body.items.map((s: any) => s.name).sort()).toEqual(['Foshan Ceramics', 'Istanbul Hardware', 'Shanghai Tools', 'Toshkent Metall Savdo']);
    expect(r.body.stats).toMatchObject({ total: 8, debt: 4, adv: 0 }); // 5 tovar + 3 xarajat ta’minotchisi — bitta ro‘yxat
  });
});

describe('demo stsenariy: PO-001 (1000 dona drel)', () => {
  let po1: string, line: string, wh: string, newPurchase: string;
  let vt: string, s1: string;

  beforeAll(async () => {
    po1 = await id('purchase_orders', 'PO-001');
    line = (await db('purchase_order_lines').where({ order_id: po1 }).first('id')).id;
    wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    vt = await companyId('VT');
    s1 = await supplierId('Shanghai Tools');
  });

  it('qolgan 200 dan ortiq (201) xarid taqiqlanadi', async () => {
    const r = await api('dilnoza').post('/purchases', { orderId: po1, warehouseId: wh, date: '2026-11-30', lines: [{ orderLineId: line, qty: 201 }] });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('QTY_EXCEEDS_REMAINING');
  });

  it('200 dona: yaratish → postlash → buyurtma to‘liq xarid qilingan, qarz oshadi', async () => {
    expect(await balance(vt, s1, 'USD')).toBe(-3240);
    const c = await api('dilnoza').post('/purchases', { orderId: po1, warehouseId: wh, date: '2026-11-30', lines: [{ orderLineId: line, qty: 200 }] });
    expect(c.status).toBe(201);
    expect(c.body.number).toBe('IN-011');
    newPurchase = c.body.id;
    const p = await api('dilnoza').post(`/purchases/${newPurchase}/post`);
    expect(p.status).toBe(200);
    const o = await api().get(`/purchase-orders/${po1}`);
    expect(o.body.fulfillment).toBe('FULLY_PURCHASED');
    expect(o.body.lines[0]).toMatchObject({ purchased: 1000, remaining: 0 });
    expect(await balance(vt, s1, 'USD')).toBe(-4240);
  });

  it('takroriy post → 409 ALREADY_POSTED, ledger o‘zgarmaydi', async () => {
    const r = await api('dilnoza').post(`/purchases/${newPurchase}/post`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('ALREADY_POSTED');
    expect(await balance(vt, s1, 'USD')).toBe(-4240);
  });

  it('ta’minotchiga to‘lov: xarid ham, ta’minotchi ham bo‘lmasa va qoldiqdan ortiq bo‘lsa rad etiladi', async () => {
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const nobody = await api('bekzod').post('/cash/transactions', { accountId: usd, date: '2026-11-30', operation: 'SUPPLIER_PAYMENT', amount: 100, post: true });
    expect(nobody.status).toBe(422);
    expect(JSON.stringify(nobody.body)).toContain('supplierId');
    const over = await api('bekzod').post('/cash/transactions', { accountId: usd, date: '2026-11-30', operation: 'SUPPLIER_PAYMENT', purchaseId: newPurchase, amount: 1000.01, post: true });
    expect(over.body.error.code).toBe('EXCEEDS_PURCHASE');
    expect((await request(app.getHttpServer()).get('/api/allocations/advances').set('Authorization', `Bearer ${tokens.bekzod}`)).status).toBe(404);
    const ok = await api('bekzod').post('/cash/transactions', { accountId: usd, date: '2026-11-30', operation: 'SUPPLIER_PAYMENT', purchaseId: newPurchase, amount: 1000, post: true });
    expect(ok.status).toBe(201);
    expect((await api().get(`/purchases/${newPurchase}`)).body).toMatchObject({ paid: 1000, outstanding: 0, payStatus: 'PAID' });
    expect(await balance(vt, s1, 'USD')).toBe(-3240);
  });

  it('to‘lovi bor xarid bekor qilinmaydi; to‘lov kassada bekor qilingach xarid bekor qilinadi', async () => {
    const blocked = await api('malika').post(`/purchases/${newPurchase}/cancel`, { reason: 'Test bekor qilish' });
    expect(blocked.body.error.code).toBe('HAS_ALLOCATIONS');
    const pay = (await api().get(`/purchases/${newPurchase}`)).body.allocations[0];
    expect((await api('malika').post(`/cash/transactions/${pay.paymentId}/cancel`, { reason: 'Xato to‘lov' })).status).toBe(200);
    expect((await api().get(`/purchases/${newPurchase}`)).body).toMatchObject({ paid: 0, payStatus: 'UNPAID' });
    expect((await api('malika').post(`/purchases/${newPurchase}/cancel`, { reason: 'Test bekor qilish' })).status).toBe(200);
    expect(await balance(vt, s1, 'USD')).toBe(-3240);
    const o = await api().get(`/purchase-orders/${po1}`);
    expect(o.body.fulfillment).toBe('PARTIALLY_PURCHASED');
    const twice = await api('malika').post(`/purchases/${newPurchase}/cancel`, { reason: 'Test bekor qilish' });
    expect(twice.body.error.code).toBe('ALREADY_CANCELLED');
  });

  it('parallel postlar buyurtmadan ortiq xarid qila olmaydi (faqat bittasi o‘tadi)', async () => {
    const mk = () => api('dilnoza').post('/purchases', { orderId: po1, warehouseId: wh, date: '2026-11-30', lines: [{ orderLineId: line, qty: 150 }] });
    const [a, b] = await Promise.all([mk(), mk()]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const res = await Promise.all([api('dilnoza').post(`/purchases/${a.body.id}/post`), api('dilnoza').post(`/purchases/${b.body.id}/post`)]);
    const statuses = res.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 422]);
    expect(res.find((r) => r.status === 422)!.body.error.code).toBe('QTY_EXCEEDS_REMAINING');
    const o = await api().get(`/purchase-orders/${po1}`);
    expect(o.body.lines[0]).toMatchObject({ purchased: 950, remaining: 50 });
  });

  it('akt sverka: boshlang‘ich + harakatlar = yakuniy = ledger balansi', async () => {
    const r = await api('malika').get(`/reports/reconciliation?companyId=${vt}&supplierId=${s1}&currency=USD&from=2026-10-15&to=2026-12-31`);
    expect(r.status).toBe(200);
    expect(r.body.opening).toBe(-1500 + 1500);
    const net = r.body.rows.reduce((s: number, x: any) => s + x.credit - x.debit, 0);
    expect(r.body.closing).toBeCloseTo(r.body.opening + net, 2);
    expect(r.body.closing).toBe(await balance(vt, s1, 'USD'));
  });
});

describe('kassa qoidalari', () => {
  it('qoldiqdan ortiq chiqim → INSUFFICIENT_FUNDS; faqat umumiy kirim/chiqim, tavsif majburiy', async () => {
    const accId = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const out = await api('bekzod').post('/cash/transactions', { accountId: accId, date: '2026-11-30', operation: 'GENERAL_EXPENSE', amount: 999999, comment: 'Test chiqim', expenseCategoryId: await expCat('Ijara'), post: true });
    expect(out.body.error.code).toBe('INSUFFICIENT_FUNDS');
    expect(await db('cash_transactions').where({ amount: 999999 }).first()).toBeUndefined(); // rollback
    for (const operation of ['OPENING_BALANCE', 'SUPPLIER_REFUND']) {
      const r = await api('bekzod').post('/cash/transactions', { accountId: accId, date: '2026-11-30', operation, amount: 10, comment: 'x x x', post: true });
      expect(r.status).toBe(422);
    }
    const noDesc = await api('bekzod').post('/cash/transactions', { accountId: accId, date: '2026-11-30', operation: 'GENERAL_INCOME', amount: 10, post: true });
    expect(noDesc.status).toBe(422);
    expect(JSON.stringify(noDesc.body)).toContain('comment');
    const ok = await api('bekzod').post('/cash/transactions', { accountId: accId, date: '2026-11-30', operation: 'GENERAL_INCOME', amount: 10, comment: 'Ta’sischi — qo‘shimcha mablag‘', post: true });
    expect(ok.status).toBe(201);
    expect((await db('cash_transactions').where({ id: ok.body.id }).first()).status).toBe('POSTED');
  });

  it('to‘lov bekor qilinsa barcha taqsimotlari avtomatik qaytadi va storno yoziladi', async () => {
    const s5 = await supplierId('Toshkent Metall Savdo');
    const ks6 = await id('cash_transactions', 'KS-006');
    const { company_id: gc, currency: cur } = await db('cash_transactions').where({ id: ks6 }).first('company_id', 'currency');
    const before = await balance(gc, s5, cur);
    expect((await api('admin').post(`/cash/transactions/${ks6}/cancel`, { reason: 'Test' })).status).toBe(200);
    expect(await balance(gc, s5, cur)).toBe(before - 4000000);
    expect(await db('payment_allocations').where({ payment_id: ks6 }).whereNull('reversed_at').first()).toBeUndefined();
  });
});

describe('kassa chiqimi: xarid uchun to‘lov', () => {
  it('xaridga bog‘lanadi: qarz kamayadi, avtomatik taqsimlanadi; bekor qilinsa hammasi qaytadi', async () => {
    const vt = await companyId('VT');
    const s2 = await supplierId('Istanbul Hardware');
    const p1 = (await db('products').where({ sku: 'VT-DR-750' }).first('id')).id;
    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const uzs = (await db('cash_accounts').where({ name: 'Kassa UZS' }).first('id')).id;
    const c = await api('dilnoza').post('/purchases', { companyId: vt, supplierId: s2, currency: 'USD', warehouseId: wh, date: '2026-11-30', lines: [{ productId: p1, qty: 2, price: 10 }] });
    const pid = c.body.id as string;
    // qoralama xarid ro‘yxatda yo‘q
    expect((await api('bekzod').get(`/cash/payable-purchases?accountId=${usd}`)).body.some((p: any) => p.id === pid)).toBe(false);
    await api('dilnoza').post(`/purchases/${pid}/post`);
    const payable = await api('bekzod').get(`/cash/payable-purchases?accountId=${usd}`);
    expect(payable.body.find((p: any) => p.id === pid)).toMatchObject({ total: 20, paid: 0, outstanding: 20, supplier: { id: s2 } });
    expect((await api('bekzod').get(`/cash/payable-purchases?accountId=${uzs}`)).body.some((p: any) => p.id === pid)).toBe(false);

    // tizim moddasini oddiy chiqimda ishlatib bo‘lmaydi, faolsizlantirib ham bo‘lmaydi
    const purCat = (await db('expense_categories').where({ code: 'PURCHASE' }).first()) as any;
    expect(purCat.system).toBe(true);
    const plain = await api('bekzod').post('/cash/transactions', { accountId: usd, date: '2026-11-30', operation: 'GENERAL_EXPENSE', amount: 5, comment: 'Xato', expenseCategoryId: purCat.id });
    expect(plain.body.error.code).toBe('PURCHASE_REQUIRED');
    expect((await api().patch(`/expense-categories/${purCat.id}`, { name: purCat.name, active: false })).body.error.code).toBe('SYSTEM_LOCKED');

    const base = { date: '2026-11-30', operation: 'SUPPLIER_PAYMENT', purchaseId: pid, comment: 'Xarid to‘lovi' };
    expect((await api('bekzod').post('/cash/transactions', { ...base, accountId: uzs, amount: 5 })).body.error.code).toBe('CURRENCY_MISMATCH');
    expect((await api('bekzod').post('/cash/transactions', { ...base, accountId: usd, amount: 25 })).body.error.code).toBe('EXCEEDS_PURCHASE');

    const before = await balance(vt, s2, 'USD');
    const pay = await api('admin').post('/cash/transactions', { ...base, accountId: usd, amount: 20, post: true });
    expect(pay.status).toBe(201);
    const t = await api().get(`/cash/transactions/${pay.body.id}`);
    expect(t.body).toMatchObject({ operation: 'SUPPLIER_PAYMENT', supplier: { id: s2 }, purchase: { id: pid }, expenseCategory: { code: 'PURCHASE' }, allocated: 20 });
    expect(await balance(vt, s2, 'USD')).toBe(before + 20);
    expect((await api().get(`/purchases/${pid}`)).body).toMatchObject({ paid: 20, outstanding: 0, payStatus: 'PAID' });
    expect((await api('bekzod').get(`/cash/payable-purchases?accountId=${usd}`)).body.some((p: any) => p.id === pid)).toBe(false);

    // bekor qilish: taqsimot avtomatik qaytadi, ledger storno
    expect((await api('admin').post(`/cash/transactions/${pay.body.id}/cancel`, { reason: 'Xato summa' })).status).toBe(200);
    expect(await balance(vt, s2, 'USD')).toBe(before);
    expect((await api().get(`/purchases/${pid}`)).body).toMatchObject({ paid: 0, outstanding: 20, payStatus: 'UNPAID' });
  });
});

describe('xarid xarajatlari', () => {
  it('xarid ichida majburiyat (kassaga tegmaydi); kassadan "xarid xarajati uchun to‘lov" bilan to‘lanadi', async () => {
    const vt = await companyId('VT');
    const s2 = await supplierId('Istanbul Hardware');
    const p1 = (await db('products').where({ sku: 'VT-DR-750' }).first('id')).id;
    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const uzs = (await db('cash_accounts').where({ name: 'Kassa UZS' }).first('id')).id;
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const transport = (await db('purchase_expense_types').where({ code: 'TRANSPORT' }).first('id')).id;
    const x1 = await supplierId('TransLogistik MChJ');
    const cashBal = async (acc: string) => (await api().get('/cash/accounts')).body.find((a: any) => a.id === acc).balance as number;
    const c = await api('dilnoza').post('/purchases', { companyId: vt, supplierId: s2, currency: 'USD', warehouseId: wh, date: '2026-11-30', lines: [{ productId: p1, qty: 1, price: 50 }] });
    const pid = c.body.id as string;

    // 1) majburiyat: qoralama xaridga ham; kassa qoldig‘i o‘zgarmaydi
    const uzsBefore = await cashBal(uzs);
    expect((await api('dilnoza').post(`/purchases/${pid}/expenses`, { supplierId: x1, date: '2026-11-30', currency: 'UZS', amount: 1 })).body.error.field).toBe('typeId');
    expect((await api('dilnoza').post(`/purchases/${pid}/expenses`, { typeId: transport, date: '2026-11-30', currency: 'UZS', amount: 1 })).body.error.field).toBe('supplierId');
    const x1Before = await balance(vt, x1, 'UZS');
    const e = await api('dilnoza').post(`/purchases/${pid}/expenses`, { typeId: transport, supplierId: x1, date: '2026-11-30', currency: 'UZS', amount: 150000, comment: 'Yuk mashinasi' });
    expect(e.status).toBe(201);
    expect(e.body.number).toMatch(/^XR-\d{3}$/);
    expect(await cashBal(uzs)).toBe(uzsBefore);
    expect(await balance(vt, x1, 'UZS')).toBe(x1Before - 150000); // xarajat ta’minotchisiga qarzimiz
    let d = (await api().get(`/purchases/${pid}`)).body;
    expect(d.expenses[0]).toMatchObject({ number: e.body.number, status: 'ACTIVE', amount: 150000, paid: 0, outstanding: 150000, payStatus: 'UNPAID', payments: [], type: { code: 'TRANSPORT' }, supplier: { id: x1 } });
    expect(d.expenseTotals).toEqual([{ currency: 'UZS', amount: 150000, paid: 0, outstanding: 150000 }]);
    expect(d.openExpenses).toBe(1);
    expect((await api().get('/purchases?size=100')).body.items.find((x: any) => x.id === pid).openExpenses).toBe(1);

    // 2) kassada to‘lanadiganlar ro‘yxati: shu kompaniya + valyuta
    expect((await api('bekzod').get(`/cash/payable-expenses?accountId=${uzs}`)).body.find((x: any) => x.id === e.body.id)).toMatchObject({ outstanding: 150000, purchase: { id: pid }, supplier: { id: x1 } });
    expect((await api('bekzod').get(`/cash/payable-expenses?accountId=${usd}`)).body.some((x: any) => x.id === e.body.id)).toBe(false);

    // 3) tizim moddasini oddiy chiqimda ishlatib bo‘lmaydi
    const sysCat = (await db('expense_categories').where({ code: 'PURCHASE_EXPENSE' }).first('id')).id;
    expect((await api('bekzod').post('/cash/transactions', { accountId: uzs, date: '2026-11-30', operation: 'GENERAL_EXPENSE', amount: 5, comment: 'Xato', expenseCategoryId: sysCat })).body.error.code).toBe('PURCHASE_REQUIRED');

    // 4) to‘lov: valyuta mos, qoldiqdan oshmaydi; qisman to‘lash
    const pay = { operation: 'PURCHASE_EXPENSE', purchaseExpenseId: e.body.id, date: '2026-11-30', comment: '' };
    expect((await api('bekzod').post('/cash/transactions', { ...pay, accountId: usd, amount: 1 })).body.error.code).toBe('CURRENCY_MISMATCH');
    expect((await api('bekzod').post('/cash/transactions', { ...pay, accountId: uzs, amount: 200000 })).body.error.code).toBe('EXCEEDS_EXPENSE');
    const before = await balance(vt, s2, 'USD');
    const p1r = await api('admin').post('/cash/transactions', { ...pay, accountId: uzs, amount: 100000, post: true });
    expect(p1r.status).toBe(201);
    const t = (await api().get(`/cash/transactions/${p1r.body.id}`)).body;
    expect(t).toMatchObject({ operation: 'PURCHASE_EXPENSE', supplier: { id: x1 }, purchase: { id: pid }, purchaseExpense: { id: e.body.id }, purchaseExpenseType: { code: 'TRANSPORT' }, expenseCategory: { code: 'PURCHASE_EXPENSE' } });
    expect(await cashBal(uzs)).toBe(uzsBefore - 100000);
    expect(await balance(vt, s2, 'USD')).toBe(before); // tovar ta’minotchisi qarzi o‘zgarmaydi
    expect(await balance(vt, x1, 'UZS')).toBe(x1Before - 50000); // xarajat ta’minotchisiga qarz kamaydi
    d = (await api().get(`/purchases/${pid}`)).body;
    expect(d.expenses[0]).toMatchObject({ paid: 100000, outstanding: 50000, payStatus: 'PARTIALLY_PAID' });
    expect(d.expenses[0].payments.map((x: any) => x.number)).toEqual([p1r.body.number]);

    // 5) to‘lovi bor xarajat: bekor qilinmaydi, valyutasi o‘zgarmaydi, summa to‘langandan kam bo‘lmaydi
    expect((await api('dilnoza').post(`/purchase-expenses/${e.body.id}/cancel`, { reason: 'Test' })).body.error.code).toBe('HAS_PAYMENTS');
    expect((await api('dilnoza').patch(`/purchase-expenses/${e.body.id}`, { typeId: transport, date: '2026-11-30', currency: 'USD', amount: 150000, supplierId: x1 })).body.error.code).toBe('CURRENCY_LOCKED');
    expect((await api('dilnoza').patch(`/purchase-expenses/${e.body.id}`, { typeId: transport, date: '2026-11-30', currency: 'UZS', amount: 90000, supplierId: x1 })).body.error.code).toBe('BELOW_PAID');
    const x2 = await supplierId('Bojxona Broker Servis');
    expect((await api('dilnoza').patch(`/purchase-expenses/${e.body.id}`, { typeId: transport, date: '2026-11-30', currency: 'UZS', amount: 150000, supplierId: x2 })).body.error.code).toBe('SUPPLIER_LOCKED');

    // 6) to‘lov bekor qilinsa — xarajat yana to‘lanmagan, keyin xarajatni bekor qilish mumkin
    await api('admin').post(`/cash/transactions/${p1r.body.id}/cancel`, { reason: 'Xato' });
    expect(await cashBal(uzs)).toBe(uzsBefore);
    expect((await api().get(`/purchases/${pid}`)).body.expenses[0]).toMatchObject({ paid: 0, payStatus: 'UNPAID' });
    expect(await balance(vt, x1, 'UZS')).toBe(x1Before - 150000);
    // to‘lovsiz xarajat: summa va ta’minotchini o‘zgartirish — ledger qayta yoziladi
    expect((await api('dilnoza').patch(`/purchase-expenses/${e.body.id}`, { typeId: transport, date: '2026-11-30', currency: 'UZS', amount: 120000, supplierId: x2 })).status).toBe(200);
    expect(await balance(vt, x1, 'UZS')).toBe(x1Before);
    expect(await balance(vt, x2, 'UZS')).toBe(-120000);
    expect((await api('dilnoza').post(`/purchase-expenses/${e.body.id}/cancel`, { reason: 'Test' })).status).toBe(200);
    expect(await balance(vt, x2, 'UZS')).toBe(0);
    expect((await api().get(`/purchases/${pid}`)).body.openExpenses).toBe(0);
    expect((await api('bekzod').post('/cash/transactions', { ...pay, accountId: uzs, amount: 1 })).body.error.code).toBe('EXPENSE_CANCELLED');
    expect((await api('bekzod').get(`/cash/payable-expenses?accountId=${uzs}`)).body.some((x: any) => x.id === e.body.id)).toBe(false);

    // ma’lumotnoma: kod o‘zgarmas
    const nt = await api().post('/purchase-expense-types', { code: 'freight', name: 'Fraxt' });
    expect(nt.status).toBe(201);
    await api().patch(`/purchase-expense-types/${nt.body.id}`, { code: 'X', name: 'Fraxt', active: false });
    expect((await db('purchase_expense_types').where({ id: nt.body.id }).first()).code).toBe('FREIGHT');
  });
});

describe('huquqlar va kompaniya kesimi', () => {
  it('kuzatuvchi buyurtma yarata olmaydi → 403', async () => {
    const r = await api('sardor').post('/purchase-orders', {});
    expect(r.status).toBe(403);
  });
  it('faqat GOZO ga biriktirilgan foydalanuvchi VERO hujjatini ocha olmaydi', async () => {
    const r = await api('sardor').get(`/purchase-orders/${await id('purchase_orders', 'PO-001')}`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('COMPANY_SCOPE');
    const list = await api('sardor').get('/purchase-orders?size=50');
    expect(list.body.items.every((o: any) => o.company.code === 'GC')).toBe(true);
  });
  it('kassir xaridni postlay olmaydi', async () => {
    const r = await api('bekzod').post(`/purchases/${await id('purchases', 'IN-008')}/post`);
    expect(r.status).toBe(403);
  });
});

describe('buyurtma hayot sikli', () => {
  it('yaratish (PO-014) → tasdiqlash → bekor qilish; xaridi bor buyurtma bekor qilinmaydi', async () => {
    const vt = await companyId('VT');
    const s1 = await supplierId('Shanghai Tools');
    const p1 = (await db('products').where({ sku: 'VT-DR-750' }).first('id')).id;
    const bad = await api('dilnoza').post('/purchase-orders', { companyId: vt, supplierId: s1, currency: 'USD', date: '2026-11-30', lines: [{ productId: p1, qty: 10, price: 5, discount: 51 }] });
    expect(bad.body.error.code).toBe('DISCOUNT_EXCEEDS_LINE');
    const c = await api('dilnoza').post('/purchase-orders', { companyId: vt, supplierId: s1, currency: 'USD', date: '2026-11-30', overallDiscount: 5, lines: [{ productId: p1, qty: 10, price: 5 }] });
    expect(c.body.number).toBe('PO-014');
    const o = await api().get(`/purchase-orders/${c.body.id}`);
    expect(o.body).toMatchObject({ status: 'DRAFT', total: 45, subtotal: 50 });
    expect((await api('dilnoza').post(`/purchase-orders/${c.body.id}/confirm`)).status).toBe(200);
    expect((await api('dilnoza').post(`/purchase-orders/${c.body.id}/confirm`)).body.error.code).toBe('ALREADY_CONFIRMED');
    expect((await api('dilnoza').post(`/purchase-orders/${c.body.id}/cancel`, { reason: 'Kerak emas' })).status).toBe(200);

    const r = await api('dilnoza').post(`/purchase-orders/${await id('purchase_orders', 'PO-003')}/cancel`, { reason: 'Sinov' });
    expect(r.body.error.code).toBe('HAS_PURCHASES');
  });
});

describe('buyurtmasiz xarid', () => {
  it('yaratish → postlash → qarz yoziladi; ro‘yxatda order=null; bekor qilish storno', async () => {
    const vt = await companyId('VT');
    const s2 = await supplierId('Istanbul Hardware');
    const p1 = (await db('products').where({ sku: 'VT-DR-750' }).first('id')).id;
    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const before = await balance(vt, s2, 'USD');

    const noSup = await api('dilnoza').post('/purchases', { companyId: vt, currency: 'USD', warehouseId: wh, date: '2026-11-30', lines: [{ productId: p1, qty: 1, price: 1 }] });
    expect(noSup.body.error).toMatchObject({ code: 'VALIDATION', field: 'supplierId' });
    const noPrice = await api('dilnoza').post('/purchases', { companyId: vt, supplierId: s2, currency: 'USD', warehouseId: wh, date: '2026-11-30', lines: [{ productId: p1, qty: 1 }] });
    expect(noPrice.body.error.field).toBe('lines.0.price');

    const c = await api('dilnoza').post('/purchases', {
      companyId: vt, supplierId: s2, currency: 'USD', warehouseId: wh, date: '2026-11-30', transportNo: '01 C 100 CC',
      lines: [{ productId: p1, qty: 4, price: 12.5, discount: 2 }],
    });
    expect(c.status).toBe(201);
    const d = await api().get(`/purchases/${c.body.id}`);
    expect(d.body).toMatchObject({ order: null, orderDate: null, total: 48, supplier: { id: s2 } });
    expect(d.body.lines[0]).toMatchObject({ orderLineId: null, qty: 4, total: 48, remaining: null });

    expect((await api('dilnoza').post(`/purchases/${c.body.id}/post`)).status).toBe(200);
    expect(await balance(vt, s2, 'USD')).toBe(before - 48);

    const list = await api().get('/purchases?source=without');
    expect(list.body.items.map((p: any) => p.id)).toContain(c.body.id);
    expect(list.body.items.every((p: any) => p.order === null)).toBe(true);
    const withOrder = await api().get('/purchases?source=with&size=100');
    expect(withOrder.body.items.some((p: any) => p.id === c.body.id)).toBe(false);

    expect((await api('malika').post(`/purchases/${c.body.id}/cancel`, { reason: 'Sinov storno' })).status).toBe(200);
    expect(await balance(vt, s2, 'USD')).toBe(before);
  });

  it('buyurtmali xaridni buyurtmasizga aylantirib bo‘lmaydi', async () => {
    const draft = await id('purchases', 'IN-008');
    const vt = await companyId('GC');
    const r = await api('admin').patch(`/purchases/${draft}`, { companyId: vt, supplierId: await supplierId('Foshan Ceramics'), currency: 'CNY', warehouseId: (await db('warehouses').where({ company_id: vt }).first('id')).id, date: '2026-11-30', lines: [{ productId: (await db('products').first('id')).id, qty: 1, price: 1 }] });
    expect(r.body.error.code).toBe('ORDER_LOCKED');
  });
});

describe('ma’lumotnomalar (normalizatsiya)', () => {
  it('valyuta: yangi valyuta darhol ishlaydi (aniqlik bazadan); ishlatilganda aniqlik qulflanadi', async () => {
    const c = await api().post('/currencies', { code: 'eur', name: 'Yevro', decimals: 2 });
    expect(c.status).toBe(201);
    expect(c.body.code).toBe('EUR');
    expect((await api().post('/currencies', { code: 'EUR', name: 'Boshqa', decimals: 2 })).body.error.code).toBe('DUPLICATE');
    expect((await api('dilnoza').post('/currencies', { code: 'GBP', name: 'Funt', decimals: 2 })).status).toBe(403);

    const vt = await companyId('VT');
    const acc = await api().post('/cash/accounts', { companyId: vt, name: 'Kassa EUR', currency: 'EUR' });
    expect(acc.status).toBe(201);
    const inc = await api().post('/cash/transactions', { accountId: acc.body.id, date: '2026-11-30', operation: 'GENERAL_INCOME', amount: 10.555, comment: 'Boshlang‘ich qoldiq', post: true });
    expect(inc.status).toBe(201);
    expect(Number((await db('cash_transactions').where({ id: inc.body.id }).first()).amount)).toBe(10.56); // 2 xona

    const lock = await api().patch('/currencies/EUR', { name: 'Yevro', decimals: 0, active: true });
    expect(lock.body.error.code).toBe('DECIMALS_LOCKED');
    expect((await api().patch('/currencies/EUR', { name: 'Yevro (EUR)', decimals: 2, active: false })).status).toBe(200);
    const off = await api().post('/cash/accounts', { companyId: vt, name: 'Kassa EUR 2', currency: 'EUR' });
    expect(off.body.error.code).toBe('INACTIVE_REF');
    const list = await api().get('/currencies');
    expect(list.body.find((x: any) => x.code === 'EUR')).toMatchObject({ active: false, used: 2 });
  });

  it('o‘lchov birligi: "dona" uchun kasr miqdor rad etiladi; yangi birlik bilan mahsulot', async () => {
    const vt = await companyId('VT');
    const s1 = await supplierId('Shanghai Tools');
    const drill = (await db('products').where({ sku: 'VT-DR-750' }).first('id')).id;
    const bad = await api('dilnoza').post('/purchase-orders', { companyId: vt, supplierId: s1, currency: 'USD', date: '2026-11-30', lines: [{ productId: drill, qty: 2.5, price: 5 }] });
    expect(bad.body.error.code).toBe('QTY_PRECISION');

    expect((await api().post('/units', { code: 'L', name: 'litr', decimals: 3 })).body.code).toBe('l');
    const p = await api().post('/products', { name: 'Bo‘yoq', sku: 'VT-BY-1', unit: 'l', price: 4, currency: 'USD' });
    expect(p.status).toBe(201);
    const ok = await api('dilnoza').post('/purchase-orders', { companyId: vt, supplierId: s1, currency: 'USD', date: '2026-11-30', lines: [{ productId: p.body.id, qty: 2.5, price: 4 }] });
    expect(ok.status).toBe(201);
    expect((await api().post('/products', { name: 'X', sku: 'VT-X-1', unit: 'tonna', price: 1, currency: 'USD' })).body.error.code).toBe('VALIDATION');
  });

  it('kategoriya va mamlakat: FK orqali; nomi takrorlanmaydi (registr farqsiz)', async () => {
    const cats = await api().get('/product-categories');
    const kafel = cats.body.find((c: any) => c.name === 'Kafel');
    expect(kafel.used).toBeGreaterThan(0);
    expect((await api().post('/product-categories', { name: 'kafel' })).body.error.code).toBe('DUPLICATE');
    const products = await api().get(`/products?cat=${kafel.id}&size=50`);
    expect(products.body.items.length).toBe(kafel.used);
    expect(products.body.items[0]).toMatchObject({ categoryId: kafel.id, category: 'Kafel' });

    const sup = await api().get('/suppliers?country=TR');
    expect(sup.body.items.map((s: any) => s.name)).toEqual(['Istanbul Hardware']);
    expect(sup.body.items[0]).toMatchObject({ countryCode: 'TR', country: 'Turkiya' });
    const created = await api().post('/suppliers', { name: 'Berlin Werkzeug', countryCode: 'de' });
    expect(created.status).toBe(201);
    expect((await api().post('/suppliers', { name: 'Atlantis Ltd', countryCode: 'XX' })).body.error.code).toBe('VALIDATION');
  });

  it('xarajat moddasi: umumiy chiqimda majburiy, ro‘yxatda filtr', async () => {
    const accId = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const no = await api('bekzod').post('/cash/transactions', { accountId: accId, date: '2026-11-30', operation: 'GENERAL_EXPENSE', amount: 5, comment: 'Ofis suvi' });
    expect(no.status).toBe(422);
    const cat = await expCat('Ofis xarajatlari');
    const ok = await api('bekzod').post('/cash/transactions', { accountId: accId, date: '2026-11-30', operation: 'GENERAL_EXPENSE', amount: 5, comment: 'Ofis suvi', expenseCategoryId: cat });
    expect(ok.status).toBe(201);
    const list = await api('admin').get(`/cash/transactions?expenseCategoryId=${cat}`);
    expect(list.body.items.map((t: any) => t.id)).toEqual([ok.body.id]);
    expect(list.body.items[0].expenseCategory).toEqual({ id: cat, code: 'OFFICE', name: 'Ofis xarajatlari' });
    // kirimga modda yozilmaydi
    const inc = await api('bekzod').post('/cash/transactions', { accountId: accId, date: '2026-11-30', operation: 'GENERAL_INCOME', amount: 5, comment: 'Qaytim', expenseCategoryId: cat });
    expect((await db('cash_transactions').where({ id: inc.body.id }).first()).expense_category_id).toBeNull();
  });

  it('xarajat moddasi kodi: majburiy, noyob, o‘zgarmas enum', async () => {
    expect((await api().post('/expense-categories', { name: 'Reklama' })).status).toBe(422);
    expect((await api().post('/expense-categories', { code: '1bad', name: 'Reklama' })).status).toBe(422);
    const c = await api().post('/expense-categories', { code: 'advertising', name: 'Reklama' });
    expect(c.status).toBe(201);
    expect((await api().post('/expense-categories', { code: 'ADVERTISING', name: 'Reklama 2' })).body.error.code).toBe('DUPLICATE');
    // tahrirda kod e’tiborsiz qoldiriladi, nomi o‘zgaradi
    expect((await api().patch(`/expense-categories/${c.body.id}`, { code: 'ADS', name: 'Reklama va marketing', active: true })).status).toBe(200);
    const row = await db('expense_categories').where({ id: c.body.id }).first();
    expect([row.code, row.name]).toEqual(['ADVERTISING', 'Reklama va marketing']);
    expect((await api().get('/expense-categories')).body.find((x: any) => x.id === c.body.id).code).toBe('ADVERTISING');
    // baza darajasida ham o‘zgarmaydi
    await expect(db('expense_categories').where({ id: c.body.id }).update({ code: 'ADS' })).rejects.toThrow(/o‘zgartirilmaydi/);
    expect((await db('expense_categories').orderBy('code').pluck('code'))).toEqual(expect.arrayContaining(['TRANSPORT', 'CUSTOMS', 'OTHER']));
  });

  it('kompaniya: yaratuvchiga biriktiriladi, kod o‘zgarmaydi', async () => {
    const c = await api().post('/companies', { code: 'nt', name: 'NOVA TRADE' });
    expect(c.status).toBe(201);
    expect((await api().get('/auth/me')).body.companies.map((x: any) => x.code)).toContain('NT');
    expect((await api().post('/companies', { code: 'NT', name: 'Boshqa' })).body.error.code).toBe('DUPLICATE');
    expect((await api('malika').post('/companies', { code: 'ZZ', name: 'Z' })).status).toBe(403);
    const upd = await api().patch(`/companies/${c.body.id}`, { name: 'NOVA TRADE MChJ', active: false });
    expect(upd.status).toBe(200);
    expect((await db('companies').where({ id: c.body.id }).first()).code).toBe('NT');
  });

  it('rollar (RBAC): katalog, yaratish, foydalanuvchiga berish, ruxsat darhol ishlaydi', async () => {
    const cat = await api().get('/roles/permissions');
    expect(cat.body.flatMap((g: any) => g.permissions.map((p: any) => p.code))).toEqual(expect.arrayContaining(['roles.manage', 'suppliers.read', 'products.manage']));
    const list = await api().get('/roles');
    expect(list.body[0]).toMatchObject({ name: 'Administrator', system: true });
    expect(list.body[0].permissions).toContain('roles.manage');
    expect((await api('sardor').get('/roles')).status).toBe(403);

    // yaratish: nom noyob (registr farqsiz), ruxsat katalogdan
    expect((await api().post('/roles', { name: 'kuzatuvchi', permissions: [] })).body.error.code).toBe('DUPLICATE');
    expect((await api().post('/roles', { name: 'Omborchi', permissions: ['purchases.fly'] })).status).toBe(422);
    const created = await api().post('/roles', { name: 'Omborchi', description: 'Faqat xaridlar', permissions: ['purchases.read', 'suppliers.read'] });
    expect(created.status).toBe(201);
    const roleId = created.body.id as string;

    // foydalanuvchiga berish → ruxsatlar keyingi so‘rovdan kuchga kiradi
    const sardor = (await api().get('/users')).body.find((u: any) => u.login === 'sardor');
    const body = { name: sardor.name, login: sardor.login, companyIds: sardor.companyIds, active: true };
    expect((await api().patch(`/users/${sardor.id}`, { ...body, roleId })).status).toBe(200);
    expect((await api('sardor').get('/purchases')).status).toBe(200);
    expect((await api('sardor').get('/suppliers')).status).toBe(200);
    expect((await api('sardor').get('/purchase-orders')).status).toBe(403);
    expect((await api('sardor').get('/products')).status).toBe(403);
    expect((await api('sardor').get('/products/options')).status).toBe(200); // formalar uchun tanlash ro‘yxati ochiq
    expect((await api('sardor').get('/auth/me')).body).toMatchObject({ roleLabel: 'Omborchi', permissions: ['purchases.read', 'suppliers.read'] });

    // rolni tahrirlash ham darhol ishlaydi
    await api().patch(`/roles/${roleId}`, { name: 'Omborchi', permissions: ['purchases.read', 'suppliers.read', 'products.read'] });
    expect((await api('sardor').get('/products')).status).toBe(200);

    // tizim roli o‘zgarmaydi; foydalanuvchisi bor rol o‘chirilmaydi
    expect((await api().patch(`/roles/${list.body[0].id}`, { name: 'Admin', permissions: [] })).body.error.code).toBe('SYSTEM_LOCKED');
    expect((await api().delete(`/roles/${roleId}`)).body.error.code).toBe('ROLE_IN_USE');
    const viewer = list.body.find((r: any) => r.name === 'Kuzatuvchi').id;
    await api().patch(`/users/${sardor.id}`, { ...body, roleId: viewer });
    expect((await api().delete(`/roles/${roleId}`)).status).toBe(200);
    expect((await api('sardor').get('/purchase-orders')).status).toBe(200);
    // bazada mavjud bo‘lmagan rol saqlanmaydi (FK)
    await expect(db('users').where({ login: 'sardor' }).update({ role_id: '00000000-0000-0000-0000-000000000000' })).rejects.toThrow(/foreign key/);
  });

  it('ruxsatlar: xarid to‘lovi, xarajat kiritish va xarajat to‘lovi alohida', async () => {
    const vt = await companyId('VT');
    const s2 = await supplierId('Istanbul Hardware');
    const p1 = (await db('products').where({ sku: 'VT-DR-750' }).first('id')).id;
    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const transport = (await db('purchase_expense_types').where({ code: 'TRANSPORT' }).first('id')).id;
    const c = await api('dilnoza').post('/purchases', { companyId: vt, supplierId: s2, currency: 'USD', warehouseId: wh, date: '2026-11-30', lines: [{ productId: p1, qty: 1, price: 40 }], post: true });
    const pid = c.body.id as string;
    await api('dilnoza').post(`/purchases/${pid}/post`);

    const roles = (await api().get('/roles')).body as any[];
    const setPerms = async (name: string, f: (p: string[]) => string[]) => {
      const r = roles.find((x) => x.name === name);
      expect((await api().patch(`/roles/${r.id}`, { name: r.name, description: r.description, permissions: f(r.permissions) })).status).toBe(200);
    };
    try {
      // Xarid menejeri: xarajat kiritish ruxsatisiz
      await setPerms('Xarid menejeri', (p) => p.filter((x) => x !== 'purchase_expenses.manage'));
      expect((await api('dilnoza').post(`/purchases/${pid}/expenses`, { typeId: transport, supplierId: await supplierId('China Freight Co.'), date: '2026-11-30', currency: 'USD', amount: 10 })).status).toBe(403);
      const e = await api().post(`/purchases/${pid}/expenses`, { typeId: transport, supplierId: await supplierId('China Freight Co.'), date: '2026-11-30', currency: 'USD', amount: 10 });
      expect(e.status).toBe(201);

      // Kassir: xarid to‘lovisiz, xarajat to‘lovi bor
      await setPerms('Kassir', (p) => p.filter((x) => x !== 'purchases.pay'));
      const sp = await api('bekzod').post('/cash/transactions', { accountId: usd, operation: 'SUPPLIER_PAYMENT', purchaseId: pid, date: '2026-11-30', amount: 5, comment: '', post: true });
      expect(sp.status).toBe(403);
      expect(sp.body.error.message).toMatch(/purchases\.pay/);
      const ep = await api('bekzod').post('/cash/transactions', { accountId: usd, operation: 'PURCHASE_EXPENSE', purchaseExpenseId: e.body.id, date: '2026-11-30', amount: 10, comment: '', post: true });
      expect(ep.status).toBe(201);

      // xarajat to‘lovi ruxsatisiz ham — qoralamani boshqa turga o‘zgartirib chetlab o‘tib bo‘lmaydi
      await setPerms('Kassir', (p) => p.filter((x) => x !== 'purchases.pay' && x !== 'purchase_expenses.pay'));
      const draft = await api().post('/cash/transactions', { accountId: usd, operation: 'SUPPLIER_PAYMENT', purchaseId: pid, date: '2026-11-30', amount: 1, comment: '' });
      expect(draft.status).toBe(201);
      expect((await api('bekzod').patch(`/cash/transactions/${draft.body.id}`, { accountId: usd, operation: 'GENERAL_EXPENSE', date: '2026-11-30', amount: 1, comment: 'Boshqa chiqim', expenseCategoryId: (await db('expense_categories').where({ code: 'OFFICE' }).first('id'))?.id })).status).toBe(403);
      await api().post(`/cash/transactions/${draft.body.id}/cancel`, { reason: 'Test' });
      await api().post(`/cash/transactions/${ep.body.id}/cancel`, { reason: 'Test' });
    } finally {
      await setPerms('Kassir', (p) => p);
      await setPerms('Xarid menejeri', (p) => p);
    }
  });
});

describe('kassa: ta’minotchi va mijoz bilan kirim/chiqim (xaridsiz)', () => {
  const cashBal = async (acc: string) => (await api().get('/cash/accounts')).body.find((a: any) => a.id === acc).balance as number;
  const tx = (body: object, who = 'bekzod') => api(who).post('/cash/transactions', { date: '2026-12-01', comment: '', post: true, ...body });

  it('ta’minotchiga to‘lov xaridga bog‘lanmasdan: qarz kamayadi, taqsimot yo‘q, modda "Ta’minotchiga to‘lov"; bekor qilinsa qaytadi', async () => {
    const vt = await companyId('VT');
    const s4 = await supplierId('Ningbo Electric');
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const [bal0, cash0] = [await balance(vt, s4, 'USD'), await cashBal(usd)];
    const r = await tx({ accountId: usd, operation: 'SUPPLIER_PAYMENT', supplierId: s4, amount: 50 });
    expect(r.status).toBe(201);
    expect(await balance(vt, s4, 'USD')).toBe(bal0 + 50);
    expect(await cashBal(usd)).toBe(cash0 - 50);
    const t = (await api().get(`/cash/transactions/${r.body.id}`)).body;
    expect(t).toMatchObject({ operation: 'SUPPLIER_PAYMENT', supplier: { id: s4 }, purchase: null, allocations: [], expenseCategory: { code: 'SUPPLIER' } });
    // tizim moddasini oddiy chiqimda ishlatib bo‘lmaydi
    const cat = (await db('expense_categories').where({ code: 'SUPPLIER' }).first('id')).id;
    expect((await tx({ accountId: usd, operation: 'GENERAL_EXPENSE', expenseCategoryId: cat, amount: 1, comment: 'Xato' })).body.error.code).toBe('PURCHASE_REQUIRED');
    await api().post(`/cash/transactions/${r.body.id}/cancel`, { reason: 'Test' });
    expect(await balance(vt, s4, 'USD')).toBe(bal0);
  });

  it('ta’minotchidan vozvrat: ta’minotchi majburiy, kassaga kirim, ledger’da REFUND (balans kamayadi)', async () => {
    const vt = await companyId('VT');
    const s3 = await supplierId('Istanbul Hardware');
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    expect((await tx({ accountId: usd, operation: 'SUPPLIER_REFUND', amount: 30 })).status).toBe(422);
    const [bal0, cash0] = [await balance(vt, s3, 'USD'), await cashBal(usd)];
    const r = await tx({ accountId: usd, operation: 'SUPPLIER_REFUND', supplierId: s3, amount: 30, comment: 'Nuqsonli tovar uchun' });
    expect(r.status).toBe(201);
    expect(await cashBal(usd)).toBe(cash0 + 30);
    expect(await balance(vt, s3, 'USD')).toBe(bal0 - 30);
    expect(await db('supplier_ledger_entries').where({ doc_id: r.body.id }).first('entry_type')).toMatchObject({ entry_type: 'REFUND' });
  });

  it('mijozlar: CRUD, ruxsatlar; mijozdan to‘lov kassaga kirim, ledger’ga ta’sir qilmaydi', async () => {
    expect((await api('sardor').post('/clients', { name: 'Test mijoz' })).status).toBe(403);
    expect((await api().post('/clients', { name: 'qurilish market mchj' })).body.error.code).toBe('DUPLICATE');
    const c = await api().post('/clients', { name: 'Bek Savdo', phone: '+998 90 000 00 00' });
    expect(c.status).toBe(201);
    expect((await api('sardor').get('/clients')).body.items.some((x: any) => x.name === 'Bek Savdo')).toBe(true);
    expect((await api('bekzod').get('/clients/options')).body.some((x: any) => x.id === c.body.id)).toBe(true);

    const uzs = (await db('cash_accounts').where({ name: 'Kassa UZS' }).first('id')).id;
    expect((await tx({ accountId: uzs, operation: 'CLIENT_PAYMENT', amount: 1000 })).body.error.field).toBe('clientId');
    const ledger0 = (await db('supplier_ledger_entries').count({ n: '*' }))[0].n;
    const cash0 = await cashBal(uzs);
    const r = await tx({ accountId: uzs, operation: 'CLIENT_PAYMENT', clientId: c.body.id, amount: 250000 });
    expect(r.status).toBe(201);
    expect(await cashBal(uzs)).toBe(cash0 + 250000);
    expect((await db('supplier_ledger_entries').count({ n: '*' }))[0].n).toBe(ledger0);
    const d = (await api().get(`/clients/${c.body.id}`)).body;
    expect(d.received).toEqual([expect.objectContaining({ currency: 'UZS', amount: 250000, count: 1 })]);
    expect(d.payments[0]).toMatchObject({ id: r.body.id, amount: 250000, status: 'POSTED' });
    const list = (await api().get(`/cash/transactions?clientId=${c.body.id}`)).body;
    expect(list.items.map((x: any) => x.client?.name)).toEqual(['Bek Savdo']);
    // faolsiz mijozga yangi to‘lov yo‘q
    await api().patch(`/clients/${c.body.id}`, { name: 'Bek Savdo', active: false });
    expect((await tx({ accountId: uzs, operation: 'CLIENT_PAYMENT', clientId: c.body.id, amount: 1 })).body.error.code).toBe('INACTIVE_REF');
  });

  it('oddiy kirim: tavsif majburiy, hech kimga bog‘lanmaydi', async () => {
    const uzs = (await db('cash_accounts').where({ name: 'Kassa UZS' }).first('id')).id;
    expect((await tx({ accountId: uzs, operation: 'GENERAL_INCOME', amount: 100 })).body.error.field).toBe('comment');
    const r = await tx({ accountId: uzs, operation: 'GENERAL_INCOME', amount: 100, comment: 'Ta’sischi', clientId: '00000000-0000-4000-8000-000000000000' });
    expect(r.status).toBe(201);
    expect((await api().get(`/cash/transactions/${r.body.id}`)).body).toMatchObject({ client: null, supplier: null });
  });
});

describe('yagona ta’minotchilar, USD kursi, mahsulot ixtiyoriy maydonlari', () => {
  it('bitta ta’minotchi tovar va xarajat uchun; kassa formasi balansi; akt sverka', async () => {
    const vt = await companyId('VT');
    const names = (await api().get('/suppliers?size=100')).body.items.map((x: any) => x.name);
    expect(names).toEqual(expect.arrayContaining(['TransLogistik MChJ', 'Shanghai Tools']));
    expect((await api().get('/expense-suppliers')).status).toBe(404);

    const c = await api().post('/suppliers', { name: 'Ombor Servis', phone: '+998 90 111 11 11' });
    expect(c.status).toBe(201);
    // xarid ham, xarajat ham shu ta’minotchiga
    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const p1 = (await db('products').first('id')).id;
    const ok = await api('dilnoza').post('/purchases', { companyId: vt, supplierId: c.body.id, currency: 'USD', warehouseId: wh, date: '2026-12-01', lines: [{ productId: p1, qty: 1, price: 1 }] });
    expect(ok.status).toBe(201);

    const pur = (await db('purchases').where({ company_id: vt, status: 'POSTED' }).first('id')).id;
    const ty = (await db('purchase_expense_types').where({ code: 'TRANSPORT' }).first('id')).id;
    const e = await api().post(`/purchases/${pur}/expenses`, { typeId: ty, supplierId: c.body.id, date: '2026-12-01', currency: 'USD', amount: 80 });
    expect(e.status).toBe(201);
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const pay = await api('bekzod').post('/cash/transactions', { accountId: usd, operation: 'PURCHASE_EXPENSE', purchaseExpenseId: e.body.id, date: '2026-12-02', amount: 30, comment: '', post: true });
    expect(pay.status).toBe(201);
    const d = (await api().get(`/suppliers/${c.body.id}`)).body;
    expect(d.balances).toEqual([expect.objectContaining({ currency: 'USD', balance: -50 })]);
    expect(d.expenses[0]).toMatchObject({ id: e.body.id, amount: 80, paid: 30, outstanding: 50 });
    // kassa formasi: valyuta bo‘yicha balans (kassachi — ta’minotchi bo‘limiga ruxsatsiz ham)
    expect((await api('bekzod').get(`/suppliers/${c.body.id}/balances?companyId=${vt}`)).body).toEqual([{ currency: 'USD', balance: -50 }]);
    const r = (await api().get(`/reports/reconciliation?companyId=${vt}&supplierId=${c.body.id}&currency=USD&from=2026-12-01&to=2026-12-31`)).body;
    expect(r.rows.map((x: any) => [x.entryType, x.debit, x.credit])).toEqual([['EXPENSE', 80, 0], ['PAYMENT', 0, 30]]);
  });

  it('valyuta kursi: xarid va xarajatda yaratilgandagi kurs saqlanadi, USD ekvivalenti', async () => {
    const vt = await companyId('VT');
    const s1 = await supplierId('Shanghai Tools');
    expect((await api().patch('/currencies/UZS', { name: 'O‘zbek so‘mi', decimals: 0, active: true, usdRate: 12500 })).status).toBe(200);
    expect((await api().get('/currencies')).body.find((x: any) => x.code === 'UZS').usdRate).toBe(12500);
    // USD kursi doim 1
    await api().patch('/currencies/USD', { name: 'AQSH dollari', decimals: 2, active: true, usdRate: 5 });
    expect((await api().get('/currencies')).body.find((x: any) => x.code === 'USD').usdRate).toBe(1);
    expect((await api().patch('/currencies/UZS', { name: 'O‘zbek so‘mi', decimals: 0, active: true, usdRate: -1 })).status).toBe(422);

    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const p1 = (await db('products').first('id')).id;
    const c = await api('dilnoza').post('/purchases', { companyId: vt, supplierId: s1, currency: 'UZS', warehouseId: wh, date: '2026-12-01', lines: [{ productId: p1, qty: 2, price: 625000 }] });
    expect((await api().get(`/purchases/${c.body.id}`)).body).toMatchObject({ total: 1250000, usdRate: 12500, usdTotal: 100 });
    // kurs o‘zgarsa eski xarid o‘z kursida qoladi
    await api().patch('/currencies/UZS', { name: 'O‘zbek so‘mi', decimals: 0, active: true, usdRate: 10000 });
    expect((await api().get(`/purchases/${c.body.id}`)).body).toMatchObject({ usdRate: 12500, usdTotal: 100 });
    const list = (await api().get(`/purchases?q=${(await api().get(`/purchases/${c.body.id}`)).body.number}`)).body.items[0];
    expect(list).toMatchObject({ usdTotal: 100, warehouse: { id: wh } });
    const ty = (await db('purchase_expense_types').where({ code: 'TRANSPORT' }).first('id')).id;
    const e = await api().post(`/purchases/${c.body.id}/expenses`, { typeId: ty, supplierId: s1, date: '2026-12-01', currency: 'UZS', amount: 50000 });
    expect((await api().get(`/purchases/${c.body.id}`)).body.expenses.find((x: any) => x.id === e.body.id)).toMatchObject({ usdRate: 10000, usdAmount: 5 });
    // USD xaridi — kurs 1
    const u = await api('dilnoza').post('/purchases', { companyId: vt, supplierId: s1, currency: 'USD', warehouseId: wh, date: '2026-12-01', lines: [{ productId: p1, qty: 1, price: 7 }] });
    expect((await api().get(`/purchases/${u.body.id}`)).body).toMatchObject({ usdRate: 1, usdTotal: 7 });
  });

  it('mahsulot: SKU va tavsiya narxi ixtiyoriy', async () => {
    const unit = (await db('units').where({ code: 'pcs' }).first('code')).code;
    const a = await api().post('/products', { name: 'SKUsiz mahsulot', unit, currency: 'USD' });
    expect(a.status).toBe(201);
    const b = await api().post('/products', { name: 'SKUsiz mahsulot 2', sku: '', price: '', unit, currency: 'USD' });
    expect(b.status).toBe(201);
    const row = (await api().get('/products?q=SKUsiz')).body.items.find((x: any) => x.id === a.body.id);
    expect(row).toMatchObject({ sku: null, price: null });
    // buyurtmada ishlatsa bo‘ladi
    const vt = await companyId('VT');
    const o = await api('dilnoza').post('/purchase-orders', { companyId: vt, supplierId: await supplierId('Shanghai Tools'), currency: 'USD', date: '2026-12-01', lines: [{ productId: a.body.id, qty: 1, price: 3 }] });
    expect(o.status).toBe(201);
  });
});

describe('buyurtma va xaridni istalgan holatda tahrirlash', () => {
  it('tasdiqlangan, xaridi bor buyurtma: to‘liq tahrir; yaxlitlik cheklovlari; bekor qilingani ham tahrirlanadi', async () => {
    const vt = await companyId('VT');
    const s1 = await supplierId('Shanghai Tools');
    const s3 = await supplierId('Istanbul Hardware');
    const [pa, pb] = (await db('products').where({ active: true }).orderBy('name').limit(2).select('id')).map((x) => x.id);
    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const body = { companyId: vt, supplierId: s1, currency: 'USD', date: '2026-12-01', lines: [{ productId: pa, qty: 10, price: 5 }, { productId: pb, qty: 4, price: 2 }] };
    const o = await api('dilnoza').post('/purchase-orders', body);
    await api().post(`/purchase-orders/${o.body.id}/confirm`);
    const lines = (await api().get(`/purchase-orders/${o.body.id}`)).body.lines;
    const pr = await api('dilnoza').post('/purchases', { orderId: o.body.id, warehouseId: wh, date: '2026-12-02', lines: [{ orderLineId: lines[0].id, qty: 6 }] });
    await api().post(`/purchases/${pr.body.id}/post`);
    const keep = (over: object = {}) => ({ ...body, lines: [{ id: lines[0].id, productId: pa, qty: 10, price: 5 }, { id: lines[1].id, productId: pb, qty: 4, price: 2 }], ...over });

    // narx, izoh, yangi qator — mumkin
    const ok = await api('dilnoza').patch(`/purchase-orders/${o.body.id}`, keep({ comment: 'Yangilandi', lines: [{ id: lines[0].id, productId: pa, qty: 12, price: 5.5 }, { id: lines[1].id, productId: pb, qty: 4, price: 2 }, { productId: pb, qty: 1, price: 3 }] }));
    expect(ok.status).toBe(200);
    const d = (await api().get(`/purchase-orders/${o.body.id}`)).body;
    expect(d).toMatchObject({ status: 'CONFIRMED', comment: 'Yangilandi', total: 77 });
    // qolgan cheklovlar: miqdor xarid qilingandan kam emas, ishlatilgan qator o‘chirilmaydi, faol xaridda kompaniya o‘zgarmaydi
    expect((await api('dilnoza').patch(`/purchase-orders/${o.body.id}`, keep({ lines: [{ id: lines[0].id, productId: pa, qty: 5, price: 5 }] }))).body.error.code).toBe('QTY_BELOW_PURCHASED');
    expect((await api('dilnoza').patch(`/purchase-orders/${o.body.id}`, keep({ lines: [{ id: lines[1].id, productId: pb, qty: 4, price: 2 }] }))).body.error.code).toBe('LINE_IN_USE');
    expect((await api('dilnoza').patch(`/purchase-orders/${o.body.id}`, keep({ companyId: await companyId('GC') }))).body.error.code).toBe('COMPANY_LOCKED');

    // ta’minotchi, valyuta, sana va mahsulot — o‘zgaradi va xaridga ko‘chiriladi (ledger ham)
    const bal1 = await balance(vt, s1, 'USD');
    const bal3 = await balance(vt, s3, 'EUR');
    const all = await api('dilnoza').patch(`/purchase-orders/${o.body.id}`, keep({ supplierId: s3, currency: 'EUR', date: '2026-12-05', lines: [{ id: lines[0].id, productId: pb, qty: 10, price: 5 }, { id: lines[1].id, productId: pb, qty: 4, price: 2 }] }));
    expect(all.status).toBe(200);
    const pd = (await api().get(`/purchases/${pr.body.id}`)).body;
    expect(pd).toMatchObject({ supplier: { id: s3 }, currency: 'EUR' });
    expect(pd.lines[0].productId).toBe(pb);
    expect(await balance(vt, s1, 'USD')).toBe(bal1 + 30);
    expect(await balance(vt, s3, 'EUR')).toBe(bal3 - 30);

    // xaridga to‘lov bo‘lsa ta’minotchi va valyuta o‘zgarmaydi
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const o3 = await api('dilnoza').post('/purchase-orders', body);
    await api().post(`/purchase-orders/${o3.body.id}/confirm`);
    const l3 = (await api().get(`/purchase-orders/${o3.body.id}`)).body.lines;
    const p3 = await api('dilnoza').post('/purchases', { orderId: o3.body.id, warehouseId: wh, date: '2026-12-02', lines: [{ orderLineId: l3[0].id, qty: 1 }] });
    await api().post(`/purchases/${p3.body.id}/post`);
    expect((await api('bekzod').post('/cash/transactions', { accountId: usd, operation: 'SUPPLIER_PAYMENT', purchaseId: p3.body.id, date: '2026-12-02', amount: 1, comment: '', post: true })).status).toBe(201);
    const k3 = (over: object) => ({ ...body, lines: l3.map((l: any) => ({ id: l.id, productId: l.productId, qty: l.qty, price: l.price })), ...over });
    expect((await api('dilnoza').patch(`/purchase-orders/${o3.body.id}`, k3({ supplierId: s3 }))).body.error.code).toBe('SUPPLIER_LOCKED');
    expect((await api('dilnoza').patch(`/purchase-orders/${o3.body.id}`, k3({ currency: 'EUR' }))).body.error.code).toBe('CURRENCY_LOCKED');
    expect((await api('dilnoza').patch(`/purchase-orders/${o3.body.id}`, k3({ comment: 'ok', date: '2026-12-10' }))).status).toBe(200);

    // xaridsiz, bekor qilingan buyurtma ham tahrirlanadi (ta’minotchi ham)
    const o2 = await api('dilnoza').post('/purchase-orders', body);
    await api().post(`/purchase-orders/${o2.body.id}/confirm`);
    await api().post(`/purchase-orders/${o2.body.id}/cancel`, { reason: 'Test' });
    const l2 = (await api().get(`/purchase-orders/${o2.body.id}`)).body.lines;
    const e2 = await api('dilnoza').patch(`/purchase-orders/${o2.body.id}`, { ...body, supplierId: s3, lines: [{ id: l2[0].id, productId: pa, qty: 1, price: 1 }] });
    expect(e2.status).toBe(200);
    expect((await api().get(`/purchase-orders/${o2.body.id}`)).body).toMatchObject({ status: 'CANCELLED', supplier: { id: s3 }, total: 1 });
  });

  it('postlangan xarid tahriri ledger’ni moslaydi; to‘lov bo‘lsa ta’minotchi o‘zgarmaydi, summa to‘langandan kam bo‘lmaydi; bekor qilingani balansga ta’sir qilmaydi', async () => {
    const vt = await companyId('VT');
    const s4 = await supplierId('Ningbo Electric');
    const s3 = await supplierId('Istanbul Hardware');
    const pa = (await db('products').where({ active: true }).orderBy('name').first('id')).id;
    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const usd = (await db('cash_accounts').where({ name: 'Asosiy kassa USD' }).first('id')).id;
    const body = (over: object = {}) => ({ companyId: vt, supplierId: s4, currency: 'USD', warehouseId: wh, date: '2026-12-01', lines: [{ productId: pa, qty: 10, price: 10 }], ...over });
    const bal0 = await balance(vt, s4, 'USD');
    const c = await api('dilnoza').post('/purchases', body());
    await api().post(`/purchases/${c.body.id}/post`);
    expect(await balance(vt, s4, 'USD')).toBe(bal0 - 100);

    // postlangan: summa va ta’minotchi o‘zgaradi — qarz ko‘chadi
    const bal3 = await balance(vt, s3, 'USD');
    expect((await api('dilnoza').patch(`/purchases/${c.body.id}`, body({ supplierId: s3, lines: [{ productId: pa, qty: 8, price: 10 }] }))).status).toBe(200);
    expect(await balance(vt, s4, 'USD')).toBe(bal0);
    expect(await balance(vt, s3, 'USD')).toBe(bal3 - 80);
    expect((await api().get(`/purchases/${c.body.id}`)).body).toMatchObject({ status: 'POSTED', total: 80, supplier: { id: s3 } });

    // to‘lovdan keyin
    await api('bekzod').post('/cash/transactions', { accountId: usd, operation: 'SUPPLIER_PAYMENT', purchaseId: c.body.id, date: '2026-12-02', amount: 50, comment: '', post: true });
    expect((await api('dilnoza').patch(`/purchases/${c.body.id}`, body({ supplierId: s4, lines: [{ productId: pa, qty: 8, price: 10 }] }))).body.error.code).toBe('SUPPLIER_LOCKED');
    expect((await api('dilnoza').patch(`/purchases/${c.body.id}`, body({ supplierId: s3, lines: [{ productId: pa, qty: 4, price: 10 }] }))).body.error.code).toBe('BELOW_PAID');
    expect((await api('dilnoza').patch(`/purchases/${c.body.id}`, body({ supplierId: s3, lines: [{ productId: pa, qty: 6, price: 10 }] }))).status).toBe(200);
    expect((await api().get(`/purchases/${c.body.id}`)).body).toMatchObject({ total: 60, paid: 50, outstanding: 10, payStatus: 'PARTIALLY_PAID' });
    expect(await balance(vt, s3, 'USD')).toBe(bal3 - 10);

    // bekor qilingan (postlangan) xarid tahriri — balans 0 qoladi
    const c2 = await api('dilnoza').post('/purchases', body());
    await api().post(`/purchases/${c2.body.id}/post`);
    await api().post(`/purchases/${c2.body.id}/cancel`, { reason: 'Test' });
    expect(await balance(vt, s4, 'USD')).toBe(bal0);
    expect((await api('dilnoza').patch(`/purchases/${c2.body.id}`, body({ lines: [{ productId: pa, qty: 3, price: 10 }] }))).status).toBe(200);
    expect(await balance(vt, s4, 'USD')).toBe(bal0);
    expect((await db('supplier_ledger_entries').where({ doc_id: c2.body.id }).orderBy('entry_type').select('entry_type', 'amount')).map((x) => [x.entry_type, Number(x.amount)]))
      .toEqual([['PURCHASE', -30], ['PURCHASE_REVERSAL', 30]]);
  });

  it('buyurtma asosidagi postlangan xarid: qoldiq o‘zini hisobga olmay tekshiriladi', async () => {
    const vt = await companyId('VT');
    const s1 = await supplierId('Shanghai Tools');
    const pa = (await db('products').where({ active: true }).orderBy('name').first('id')).id;
    const wh = (await db('warehouses').where({ name: 'Toshkent markaziy ombor' }).first('id')).id;
    const o = await api('dilnoza').post('/purchase-orders', { companyId: vt, supplierId: s1, currency: 'USD', date: '2026-12-01', lines: [{ productId: pa, qty: 10, price: 5 }] });
    await api().post(`/purchase-orders/${o.body.id}/confirm`);
    const line = (await api().get(`/purchase-orders/${o.body.id}`)).body.lines[0].id;
    const p = await api('dilnoza').post('/purchases', { orderId: o.body.id, warehouseId: wh, date: '2026-12-02', lines: [{ orderLineId: line, qty: 6 }] });
    await api().post(`/purchases/${p.body.id}/post`);
    const upd = (qty: number) => api('dilnoza').patch(`/purchases/${p.body.id}`, { orderId: o.body.id, warehouseId: wh, date: '2026-12-02', lines: [{ orderLineId: line, qty }] });
    expect((await upd(10)).status).toBe(200);
    expect((await upd(11)).body.error.code).toBe('QTY_EXCEEDS_REMAINING');
    expect((await api().get(`/purchase-orders/${o.body.id}`)).body.fulfillment).toBe('FULLY_PURCHASED');
  });
});
