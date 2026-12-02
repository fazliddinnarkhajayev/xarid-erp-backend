import { z } from 'zod';
import type { Knex } from 'knex';
import type { AuthUser } from '../auth.constants';
import { forbidden } from '../errors/business.exception';

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(20),
  sort: z.string().optional(),
  q: z.string().trim().optional(),
  companyId: z.string().optional(),
});
export type ListQuery = z.infer<typeof listQuery>;

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Sana YYYY-MM-DD formatida bo‘lsin.');
export const optStr = z.string().trim().optional().transform((v) => (v ? v : undefined));

export interface Paged<T> { items: T[]; total: number; page: number; size: number; stats?: Record<string, number> }

/** 'field:asc' -> [sql ifoda, yo‘nalish]; faqat ruxsat etilgan maydonlar. */
export function parseSort(sort: string | undefined, allowed: Record<string, string>, fallback: string): [string, 'asc' | 'desc'] {
  const [f, d] = (sort || fallback).split(':');
  if (allowed[f]) return [allowed[f], d === 'asc' ? 'asc' : 'desc'];
  const [ff, fd] = fallback.split(':');
  return [allowed[ff], fd === 'asc' ? 'asc' : 'desc'];
}

/**
 * Kompaniya kesimi: companyId berilsa — ruxsat tekshiriladi; berilmasa —
 * companies.all huquqi bo‘lsa barcha biriktirilgan kompaniyalar, aks holda birinchisi.
 */
export function scopeCompanies(user: AuthUser, companyId?: string): string[] {
  if (companyId && companyId !== 'all') {
    assertCompany(user, companyId);
    return [companyId];
  }
  if (user.permissions.includes('companies.all')) return user.companyIds;
  return user.companyIds.slice(0, 1);
}
export function assertCompany(user: AuthUser, companyId: string) {
  if (!user.companyIds.includes(companyId)) throw forbidden('COMPANY_SCOPE', 'Bu kompaniya hujjatlariga kirish huquqingiz yo‘q.');
}

export async function paginate<T>(qb: Knex.QueryBuilder, page: number, size: number): Promise<{ items: T[]; total: number }> {
  const [{ count }] = await qb.clone().clearSelect().clearOrder().count({ count: '*' });
  const items = (await qb.limit(size).offset((page - 1) * size)) as T[];
  return { items, total: Number(count) };
}

export const like = (q: string) => `%${q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
