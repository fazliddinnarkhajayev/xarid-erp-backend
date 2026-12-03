import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { assertCompany, isoDate, scopeCompanies } from '../../common/utils/list';
import { currencyCode, D, dpOf, round, toNum } from '../../common/utils/money';
import { invalid } from '../../common/errors/business.exception';
import { LEDGER_LABELS, LedgerEntryType, LedgerService } from '../core/ledger.service';

const reconQuery = z
  .object({
    companyId: z.string().uuid('Kompaniyani tanlang.'),
    supplierId: z.string().uuid('Ta’minotchini tanlang.'),
    currency: currencyCode,
    from: isoDate,
    to: isoDate,
  })
  .refine((q) => q.from <= q.to, { message: 'Davr boshi oxiridan keyin bo‘lmasin.', path: ['from'] });
type ReconQuery = z.infer<typeof reconQuery>;

@Injectable()
export class ReportsService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly ledger: LedgerService) {}

  /**
   * Akt sverka: boshlang‘ich qoldiq (from dan oldingi yozuvlar), davr harakatlari ishorali summa bilan
   * va yakuniy qoldiq. Manfiy qoldiq = ta’minotchiga qarzimiz.
   */
  async reconciliation(user: AuthUser, q: ReconQuery) {
    assertCompany(user, q.companyId);
    const dp = dpOf(q.currency);
    const opening = await this.ledger.balance(q.companyId, q.supplierId, q.currency, q.from);
    const entries = await this.ledger.entries(q.companyId, q.supplierId, q.currency, q.from, q.to);
    let run = opening;
    let purchases = D(0), payments = D(0), adjustments = D(0);
    const rows = entries.map((e: any) => {
      const amount = D(e.amount);
      run = run.plus(amount);
      const type = e.entry_type as LedgerEntryType;
      if (type === 'PURCHASE' || type === 'EXPENSE') purchases = purchases.plus(amount.negated());
      else if (type === 'PAYMENT') payments = payments.plus(amount);
      else adjustments = adjustments.plus(amount);
      return {
        id: e.id, date: e.date, docType: e.doc_type, docId: e.doc_id, docNumber: e.doc_number, entryType: type, label: LEDGER_LABELS[type],
        debit: amount.lt(0) ? toNum(amount.negated()) : 0, credit: amount.gt(0) ? toNum(amount) : 0, balance: toNum(round(run, dp)),
      };
    });
    const [supplier, company] = await Promise.all([
      this.db('suppliers').where({ id: q.supplierId }).first('id', 'name', 'kind'),
      this.db('companies').where({ id: q.companyId }).first('id', 'name', 'code'),
    ]);
    if (!supplier) throw invalid('VALIDATION', 'Ta’minotchi topilmadi.', 'supplierId');
    const debitTotal = rows.reduce((s, r) => s.plus(r.debit), D(0));
    const creditTotal = rows.reduce((s, r) => s.plus(r.credit), D(0));
    return {
      supplier, company, currency: q.currency, from: q.from, to: q.to,
      opening: toNum(opening), purchases: toNum(purchases), payments: toNum(payments), adjustments: toNum(round(adjustments, dp)),
      debitTotal: toNum(debitTotal), creditTotal: toNum(creditTotal), closing: toNum(round(run, dp)), rows,
    };
  }

  /** Barcha ta’minotchilarning kompaniya/valyuta kesimidagi nolga teng bo‘lmagan balanslari. */
  async balances(user: AuthUser, companyId?: string) {
    const cos = scopeCompanies(user, companyId);
    const rows = await this.db('supplier_ledger_entries as l')
      .join('suppliers as s', 's.id', 'l.supplier_id')
      .join('companies as c', 'c.id', 'l.company_id')
      .whereIn('l.company_id', cos)
      .groupBy('l.supplier_id', 's.name', 's.kind', 'l.company_id', 'c.name', 'c.code', 'l.currency')
      .havingRaw('sum(l.amount) <> 0')
      .orderBy([{ column: 's.name' }, { column: 'c.code' }, { column: 'l.currency' }])
      .select('l.supplier_id', 's.name as supplier_name', 's.kind as supplier_kind', 'l.company_id', 'c.name as company_name', 'c.code as company_code', 'l.currency')
      .sum({ balance: 'l.amount' });
    return rows.map((r: any) => ({
      supplier: { id: r.supplier_id, name: r.supplier_name, kind: r.supplier_kind },
      company: { id: r.company_id, name: r.company_name, code: r.company_code },
      currency: r.currency,
      balance: toNum(round(r.balance, dpOf(r.currency))),
    }));
  }
}

@Controller('reports')
@RequirePermissions('reports.read')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('reconciliation')
  reconciliation(@CurrentUser() u: AuthUser, @Query(new ZodValidationPipe(reconQuery)) q: ReconQuery) {
    return this.reports.reconciliation(u, q);
  }

  @Get('supplier-balances')
  balances(@CurrentUser() u: AuthUser, @Query('companyId') companyId?: string) {
    return this.reports.balances(u, companyId);
  }
}

@Module({ controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
