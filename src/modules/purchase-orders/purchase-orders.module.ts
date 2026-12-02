import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { PurchaseOrdersService } from './purchase-orders.service';
import { OrderDto, OrderInfoDto, orderInfoSchema, orderListQuery, OrderListQuery, orderSchema, reasonSchema } from './purchase-orders.dto';

@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  @RequirePermissions('orders.read')
  list(@CurrentUser() u: AuthUser, @Query(new ZodValidationPipe(orderListQuery)) q: OrderListQuery) {
    return this.orders.list(u, q);
  }

  @Get(':id')
  @RequirePermissions('orders.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(u, id);
  }

  @Post()
  @RequirePermissions('orders.create')
  create(@CurrentUser() u: AuthUser, @Body(new ZodValidationPipe(orderSchema)) dto: OrderDto) {
    return this.orders.create(dto, u);
  }

  @Patch(':id')
  @RequirePermissions('orders.update')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(orderSchema)) dto: OrderDto) {
    return this.orders.update(id, dto, u);
  }

  @Patch(':id/info')
  @RequirePermissions('orders.update')
  updateInfo(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(orderInfoSchema)) dto: OrderInfoDto) {
    return this.orders.updateInfo(id, dto, u);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @RequirePermissions('orders.confirm')
  confirm(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.confirm(id, u);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('orders.cancel')
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(reasonSchema)) b: { reason: string }) {
    return this.orders.cancel(id, b.reason, u);
  }
}

@Module({ controllers: [PurchaseOrdersController], providers: [PurchaseOrdersService], exports: [PurchaseOrdersService] })
export class PurchaseOrdersModule {}
