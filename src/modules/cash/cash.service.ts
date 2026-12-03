import { Injectable } from '@nestjs/common';
import { Knex } from 'knex';
import { InjectKnex } from '../../database/database.module';
import type { AuthUser } from '../../common/auth.constants';
import { assertCompany, like, paginate, parseSort, scopeCompanies } from '../../common/utils/list';
import { conflict, invalid, notFound } from '../../common/errors/business.exception';
import { D, dpOf, fmtMoney, round, toNum } from '../../common/utils/money';
import { today } from '../../common/utils/date';
import { AuditService } from '../core/audit.service';
import { NumberingService } from '../core/numbering.service';
import { LedgerService } from '../core/ledger.service';
import { AccountDto, CashDto, CashListQuery, isSupplierOp, OPERATIONS } from './cash.dto';
import { EXPENSE_CODES } from '../../database/reference-data';
import { PAID_SUBQUERY } from '../purchases/purchases.domain';
import { EXPENSE_PAID_SUBQUERY } from '../purchase-expenses/purchase-expenses.domain';
import { assertActiveRef } from '../references/dictionaries';

const ALLOCATED_SUBQUERY = `(select payment_id, sum(amount) as allocated from payment_allocations where reversed_at is null group by payment_id)`;

@Injectable()
export class CashService {
  constructor(
    @InjectKnex() private readonly db: Knex,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly ledger: LedgerService,
  ) {}

  /** Kassa qoldig‘i = postlangan kirimlar − postlangan chiqimlar. */
  async balance(db: Knex | Knex.Transaction, accountId: string, currency: string) {
    const [{ b }] = await db('cash_transactions')
      .where({ account_id: accountId, status: 'POSTED' })
      .select(db.raw(`coalesce(sum(case when direction = 'IN' then amount else -amount end), 0) as b`));
    return round(b, dpOf(currency));
  }

  async accounts(user: AuthUser, companyId?: string, activeOnly = false) {
    const q = this.db('cash_accounts as a')
      .join('companies as c', 'c.id', 'a.company_id')
      .leftJoin('cash_transactions as t', (j) => j.on('t.account_id', 'a.id').andOnVal('t.status', 'POSTED'))
      .whereIn('a.company_id', scopeCompanies(user, companyId))
      .groupBy('a.id', 'c.name', 'c.code')
      .orderBy([{ column: 'c.code' }, { column: 'a.name' }])
      .select('a.*', 'c.name as company_name', 'c.code as company_code',
        this.db.raw(`coalesce(sum(case when t.direction = 'IN' then t.amount else -t.amount end), 0) as balance`));
    if (activeOnly) q.where('a.active', true);
    return (await q).map((a: any) => ({
      id: a.id, name: a.name, currency: a.currency, active: a.active,
      company: { id: a.company_id, name: a.company_name, code: a.company_code },
      balance: toNum(round(a.balance, dpOf(a.currency))),
    }));
  }

  async createAccount(dto: AccountDto, user: AuthUser) {
    assertCompany(user, dto.companyId);
    await assertActiveRef(this.db, 'currencies', 'code', dto.currency, 'Valyuta', 'currency');
    const [a] = await this.db('cash_accounts').insert({ company_id: dto.companyId, name: dto.name, currency: dto.currency, active: dto.active }).returning('id');
    return { id: a.id };
  }

  async updateAccount(id: string, dto: AccountDto, user: AuthUser) {
    const a = await this.db('cash_accounts').where({ id }).first();
    if (!a) throw notFound('Kassa');
    assertCompany(user, a.company_id);
    const used = await this.db('cash_transactions').where({ account_id: id }).first('id');
    await assertActiveRef(this.db, 'currencies', 'code', dto.currency, 'Valyuta', 'currency', a.currency);
    if (used && dto.currency !== a.currency) throw conflict('CURRENCY_LOCKED', 'Operatsiyasi bor kassaning valyutasi o‘zgarmaydi.', 'currency');
    await this.db('cash_accounts').where({ id }).update({ name: dto.name, currency: dto.currency, active: dto.active, updated_at: this.db.fn.now() });
    return { id };
  }

