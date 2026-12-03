import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { SuppliersService } from './suppliers.service';
import { SupplierDto, supplierListQuery, SupplierListQuery, supplierSchema } from './suppliers.dto';

/** Tovar ta’minotchilari: buyurtma va xaridlar shularga beriladi. */
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermissions('suppliers.read')
  list(@CurrentUser() u: AuthUser, @Query(new ZodValidationPipe(supplierListQuery)) q: SupplierListQuery) {
    return this.suppliers.list(u, q, 'GOODS');
  }

  @Get('options')
  options() {
    return this.suppliers.options('GOODS');
  }

  @Get(':id')
  @RequirePermissions('suppliers.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('companyId') companyId?: string) {
    return this.suppliers.get(u, id, 'GOODS', companyId);
  }

  @Post()
  @RequirePermissions('suppliers.manage')
  create(@Body(new ZodValidationPipe(supplierSchema)) dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.create(dto, u, 'GOODS');
  }

  @Patch(':id')
  @RequirePermissions('suppliers.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(supplierSchema)) dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.update(id, dto, u, 'GOODS');
  }
}

/**
 * Xarid xarajati ta’minotchilari (logistika, bojxona brokeri, ...): xarid xarajatlari shularga biriktiriladi.
 * Hisob-kitob o‘sha ledger’da: xarajat — qarzimiz (−), "Xarid xarajati uchun to‘lov" — qarz kamayadi (+).
 */
@Controller('expense-suppliers')
export class ExpenseSuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermissions('expense_suppliers.read')
  list(@CurrentUser() u: AuthUser, @Query(new ZodValidationPipe(supplierListQuery)) q: SupplierListQuery) {
    return this.suppliers.list(u, q, 'SERVICE');
  }

  @Get('options')
  options() {
    return this.suppliers.options('SERVICE');
  }

  @Get(':id')
  @RequirePermissions('expense_suppliers.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('companyId') companyId?: string) {
    return this.suppliers.get(u, id, 'SERVICE', companyId);
  }

  @Post()
  @RequirePermissions('expense_suppliers.manage')
  create(@Body(new ZodValidationPipe(supplierSchema)) dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.create(dto, u, 'SERVICE');
  }

  @Patch(':id')
  @RequirePermissions('expense_suppliers.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(supplierSchema)) dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.update(id, dto, u, 'SERVICE');
  }
}

@Module({ controllers: [SuppliersController, ExpenseSuppliersController], providers: [SuppliersService] })
export class SuppliersModule {}
