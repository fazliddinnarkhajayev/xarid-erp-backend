import { Body, Controller, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { assertCompany, isoDate } from '../../common/utils/list';
import { today } from '../../common/utils/date';
import { conflict, invalid, notFound } from '../../common/errors/business.exception';
import { currencyCode, D, dpOf, fmtMoney, round, usdRateOf } from '../../common/utils/money';
import { AuditService } from '../core/audit.service';
import { LedgerService } from '../core/ledger.service';
import { NumberingService } from '../core/numbering.service';
import { reasonSchema } from '../purchase-orders/purchase-orders.dto';
import { assertActiveRef } from '../references/dictionaries';

const expenseSchema = z.object({
  typeId: z.string().uuid('Xarajat turini tanlang.'),
  supplierId: z.string({ message: 'Ta’minotchini tanlang.' }).uuid('Ta’minotchini tanlang.'),
  date: isoDate,
  currency: currencyCode,
  amount: z.coerce.number({ message: 'Summani kiriting.' }).positive('Summa 0 dan katta bo‘lsin.'),
  comment: z.string().trim().max(2000).default(''),
});
type ExpenseDto = z.infer<typeof expenseSchema>;

/**
 * Xarid xarajatlari — ta’minotchiga (istalgan, tovar ta’minotchisi bilan bitta ro‘yxat) majburiyat. Kassaga ta’sir qilmaydi:
 * yaratilganda ledger’da EXPENSE (−, qarzimiz), to‘lov kassa bo‘limida "Xarid xarajati uchun to‘lov" chiqimi bilan
 * (CashService, PURCHASE_EXPENSE → ledger PAYMENT, +). Bekor qilinsa EXPENSE_REVERSAL (+).
 * Eski xarajatlarda ta’minotchi bo‘lmasligi mumkin — ular ledger’ga ta’sir qilmaydi.
 */
@Injectable()
export class PurchaseExpensesService {
  constructor(
    @InjectKnex() private readonly db: Knex,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly ledger: LedgerService,
  ) {}

  /** Ta’minotchi: faol (yoki tahrirda — o‘zgarmagan joriy). */
  private async assertSupplier(trx: Knex.Transaction, id: string, current?: string | null) {
    const s = await trx('suppliers').where({ id }).first('id', 'name', 'active');
    if (!s) throw invalid('VALIDATION', 'Ta’minotchi topilmadi.', 'supplierId');
    if (!s.active && s.id !== current) throw invalid('INACTIVE_REF', `${s.name} faolsiz.`, 'supplierId');
    return s;
  }

  /** Xarajatning ledger yozuvi (EXPENSE) — joriy holatga moslab qayta yoziladi. */
  private async syncLedger(trx: Knex.Transaction, e: { id: string; number: string; company_id: string; supplier_id: string | null; currency: string; date: string; amount: string }) {
    await trx('supplier_ledger_entries').where({ doc_type: 'expense', doc_id: e.id, entry_type: 'EXPENSE' }).delete();
    if (!e.supplier_id) return;
    await this.ledger.record(trx, {
      companyId: e.company_id, supplierId: e.supplier_id, currency: e.currency, date: e.date,
      entryType: 'EXPENSE', docType: 'expense', docId: e.id, docNumber: e.number, amount: D(e.amount).negated().toString(),
    });
  }

  async create(purchaseId: string, dto: ExpenseDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const p = await trx('purchases').where({ id: purchaseId }).first('id', 'number', 'status', 'company_id');
      if (!p) throw notFound('Xarid');
      assertCompany(user, p.company_id);
      if (p.status === 'CANCELLED') throw conflict('PURCHASE_CANCELLED', `${p.number} bekor qilingan — xarajat qo‘shilmaydi.`);
      await assertActiveRef(trx, 'purchase_expense_types', 'id', dto.typeId, 'Xarid xarajati turi', 'typeId');
      await assertActiveRef(trx, 'currencies', 'code', dto.currency, 'Valyuta', 'currency');
      const sup = await this.assertSupplier(trx, dto.supplierId);
      const amount = round(dto.amount, dpOf(dto.currency));
      if (amount.lte(0)) throw invalid('VALIDATION', 'Summa 0 dan katta bo‘lsin.', 'amount');
      const number = await this.numbering.next(trx, 'XR');
      const [e] = await trx('purchase_expenses').insert({
        number, company_id: p.company_id, purchase_id: p.id, type_id: dto.typeId, supplier_id: sup.id, date: dto.date, currency: dto.currency,
        usd_rate: usdRateOf(dto.currency), amount: amount.toString(), comment: dto.comment, created_by: user.id,
      }).returning('*');
      await this.syncLedger(trx, e);
      await this.audit.log(trx, 'purchase', p.id, `Xarajat qo‘shildi: ${number}`, user.id, `${sup.name}: ${fmtMoney(amount, dto.currency)} — kassadan hali to‘lanmagan`);
      await this.audit.log(trx, 'supplier', sup.id, `Xarajat: ${number} (${p.number})`, user.id, fmtMoney(amount, dto.currency));
      return { id: e.id, number };
    });
  }

  /** Tahrirlash: to‘lovi (qoralama ham) bo‘lmasa to‘liq; aks holda valyuta va turi qulflanadi, summa to‘langandan kam bo‘lmaydi. */
  async update(id: string, dto: ExpenseDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const e = await this.lock(trx, id, user);
      if (e.status !== 'ACTIVE') throw conflict('INVALID_STATUS', 'Bekor qilingan xarajat tahrirlanmaydi.');
      await assertActiveRef(trx, 'purchase_expense_types', 'id', dto.typeId, 'Xarid xarajati turi', 'typeId', e.type_id);
      await assertActiveRef(trx, 'currencies', 'code', dto.currency, 'Valyuta', 'currency', e.currency);
      const sup = await this.assertSupplier(trx, dto.supplierId, e.supplier_id);
      const pays = await trx('cash_transactions').where({ purchase_expense_id: id }).whereNot('status', 'CANCELLED')
        .select(trx.raw(`count(*)::int as n, coalesce(sum(case when status = 'POSTED' then amount else 0 end), 0) as paid`)).first();
      const amount = round(dto.amount, dpOf(dto.currency));
      if (pays.n > 0) {
        if (dto.currency !== e.currency) throw conflict('CURRENCY_LOCKED', 'To‘lovi bor xarajatning valyutasi o‘zgarmaydi.', 'currency');
        if (dto.typeId !== e.type_id) throw conflict('TYPE_LOCKED', 'To‘lovi bor xarajatning turi o‘zgarmaydi.', 'typeId');
        if (sup.id !== e.supplier_id) throw conflict('SUPPLIER_LOCKED', 'To‘lovi bor xarajatning ta’minotchisi o‘zgarmaydi.', 'supplierId');
        if (amount.lt(pays.paid)) throw invalid('BELOW_PAID', `Summa to‘langandan (${fmtMoney(pays.paid, e.currency)}) kam bo‘lmasin.`, 'amount');
      }
      const [upd] = await trx('purchase_expenses').where({ id }).update({
        type_id: dto.typeId, supplier_id: sup.id, date: dto.date, currency: dto.currency, amount: amount.toString(), comment: dto.comment, updated_at: trx.fn.now(),
        // Kurs — yaratilgandagi; valyuta almashsa joriy kurs olinadi
        usd_rate: dto.currency === e.currency ? (e.usd_rate ?? usdRateOf(dto.currency)) : usdRateOf(dto.currency),
      }).returning('*');
      await this.syncLedger(trx, upd);
      await this.audit.log(trx, 'purchase', e.purchase_id, `Xarajat tahrirlandi: ${e.number}`, user.id, fmtMoney(amount, dto.currency));
      return { id };
    });
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const e = await this.lock(trx, id, user);
      if (e.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Xarajat allaqachon bekor qilingan.');
      const pay = await trx('cash_transactions').where({ purchase_expense_id: id }).whereNot('status', 'CANCELLED').first('number');
      if (pay) throw conflict('HAS_PAYMENTS', `Avval kassadagi ${pay.number} to‘lovini bekor qiling.`);
      await trx('purchase_expenses').where({ id }).update({ status: 'CANCELLED', cancelled_at: trx.fn.now(), cancelled_by: user.id, cancel_reason: reason, updated_at: trx.fn.now() });
      if (e.supplier_id) {
        await this.ledger.record(trx, {
          companyId: e.company_id, supplierId: e.supplier_id, currency: e.currency, date: today(),
          entryType: 'EXPENSE_REVERSAL', docType: 'expense', docId: e.id, docNumber: e.number, amount: D(e.amount).toString(),
        });
      }
      await this.audit.log(trx, 'purchase', e.purchase_id, `Xarajat bekor qilindi: ${e.number}`, user.id, reason);
      return { id, status: 'CANCELLED' };
    });
  }

  private async lock(trx: Knex.Transaction, id: string, user: AuthUser) {
    const e = await trx('purchase_expenses').where({ id }).forUpdate().first();
    if (!e) throw notFound('Xarid xarajati');
    assertCompany(user, e.company_id);
    return e;
  }
}

@Controller()
export class PurchaseExpensesController {
  constructor(private readonly svc: PurchaseExpensesService) {}

  @Post('purchases/:id/expenses')
  @RequirePermissions('purchase_expenses.manage')
  create(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(expenseSchema)) dto: ExpenseDto) {
    return this.svc.create(id, dto, u);
  }

  @Patch('purchase-expenses/:id')
  @RequirePermissions('purchase_expenses.manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(expenseSchema)) dto: ExpenseDto) {
    return this.svc.update(id, dto, u);
  }

  @Post('purchase-expenses/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('purchase_expenses.manage')
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(reasonSchema)) b: { reason: string }) {
    return this.svc.cancel(id, b.reason, u);
  }
}

@Module({ controllers: [PurchaseExpensesController], providers: [PurchaseExpensesService] })
export class PurchaseExpensesModule {}
