import { Injectable } from '@nestjs/common';
import { Knex } from 'knex';
import { InjectKnex } from '../../database/database.module';
import type { AuthUser } from '../../common/auth.constants';
import { assertCompany, like, paginate, parseSort, scopeCompanies } from '../../common/utils/list';
import { conflict, invalid, notFound } from '../../common/errors/business.exception';
import { D, dpOf, fmtMoney, round, toNum } from '../../common/utils/money';
import { assertQty } from '../../common/utils/units';
import { AuditService } from '../core/audit.service';
import { NumberingService } from '../core/numbering.service';
import { FULFILLMENT_CTE, fulfillmentOf, validateDocLines } from './purchase-orders.domain';
import { OrderDto, OrderInfoDto, OrderListQuery } from './purchase-orders.dto';

@Injectable()
export class PurchaseOrdersService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly audit: AuditService, private readonly numbering: NumberingService) {}

  async list(user: AuthUser, f: OrderListQuery) {
    const cos = scopeCompanies(user, f.companyId);
    const base = this.db('purchase_orders as o')
      .with('f', this.db.raw(FULFILLMENT_CTE))
      .join('f', 'f.order_id', 'o.id')
      .join('suppliers as s', 's.id', 'o.supplier_id')
      .join('companies as c', 'c.id', 'o.company_id')
      .whereIn('o.company_id', cos);
    if (f.q) {
      const q = like(f.q);
      base.where((w) =>
        w.whereILike('o.number', q).orWhereILike('s.name', q)
          .orWhereExists(this.db('purchase_order_lines as l').whereRaw('l.order_id = o.id').where((x) => x.whereILike('l.name', q).orWhereILike('l.sku', q))),
      );
    }
    if (f.supplierId) base.where('o.supplier_id', f.supplierId);
    if (f.currency) base.where('o.currency', f.currency);
    if (f.from) base.where('o.date', '>=', f.from);
    if (f.to) base.where('o.date', '<=', f.to);
    if (f.status) base.where('o.status', f.status);

    // Seg tugmalari uchun sonlar — xarid holati filtrisiz
    const statsQ = base.clone().select(
      this.db.raw('count(*)::int as total'),
      this.db.raw(`count(*) filter (where o.status = 'DRAFT')::int as draft`),
      this.db.raw(`count(*) filter (where o.status = 'CANCELLED')::int as cancelled`),
      this.db.raw(`count(*) filter (where o.status = 'CONFIRMED' and f.fulfillment = 'NOT_PURCHASED')::int as "NOT_PURCHASED"`),
      this.db.raw(`count(*) filter (where o.status = 'CONFIRMED' and f.fulfillment = 'PARTIALLY_PURCHASED')::int as "PARTIALLY_PURCHASED"`),
      this.db.raw(`count(*) filter (where o.status = 'CONFIRMED' and f.fulfillment = 'FULLY_PURCHASED')::int as "FULLY_PURCHASED"`),
    );
    if (f.fulfillment) base.where('o.status', 'CONFIRMED').where('f.fulfillment', f.fulfillment);

    const statusRank = `case when o.status = 'DRAFT' then 0 when o.status = 'CANCELLED' then 4
      when f.fulfillment = 'NOT_PURCHASED' then 1 when f.fulfillment = 'PARTIALLY_PURCHASED' then 2 else 3 end`;
    const [col, dir] = parseSort(f.sort, { number: 'o.number', date: 'o.date', total: 'o.total', expected: 'o.expected_date', status: statusRank }, 'date:desc');
    base
      .select('o.*', 's.name as supplier_name', 'c.name as company_name', 'c.code as company_code', 'f.fulfillment', 'f.line_count', 'f.done_count', 'f.progress')
      .orderByRaw(`${col} ${dir} nulls last, o.number desc`);

    const [{ items, total }, [stats]] = await Promise.all([paginate<any>(base, f.page, f.size), statsQ]);
    return {
      items: items.map((o) => ({
        ...this.mapHeader(o),
        fulfillment: o.status === 'CONFIRMED' ? o.fulfillment : null,
        lineCount: o.line_count, doneCount: o.done_count, progress: o.progress,
      })),
      total, page: f.page, size: f.size, stats,
    };
  }

  async get(user: AuthUser, id: string) {
    const o = await this.db('purchase_orders as o')
      .join('suppliers as s', 's.id', 'o.supplier_id')
      .join('companies as c', 'c.id', 'o.company_id')
      .leftJoin('users as u', 'u.id', 'o.created_by')
      .where('o.id', id)
      .first('o.*', 's.name as supplier_name', 'c.name as company_name', 'c.code as company_code', 'u.name as created_by_name');
    if (!o) throw notFound('Buyurtma');
    assertCompany(user, o.company_id);
    const lines = await this.lineStats(this.db, id);
    const purchases = await this.db('purchases as p')
      .join('warehouses as w', 'w.id', 'p.warehouse_id')
      .where('p.order_id', id)
      .orderBy('p.date')
      .select('p.id', 'p.number', 'p.date', 'p.status', 'p.total', 'w.name as warehouse_name');
    const dp = dpOf(o.currency);
    const subtotal = round(lines.reduce((a, l) => a.plus(l.total), D(0)), dp);
    return {
      ...this.mapHeader(o),
      createdByName: o.created_by_name,
      fulfillment: o.status === 'CONFIRMED' ? fulfillmentOf(lines) : null,
      subtotal: toNum(subtotal),
      lines: lines.map((l) => ({ ...l, qty: toNum(l.qty), price: toNum(l.price), discount: toNum(l.discount), total: toNum(l.total), purchased: toNum(l.purchased), remaining: toNum(l.remaining), inDraft: toNum(l.inDraft) })),
      purchases: purchases.map((p) => ({ id: p.id, number: p.number, date: p.date, status: p.status, total: toNum(p.total), warehouseName: p.warehouse_name })),
      hasActivePurchases: purchases.some((p) => p.status !== 'CANCELLED'),
      hasPostedPurchases: purchases.some((p) => p.status === 'POSTED'),
      history: await this.audit.history('order', id),
    };
  }

  /** Qatorlar + POSTED xarid qilingan, qoralamadagi va qolgan miqdor. `exclude` — shu xarid hisobga olinmaydi (uni tahrirlashda). */
  async lineStats(db: Knex | Knex.Transaction, orderId: string, lock = false, exclude?: string) {
    const q = db('purchase_order_lines as l').where('l.order_id', orderId).orderBy('l.line_no').select('l.*');
    if (lock) q.forUpdate();
    const rows = await q;
    const agg = rows.length
      ? await db('purchase_lines as pl')
          .join('purchases as p', 'p.id', 'pl.purchase_id')
          .whereIn('pl.order_line_id', rows.map((r) => r.id))
          .whereIn('p.status', ['POSTED', 'DRAFT'])
          .modify((q) => { if (exclude) q.whereNot('p.id', exclude); })
          .groupBy('pl.order_line_id', 'p.status')
          .select('pl.order_line_id', 'p.status')
          .sum({ qty: 'pl.qty' })
      : [];
    const order = await db('purchase_orders').where({ id: orderId }).first('currency');
    const dp = dpOf(order?.currency ?? 'USD');
    return rows.map((l) => {
      const purchased = D(agg.find((a: any) => a.order_line_id === l.id && a.status === 'POSTED')?.qty ?? 0);
      const inDraft = D(agg.find((a: any) => a.order_line_id === l.id && a.status === 'DRAFT')?.qty ?? 0);
      const gross = round(D(l.qty).times(l.price), dp);
      return {
        id: l.id as string, lineNo: l.line_no as number, productId: l.product_id as string, name: l.name as string, sku: l.sku as string, unit: l.unit as string,
        qty: l.qty as string, price: l.price as string, discount: l.discount as string, total: round(gross.minus(l.discount), dp).toString(),
        purchased: purchased.toString(), inDraft: inDraft.toString(), remaining: D(l.qty).minus(purchased).toString(),
      };
    });
  }

  async create(dto: OrderDto, user: AuthUser) {
    assertCompany(user, dto.companyId);
    return this.db.transaction(async (trx) => {
      const { totals, lines } = await this.prepareLines(trx, dto);
      const number = await this.numbering.next(trx, 'PO');
      const [o] = await trx('purchase_orders')
        .insert({
          number, company_id: dto.companyId, supplier_id: dto.supplierId, currency: dto.currency, date: dto.date,
          expected_date: dto.expectedDate ?? null, overall_discount: dto.overallDiscount, total: totals.total.toString(),
          comment: dto.comment, created_by: user.id, status: 'DRAFT',
        })
        .returning('id');
      await trx('purchase_order_lines').insert(lines.map((l, i) => ({ ...l, order_id: o.id, line_no: i + 1 })));
      await this.audit.log(trx, 'order', o.id, 'Yaratildi (qoralama)', user.id, `Summa ${fmtMoney(totals.total, dto.currency)}`);
      return { id: o.id, number };
    });
  }

  /**
   * To‘liq tahrirlash — istalgan holatda va barcha maydonlar. Buyurtma asosidagi xaridlarga o‘zgarish ko‘chiriladi:
   * ta’minotchi/valyuta xaridlarga (postlanganlarida ledger ham), qator mahsuloti xarid qatorlariga.
   * Qolgan cheklovlar (boshqa hujjatlar buzilmasligi uchun): xaridlarga to‘lov bo‘lsa ta’minotchi/valyuta o‘zgarmaydi
   * (to‘lov eski ta’minotchiga qilingan); faol xarid bo‘lsa kompaniya o‘zgarmaydi (ombor shu kompaniyaniki);
   * xaridda ishlatilgan qator o‘chirilmaydi va miqdori xarid qilingandan kam bo‘lmaydi (buyurtmadan ortiq xarid yo‘q).
   */
  async update(id: string, dto: OrderDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const o = await this.lockOrder(trx, id, user);
      const purchases = await trx('purchases').where({ order_id: id }).forUpdate().select('id', 'number', 'date', 'status', 'total', 'posted_at');
      const active = purchases.filter((p) => p.status !== 'CANCELLED');
      if (dto.companyId !== o.company_id) {
        if (active.length) throw invalid('COMPANY_LOCKED', `Buyurtma asosida faol xarid bor (${active[0].number}) — kompaniya o‘zgarmaydi (ombor shu kompaniyaniki).`, 'companyId');
        assertCompany(user, dto.companyId);
      }
      const headChanged = dto.supplierId !== o.supplier_id || dto.currency !== o.currency;
      if (headChanged && purchases.length) {
        const paid = await trx('payment_allocations as a').join('purchases as p', 'p.id', 'a.purchase_id')
          .whereIn('a.purchase_id', purchases.map((p) => p.id)).whereNull('a.reversed_at').first('p.number');
        if (paid) {
          const what = dto.supplierId !== o.supplier_id ? 'ta’minotchi' : 'valyuta';
          throw invalid(dto.supplierId !== o.supplier_id ? 'SUPPLIER_LOCKED' : 'CURRENCY_LOCKED', `${paid.number} xaridiga to‘lov bor — ${what} o‘zgarmaydi. Avval to‘lovni kassada bekor qiling.`, dto.supplierId !== o.supplier_id ? 'supplierId' : 'currency');
        }
      }
      const { totals, lines } = await this.prepareLines(trx, dto, o.supplier_id);

      const existing = await trx('purchase_order_lines').where({ order_id: id }).select('id', 'product_id');
      const stats = await this.lineStats(trx, id, true);
      const keep = new Set(dto.lines.map((l) => l.id).filter(Boolean));
      const removed = existing.map((e) => e.id).filter((x) => !keep.has(x));
      if (removed.length) {
        const used = await trx('purchase_lines as pl').join('purchases as p', 'p.id', 'pl.purchase_id').whereIn('pl.order_line_id', removed).first('pl.name', 'p.number');
        if (used) throw conflict('LINE_IN_USE', `“${used.name}” qatori ${used.number} xaridida ishlatilgan — o‘chirib bo‘lmaydi.`, 'lines');
        await trx('purchase_order_lines').whereIn('id', removed).delete();
      }
      for (const [i, l] of lines.entries()) {
        const lineId = dto.lines[i].id;
        const cur = lineId ? existing.find((e) => e.id === lineId) : undefined;
        const st = cur ? stats.find((x) => x.id === cur.id) : undefined;
        if (!st) continue;
        const taken = D(st.purchased).plus(st.inDraft);
        if (D(l.qty).lt(taken)) throw invalid('QTY_BELOW_PURCHASED', `${i + 1}-qator, ${l.name}: xarid qilingan ${taken.toString().replace('.', ',')} ${l.unit} — miqdor bundan kam bo‘lmasin.`, `lines.${i}.qty`);
      }
      for (const [i, l] of lines.entries()) {
        const lineId = dto.lines[i].id;
        if (lineId && existing.some((e) => e.id === lineId)) await trx('purchase_order_lines').where({ id: lineId }).update({ ...l, line_no: i + 1 });
        else await trx('purchase_order_lines').insert({ ...l, order_id: id, line_no: i + 1 });
      }
      await trx('purchase_orders').where({ id }).update({
        company_id: dto.companyId, supplier_id: dto.supplierId, currency: dto.currency, date: dto.date, expected_date: dto.expectedDate ?? null,
        overall_discount: dto.overallDiscount, total: totals.total.toString(), comment: dto.comment, updated_at: trx.fn.now(),
      });
      // Buyurtma asosidagi xaridlarga ko‘chirish
      for (const [i, l] of lines.entries()) {
        const lineId = dto.lines[i].id;
        const cur = lineId ? existing.find((e) => e.id === lineId) : undefined;
        if (cur && cur.product_id !== l.product_id) {
          await trx('purchase_lines').where({ order_line_id: cur.id }).update({ product_id: l.product_id, name: l.name, unit: l.unit });
        }
      }
      if (headChanged && purchases.length) {
        await trx('purchases').whereIn('id', purchases.map((p) => p.id)).update({ supplier_id: dto.supplierId, currency: dto.currency, updated_at: trx.fn.now() });
        await trx('supplier_ledger_entries').where({ doc_type: 'purchase' }).whereIn('doc_id', purchases.map((p) => p.id))
          .update({ supplier_id: dto.supplierId, currency: dto.currency });
        for (const p of purchases) await this.audit.log(trx, 'purchase', p.id, 'Buyurtmadan yangilandi', user.id, 'Ta’minotchi/valyuta buyurtma bilan birga o‘zgardi');
      }
      await this.audit.log(trx, 'order', id, 'Tahrirlandi', user.id, `Summa ${fmtMoney(totals.total, dto.currency)}${headChanged && purchases.length ? ` · ${purchases.length} ta xaridga ko‘chirildi` : ''}`);
      return { id };
    });
  }

  async updateInfo(id: string, dto: OrderInfoDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const o = await this.lockOrder(trx, id, user);
      if (o.status === 'CANCELLED') throw conflict('ORDER_CANCELLED', 'Bekor qilingan buyurtma tahrirlanmaydi.');
      if (dto.expectedDate && dto.expectedDate < o.date) throw invalid('VALIDATION', 'Yetkazish sanasi buyurtma sanasidan oldin bo‘lmasin.', 'expectedDate');
      await trx('purchase_orders').where({ id }).update({ expected_date: dto.expectedDate ?? null, comment: dto.comment, updated_at: trx.fn.now() });
      await this.audit.log(trx, 'order', id, 'Izoh / yetkazish sanasi o‘zgartirildi', user.id);
      return { id };
    });
  }

  async confirm(id: string, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const o = await this.lockOrder(trx, id, user);
      if (o.status === 'CONFIRMED') throw conflict('ALREADY_CONFIRMED', 'Buyurtma allaqachon tasdiqlangan.');
      if (o.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Faqat qoralama buyurtma tasdiqlanadi.');
      await trx('purchase_orders').where({ id }).update({ status: 'CONFIRMED', confirmed_at: trx.fn.now(), confirmed_by: user.id, updated_at: trx.fn.now() });
      await this.audit.log(trx, 'order', id, 'Tasdiqlandi', user.id);
      return { id, status: 'CONFIRMED' };
    });
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const o = await this.lockOrder(trx, id, user);
      if (o.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Buyurtma allaqachon bekor qilingan.');
      const active = await trx('purchases').where({ order_id: id }).whereNot('status', 'CANCELLED').first('number');
      if (active) throw conflict('HAS_PURCHASES', `Avval buyurtmaga bog‘langan xaridlarni bekor qiling (${active.number}).`);
      await trx('purchase_orders').where({ id }).update({ status: 'CANCELLED', cancelled_at: trx.fn.now(), cancelled_by: user.id, cancel_reason: reason, updated_at: trx.fn.now() });
      await this.audit.log(trx, 'order', id, 'Bekor qilindi', user.id, reason);
      return { id, status: 'CANCELLED' };
    });
  }

  private async lockOrder(trx: Knex.Transaction, id: string, user: AuthUser) {
    const o = await trx('purchase_orders').where({ id }).forUpdate().first();
    if (!o) throw notFound('Buyurtma');
    assertCompany(user, o.company_id);
    return o;
  }

  /** Ta’minotchi/mahsulotlarni tekshiradi, mahsulot nomi/SKU/birligini snapshot qiladi, summalarni hisoblaydi. */
  private async prepareLines(trx: Knex.Transaction, dto: OrderDto, currentSupplier?: string) {
    const supplier = await trx('suppliers').where({ id: dto.supplierId }).first('id', 'active', 'kind');
    if (!supplier) throw invalid('VALIDATION', 'Ta’minotchi topilmadi.', 'supplierId');
    if (supplier.kind !== 'GOODS') throw invalid('SUPPLIER_KIND', 'Bu xarajat ta’minotchisi — buyurtma tovar ta’minotchisiga beriladi.', 'supplierId');
    if (!supplier.active && supplier.id !== currentSupplier) throw invalid('SUPPLIER_INACTIVE', 'Faolsiz ta’minotchiga buyurtma berilmaydi.', 'supplierId');
    const ids = [...new Set(dto.lines.map((l) => l.productId))];
    const products = await trx('products').whereIn('id', ids).select('id', 'name', 'sku', 'unit', 'active');
    const dp = dpOf(dto.currency);
    const lines = dto.lines.map((l, i) => {
      const p = products.find((x) => x.id === l.productId);
      if (!p) throw invalid('VALIDATION', `${i + 1}-qator: mahsulot topilmadi.`, `lines.${i}.productId`);
      if (!p.active && !l.id) throw invalid('PRODUCT_INACTIVE', `${i + 1}-qator: "${p.name}" faolsiz, yangi qatorga tanlanmaydi.`, `lines.${i}.productId`);
      assertQty(l.qty, p.unit, `${i + 1}-qator, ${p.name}`, `lines.${i}.qty`);
      return { product_id: p.id, name: p.name, sku: p.sku, unit: p.unit, qty: round(l.qty, 3).toString(), price: round(l.price, 4).toString(), discount: round(l.discount, dp).toString() };
    });
    const totals = validateDocLines(lines, dto.overallDiscount, dp);
    return { totals, lines };
  }

  private mapHeader(o: any) {
    return {
      id: o.id, number: o.number, status: o.status, currency: o.currency, date: o.date, expectedDate: o.expected_date,
      company: { id: o.company_id, name: o.company_name, code: o.company_code },
      supplier: { id: o.supplier_id, name: o.supplier_name },
      overallDiscount: toNum(o.overall_discount), total: toNum(o.total), comment: o.comment,
      confirmedAt: o.confirmed_at, cancelledAt: o.cancelled_at, cancelReason: o.cancel_reason,
    };
  }
}