  /**
   * Kassadan to‘lash mumkin bo‘lgan xaridlar: kassa kompaniyasi va valyutasidagi, postlangan, to‘lanmagan qoldig‘i bor.
   * `include` — tahrirlanayotgan qoralama bog‘langan xarid (qoldig‘i bo‘lmasa ham ro‘yxatda ko‘rinsin).
   */
  async payablePurchases(user: AuthUser, accountId: string, include?: string) {
    const a = await this.db('cash_accounts').where({ id: accountId }).first();
    if (!a) throw notFound('Kassa');
    assertCompany(user, a.company_id);
    const rows = await this.db('purchases as p')
      .join('suppliers as s', 's.id', 'p.supplier_id')
      .leftJoin(this.db.raw(`${PAID_SUBQUERY} as a`), 'a.purchase_id', 'p.id')
      .where({ 'p.company_id': a.company_id, 'p.currency': a.currency, 'p.status': 'POSTED' })
      .where((w) => {
        w.whereRaw('p.total - coalesce(a.paid, 0) > 0');
        if (include) w.orWhere('p.id', include);
      })
      .orderBy([{ column: 'p.date', order: 'desc' }, { column: 'p.number', order: 'desc' }])
      .select('p.id', 'p.number', 'p.date', 'p.total', 'p.currency', 's.id as supplier_id', 's.name as supplier_name', this.db.raw('coalesce(a.paid, 0) as paid'));
    return rows.map((r: any) => ({
      id: r.id, number: r.number, date: r.date, currency: r.currency, supplier: { id: r.supplier_id, name: r.supplier_name },
      total: toNum(r.total), paid: toNum(r.paid), outstanding: toNum(D(r.total).minus(r.paid)),
    }));
  }

  /** Kassadan to‘lanadigan xarid xarajatlari: kassa kompaniyasi va valyutasidagi, faol, to‘lanmagan qoldig‘i bor. */
  async payableExpenses(user: AuthUser, accountId: string, include?: string) {
    const a = await this.db('cash_accounts').where({ id: accountId }).first();
    if (!a) throw notFound('Kassa');
    assertCompany(user, a.company_id);
    const rows = await this.db('purchase_expenses as e')
      .join('purchases as p', 'p.id', 'e.purchase_id')
      .join('suppliers as s', 's.id', 'p.supplier_id')
      .leftJoin('suppliers as es', 'es.id', 'e.supplier_id')
      .join('purchase_expense_types as ty', 'ty.id', 'e.type_id')
      .leftJoin(this.db.raw(`${EXPENSE_PAID_SUBQUERY} as x`), 'x.purchase_expense_id', 'e.id')
      .where({ 'e.company_id': a.company_id, 'e.currency': a.currency, 'e.status': 'ACTIVE' })
      .where((w) => {
        w.whereRaw('e.amount - coalesce(x.paid, 0) > 0');
        if (include) w.orWhere('e.id', include);
      })
      .orderBy([{ column: 'e.date', order: 'desc' }, { column: 'e.number', order: 'desc' }])
      .select('e.id', 'e.number', 'e.date', 'e.amount', 'e.currency', 'e.comment', 'p.id as purchase_id', 'p.number as purchase_number',
        's.name as supplier_name', 'e.supplier_id as expense_supplier_id', 'es.name as expense_supplier_name', 'ty.id as type_id', 'ty.name as type_name', this.db.raw('coalesce(x.paid, 0) as paid'));
    return rows.map((r: any) => ({
      id: r.id, number: r.number, date: r.date, currency: r.currency, comment: r.comment,
      purchase: { id: r.purchase_id, number: r.purchase_number, supplierName: r.supplier_name }, type: { id: r.type_id, name: r.type_name },
      supplier: r.expense_supplier_id ? { id: r.expense_supplier_id, name: r.expense_supplier_name } : null,
      amount: toNum(r.amount), paid: toNum(r.paid), outstanding: toNum(D(r.amount).minus(r.paid)),
    }));
  }

