import { Body, Controller, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { assertCompany, isoDate } from '../../common/utils/list';
import { conflict, invalid, notFound } from '../../common/errors/business.exception';
import { currencyCode, D, dpOf, fmtMoney, round } from '../../common/utils/money';
import { AuditService } from '../core/audit.service';
import { NumberingService } from '../core/numbering.service';
import { reasonSchema } from '../purchase-orders/purchase-orders.dto';
import { assertActiveRef } from '../references/dictionaries';

const expenseSchema = z.object({
  typeId: z.string().uuid('Xarajat turini tanlang.'),
  date: isoDate,
  currency: currencyCode,
  amount: z.coerce.number({ message: 'Summani kiriting.' }).positive('Summa 0 dan katta bo‘lsin.'),
  comment: z.string().trim().max(2000).default(''),
});
type ExpenseDto = z.infer<typeof expenseSchema>;

/**
 * Xarid xarajatlari — majburiyat (kimgadir to‘lanishi kerak bo‘lgan summa). Kassaga ta’sir qilmaydi:
 * to‘lov kassa bo‘limida "Xarid xarajati uchun to‘lov" chiqimi bilan qilinadi (CashService, PURCHASE_EXPENSE).
 */
@Injectable()
export class PurchaseExpensesService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly audit: AuditService, private readonly numbering: NumberingService) {}

  async create(purchaseId: string, dto: ExpenseDto, user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const p = await trx('purchases').where({ id: purchaseId }).first('id', 'number', 'status', 'company_id');
      if (!p) throw notFound('Xarid');
      assertCompany(user, p.company_id);
      if (p.status === 'CANCELLED') throw conflict('PURCHASE_CANCELLED', `${p.number} bekor qilingan — xarajat qo‘shilmaydi.`);
      await assertActiveRef(trx, 'purchase_expense_types', 'id', dto.typeId, 'Xarid xarajati turi', 'typeId');
      await assertActiveRef(trx, 'currencies', 'code', dto.currency, 'Valyuta', 'currency');
      const amount = round(dto.amount, dpOf(dto.currency));
      if (amount.lte(0)) throw invalid('VALIDATION', 'Summa 0 dan katta bo‘lsin.', 'amount');
      const number = await this.numbering.next(trx, 'XR');
      const [e] = await trx('purchase_expenses').insert({
        number, company_id: p.company_id, purchase_id: p.id, type_id: dto.typeId, date: dto.date, currency: dto.currency,
        amount: amount.toString(), comment: dto.comment, created_by: user.id,
      }).returning('id');
      await this.audit.log(trx, 'purchase', p.id, `Xarajat qo‘shildi: ${number}`, user.id, `${fmtMoney(amount, dto.currency)} — kassadan hali to‘lanmagan`);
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
      const pays = await trx('cash_transactions').where({ purchase_expense_id: id }).whereNot('status', 'CANCELLED')
        .select(trx.raw(`count(*)::int as n, coalesce(sum(case when status = 'POSTED' then amount else 0 end), 0) as paid`)).first();
      const amount = round(dto.amount, dpOf(dto.currency));
      if (pays.n > 0) {
        if (dto.currency !== e.currency) throw conflict('CURRENCY_LOCKED', 'To‘lovi bor xarajatning valyutasi o‘zgarmaydi.', 'currency');
        if (dto.typeId !== e.type_id) throw conflict('TYPE_LOCKED', 'To‘lovi bor xarajatning turi o‘zgarmaydi.', 'typeId');
        if (amount.lt(pays.paid)) throw invalid('BELOW_PAID', `Summa to‘langandan (${fmtMoney(pays.paid, e.currency)}) kam bo‘lmasin.`, 'amount');
      }
      await trx('purchase_expenses').where({ id }).update({
        type_id: dto.typeId, date: dto.date, currency: dto.currency, amount: amount.toString(), comment: dto.comment, updated_at: trx.fn.now(),
      });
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
