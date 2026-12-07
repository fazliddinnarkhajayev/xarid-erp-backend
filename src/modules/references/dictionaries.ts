import { Body, Controller, Get, Param, Patch, Post, Type } from '@nestjs/common';
import { Knex } from 'knex';
import { z } from 'zod';
import { InjectKnex } from '../../database/database.module';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../../common/auth.constants';
import { conflict, invalid, notFound } from '../../common/errors/business.exception';
import { AuditEntity, AuditService } from '../core/audit.service';
import { EXPENSE_CODE_RE } from '../../database/reference-data';
import { RegistryService } from '../core/registry.service';

/**
 * Oddiy ma’lumotnomalar (lug‘atlar) uchun umumiy CRUD. O‘chirish yo‘q — faolsizlantiriladi:
 * eski hujjatlar ularga FK orqali bog‘langan.
 *  - key 'code': kodni foydalanuvchi kiritadi, keyin o‘zgarmaydi (valyuta, birlik, mamlakat).
 *  - key 'id':   uuid avtomatik (kategoriyalar, xarajat moddalari). `code` berilsa (xarajat moddalari) —
 *                FK uuid bo‘yicha qoladi, kod esa dastur shartlari uchun majburiy, noyob va o‘zgarmas enum.
 *  - decimals:   aniqlik; ishlatilgan bo‘lsa o‘zgartirib bo‘lmaydi (eski summalar/miqdorlar yaxlitlanishi buzilmasin).
 */
interface DictConfig {
  path: string;
  table: string;
  entity: AuditEntity;
  label: string;
  key: 'code' | 'id';
  code?: { re: RegExp; message: string; upper?: boolean };
  decimals?: { max: number; label: string };
  /** Ishlatilish joylari: [jadval, ustun]. */
  usage: [string, string][];
  /** Reestrni qayta yuklash kerakmi (valyuta, birlik). */
  registry?: boolean;
  /** Jadvalda `system` ustuni bor: tizim yozuvlari faolsizlantirilmaydi (dastur ularga kod orqali tayanadi). */
  system?: boolean;
  /** Valyuta kursi: 1 USD necha birlik (USD uchun doim 1). */
  usdRate?: boolean;
}

export const DICTIONARIES: DictConfig[] = [
  {
    path: 'currencies', table: 'currencies', entity: 'currency', label: 'Valyuta', key: 'code', registry: true, usdRate: true,
    code: { re: /^[A-Z]{3}$/, message: 'Kod ISO 4217 formatida: 3 ta lotin harf (masalan, EUR).', upper: true },
    decimals: { max: 4, label: 'Kasr xonalari' },
    usage: [['products', 'currency'], ['cash_accounts', 'currency'], ['purchase_orders', 'currency'], ['purchases', 'currency'], ['cash_transactions', 'currency'], ['purchase_expenses', 'currency']],
  },
  {
    path: 'units', table: 'units', entity: 'unit', label: 'O‘lchov birligi', key: 'code', registry: true,
    code: { re: /^[a-z0-9]{1,16}$/, message: 'Kod: kichik lotin harf va raqam, 16 belgigacha (masalan, l, pack).' },
    decimals: { max: 3, label: 'Miqdor kasr xonalari' },
    usage: [['products', 'unit'], ['purchase_order_lines', 'unit'], ['purchase_lines', 'unit']],
  },
  {
    path: 'countries', table: 'countries', entity: 'country', label: 'Mamlakat', key: 'code',
    code: { re: /^[A-Z]{2}$/, message: 'Kod ISO 3166 formatida: 2 ta lotin harf (masalan, DE).', upper: true },
    usage: [['suppliers', 'country_code']],
  },
  { path: 'product-categories', table: 'product_categories', entity: 'product_category', label: 'Kategoriya', key: 'id', usage: [['products', 'category_id']] },
  {
    path: 'expense-categories', table: 'expense_categories', entity: 'expense_category', label: 'Xarajat moddasi', key: 'id', system: true,
    code: { re: EXPENSE_CODE_RE, message: 'Kod: lotin harf bilan boshlanadi; katta harf, raqam va _ (2–32 belgi), masalan ADVERTISING.', upper: true },
    usage: [['cash_transactions', 'expense_category_id']],
  },
  {
    path: 'purchase-expense-types', table: 'purchase_expense_types', entity: 'purchase_expense_type', label: 'Xarid xarajati turi', key: 'id',
    code: { re: EXPENSE_CODE_RE, message: 'Kod: lotin harf bilan boshlanadi; katta harf, raqam va _ (2–32 belgi), masalan FREIGHT.', upper: true },
    usage: [['cash_transactions', 'purchase_expense_type_id']],
  },
];