  async list(user: AuthUser, f: CashListQuery) {
    const cos = scopeCompanies(user, f.companyId);
    const base = this.db('cash_transactions as t')
      .leftJoin(this.db.raw(`${ALLOCATED_SUBQUERY} as x`), 'x.payment_id', 't.id')
      .join('cash_accounts as a', 'a.id', 't.account_id')
      .join('companies as c', 'c.id', 't.company_id')
      .leftJoin('suppliers as s', 's.id', 't.supplier_id')
      .leftJoin('clients as cl', 'cl.id', 't.client_id')
      .leftJoin('expense_categories as ec', 'ec.id', 't.expense_category_id')
      .leftJoin('purchases as pu', 'pu.id', 't.purchase_id')
      .leftJoin('purchase_expense_types as pet', 'pet.id', 't.purchase_expense_type_id')
      .leftJoin('purchase_expenses as pe', 'pe.id', 't.purchase_expense_id')
      .whereIn('t.company_id', cos);
    if (f.q) {
      const q = like(f.q);
      base.where((w) => w.whereILike('t.number', q).orWhereILike('s.name', q).orWhereILike('cl.name', q).orWhereILike('t.comment', q).orWhereILike('ec.name', q).orWhereILike('pu.number', q).orWhereILike('pet.name', q).orWhereILike('pe.number', q));
    }
    if (f.operation) base.where('t.operation', f.operation);
    if (f.status) base.where('t.status', f.status);
    if (f.supplierId) base.where('t.supplier_id', f.supplierId);
    if (f.clientId) base.where('t.client_id', f.clientId);
    if (f.expenseCategoryId) base.where('t.expense_category_id', f.expenseCategoryId);
    if (f.purchaseExpenseTypeId) base.where('t.purchase_expense_type_id', f.purchaseExpenseTypeId);
    if (f.from) base.where('t.date', '>=', f.from);
    if (f.to) base.where('t.date', '<=', f.to);
    const statsQ = base.clone().select(this.db.raw('count(*)::int as total'));
    if (f.accountId) base.where('t.account_id', f.accountId);
    const signed = `case when t.direction = 'IN' then t.amount else -t.amount end`;
    const statusRank = `case t.status when 'DRAFT' then 0 when 'POSTED' then 1 else 2 end`;
    const [col, dir] = parseSort(f.sort, { number: 't.number', date: 't.date', amount: signed, status: statusRank }, 'date:desc');
    base
      .select('t.*', 'a.name as account_name', 'c.name as company_name', 'c.code as company_code', 's.name as supplier_name', 's.kind as supplier_kind', 'cl.name as client_name', 'ec.name as expense_category_name', 'ec.code as expense_category_code', 'pu.number as purchase_number', 'pet.code as pet_code', 'pet.name as pet_name', 'pe.number as pe_number',
        this.db.raw('coalesce(x.allocated, 0) as allocated'))
      .orderByRaw(`${col} ${dir}, t.number desc`);
    const [{ items, total }, [stats]] = await Promise.all([paginate<any>(base, f.page, f.size), statsQ]);
    return { items: items.map((t) => this.map(t)), total, page: f.page, size: f.size, stats };
  }

