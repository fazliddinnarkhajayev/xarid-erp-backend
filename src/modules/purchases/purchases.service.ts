import { Injectable } from '@nestjs/common';
import { Knex } from 'knex';
import type Decimal from 'decimal.js';
import { InjectKnex } from '../../database/database.module';
import type { AuthUser } from '../../common/auth.constants';
import { assertCompany, like, paginate, parseSort, scopeCompanies } from '../../common/utils/list';
import { conflict, invalid, notFound } from '../../common/errors/business.exception';
import { D, dpOf, fmtMoney, round, toNum, toUsd, usdRateOf } from '../../common/utils/money';
import { assertQty } from '../../common/utils/units';
import { today } from '../../common/utils/date';
import { AuditService } from '../core/audit.service';
import { NumberingService } from '../core/numbering.service';
import { LedgerService } from '../core/ledger.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { validateDocLines } from '../purchase-orders/purchase-orders.domain';
import { EXPENSE_PAID_SUBQUERY, expensePayStatus, OPEN_EXPENSES_SQL } from '../purchase-expenses/purchase-expenses.domain';
import { assertWithinRemaining, OUTSTANDING_SQL, PAID_SUBQUERY, PAY_STATUS_SQL, payStatusOf } from './purchases.domain';
import { PurchaseDto, PurchaseListQuery } from './purchases.dto';

interface Head { orderId: string | null; orderDate: string | null; companyId: string; supplierId: string; currency: string }

