import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { reasonSchema } from '../purchase-orders/purchase-orders.dto';
import { PurchasesService } from './purchases.service';
import { PurchaseDto, purchaseListQuery, PurchaseListQuery, purchaseSchema } from './purchases.dto';

@Controller('purchases')
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Get()
  @RequirePermissions('purchases.read')
  list(@CurrentUser() u: AuthUser, @Query(new ZodValidationPipe(purchaseListQuery)) q: PurchaseListQuery) {
    return this.purchases.list(u, q);
  }

  @Get(':id')
  @RequirePermissions('purchases.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.purchases.get(u, id);
  }

  @Post()
  @RequirePermissions('purchases.create')
  create(@CurrentUser() u: AuthUser, @Body(new ZodValidationPipe(purchaseSchema)) dto: PurchaseDto) {
    return this.purchases.create(dto, u);
  }

  @Patch(':id')
  @RequirePermissions('purchases.update')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(purchaseSchema)) dto: PurchaseDto) {
    return this.purchases.update(id, dto, u);
  }

  @Post(':id/post')
  @HttpCode(200)
  @RequirePermissions('purchases.post')
  post(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.purchases.post(id, u);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('purchases.cancel')
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(reasonSchema)) b: { reason: string }) {
    return this.purchases.cancel(id, b.reason, u);
  }
}

@Module({ imports: [PurchaseOrdersModule], controllers: [PurchasesController], providers: [PurchasesService], exports: [PurchasesService] })
export class PurchasesModule {}