  async get(user: AuthUser, id: string) {
    const t = await this.db('cash_transactions as t')
      .leftJoin(this.db.raw(`${ALLOCATED_SUBQUERY} as x`), 'x.payment_id', 't.id')
      .join('cash_accounts as a', 'a.id', 't.account_id')
      .join('companies as c', 'c.id', 't.company_id')
      .leftJoin('suppliers as s', 's.id', 't.supplier_id')
      .leftJoin('clients as cl', 'cl.id', 't.client_id')
      .leftJoin('users as u', 'u.id', 't.created_by')
      .leftJoin('expense_categories as ec', 'ec.id', 't.expense_category_id')
      .leftJoin('purchases as pu', 'pu.id', 't.purchase_id')
      .leftJoin('purchase_expense_types as pet', 'pet.id', 't.purchase_expense_type_id')
      .leftJoin('purchase_expenses as pe', 'pe.id', 't.purchase_expense_id')
      .where('t.id', id)
      .first('t.*', 'a.name as account_name', 'c.name as company_name', 'c.code as company_code', 's.name as supplier_name', 's.kind as supplier_kind', 'cl.name as client_name', 'u.name as created_by_name', 'ec.name as expense_category_name', 'ec.code as expense_category_code', 'pu.number as purchase_number', 'pet.code as pet_code', 'pet.name as pet_name', 'pe.number as pe_number',
        this.db.raw('coalesce(x.allocated, 0) as allocated'));
    if (!t) throw notFound('Kassa operatsiyasi');
    assertCompany(user, t.company_id);
    const allocations = await this.db('payment_allocations as al')
      .join('purchases as p', 'p.id', 'al.purchase_id')
      .leftJoin('users as u', 'u.id', 'al.created_by')
      .where('al.payment_id', id)
      .orderBy('al.created_at')
      .select('al.*', 'p.number as purchase_number', 'u.name as created_by_name');
    return {
      ...this.map(t),
      createdByName: t.created_by_name,
      allocations: allocations.map((a) => ({
        id: a.id, purchaseId: a.purchase_id, purchaseNumber: a.purchase_number, amount: toNum(a.amount), date: a.date,
        createdByName: a.created_by_name, reversedAt: a.reversed_at, reversalReason: a.reversal_reason,
      })),
      history: await this.audit.history('cash', id),
    };
  }

