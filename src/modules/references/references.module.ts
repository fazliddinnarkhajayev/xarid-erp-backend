import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { assertCompany, scopeCompanies } from '../../common/utils/list';
import { notFound } from '../../common/errors/business.exception';
import { DICTIONARIES, makeDictionaryController } from './dictionaries';

const warehouseSchema = z.object({
  companyId: z.string().uuid('Kompaniyani tanlang.'),
  name: z.string().trim().min(2, 'Nomi kamida 2 belgi.'),
  address: z.string().trim().default(''),
  active: z.boolean().default(true),
});
type WarehouseDto = z.infer<typeof warehouseSchema>;

/** Omborlar. Valyuta, birlik, mamlakat, kategoriya va xarajat moddalari — dictionaries.ts (umumiy CRUD). */
@Controller()
export class ReferencesController {
  constructor(@InjectKnex() private readonly db: Knex) {}

  @Get('warehouses')
  warehouses(@CurrentUser() user: AuthUser, @Query('companyId') companyId?: string) {
    return this.db('warehouses as w')
      .join('companies as c', 'c.id', 'w.company_id')
      .whereIn('w.company_id', scopeCompanies(user, companyId))
      .orderBy([{ column: 'c.code' }, { column: 'w.name' }])
      .select('w.id', 'w.name', 'w.address', 'w.active', 'w.company_id as companyId', 'c.name as companyName');
  }

  @Post('warehouses')
  @RequirePermissions('references.manage')
  async createWarehouse(@Body(new ZodValidationPipe(warehouseSchema)) dto: WarehouseDto, @CurrentUser() user: AuthUser) {
    assertCompany(user, dto.companyId);
    const [w] = await this.db('warehouses').insert({ company_id: dto.companyId, name: dto.name, address: dto.address, active: dto.active }).returning('id');
    return { id: w.id };
  }

  @Patch('warehouses/:id')
  @RequirePermissions('references.manage')
  async updateWarehouse(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(warehouseSchema)) dto: WarehouseDto, @CurrentUser() user: AuthUser) {
    const cur = await this.db('warehouses').where({ id }).first();
    if (!cur) throw notFound('Ombor');
    assertCompany(user, cur.company_id);
    // Kompaniya o‘zgarmaydi: ombor hujjatlarda ishlatilgan bo‘lishi mumkin
    await this.db('warehouses').where({ id }).update({ name: dto.name, address: dto.address, active: dto.active, updated_at: this.db.fn.now() });
    return { id };
  }
}

@Module({ controllers: [ReferencesController, ...DICTIONARIES.map(makeDictionaryController)] })
export class ReferencesModule {}
