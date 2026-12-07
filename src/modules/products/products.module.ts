import { Body, Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { like, listQuery, optStr, paginate, parseSort } from '../../common/utils/list';
import { currencyCode, toNum } from '../../common/utils/money';
import { assertActiveRef } from '../references/dictionaries';
import { notFound } from '../../common/errors/business.exception';
import { AuditService } from '../core/audit.service';

const productSchema = z.object({
  name: z.string().trim().min(2, 'Nomi kamida 2 belgi.'),
  sku: z.string().trim().max(64, 'SKU 64 belgidan oshmasin.').nullish().transform((v) => v || null),
  categoryId: z.string().uuid().nullish().transform((v) => v || null),
  unit: z.string({ message: 'O‘lchov birligini tanlang.' }).trim().min(1, 'O‘lchov birligini tanlang.'),
  price: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number({ message: 'Narx raqam bo‘lsin.' }).min(0, 'Narx manfiy bo‘lmasin.').nullable()).default(null),
  currency: currencyCode,
  active: z.boolean().default(true),
});
type ProductDto = z.infer<typeof productSchema>;

const productListQuery = listQuery.extend({
  cat: optStr,
  cur: optStr,
  active: z.enum(['1', '0']).optional(),
});
type ProductListQuery = z.infer<typeof productListQuery>;

@Injectable()
export class ProductsService {
  constructor(@InjectKnex() private readonly db: Knex, private readonly audit: AuditService) {}

  async list(f: ProductListQuery) {
    const base = this.db('products as p').leftJoin('product_categories as pc', 'pc.id', 'p.category_id');
    if (f.q) base.where((w) => w.whereILike('p.name', like(f.q!)).orWhereILike('p.sku', like(f.q!)));
    if (f.cat) base.where('p.category_id', f.cat);
    if (f.cur) base.where('p.currency', f.cur);
    const statsQ = base.clone().select(
      this.db.raw('count(*)::int as total'),
      this.db.raw('count(*) filter (where p.active)::int as active'),
      this.db.raw('count(*) filter (where not p.active)::int as inactive'),
    );
    if (f.active) base.where('p.active', f.active === '1');
    const [col, dir] = parseSort(f.sort, { name: 'p.name', sku: 'p.sku', cat: 'pc.name', price: 'p.price' }, 'name:asc');
    base.select('p.*', 'pc.name as category_name').orderBy([{ column: col, order: dir }, { column: 'p.name', order: 'asc' }]);
    const [{ items, total }, [stats]] = await Promise.all([paginate<any>(base, f.page, f.size), statsQ]);
    return { items: items.map(this.map), total, page: f.page, size: f.size, stats };
  }

  /** Hujjat formalarida tanlash uchun faol mahsulotlar. */
  async options() {
    return (await this.db('products as p').leftJoin('product_categories as pc', 'pc.id', 'p.category_id')
      .where('p.active', true).orderBy('p.name').select('p.*', 'pc.name as category_name')).map(this.map);
  }

  async create(dto: ProductDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      await this.checkRefs(trx, dto);
      const [p] = await trx('products').insert(this.row(dto)).returning('id');
      await this.audit.log(trx, 'product', p.id, 'Mahsulot yaratildi', actor.id);
      return { id: p.id };
    });
  }

  async update(id: string, dto: ProductDto, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      const cur = await trx('products').where({ id }).first();
      if (!cur) throw notFound('Mahsulot');
      await this.checkRefs(trx, dto, cur);
      await trx('products').where({ id }).update({ ...this.row(dto), updated_at: trx.fn.now() });
      await this.audit.log(trx, 'product', id, 'Mahsulot tahrirlandi', actor.id);
      return { id };
    });
  }

  /** Faolsizlantirilgan mahsulot yangi hujjatlarda tanlanmaydi, eski hujjatlarda snapshot nomi bilan qoladi. */
  async setActive(id: string, active: boolean, actor: AuthUser) {
    return this.db.transaction(async (trx) => {
      const n = await trx('products').where({ id }).update({ active, updated_at: trx.fn.now() });
      if (!n) throw notFound('Mahsulot');
      await this.audit.log(trx, 'product', id, active ? 'Faollashtirildi' : 'Faolsizlantirildi', actor.id);
      return { id, active };
    });
  }

  /** Yangi qiymat faol ma’lumotnomaga ishora qilsin; o‘zgarmagan (eski, faolsiz bo‘lib qolgan) qiymat saqlanaveradi. */
  private async checkRefs(trx: Knex.Transaction, dto: ProductDto, cur?: any) {
    await assertActiveRef(trx, 'units', 'code', dto.unit, 'O‘lchov birligi', 'unit', cur?.unit);
    await assertActiveRef(trx, 'currencies', 'code', dto.currency, 'Valyuta', 'currency', cur?.currency);
    await assertActiveRef(trx, 'product_categories', 'id', dto.categoryId, 'Kategoriya', 'categoryId', cur?.category_id);
  }

  private row = (dto: ProductDto) => ({
    name: dto.name, sku: dto.sku, category_id: dto.categoryId, unit: dto.unit, price: dto.price, currency: dto.currency, active: dto.active,
  });

  private map = (p: any) => ({
    id: p.id, name: p.name, sku: p.sku, categoryId: p.category_id, category: p.category_name ?? '', unit: p.unit,
    price: p.price == null ? null : toNum(p.price), currency: p.currency, active: p.active,
  });
}

@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get() @RequirePermissions('products.read') list(@Query(new ZodValidationPipe(productListQuery)) q: ProductListQuery) { return this.products.list(q); }
  @Get('options') options() { return this.products.options(); }

  @Post()
  @RequirePermissions('products.manage')
  create(@Body(new ZodValidationPipe(productSchema)) dto: ProductDto, @CurrentUser() u: AuthUser) { return this.products.create(dto, u); }

  @Patch(':id')
  @RequirePermissions('products.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(productSchema)) dto: ProductDto, @CurrentUser() u: AuthUser) {
    return this.products.update(id, dto, u);
  }

  @Patch(':id/active')
  @RequirePermissions('products.manage')
  setActive(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodValidationPipe(z.object({ active: z.boolean() }))) b: { active: boolean }, @CurrentUser() u: AuthUser) {
    return this.products.setActive(id, b.active, u);
  }
}

@Module({ controllers: [ProductsController], providers: [ProductsService] })
export class ProductsModule {}
