import { Body, Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { like, listQuery, paginate, parseSort, scopeCompanies } from '../../common/utils/list';
import { invalid, notFound } from '../../common/errors/business.exception';
import { toNum } from '../../common/utils/money';
import { AuditService } from '../core/audit.service';

export const clientSchema = z.object({
  name: z.string().trim().min(2, 'Nomi kamida 2 belgi.'),
  contact: z.string().trim().default(''),
  phone: z.string().trim().default(''),
  email: z.union([z.literal(''), z.string().trim().email('Email noto‘g‘ri.')]).default(''),
  address: z.string().trim().default(''),
  comment: z.string().trim().default(''),
  active: z.boolean().default(true),
});
export type ClientDto = z.infer<typeof clientSchema>;

export const clientListQuery = listQuery.extend({ active: z.enum(['1', '0']).optional() });
export type ClientListQuery = z.infer<typeof clientListQuery>;

/** Mijozdan kassaga tushgan postlangan to‘lovlar (valyuta bo‘yicha). */
const RECEIVED_SQL = `select client_id, currency, sum(amount) as amount, count(*)::int as n, max(date) as last_date
  from cash_transactions where operation = 'CLIENT_PAYMENT' and status = 'POSTED' and company_id = any(?) group by client_id, currency`;

@Injectable()
export class ClientsService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly audit: AuditService) {}

  private async received(ids: string[], cos: string[]) {
    if (!ids.length) return [];
    const { rows } = await this.db.raw(`select * from (${RECEIVED_SQL}) r where client_id = any(?)`, [cos, ids]);
    return rows.map((r: any) => ({ clientId: r.client_id, currency: r.currency, amount: toNum(r.amount), count: r.n, lastDate: r.last_date }));
  }

  async list(user: AuthUser, f: ClientListQuery) {
    const cos = scopeCompanies(user, f.companyId);
    const base = this.db('clients as c');
    if (f.q) base.where((w) => w.whereILike('c.name', like(f.q!)).orWhereILike('c.contact', like(f.q!)).orWhereILike('c.phone', like(f.q!)).orWhereILike('c.email', like(f.q!)));
    const statsQ = base.clone().select(
      this.db.raw('count(*)::int as total'),
      this.db.raw('count(*) filter (where c.active)::int as active'),
      this.db.raw('count(*) filter (where not c.active)::int as inactive'),
    );
    if (f.active) base.where('c.active', f.active === '1');
    const [col, dir] = parseSort(f.sort, { name: 'c.name' }, 'name:asc');
    base.select('c.*').orderBy([{ column: col, order: dir }, { column: 'c.name', order: 'asc' }]);
    const [{ items, total }, [stats]] = await Promise.all([paginate<any>(base, f.page, f.size), statsQ]);
    const rec = await this.received(items.map((c) => c.id), cos);
    return { items: items.map((c) => ({ ...this.map(c), received: rec.filter((r: any) => r.clientId === c.id) })), total, page: f.page, size: f.size, stats };
  }

  /** Tanlash ro‘yxati (kassa formasi): faol mijozlar. */
  options() {
    return this.db('clients').where({ active: true }).orderBy('name').select('id', 'name');
  }

  async get(user: AuthUser, id: string, companyId?: string) {
    const c = await this.db('clients').where({ id }).first();
    if (!c) throw notFound('Mijoz');
    const cos = scopeCompanies(user, companyId);
    const [received, payments] = await Promise.all([
      this.received([id], cos),
      this.db('cash_transactions as t').join('cash_accounts as a', 'a.id', 't.account_id')
        .where({ 't.client_id': id }).whereIn('t.company_id', cos).orderBy([{ column: 't.date', order: 'desc' }, { column: 't.number', order: 'desc' }]).limit(50)
        .select('t.id', 't.number', 't.date', 't.status', 't.currency', 't.amount', 't.comment', 'a.name as account_name'),
    ]);
    return {
      ...this.map(c), received,
      payments: payments.map((p: any) => ({ id: p.id, number: p.number, date: p.date, status: p.status, currency: p.currency, amount: toNum(p.amount), comment: p.comment, accountName: p.account_name })),
      history: await this.audit.history('client', id),
    };
  }

  private async assertUnique(trx: Knex.Transaction, name: string, exceptId?: string) {
    const q = trx('clients').whereRaw('lower(name) = lower(?)', [name]);
    if (exceptId) q.whereNot({ id: exceptId });
    if (await q.first('id')) throw invalid('DUPLICATE', 'Bunday nomli mijoz bor.', 'name');
  }

  async create(dto: ClientDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      await this.assertUnique(trx, dto.name);
      const [c] = await trx('clients').insert(dto).returning('id');
      await this.audit.log(trx, 'client', c.id, 'Mijoz yaratildi', actor.id);
      return { id: c.id };
    });
  }

  async update(id: string, dto: ClientDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      if (!(await trx('clients').where({ id }).first('id'))) throw notFound('Mijoz');
      await this.assertUnique(trx, dto.name, id);
      await trx('clients').where({ id }).update({ ...dto, updated_at: trx.fn.now() });
      await this.audit.log(trx, 'client', id, dto.active ? 'Mijoz tahrirlandi' : 'Mijoz tahrirlandi (faolsiz)', actor.id);
      return { id };
    });
  }

  private map(c: any) {
    return { id: c.id, name: c.name, contact: c.contact, phone: c.phone, email: c.email, address: c.address, comment: c.comment, active: c.active };
  }
}

@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get() @RequirePermissions('clients.read')
  list(@CurrentUser() u: AuthUser, @Query(new ZodValidationPipe(clientListQuery)) q: ClientListQuery) { return this.clients.list(u, q); }

  @Get('options')
  options() { return this.clients.options(); }

  @Get(':id') @RequirePermissions('clients.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('companyId') companyId?: string) { return this.clients.get(u, id, companyId); }

  @Post() @RequirePermissions('clients.manage')
  create(@Body(new ZodValidationPipe(clientSchema)) dto: ClientDto, @CurrentUser() u: AuthUser) { return this.clients.create(dto, u); }

  @Patch(':id') @RequirePermissions('clients.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(clientSchema)) dto: ClientDto, @CurrentUser() u: AuthUser) { return this.clients.update(id, dto, u); }
}

@Module({ controllers: [ClientsController], providers: [ClientsService] })
export class ClientsModule {}
