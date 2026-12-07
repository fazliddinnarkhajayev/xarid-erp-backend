import { Injectable } from '@nestjs/common';
import { Knex } from 'knex';
import { InjectKnex } from '../../database/database.module';
import type { AuthUser } from '../../common/auth.constants';
import { like, paginate, parseSort, scopeCompanies } from '../../common/utils/list';
import { notFound } from '../../common/errors/business.exception';
import { D, toNum } from '../../common/utils/money';
import { EXPENSE_PAID_SUBQUERY } from '../purchase-expenses/purchase-expenses.domain';
import { assertActiveRef } from '../references/dictionaries';
import { AuditService } from '../core/audit.service';
import { LedgerService } from '../core/ledger.service';
import { SupplierDto, SupplierListQuery } from './suppliers.dto';

@Injectable()
export class SuppliersService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly ledger: LedgerService, private readonly audit: AuditService) {}

  /** Kompaniya/valyuta kesimida manfiy (qarz) yoki musbat (avans) balansi bor ta’minotchilar subquery’si. */
  private balanceExists(cos: string[], sign: '<' | '>') {
    return this.db('supplier_ledger_entries as l')
      .select(this.db.raw('1'))
      .whereRaw('l.supplier_id = s.id')
      .whereIn('l.company_id', cos)
      .groupBy('l.company_id', 'l.currency')
      .havingRaw(`sum(l.amount) ${sign} 0`);
  }

  async list(user: AuthUser, f: SupplierListQuery) {
    const cos = scopeCompanies(user, f.companyId);
    const base = this.db('suppliers as s').leftJoin('countries as co', 'co.code', 's.country_code');
    if (f.q) base.where((w) => w.whereILike('s.name', like(f.q!)).orWhereILike('s.contact', like(f.q!)).orWhereILike('s.phone', like(f.q!)).orWhereILike('s.email', like(f.q!)).orWhereILike('co.name', like(f.q!)));
    if (f.country) base.where('s.country_code', f.country);
    if (f.active) base.where('s.active', f.active === '1');
    // Stats bal filtrisiz hisoblanadi — seg tugmalaridagi sonlar
    const statsQ = base.clone().select(
      this.db.raw('count(*)::int as total'),
      this.db.raw(`count(*) filter (where exists (${this.balanceExists(cos, '<').toQuery()}))::int as debt`),
      this.db.raw(`count(*) filter (where exists (${this.balanceExists(cos, '>').toQuery()}))::int as adv`),
    );
    if (f.bal) base.whereExists(this.balanceExists(cos, f.bal === 'debt' ? '<' : '>'));
    const [col, dir] = parseSort(f.sort, { name: 's.name', country: 'co.name' }, 'name:asc');
    base.select('s.*', 'co.name as country_name').orderBy([{ column: col, order: dir }, { column: 's.name', order: 'asc' }]);
    const [{ items, total }, [stats]] = await Promise.all([paginate<any>(base, f.page, f.size), statsQ]);
    const balances = await this.ledger.balances(items.map((s) => s.id), cos);
    return {
      items: items.map((s) => ({ ...this.map(s), balances: balances.filter((b) => b.supplierId === s.id) })),
      total, page: f.page, size: f.size, stats,
    };
  }

  /** Tanlash ro‘yxatlari uchun (faol ta’minotchilar). */
  options() {
    return this.db('suppliers').where({ active: true }).orderBy('name').select('id', 'name');
  }

  /** Valyuta bo‘yicha balans (kompaniyalar yig‘indisi; companyId berilsa — faqat o‘sha). */
  async balances(user: AuthUser, id: string, companyId?: string) {
    const rows = await this.ledger.balances([id], scopeCompanies(user, companyId));
    const by = new Map<string, number>();
    for (const r of rows as any[]) by.set(r.currency, toNum(D(by.get(r.currency) ?? 0).plus(r.balance)));
    return [...by].map(([currency, balance]) => ({ currency, balance }));
  }

  async get(user: AuthUser, id: string, companyId?: string) {
    const s = await this.db('suppliers as s').leftJoin('countries as co', 'co.code', 's.country_code').where({ 's.id': id }).first('s.*', 'co.name as country_name');
    if (!s) throw notFound('Ta’minotchi');
    const cos = scopeCompanies(user, companyId);
    const [balances, orders, purchases, payments, expenses] = await Promise.all([
      this.ledger.balances([id], cos),
      this.db('purchase_orders').where({ supplier_id: id }).whereIn('company_id', cos).orderBy('date', 'desc').limit(20)
        .select('id', 'number', 'date', 'status', 'currency', 'total'),
      this.db('purchases').where({ supplier_id: id }).whereIn('company_id', cos).orderBy('date', 'desc').limit(20)
        .select('id', 'number', 'date', 'status', 'currency', 'total'),
      this.db('cash_transactions').where({ supplier_id: id }).whereIn('company_id', cos).orderBy('date', 'desc').limit(20)
        .select('id', 'number', 'date', 'status', 'currency', 'amount', 'operation'),
      this.db('purchase_expenses as e').join('purchases as p', 'p.id', 'e.purchase_id').join('purchase_expense_types as ty', 'ty.id', 'e.type_id')
        .leftJoin(this.db.raw(`${EXPENSE_PAID_SUBQUERY} as x`), 'x.purchase_expense_id', 'e.id')
        .where('e.supplier_id', id).whereIn('e.company_id', cos).orderBy([{ column: 'e.date', order: 'desc' }, { column: 'e.number', order: 'desc' }]).limit(50)
        .select('e.id', 'e.number', 'e.date', 'e.status', 'e.currency', 'e.amount', 'e.comment', 'p.id as purchase_id', 'p.number as purchase_number',
          'ty.name as type_name', this.db.raw('coalesce(x.paid, 0) as paid')),
    ]);
    const num = (r: any) => ({ ...r, total: r.total !== undefined ? toNum(r.total) : undefined, amount: r.amount !== undefined ? toNum(r.amount) : undefined });
    return {
      ...this.map(s), balances, orders: orders.map(num), purchases: purchases.map(num), payments: payments.map(num),
      expenses: expenses.map((e: any) => ({
        id: e.id, number: e.number, date: e.date, status: e.status, currency: e.currency, comment: e.comment, typeName: e.type_name,
        purchase: { id: e.purchase_id, number: e.purchase_number }, amount: toNum(e.amount), paid: toNum(e.paid),
        outstanding: e.status === 'ACTIVE' ? toNum(D(e.amount).minus(e.paid)) : 0,
      })),
      history: await this.audit.history('supplier', id),
    };
  }

  async create(dto: SupplierDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      await assertActiveRef(trx, 'countries', 'code', dto.countryCode, 'Mamlakat', 'countryCode');
      const [s] = await trx('suppliers').insert(this.row(dto)).returning('id');
      await this.audit.log(trx, 'supplier', s.id, 'Ta’minotchi yaratildi', actor.id);
      return { id: s.id };
    });
  }

  async update(id: string, dto: SupplierDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      const cur = await trx('suppliers').where({ id }).first('country_code');
      if (!cur) throw notFound('Ta’minotchi');
      await assertActiveRef(trx, 'countries', 'code', dto.countryCode, 'Mamlakat', 'countryCode', cur.country_code);
      await trx('suppliers').where({ id }).update({ ...this.row(dto), updated_at: trx.fn.now() });
      await this.audit.log(trx, 'supplier', id, dto.active ? 'Tahrirlandi' : 'Tahrirlandi (faolsiz)', actor.id);
      return { id };
    });
  }

  private row(dto: SupplierDto) {
    const { countryCode, ...rest } = dto;
    return { ...rest, country_code: countryCode };
  }

  private map(s: any) {
    return { id: s.id, name: s.name, countryCode: s.country_code, country: s.country_name ?? '', contact: s.contact, phone: s.phone, email: s.email, address: s.address, comment: s.comment, active: s.active };
  }
}