function schemaFor(cfg: DictConfig, creating: boolean) {
  const shape: Record<string, z.ZodTypeAny> = {
    name: z.string().trim().min(1, 'Nomini kiriting.').max(100, 'Nomi 100 belgidan oshmasin.'),
    active: z.boolean().default(true),
  };
  if (cfg.code && creating) {
    const c = cfg.code!;
    shape.code = z.string({ message: 'Kodni kiriting.' }).trim().transform((v) => (c.upper ? v.toUpperCase() : v.toLowerCase())).pipe(z.string().regex(c.re, c.message));
  }
  if (cfg.decimals) shape.decimals = z.coerce.number({ message: 'Kasr xonalarini kiriting.' }).int('Butun son kiriting.').min(0, 'Manfiy bo‘lmasin.').max(cfg.decimals.max, `Ko‘pi bilan ${cfg.decimals.max}.`);
  if (cfg.usdRate) {
    shape.usdRate = z.preprocess((v) => (v === '' || v === undefined ? null : v),
      z.coerce.number({ message: 'Kursni kiriting.' }).positive('Kurs 0 dan katta bo‘lsin.').max(1e12).nullable()).default(null);
  }
  return z.object(shape);
}

export function makeDictionaryController(cfg: DictConfig): Type<unknown> {
  const createSchema = schemaFor(cfg, true);
  const updateSchema = schemaFor(cfg, false);
  type Dto = { code?: string; name: string; active: boolean; decimals?: number; usdRate?: number | null };

  @Controller(cfg.path)
  class DictionaryController {
    constructor(@InjectKnex() readonly db: Knex, readonly audit: AuditService, readonly registry: RegistryService) {}

    private usageSql() {
      return cfg.usage.map(([t, c]) => `(select count(*) from ${t} x where x.${c} = d.${cfg.key})`).join(' + ');
    }

    /** Barcha yozuvlar (faolsiz ham) + qayerda ishlatilgani soni. Tanlash ro‘yxatlari faollarini o‘zi filtrlaydi. */
    @Get()
    async list() {
      const rows = await this.db(`${cfg.table} as d`).select('d.*', this.db.raw(`(${this.usageSql()})::int as used`)).orderBy('d.name');
      return rows.map((r) => this.map(r));
    }

    @Post()
    @RequirePermissions('references.manage')
    async create(@Body(new ZodValidationPipe(createSchema)) dto: Dto, @CurrentUser() user: AuthUser) {
      return this.db.transaction(async (trx) => {
        if (cfg.code && (await trx(cfg.table).where({ code: dto.code }).first('code'))) {
          throw conflict('DUPLICATE', `${dto.code} kodi allaqachon mavjud.`, 'code');
        }
        await this.assertNameFree(trx, dto.name);
        const row: Record<string, unknown> = { name: dto.name, active: dto.active };
        if (cfg.code) row.code = dto.code;
        if (cfg.decimals) row.decimals = dto.decimals;
        if (cfg.usdRate) row.usd_rate = dto.code === 'USD' ? 1 : dto.usdRate ?? null;
        const [r] = await trx(cfg.table).insert(row).returning(cfg.key);
        const key = r[cfg.key] as string;
        await this.audit.log(trx, cfg.entity, cfg.key === 'id' ? key : null, `${cfg.label} qo‘shildi`, user.id, cfg.code ? `${dto.code} · ${dto.name}` : dto.name);
        return { [cfg.key]: key };
      }).finally(() => (cfg.registry ? this.registry.reload() : undefined));
    }

    @Patch(':key')
    @RequirePermissions('references.manage')
    async update(@Param('key') key: string, @Body(new ZodValidationPipe(updateSchema)) dto: Dto, @CurrentUser() user: AuthUser) {
      if (cfg.key === 'id' && !/^[0-9a-f-]{36}$/i.test(key)) throw notFound(cfg.label);
      return this.db.transaction(async (trx) => {
        const cur = await trx(`${cfg.table} as d`).where(`d.${cfg.key}`, key).forUpdate().first('d.*');
        if (!cur) throw notFound(cfg.label);
        await this.assertNameFree(trx, dto.name, key);
        if (cfg.system && cur.system && !dto.active) {
          throw conflict('SYSTEM_LOCKED', `“${cur.name}” — tizim moddasi, faolsizlantirilmaydi: dastur unga tayanadi.`, 'active');
        }
        const patch: Record<string, unknown> = { name: dto.name, active: dto.active };
        if (cfg.decimals && dto.decimals !== cur.decimals) {
          const [{ used }] = (await trx.raw(`select (${this.usageSql()})::int as used from ${cfg.table} d where d.${cfg.key} = ?`, [key])).rows;
          if (used > 0) throw conflict('DECIMALS_LOCKED', `${cfg.decimals.label} o‘zgarmaydi: ${used} ta yozuvda ishlatilgan.`, 'decimals');
          patch.decimals = dto.decimals;
        }
        if (cfg.usdRate) patch.usd_rate = cur.code === 'USD' ? 1 : dto.usdRate ?? null;
        if ('updated_at' in cur) patch.updated_at = trx.fn.now();
        await trx(cfg.table).where(cfg.key, key).update(patch);
        const what = cur.active !== dto.active ? (dto.active ? 'faollashtirildi' : 'faolsizlantirildi') : 'tahrirlandi';
        const rateNote = cfg.usdRate && String(cur.usd_rate == null ? '' : Number(cur.usd_rate)) !== String(dto.usdRate ?? '') && cur.code !== 'USD' ? ` · kurs: 1 USD = ${dto.usdRate ?? '—'} ${cur.code}` : '';
        await this.audit.log(trx, cfg.entity, cfg.key === 'id' ? key : null, `${cfg.label} ${what}`, user.id, (cfg.code ? `${cur.code} · ${dto.name}` : dto.name) + rateNote);
        return { [cfg.key]: key };
      }).finally(() => (cfg.registry ? this.registry.reload() : undefined));
    }

    private async assertNameFree(trx: Knex.Transaction, name: string, exceptKey?: string) {
      const q = trx(cfg.table).whereRaw('lower(name) = lower(?)', [name]);
      if (exceptKey) q.whereNot(cfg.key, exceptKey);
      if (await q.first(cfg.key)) throw conflict('DUPLICATE', `“${name}” nomi allaqachon mavjud.`, 'name');
    }

    private map(r: any) {
      const out: Record<string, unknown> = { [cfg.key]: r[cfg.key], name: r.name, active: r.active, used: r.used ?? 0 };
      if (cfg.code) out.code = r.code;
      if (cfg.system) out.system = r.system;
      if (cfg.decimals) out.decimals = r.decimals;
      if (cfg.usdRate) out.usdRate = r.usd_rate == null ? null : Number(r.usd_rate);
      return out;
    }
  }
  Object.defineProperty(DictionaryController, 'name', { value: `Dictionary_${cfg.table}_Controller` });
  return DictionaryController;
}

/** FK’ga yoziladigan qiymat faol ma’lumotnomaga ishora qilsin (faolsizini faqat eski hujjatda qoldirish mumkin). */
export async function assertActiveRef(db: Knex | Knex.Transaction, table: string, keyCol: string, value: string | null | undefined, label: string, field: string, previous?: string | null) {
  if (!value || value === previous) return;
  const r = await db(table).where(keyCol, value).first('active');
  if (!r) throw invalid('VALIDATION', `${label} topilmadi.`, field);
  if (!r.active) throw invalid('INACTIVE_REF', `${label} faolsiz.`, field);
}