  async create(dto: CashDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const { account, row } = await this.prepare(trx, dto, user);
      await assertActiveRef(trx, 'expense_categories', 'id', row.expense_category_id, 'Xarajat moddasi', 'expenseCategoryId');
      const number = await this.numbering.next(trx, 'KS');
      const [t] = await trx('cash_transactions').insert({ ...row, number, company_id: account.company_id, currency: account.currency, created_by: user.id }).returning('*');
      await this.audit.log(trx, 'cash', t.id, 'Yaratildi (qoralama)', user.id, `${OPERATIONS[dto.operation].label}: ${fmtMoney(row.amount, account.currency)}`);
      if (dto.post) await this.doPost(trx, t, user);
      return { id: t.id, number, status: dto.post ? 'POSTED' : 'DRAFT' };
    });
  }

  /** Mavjud operatsiya turi (ruxsat tekshiruvi uchun). */
  async operationOf(id: string): Promise<{ operation: string; purchaseId: string | null }> {
    const r = await this.db('cash_transactions').where({ id }).first('operation', 'purchase_id');
    if (!r) throw notFound('Kassa operatsiyasi');
    return { operation: r.operation, purchaseId: r.purchase_id };
  }

  async update(id: string, dto: CashDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const cur = await this.lock(trx, id, user);
      if (cur.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Faqat qoralama operatsiya tahrirlanadi.');
      const { account, row } = await this.prepare(trx, dto, user, cur);
      await assertActiveRef(trx, 'expense_categories', 'id', row.expense_category_id, 'Xarajat moddasi', 'expenseCategoryId', cur.expense_category_id);
      const [t] = await trx('cash_transactions').where({ id }).update({ ...row, company_id: account.company_id, currency: account.currency, updated_at: trx.fn.now() }).returning('*');
      await this.audit.log(trx, 'cash', id, 'Tahrirlandi', user.id);
      if (dto.post) await this.doPost(trx, t, user);
      return { id };
    });
  }

  async post(id: string, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const t = await this.lock(trx, id, user);
      await this.doPost(trx, t, user);
      return { id, status: 'POSTED' };
    });
  }

  /**
   * Kassa qatori FOR UPDATE: bir kassadagi postlar ketma-ket, shuning uchun ikki parallel chiqim
   * qoldiqni manfiyga tushira olmaydi.
   */
  private async doPost(trx: Knex.Transaction, t: any, user: AuthUser) {
    if (t.status === 'POSTED') throw conflict('ALREADY_POSTED', 'Operatsiya allaqachon postlangan. Takroriy submit ikkinchi operatsiya yaratmaydi.');
    if (t.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Faqat qoralama postlanadi.');
    const account = await trx('cash_accounts').where({ id: t.account_id }).forUpdate().first();
    if (!account.active) throw invalid('ACCOUNT_INACTIVE', 'Kassa faolsiz.', 'accountId');
    if (t.direction === 'OUT') {
      const bal = await this.balance(trx, t.account_id, t.currency);
      if (D(t.amount).gt(bal)) throw invalid('INSUFFICIENT_FUNDS', `Kassada mablag‘ yetarli emas: qoldiq ${fmtMoney(bal, t.currency)}.`, 'amount');
    }
    await trx('cash_transactions').where({ id: t.id }).update({ status: 'POSTED', posted_at: trx.fn.now(), posted_by: user.id, updated_at: trx.fn.now() });
    if (isSupplierOp(t.operation)) {
      const payment = t.operation === 'SUPPLIER_PAYMENT';
      await this.ledger.record(trx, {
        companyId: t.company_id, supplierId: t.supplier_id, currency: t.currency, date: t.date,
        entryType: payment ? 'PAYMENT' : 'REFUND', docType: 'cash', docId: t.id, docNumber: t.number,
        amount: payment ? D(t.amount).toString() : D(t.amount).negated().toString(),
      });
    }
    if (t.purchase_id && t.operation === 'SUPPLIER_PAYMENT') await this.allocateToPurchase(trx, t, user);
    if (t.operation === 'PURCHASE_EXPENSE') {
      // Qulf tartibi: to‘lov → xarajat. Qoralamalar yig‘indisi emas, postlanganlar hisobga olinadi.
      const e = await trx('purchase_expenses').where({ id: t.purchase_expense_id }).forUpdate().first();
      if (e.status !== 'ACTIVE') throw conflict('EXPENSE_CANCELLED', `${e.number} bekor qilingan — to‘lov postlanmaydi.`, 'purchaseExpenseId');
      const [{ s }] = await trx('cash_transactions').where({ purchase_expense_id: e.id, status: 'POSTED' }).whereNot('id', t.id).sum({ s: 'amount' });
      const outstanding = D(e.amount).minus(s ?? 0);
      if (D(t.amount).gt(outstanding)) throw invalid('EXCEEDS_EXPENSE', `${e.number}: to‘lanmagan qoldiq ${fmtMoney(outstanding, e.currency)}.`, 'amount');
      await this.audit.log(trx, 'purchase', t.purchase_id, `Xarajat to‘landi: ${e.number} ← ${t.number}`, user.id, fmtMoney(t.amount, t.currency));
      // Xarajat ta’minotchisiga qarzimiz kamayadi
      if (t.supplier_id) {
        await this.ledger.record(trx, {
          companyId: t.company_id, supplierId: t.supplier_id, currency: t.currency, date: t.date,
          entryType: 'PAYMENT', docType: 'cash', docId: t.id, docNumber: t.number, amount: D(t.amount).toString(),
        });
      }
    }
    await this.audit.log(trx, 'cash', t.id, 'Postlandi', user.id, `${OPERATIONS[t.operation as keyof typeof OPERATIONS].label}: ${fmtMoney(t.amount, t.currency)}`);
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const t = await this.lock(trx, id, user);
      if (t.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Operatsiya allaqachon bekor qilingan.');
      if (t.operation === 'SUPPLIER_PAYMENT' && t.status === 'POSTED') {
        // To‘lov taqsimotlari (xaridga bog‘langan + eski qo‘lda taqsimotlar) avtomatik qaytariladi
        const own = await trx('payment_allocations').where({ payment_id: id }).whereNull('reversed_at').forUpdate();
        if (own.length) {
          await trx('payment_allocations').whereIn('id', own.map((a) => a.id)).update({ reversed_at: trx.fn.now(), reversed_by: user.id, reversal_reason: `To‘lov bekor qilindi: ${reason}` });
          for (const pid of new Set(own.map((a) => a.purchase_id as string))) {
            await this.audit.log(trx, 'purchase', pid, `To‘lov bekor qilindi, taqsimot qaytarildi: ${t.number}`, user.id, reason);
          }
        }
      }
      const wasPosted = t.status === 'POSTED';
      if (wasPosted) {
        await trx('cash_accounts').where({ id: t.account_id }).forUpdate().first();
        if (t.direction === 'IN') {
          const bal = await this.balance(trx, t.account_id, t.currency);
          if (bal.lt(t.amount)) throw conflict('INSUFFICIENT_FUNDS', 'Bekor qilinsa kassa qoldig‘i manfiy bo‘ladi.');
        }
      }
      await trx('cash_transactions').where({ id }).update({ status: 'CANCELLED', cancelled_at: trx.fn.now(), cancelled_by: user.id, cancel_reason: reason, updated_at: trx.fn.now() });
      if (wasPosted && (isSupplierOp(t.operation) || (t.operation === 'PURCHASE_EXPENSE' && t.supplier_id))) {
        const payment = t.operation !== 'SUPPLIER_REFUND';
        await this.ledger.record(trx, {
          companyId: t.company_id, supplierId: t.supplier_id, currency: t.currency, date: today(),
          entryType: payment ? 'PAYMENT_REVERSAL' : 'REFUND_REVERSAL', docType: 'cash', docId: t.id, docNumber: t.number,
          amount: payment ? D(t.amount).negated().toString() : D(t.amount).toString(),
        });
      }
      await this.audit.log(trx, 'cash', id, wasPosted ? 'Bekor qilindi: storno' : 'Qoralama bekor qilindi', user.id, reason);
      if (wasPosted && t.operation === 'PURCHASE_EXPENSE') await this.audit.log(trx, 'purchase', t.purchase_id, `Xarajat to‘lovi bekor qilindi: ${t.number}`, user.id, reason);
      return { id, status: 'CANCELLED' };
    });
  }

  private async lock(trx: Knex.Transaction, id: string, user: AuthUser) {
    const t = await trx('cash_transactions').where({ id }).forUpdate().first();
    if (!t) throw notFound('Kassa operatsiyasi');
    assertCompany(user, t.company_id);
    return t;
  }

  private async prepare(trx: Knex.Transaction, dto: CashDto, user: AuthUser, cur?: { supplier_id: string | null; client_id: string | null }) {
    const account = await trx('cash_accounts').where({ id: dto.accountId }).first();
    if (!account) throw invalid('VALIDATION', 'Kassa topilmadi.', 'accountId');
    assertCompany(user, account.company_id);
    if (!account.active) throw invalid('ACCOUNT_INACTIVE', 'Kassa faolsiz.', 'accountId');
    const amount = round(dto.amount, dpOf(account.currency));
    if (amount.lte(0)) throw invalid('VALIDATION', 'Summa 0 dan katta bo‘lsin.', 'amount');
    const base = {
      account_id: account.id, date: dto.date, operation: dto.operation, direction: OPERATIONS[dto.operation].direction,
      amount: amount.toString(), comment: dto.comment, client_id: null as string | null,
    };

    if (dto.operation === 'PURCHASE_EXPENSE') {
      // Xarid xarajati uchun to‘lov: xarid, tur va valyuta xarajatdan olinadi
      const e = await trx('purchase_expenses as e').leftJoin(trx.raw(`${EXPENSE_PAID_SUBQUERY} as x`), 'x.purchase_expense_id', 'e.id')
        .where('e.id', dto.purchaseExpenseId).first('e.*', trx.raw('coalesce(x.paid, 0) as paid'));
      if (!e) throw invalid('VALIDATION', 'Xarid xarajati topilmadi.', 'purchaseExpenseId');
      assertCompany(user, e.company_id);
      if (e.status !== 'ACTIVE') throw invalid('EXPENSE_CANCELLED', `${e.number} bekor qilingan.`, 'purchaseExpenseId');
      if (e.company_id !== account.company_id) throw invalid('COMPANY_MISMATCH', `${e.number} boshqa kompaniyaniki — shu kompaniya kassasini tanlang.`, 'purchaseExpenseId');
      if (e.currency !== account.currency) throw invalid('CURRENCY_MISMATCH', `${e.number} ${e.currency} da, kassa esa ${account.currency} da.`, 'purchaseExpenseId');
      const outstanding = D(e.amount).minus(e.paid);
      if (amount.gt(outstanding)) throw invalid('EXCEEDS_EXPENSE', `${e.number}: to‘lanmagan qoldiq ${fmtMoney(outstanding, e.currency)}.`, 'amount');
      const cat = await this.systemCategory(trx, EXPENSE_CODES.PURCHASE_EXPENSE);
      return {
        account,
        row: { ...base, supplier_id: e.supplier_id ?? null, purchase_id: e.purchase_id, purchase_expense_type_id: e.type_id, purchase_expense_id: e.id, expense_category_id: cat },
      };
    }

    if (dto.purchaseId) {
      // Xarid uchun to‘lov: ta’minotchi va "Xarid uchun to‘lov" moddasi xariddan/tizimdan olinadi
      const p = await trx('purchases as p').leftJoin(trx.raw(`${PAID_SUBQUERY} as a`), 'a.purchase_id', 'p.id')
        .where('p.id', dto.purchaseId).first('p.*', trx.raw('coalesce(a.paid, 0) as paid'));
      if (!p) throw invalid('VALIDATION', 'Xarid topilmadi.', 'purchaseId');
      assertCompany(user, p.company_id);
      if (p.status !== 'POSTED') throw invalid('PURCHASE_NOT_POSTED', `${p.number} postlanmagan: faqat postlangan xarid to‘lanadi.`, 'purchaseId');
      if (p.company_id !== account.company_id) throw invalid('COMPANY_MISMATCH', `${p.number} boshqa kompaniyaniki — shu kompaniya kassasini tanlang.`, 'purchaseId');
      if (p.currency !== account.currency) throw invalid('CURRENCY_MISMATCH', `${p.number} ${p.currency} da, kassa esa ${account.currency} da.`, 'purchaseId');
      const outstanding = D(p.total).minus(p.paid);
      if (amount.gt(outstanding)) throw invalid('EXCEEDS_PURCHASE', `${p.number}: to‘lanmagan qoldiq ${fmtMoney(outstanding, p.currency)}.`, 'amount');
      const cat = await this.systemCategory(trx, EXPENSE_CODES.PURCHASE);
      return { account, row: { ...base, supplier_id: p.supplier_id, purchase_id: p.id, expense_category_id: cat, purchase_expense_type_id: null, purchase_expense_id: null } };
    }

    if (dto.operation === 'SUPPLIER_PAYMENT' || dto.operation === 'SUPPLIER_REFUND') {
      // Xaridga bog‘lanmagan: ta’minotchiga to‘lov (qarz kamayadi) yoki ta’minotchidan vozvrat (kirim)
      await assertActiveRef(trx, 'suppliers', 'id', dto.supplierId, 'Ta’minotchi', 'supplierId', cur?.supplier_id);
      const cat = dto.operation === 'SUPPLIER_PAYMENT' ? await this.systemCategory(trx, EXPENSE_CODES.SUPPLIER) : null;
      return { account, row: { ...base, supplier_id: dto.supplierId!, purchase_id: null, purchase_expense_type_id: null, purchase_expense_id: null, expense_category_id: cat } };
    }

    if (dto.operation === 'CLIENT_PAYMENT') {
      await assertActiveRef(trx, 'clients', 'id', dto.clientId, 'Mijoz', 'clientId', cur?.client_id);
      return { account, row: { ...base, client_id: dto.clientId!, supplier_id: null, purchase_id: null, purchase_expense_type_id: null, purchase_expense_id: null, expense_category_id: null } };
    }

    if (dto.operation === 'GENERAL_EXPENSE') {
      const c = await trx('expense_categories').where({ id: dto.expenseCategoryId }).first('system', 'name', 'code');
      if (c?.system) {
        const what = c.code === EXPENSE_CODES.PURCHASE_EXPENSE ? 'xarid xarajatini' : c.code === EXPENSE_CODES.SUPPLIER ? 'ta’minotchini' : 'xaridni';
        throw invalid('PURCHASE_REQUIRED', `“${c.name}” moddasida ${what} tanlang.`, 'expenseCategoryId');
      }
    }
    return {
      account,
      row: {
        ...base, supplier_id: null, purchase_id: null, purchase_expense_type_id: null, purchase_expense_id: null,
        expense_category_id: dto.operation === 'GENERAL_EXPENSE' ? dto.expenseCategoryId! : null,
      },
    };
  }

  private async systemCategory(trx: Knex.Transaction, code: string): Promise<string> {
    const c = await trx('expense_categories').where({ code }).first('id');
    if (!c) throw conflict('CONFIG', `${code} xarajat moddasi topilmadi — migratsiyani ishga tushiring.`);
    return c.id;
  }

  /** Postlashda: xaridga bog‘langan to‘lov shu xaridga taqsimlanadi. Qulf tartibi: to‘lov → xarid. */
  private async allocateToPurchase(trx: Knex.Transaction, t: any, user: AuthUser) {
    const p = await trx('purchases').where({ id: t.purchase_id }).forUpdate().first();
    if (p.status !== 'POSTED') throw conflict('PURCHASE_NOT_POSTED', `${p.number} postlangan holatda emas.`, 'purchaseId');
    const [{ s }] = await trx('payment_allocations').where({ purchase_id: p.id }).whereNull('reversed_at').sum({ s: 'amount' });
    const outstanding = D(p.total).minus(s ?? 0);
    if (D(t.amount).gt(outstanding)) throw invalid('EXCEEDS_PURCHASE', `${p.number}: to‘lanmagan qoldiq ${fmtMoney(outstanding, p.currency)}.`, 'amount');
    await trx('payment_allocations').insert({ payment_id: t.id, purchase_id: p.id, amount: D(t.amount).toString(), date: today(), created_by: user.id });
    await this.audit.log(trx, 'purchase', p.id, `To‘landi: ${t.number} → ${fmtMoney(t.amount, p.currency)}`, user.id, 'Kassa chiqimi (xarid uchun to‘lov)');
  }

  private map(t: any) {
    const allocated = D(t.allocated ?? 0);
    const payment = t.operation === 'SUPPLIER_PAYMENT';
    return {
      id: t.id, number: t.number, date: t.date, status: t.status, operation: t.operation, direction: t.direction,
      currency: t.currency, amount: toNum(t.amount),
      account: { id: t.account_id, name: t.account_name },
      company: { id: t.company_id, name: t.company_name, code: t.company_code },
      supplier: t.supplier_id ? { id: t.supplier_id, name: t.supplier_name, kind: t.supplier_kind } : null,
      client: t.client_id ? { id: t.client_id, name: t.client_name } : null,
      purchase: t.purchase_id ? { id: t.purchase_id, number: t.purchase_number } : null,
      purchaseExpense: t.purchase_expense_id ? { id: t.purchase_expense_id, number: t.pe_number } : null,
      purchaseExpenseType: t.purchase_expense_type_id ? { id: t.purchase_expense_type_id, code: t.pet_code, name: t.pet_name } : null,
      expenseCategory: t.expense_category_id ? { id: t.expense_category_id, code: t.expense_category_code, name: t.expense_category_name } : null,
      comment: t.comment,
      allocated: payment ? toNum(allocated) : null,
      postedAt: t.posted_at, cancelledAt: t.cancelled_at, cancelReason: t.cancel_reason,
    };
  }
}
