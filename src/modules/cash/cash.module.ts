import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser, Permission } from '../../common/auth.constants';
import { forbidden } from '../../common/errors/business.exception';
import { reasonSchema } from '../purchase-orders/purchase-orders.dto';
import { CashService } from './cash.service';
import { AccountDto, accountSchema, CashDto, cashListQuery, CashListQuery, cashSchema } from './cash.dto';

/** Kassa operatsiyasini yaratish/tahrirlash ruxsati turiga qarab: xarid to‘lovi va xarajat to‘lovi alohida. */
/** Xaridga bog‘langan to‘lov — purchases.pay; xarid xarajati — purchase_expenses.pay; qolganlari (umumiy, ta’minotchi, mijoz) — payments.create. */
function opPermission(operation: string, purchaseId?: string | null): [Permission, string] {
  if (operation === 'SUPPLIER_PAYMENT' && purchaseId) return ['purchases.pay', 'xarid uchun to‘lov'];
  if (operation === 'PURCHASE_EXPENSE') return ['purchase_expenses.pay', 'xarid xarajatini to‘lash'];
  return ['payments.create', 'kassa operatsiyasi'];
}
function assertOpPermission(u: AuthUser, operation: string, purchaseId?: string | null) {
  const [need, label] = opPermission(operation, purchaseId);
  if (!u.permissions.includes(need)) throw forbidden('FORBIDDEN', `Bu amal uchun ruxsatingiz yo‘q (${label}: ${need}).`);
}

@Controller('cash')
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Get('accounts')
  accounts(@CurrentUser() u: AuthUser, @Query('companyId') companyId?: string, @Query('active') active?: string) {
    return this.cash.accounts(u, companyId, active === '1');
  }

  @Post('accounts')
  @RequirePermissions('references.manage')
  createAccount(@CurrentUser() u: AuthUser, @Body(new ZodValidationPipe(accountSchema)) dto: AccountDto) {
    return this.cash.createAccount(dto, u);
  }

  @Patch('accounts/:id')
  @RequirePermissions('references.manage')
  updateAccount(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(accountSchema)) dto: AccountDto) {
    return this.cash.updateAccount(id, dto, u);
  }

  @Get('payable-purchases')
  @RequirePermissions('payments.read')
  payable(@CurrentUser() u: AuthUser, @Query('accountId', ParseUUIDPipe) accountId: string, @Query('include') include?: string) {
    return this.cash.payablePurchases(u, accountId, include && /^[0-9a-f-]{36}$/i.test(include) ? include : undefined);
  }

  @Get('payable-expenses')
  @RequirePermissions('payments.read')
  payableExpenses(@CurrentUser() u: AuthUser, @Query('accountId', ParseUUIDPipe) accountId: string, @Query('include') include?: string) {
    return this.cash.payableExpenses(u, accountId, include && /^[0-9a-f-]{36}$/i.test(include) ? include : undefined);
  }

  @Get('transactions')
  @RequirePermissions('payments.read')
  list(@CurrentUser() u: AuthUser, @Query(new ZodValidationPipe(cashListQuery)) q: CashListQuery) {
    return this.cash.list(u, q);
  }

  @Get('transactions/:id')
  @RequirePermissions('payments.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.cash.get(u, id);
  }

  @Post('transactions')
  create(@CurrentUser() u: AuthUser, @Body(new ZodValidationPipe(cashSchema)) dto: CashDto) {
    assertOpPermission(u, dto.operation, dto.purchaseId);
    if (dto.post && !u.permissions.includes('payments.post')) dto.post = false;
    return this.cash.create(dto, u);
  }

  @Patch('transactions/:id')
  async update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(cashSchema)) dto: CashDto) {
    assertOpPermission(u, dto.operation, dto.purchaseId);
    const cur = await this.cash.operationOf(id);
    assertOpPermission(u, cur.operation, cur.purchaseId); // turini o‘zgartirib, ruxsatni chetlab o‘tmasin
    if (dto.post && !u.permissions.includes('payments.post')) dto.post = false;
    return this.cash.update(id, dto, u);
  }

  @Post('transactions/:id/post')
  @HttpCode(200)
  @RequirePermissions('payments.post')
  post(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.cash.post(id, u);
  }

  @Post('transactions/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('payments.cancel')
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(reasonSchema)) b: { reason: string }) {
    return this.cash.cancel(id, b.reason, u);
  }
}

@Module({ controllers: [CashController], providers: [CashService], exports: [CashService] })
export class CashModule {}
