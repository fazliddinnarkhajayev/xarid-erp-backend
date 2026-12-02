import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { SuppliersService } from './suppliers.service';
import { SupplierDto, supplierListQuery, SupplierListQuery, supplierSchema } from './suppliers.dto';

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
