import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { conflict, invalid, notFound } from '../../common/errors/business.exception';
import { AuditService } from '../core/audit.service';

const nameField = z.string().trim().min(2, 'Nomi kamida 2 belgi.').max(100);
const createSchema = z.object({
  /** Qisqa kod: badge va filtrlarda ko‘rinadi, keyin o‘zgarmaydi. */
  code: z.string({ message: 'Kodni kiriting.' }).trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9]{2,10}$/, 'Kod: 2–10 ta lotin harf yoki raqam (masalan, VT).')),
  name: nameField,
  active: z.boolean().default(true),
});
const updateSchema = z.object({ name: nameField, active: z.boolean().default(true) });
type CreateDto = z.infer<typeof createSchema>;
type UpdateDto = z.infer<typeof updateSchema>;

@Controller('companies')
export class CompaniesController {
  constructor(@InjectKnex() private readonly db: Knex, private readonly audit: AuditService) {}

  /** Admin uchun barcha kompaniyalar (faolsiz ham), boshqalar uchun faqat biriktirilganlari. */
  @Get()
  list(@CurrentUser() user: AuthUser) {
    const q = this.db('companies as c').orderBy('c.code').select('c.id', 'c.code', 'c.name', 'c.active',
      this.db.raw('(select count(*) from user_companies uc where uc.company_id = c.id)::int as users'),
      this.db.raw(`((select count(*) from purchase_orders x where x.company_id = c.id) + (select count(*) from purchases x where x.company_id = c.id)
        + (select count(*) from cash_transactions x where x.company_id = c.id))::int as documents`));
    if (!user.permissions.includes('users.manage') && !user.permissions.includes('companies.manage')) q.whereIn('c.id', user.companyIds);
    return q;
  }

  /** Yangi kompaniya yaratgan foydalanuvchiga avtomatik biriktiriladi — darhol ishlay oladi. */
  @Post()
  @RequirePermissions('companies.manage')
  async create(@Body(new ZodValidationPipe(createSchema)) dto: CreateDto, @CurrentUser() user: AuthUser) {
    return this.db.transaction(async (trx) => {
      if (await trx('companies').where({ code: dto.code }).first('id')) throw conflict('DUPLICATE', `${dto.code} kodi band.`, 'code');
      if (await trx('companies').whereRaw('lower(name) = lower(?)', [dto.name]).first('id')) throw conflict('DUPLICATE', `“${dto.name}” nomli kompaniya bor.`, 'name');
      const [c] = await trx('companies').insert(dto).returning('id');
      await trx('user_companies').insert({ user_id: user.id, company_id: c.id });
      await this.audit.log(trx, 'company', c.id, 'Kompaniya yaratildi', user.id, `${dto.code} · ${dto.name}`);
      return { id: c.id };
    });
  }

  @Patch(':id')
  @RequirePermissions('companies.manage')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(updateSchema)) dto: UpdateDto, @CurrentUser() user: AuthUser) {
    return this.db.transaction(async (trx) => {
      const cur = await trx('companies').where({ id }).forUpdate().first();
      if (!cur) throw notFound('Kompaniya');
      if (await trx('companies').whereRaw('lower(name) = lower(?)', [dto.name]).whereNot({ id }).first('id')) throw conflict('DUPLICATE', `“${dto.name}” nomli kompaniya bor.`, 'name');
      if (cur.active && !dto.active) {
        const left = await trx('companies').where({ active: true }).whereNot({ id }).count<{ n: string }[]>({ n: '*' });
        if (Number(left[0].n) === 0) throw invalid('LAST_COMPANY', 'Kamida bitta faol kompaniya qolishi kerak.', 'active');
      }
      await trx('companies').where({ id }).update({ name: dto.name, active: dto.active, updated_at: trx.fn.now() });
      const what = cur.active !== dto.active ? (dto.active ? 'Faollashtirildi' : 'Faolsizlantirildi') : 'Tahrirlandi';
      await this.audit.log(trx, 'company', id, what, user.id, `${cur.code} · ${dto.name}`);
      return { id };
    });
  }
}

@Module({ controllers: [CompaniesController] })
export class CompaniesModule {}