@Injectable()
export class PurchasesService {
  constructor(
    @InjectKnex() private readonly db: Knex,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly ledger: LedgerService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  async list(user: AuthUser, f: PurchaseListQuery) {
    const cos = scopeCompanies(user, f.companyId);
    const base = this.db('purchases as p')
      .leftJoin(this.db.raw(`${PAID_SUBQUERY} as a`), 'a.purchase_id', 'p.id')
      .leftJoin('purchase_orders as o', 'o.id', 'p.order_id')
      .join('suppliers as s', 's.id', 'p.supplier_id')
      .join('companies as c', 'c.id', 'p.company_id')
      .join('warehouses as w', 'w.id', 'p.warehouse_id')
      .whereIn('p.company_id', cos);
    if (f.q) {
      const q = like(f.q);
      base.where((w) =>
        w.whereILike('p.number', q).orWhereILike('o.number', q).orWhereILike('s.name', q).orWhereILike('p.transport_no', q)
          .orWhereExists(this.db('purchase_lines as l').whereRaw('l.purchase_id = p.id').whereILike('l.name', q)),
      );
    }
    if (f.supplierId) base.where('p.supplier_id', f.supplierId);
    if (f.orderId) base.where('p.order_id', f.orderId);
    if (f.source === 'with') base.whereNotNull('p.order_id');
    if (f.source === 'without') base.whereNull('p.order_id');
    if (f.currency) base.where('p.currency', f.currency);
    if (f.status) base.where('p.status', f.status);
    if (f.from) base.where('p.date', '>=', f.from);
    if (f.to) base.where('p.date', '<=', f.to);
    const statsQ = base.clone().select(
      this.db.raw('count(*)::int as total'),
      this.db.raw(`count(*) filter (where p.status = 'DRAFT')::int as draft`),
      this.db.raw(`count(*) filter (where p.status = 'CANCELLED')::int as cancelled`),
      ...(['UNPAID', 'PARTIALLY_PAID', 'PAID'] as const).map((k) => this.db.raw(`count(*) filter (where (${PAY_STATUS_SQL}) = '${k}')::int as "${k}"`)),
    );
    if (f.pay) base.whereRaw(`(${PAY_STATUS_SQL}) = ?`, [f.pay]);
    const payRank = `case when p.status <> 'POSTED' then -1 when coalesce(a.paid,0) <= 0 then 0 when coalesce(a.paid,0) >= p.total then 2 else 1 end`;
    const statusRank = `case p.status when 'DRAFT' then 0 when 'POSTED' then 1 else 2 end`;
    const [col, dir] = parseSort(
      f.sort,
      { number: 'p.number', date: 'p.date', total: 'p.total', transport: 'p.transport_no', status: statusRank, pay: payRank, outstanding: `(${OUTSTANDING_SQL})` },
      'date:desc',
    );
    base
      .select('p.*', 'o.number as order_number', 's.name as supplier_name', 'c.name as company_name', 'c.code as company_code', 'w.name as warehouse_name',
        this.db.raw('coalesce(a.paid, 0) as paid'), this.db.raw(`${OPEN_EXPENSES_SQL} as open_expenses`))
      .orderByRaw(`${col} ${dir}, p.number desc`);
    const [{ items, total }, [stats]] = await Promise.all([paginate<any>(base, f.page, f.size), statsQ]);
    return { items: items.map((p) => this.mapHeader(p)), total, page: f.page, size: f.size, stats };
  }

  async get(user: AuthUser, id: string) {
    const p = await this.db('purchases as p')
      .leftJoin(this.db.raw(`${PAID_SUBQUERY} as a`), 'a.purchase_id', 'p.id')
      .leftJoin('purchase_orders as o', 'o.id', 'p.order_id')
      .join('suppliers as s', 's.id', 'p.supplier_id')
      .join('companies as c', 'c.id', 'p.company_id')
      .join('warehouses as w', 'w.id', 'p.warehouse_id')
      .leftJoin('users as u', 'u.id', 'p.created_by')
      .where('p.id', id)
      .first('p.*', 'o.number as order_number', 'o.date as order_date', 's.name as supplier_name', 'c.name as company_name', 'c.code as company_code',
        'w.name as warehouse_name', 'u.name as created_by_name', this.db.raw('coalesce(a.paid, 0) as paid'), this.db.raw(`${OPEN_EXPENSES_SQL} as open_expenses`));
    if (!p) throw notFound('Xarid');
    assertCompany(user, p.company_id);
    const [lines, orderStats, allocations] = await Promise.all([
      this.db('purchase_lines').where({ purchase_id: id }).select('*'),
      p.order_id ? this.orders.lineStats(this.db, p.order_id) : Promise.resolve([]),
      this.db('payment_allocations as al')
        .join('cash_transactions as t', 't.id', 'al.payment_id')
        .leftJoin('users as u', 'u.id', 'al.created_by')
        .where('al.purchase_id', id)
        .orderBy('al.created_at')
        .select('al.*', 't.number as payment_number', 't.date as payment_date', 'u.name as created_by_name'),
    ]);
    const expenses = await this.db('purchase_expenses as e')
      .join('purchase_expense_types as ty', 'ty.id', 'e.type_id')
      .leftJoin('suppliers as es', 'es.id', 'e.supplier_id')
      .leftJoin('users as u', 'u.id', 'e.created_by')
      .leftJoin(this.db.raw(`${EXPENSE_PAID_SUBQUERY} as x`), 'x.purchase_expense_id', 'e.id')
      .where('e.purchase_id', id)
      .orderBy([{ column: 'e.date' }, { column: 'e.number' }])
      .select('e.*', 'ty.code as type_code', 'ty.name as type_name', 'es.name as supplier_name', 'u.name as created_by_name', this.db.raw('coalesce(x.paid, 0) as paid'));
    const payments = expenses.length
      ? await this.db('cash_transactions as t').join('cash_accounts as ca', 'ca.id', 't.account_id')
        .whereIn('t.purchase_expense_id', expenses.map((e) => e.id)).orderBy('t.created_at')
        .select('t.id', 't.number', 't.date', 't.status', 't.amount', 't.purchase_expense_id', 'ca.name as account_name')
      : [];
    const totals = new Map<string, { amount: Decimal; paid: Decimal }>();
    for (const e of expenses) {
      if (e.status !== 'ACTIVE') continue;
      const t = totals.get(e.currency) ?? { amount: D(0), paid: D(0) };
      totals.set(e.currency, { amount: t.amount.plus(e.amount), paid: t.paid.plus(e.paid) });
    }
    const dp = dpOf(p.currency);
    const mapped = lines
      .map((l) => {
        const st = orderStats.find((s) => s.id === l.order_line_id);
        const gross = round(D(l.qty).times(l.price), dp);
        return {
          id: l.id, orderLineId: l.order_line_id, productId: l.product_id, name: l.name, unit: l.unit, lineNo: st?.lineNo ?? 0,
          qty: toNum(l.qty), price: toNum(l.price), discount: toNum(l.discount), total: toNum(round(gross.minus(l.discount), dp)),
          ordered: st ? toNum(st.qty) : null, purchased: st ? toNum(st.purchased) : null, remaining: st ? toNum(st.remaining) : null,
        };
      })
      .map((l, i) => (l.orderLineId ? l : { ...l, lineNo: i + 1 }))
      .sort((a, b) => a.lineNo - b.lineNo);
    const subtotal = round(mapped.reduce((a, l) => a.plus(l.total), D(0)), dp);
    return {
      ...this.mapHeader(p),
      orderDate: p.order_date ?? null,
      createdByName: p.created_by_name,
      subtotal: toNum(subtotal),
      lines: mapped,
      orderLines: orderStats.map((s) => ({ id: s.id, lineNo: s.lineNo, productId: s.productId, name: s.name, unit: s.unit, qty: toNum(s.qty), price: toNum(s.price), purchased: toNum(s.purchased), remaining: toNum(s.remaining) })),
      allocations: allocations.map((a) => ({
        id: a.id, paymentId: a.payment_id, paymentNumber: a.payment_number, paymentDate: a.payment_date, amount: toNum(a.amount), date: a.date,
        createdByName: a.created_by_name, reversedAt: a.reversed_at, reversalReason: a.reversal_reason,
      })),
      expenses: expenses.map((e) => ({
        id: e.id, number: e.number, date: e.date, status: e.status, amount: toNum(e.amount), currency: e.currency, comment: e.comment,
        usdRate: e.usd_rate ?? usdRateOf(e.currency) ? toNum(e.usd_rate ?? usdRateOf(e.currency)) : null, usdAmount: toUsd(e.amount, e.usd_rate ?? usdRateOf(e.currency)),
        type: { id: e.type_id, code: e.type_code, name: e.type_name }, createdByName: e.created_by_name,
        supplier: e.supplier_id ? { id: e.supplier_id, name: e.supplier_name } : null,
        paid: toNum(e.paid), outstanding: e.status === 'ACTIVE' ? toNum(D(e.amount).minus(e.paid)) : 0,
        payStatus: e.status === 'ACTIVE' ? expensePayStatus(e.amount, e.paid) : null, cancelReason: e.cancel_reason,
        payments: payments.filter((p) => p.purchase_expense_id === e.id)
          .map((p) => ({ id: p.id, number: p.number, date: p.date, status: p.status, amount: toNum(p.amount), accountName: p.account_name })),
      })),
      /** Faol xarajatlar valyuta bo‘yicha: jami, to‘langan (postlangan kassa to‘lovlari), qoldiq. */
      expenseTotals: [...totals].map(([currency, t]) => ({
        currency, amount: toNum(round(t.amount, dpOf(currency))), paid: toNum(round(t.paid, dpOf(currency))), outstanding: toNum(round(t.amount.minus(t.paid), dpOf(currency))),
      })),
      history: await this.audit.history('purchase', id),
    };
  }

  async create(dto: PurchaseDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const head = await this.resolveHead(trx, dto, user);
      const { lines, totals } = await this.prepare(trx, dto, head);
      const number = await this.numbering.next(trx, 'IN');
      const [p] = await trx('purchases')
        .insert({
          number, order_id: head.orderId, company_id: head.companyId, supplier_id: head.supplierId, currency: head.currency, usd_rate: usdRateOf(head.currency),
          warehouse_id: dto.warehouseId, date: dto.date, transport_no: dto.transportNo,
          overall_discount: dto.overallDiscount, total: totals.total.toString(), comment: dto.comment, created_by: user.id,
        })
        .returning('id');
      await trx('purchase_lines').insert(lines.map((l) => ({ ...l, purchase_id: p.id })));
      await this.audit.log(trx, 'purchase', p.id, head.orderId ? 'Yaratildi (qoralama)' : 'Buyurtmasiz yaratildi (qoralama)', user.id, `Summa ${fmtMoney(totals.total, head.currency)}`);
      if (head.orderId) await this.audit.log(trx, 'order', head.orderId, `${number} xaridi yaratildi`, user.id);
      return { id: p.id, number };
    });
  }

  /**
   * To‘liq tahrirlash — istalgan holatda. Postlangan xaridda ledger yozuvi (PURCHASE) yangi summa/ta’minotchi/sana bilan
   * qayta yoziladi; bekor qilingan (postlangan) xaridda PURCHASE va PURCHASE_REVERSAL birga — balans o‘zgarmaydi.
   * Yaxlitlik cheklovlari: buyurtma almashtirilmaydi; to‘lov taqsimoti bo‘lsa ta’minotchi/valyuta/kompaniya o‘zgarmaydi
   * va summa to‘langandan kam bo‘lmaydi; xarajati bo‘lsa kompaniya o‘zgarmaydi; buyurtma qoldig‘idan oshmaydi.
   */
  async update(id: string, dto: PurchaseDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const p = await this.lock(trx, id, user);
      if ((dto.orderId ?? null) !== p.order_id) throw invalid('ORDER_LOCKED', 'Xarid buyurtmasini o‘zgartirib bo‘lmaydi.', 'orderId');
      const head = await this.resolveHead(trx, dto, user, p);
      const [{ paid }] = await trx('payment_allocations').where({ purchase_id: id }).whereNull('reversed_at').sum({ paid: 'amount' });
      const paidD = D(paid ?? 0);
      const hasExpenses = !!(await trx('purchase_expenses').where({ purchase_id: id }).first('id'));
      if (paidD.gt(0) && head.supplierId !== p.supplier_id) throw invalid('SUPPLIER_LOCKED', 'Xaridga to‘lov bor — ta’minotchi o‘zgarmaydi. Avval to‘lovni kassada bekor qiling.', 'supplierId');
      if (paidD.gt(0) && head.currency !== p.currency) throw invalid('CURRENCY_LOCKED', 'Xaridga to‘lov bor — valyuta o‘zgarmaydi.', 'currency');
      if ((paidD.gt(0) || hasExpenses) && head.companyId !== p.company_id) throw invalid('COMPANY_LOCKED', 'Xaridga to‘lov yoki xarajat bor — kompaniya o‘zgarmaydi.', 'companyId');
      const { lines, totals } = await this.prepare(trx, dto, head, p);
      if (totals.total.lt(paidD)) throw invalid('BELOW_PAID', `Summa to‘langandan (${fmtMoney(paidD, head.currency)}) kam bo‘lmasin.`, 'lines');
      await trx('purchase_lines').where({ purchase_id: id }).delete();
      await trx('purchase_lines').insert(lines.map((l) => ({ ...l, purchase_id: id })));
      await trx('purchases').where({ id }).update({
        company_id: head.companyId, supplier_id: head.supplierId, currency: head.currency,
        usd_rate: head.currency === p.currency ? (p.usd_rate ?? usdRateOf(head.currency)) : usdRateOf(head.currency),
        warehouse_id: dto.warehouseId, date: dto.date, transport_no: dto.transportNo,
        overall_discount: dto.overallDiscount, total: totals.total.toString(), comment: dto.comment, updated_at: trx.fn.now(),
      });
      if (p.posted_at) {
        // Ta’minotchi qarzi yangi holatga moslanadi (bekor qilinganda storno ham — balans 0 bo‘lib qoladi)
        const set = { company_id: head.companyId, supplier_id: head.supplierId, currency: head.currency };
        await trx('supplier_ledger_entries').where({ doc_type: 'purchase', doc_id: id, entry_type: 'PURCHASE' })
          .update({ ...set, date: dto.date, amount: totals.total.negated().toString() });
        await trx('supplier_ledger_entries').where({ doc_type: 'purchase', doc_id: id, entry_type: 'PURCHASE_REVERSAL' })
          .update({ ...set, amount: totals.total.toString() });
      }
      const was = D(p.total);
      const note = [`Summa ${fmtMoney(totals.total, head.currency)}`, !was.eq(totals.total) ? `avval ${fmtMoney(was, p.currency)}` : '',
        p.status === 'POSTED' ? 'ta’minotchi qarzi moslandi' : ''].filter(Boolean).join(' · ');
      await this.audit.log(trx, 'purchase', id, p.status === 'DRAFT' ? 'Tahrirlandi' : `Tahrirlandi (${p.status === 'POSTED' ? 'postlangan' : 'bekor qilingan'})`, user.id, note);
      if (p.order_id && p.status === 'POSTED') await this.audit.log(trx, 'order', p.order_id, `${p.number} xaridi tahrirlandi`, user.id);
      return { id };
    });
  }

  /**
   * Postlash: buyurtma qatori FOR UPDATE bilan qulflanadi (parallel postlar ketma-ket bajariladi),
   * qoldiq qayta tekshiriladi, ledger’ga qarz yoziladi. Takroriy post — ALREADY_POSTED.
   */
  async post(id: string, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const p = await this.lock(trx, id, user);
      if (p.status === 'POSTED') throw conflict('ALREADY_POSTED', 'Xarid allaqachon postlangan. Takroriy posting yangi qarz yaratmaydi.');
      if (p.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Faqat qoralama xarid postlanadi.');
      if (p.order_id) {
        const order = await trx('purchase_orders').where({ id: p.order_id }).forUpdate().first();
        if (order.status !== 'CONFIRMED') throw conflict('ORDER_NOT_CONFIRMED', 'Buyurtma tasdiqlanmagan yoki bekor qilingan.');
        if (p.date < order.date) throw invalid('DATE_BEFORE_ORDER', 'Xarid sanasi buyurtma sanasidan oldin bo‘lmasin.', 'date');
      }
      const wh = await trx('warehouses').where({ id: p.warehouse_id }).first();
      if (!wh || wh.company_id !== p.company_id) throw invalid('WAREHOUSE_SCOPE', 'Ombor shu kompaniyaga tegishli emas.', 'warehouseId');
      const lines = await trx('purchase_lines').where({ purchase_id: id }).select('*');
      if (!lines.length) throw invalid('NO_LINES', 'Kamida bitta qatorda miqdor 0 dan katta bo‘lsin.');
      if (p.order_id) {
        const stats = await this.orders.lineStats(trx, p.order_id, true);
        assertWithinRemaining(lines.map((l) => ({ orderLineId: l.order_line_id, qty: l.qty })), stats);
      }
      const totals = validateDocLines(lines, Number(p.overall_discount), dpOf(p.currency));
      await trx('purchases').where({ id }).update({ status: 'POSTED', total: totals.total.toString(), posted_at: trx.fn.now(), posted_by: user.id, updated_at: trx.fn.now() });
      await this.ledger.record(trx, {
        companyId: p.company_id, supplierId: p.supplier_id, currency: p.currency, date: p.date,
        entryType: 'PURCHASE', docType: 'purchase', docId: id, docNumber: p.number, amount: totals.total.negated().toString(),
      });
      await this.audit.log(trx, 'purchase', id, 'Postlandi: ta’minotchi qarzi yozildi', user.id, `Summa ${fmtMoney(totals.total, p.currency)}`);
      if (p.order_id) await this.audit.log(trx, 'order', p.order_id, `${p.number} xaridi postlandi`, user.id);
      return { id, status: 'POSTED' };
    });
  }

  /** Bekor qilish: taqsimotlari bo‘lsa taqiqlanadi; postlangan bo‘lsa ledger’ga storno yoziladi va buyurtma qoldig‘i tiklanadi. */
  async cancel(id: string, reason: string, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const p = await this.lock(trx, id, user);
      if (p.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Xarid allaqachon bekor qilingan. Ikkinchi storno yaratilmaydi.');
      const alloc = await trx('payment_allocations').where({ purchase_id: id }).whereNull('reversed_at').first('id');
      if (alloc) throw conflict('HAS_ALLOCATIONS', 'Avval shu xaridga qilingan to‘lovlarni kassada bekor qiling.');
      const wasPosted = p.status === 'POSTED';
      await trx('purchases').where({ id }).update({ status: 'CANCELLED', cancelled_at: trx.fn.now(), cancelled_by: user.id, cancel_reason: reason, updated_at: trx.fn.now() });
      if (wasPosted) {
        await this.ledger.record(trx, {
          companyId: p.company_id, supplierId: p.supplier_id, currency: p.currency, date: today(),
          entryType: 'PURCHASE_REVERSAL', docType: 'purchase', docId: id, docNumber: p.number, amount: D(p.total).toString(),
        });
      }
      await this.audit.log(trx, 'purchase', id, wasPosted ? 'Bekor qilindi: storno yozuvi yaratildi' : 'Qoralama bekor qilindi', user.id, reason);
      if (p.order_id) await this.audit.log(trx, 'order', p.order_id, wasPosted ? `${p.number} xaridi bekor qilindi, qoldiq tiklandi` : `${p.number} qoralamasi bekor qilindi`, user.id);
      return { id, status: 'CANCELLED' };
    });
  }

  private async lock(trx: Knex.Transaction, id: string, user: AuthUser) {
    const p = await trx('purchases').where({ id }).forUpdate().first();
    if (!p) throw notFound('Xarid');
    assertCompany(user, p.company_id);
    return p;
  }

  /** Xarid "sarlavhasi": buyurtmadan (kompaniya/ta’minotchi/valyuta) yoki buyurtmasiz xarid uchun dto’dan. */
  private async resolveHead(trx: Knex.Transaction, dto: PurchaseDto, user: AuthUser, cur?: any): Promise<Head> {
    if (dto.orderId) {
      const order = await trx('purchase_orders').where({ id: dto.orderId }).first();
      if (!order) throw invalid('VALIDATION', 'Buyurtma topilmadi.', 'orderId');
      assertCompany(user, order.company_id);
      // Mavjud xaridni tahrirlashda buyurtma holati tekshirilmaydi
      if (!cur && order.status !== 'CONFIRMED') throw conflict('ORDER_NOT_CONFIRMED', 'Xarid faqat tasdiqlangan buyurtma asosida yaratiladi.', 'orderId');
      return { orderId: order.id, orderDate: order.date, companyId: order.company_id, supplierId: order.supplier_id, currency: order.currency };
    }
    assertCompany(user, dto.companyId!);
    const supplier = await trx('suppliers').where({ id: dto.supplierId }).first();
    if (!supplier) throw invalid('VALIDATION', 'Ta’minotchi topilmadi.', 'supplierId');
    if (!supplier.active && supplier.id !== cur?.supplier_id) throw invalid('SUPPLIER_INACTIVE', 'Ta’minotchi faolsiz.', 'supplierId');
    return { orderId: null, orderDate: null, companyId: dto.companyId!, supplierId: dto.supplierId!, currency: dto.currency! };
  }

  private async prepare(trx: Knex.Transaction, dto: PurchaseDto, head: Head, cur?: any) {
    if (head.orderDate && dto.date < head.orderDate) throw invalid('DATE_BEFORE_ORDER', 'Xarid sanasi buyurtma sanasidan oldin bo‘lmasin.', 'date');
    const wh = await trx('warehouses').where({ id: dto.warehouseId }).first();
    if (!wh || wh.company_id !== head.companyId) throw invalid('WAREHOUSE_SCOPE', 'Ombor shu kompaniyaga tegishli emas.', 'warehouseId');
    if (!wh.active && wh.id !== cur?.warehouse_id) throw invalid('WAREHOUSE_INACTIVE', 'Ombor faolsiz.', 'warehouseId');
    const filled = dto.lines.filter((l) => l.qty > 0);
    if (!filled.length) throw invalid('NO_LINES', 'Kamida bitta qatorda miqdor 0 dan katta bo‘lsin.', 'lines');
    const dp = dpOf(head.currency);
    let lines: { order_line_id: string | null; product_id: string; name: string; unit: string; qty: string; price: string; discount: string }[];

    if (head.orderId) {
      if (new Set(filled.map((l) => l.orderLineId)).size !== filled.length) throw invalid('VALIDATION', 'Bir buyurtma qatori ikki marta kiritilgan.', 'lines');
      const stats = await this.orders.lineStats(trx, head.orderId, !!cur, cur?.id);
      // Bekor qilingan xarid qoldiqqa ta’sir qilmaydi
      if (cur?.status !== 'CANCELLED') assertWithinRemaining(filled.map((l) => ({ orderLineId: l.orderLineId!, qty: l.qty })), stats);
      lines = filled.map((l) => {
        const st = stats.find((s) => s.id === l.orderLineId)!;
        assertQty(l.qty, st.unit, st.name, 'lines');
        return {
          order_line_id: st.id, product_id: st.productId, name: st.name, unit: st.unit,
          qty: round(l.qty, 3).toString(), price: round(l.price ?? st.price, 4).toString(), discount: round(l.discount, dp).toString(),
        };
      });
    } else {
      const ids = [...new Set(filled.map((l) => l.productId!))];
      const products = await trx('products').whereIn('id', ids).select('id', 'name', 'unit');
      lines = filled.map((l, i) => {
        const pr = products.find((x: any) => x.id === l.productId);
        if (!pr) throw invalid('VALIDATION', `${i + 1}-qator: mahsulot topilmadi.`, `lines.${i}.productId`);
        assertQty(l.qty, pr.unit, `${i + 1}-qator, ${pr.name}`, `lines.${i}.qty`);
        return {
          order_line_id: null, product_id: pr.id, name: pr.name, unit: pr.unit,
          qty: round(l.qty, 3).toString(), price: round(l.price!, 4).toString(), discount: round(l.discount, dp).toString(),
        };
      });
    }
    const totals = validateDocLines(lines, dto.overallDiscount, dp);
    return { lines, totals };
  }

  private mapHeader(p: any) {
    const total = D(p.total), paid = D(p.paid ?? 0);
    const rate = p.usd_rate ?? usdRateOf(p.currency);
    const posted = p.status === 'POSTED';
    return {
      id: p.id, number: p.number, status: p.status, currency: p.currency, date: p.date,
      order: p.order_id ? { id: p.order_id, number: p.order_number } : null,
      company: { id: p.company_id, name: p.company_name, code: p.company_code },
      supplier: { id: p.supplier_id, name: p.supplier_name },
      warehouse: { id: p.warehouse_id, name: p.warehouse_name },
      transportNo: p.transport_no, overallDiscount: toNum(p.overall_discount),
      total: toNum(total), paid: toNum(paid), outstanding: posted ? toNum(total.minus(paid)) : 0,
      /** Kurs: 1 USD necha birlik — xarid yaratilgandagi (eski xaridlarda joriy). */
      usdRate: rate ? toNum(rate) : null, usdTotal: toUsd(total, rate),
      payStatus: posted ? payStatusOf(total, paid) : null,
      /** To‘lanmagan qoldig‘i bor faol xarid xarajatlari soni. */
      openExpenses: Number(p.open_expenses ?? 0),
      comment: p.comment, postedAt: p.posted_at, cancelledAt: p.cancelled_at, cancelReason: p.cancel_reason,
    };
  }
}
