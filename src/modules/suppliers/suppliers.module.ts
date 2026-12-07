import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { forbidden } from '../../common/errors/business.exception';
import { SuppliersService } from './suppliers.service';
import { SupplierDto, supplierListQuery, SupplierListQuery, supplierSchema } from './suppliers.dto';

/** Ta’minotchilar: buyurtma, xarid va xarid xarajatlari shularga beriladi (bitta ledger). */
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermissions('suppliers.read')
  list(@CurrentUser() u: AuthUser, @Query(new ZodValidationPipe(supplierListQuery)) q: SupplierListQuery) {
    return this.suppliers.list(u, q);
  }

  @Get('options')
  options() {
    return this.suppliers.options();
  }

  /** Kassa formasi uchun: ta’minotchi bilan valyuta bo‘yicha balans (− qarzimiz, + avans). Kassa yoki ta’minotchi ruxsati yetadi. */
  @Get(':id/balances')
  balances(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('companyId') companyId?: string) {
    if (!u.permissions.includes('payments.read') && !u.permissions.includes('suppliers.read')) throw forbidden('FORBIDDEN', 'Ruxsat yo‘q.');
    return this.suppliers.balances(u, id, companyId);
  }

  @Get(':id')
  @RequirePermissions('suppliers.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('companyId') companyId?: string) {
    return this.suppliers.get(u, id, companyId);
  }

  @Post()
  @RequirePermissions('suppliers.manage')
  create(@Body(new ZodValidationPipe(supplierSchema)) dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.create(dto, u);
  }

  @Patch(':id')
  @RequirePermissions('suppliers.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(supplierSchema)) dto: SupplierDto, @CurrentUser() u: AuthUser) {
    return this.suppliers.update(id, dto, u);
  }
}

@Module({ controllers: [SuppliersController], providers: [SuppliersService] })
export class SuppliersModule {}
