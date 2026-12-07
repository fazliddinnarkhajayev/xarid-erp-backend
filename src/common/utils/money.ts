import Decimal from 'decimal.js';
import { z } from 'zod';
import { DEFAULT_CURRENCIES } from '../../database/reference-data';

/**
 * Valyuta reestri (xotirada). Ilova ishga tushganda va valyuta qo‘shilgan/tahrirlanganda bazadan
 * qayta yuklanadi (RegistryService) — dpOf() sinxron qoladi. Standart qiymatlar seed/CLI uchun.
 */
export const CURRENCIES: Record<string, { decimals: number; name: string; active: boolean; usdRate: string | null }> = Object.fromEntries(
  DEFAULT_CURRENCIES.map((c) => [c.code, { decimals: c.decimals, name: c.name, active: true, usdRate: c.code === 'USD' ? '1' : null }]),
);
export function setCurrencies(rows: { code: string; name: string; decimals: number; active: boolean; usd_rate?: string | null }[]) {
  for (const k of Object.keys(CURRENCIES)) delete CURRENCIES[k];
  for (const r of rows) CURRENCIES[r.code] = { decimals: r.decimals, name: r.name, active: r.active, usdRate: r.usd_rate ?? null };
}
/** Joriy kurs: 1 USD necha birlik (kiritilmagan bo‘lsa null). */
export const usdRateOf = (cur: string): string | null => (cur === 'USD' ? '1' : CURRENCIES[cur]?.usdRate ?? null);
export const dpOf = (cur: string) => CURRENCIES[cur]?.decimals ?? 2;
/** Mavjud valyuta kodi (faolsiz ham — eski hujjatlarni tahrirlash/hisobot uchun). */
export const currencyCode = z.string({ message: 'Valyutani tanlang.' }).trim().toUpperCase()
  .refine((c) => c in CURRENCIES, { message: 'Valyutani tanlang.' });

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export const D = (v: Decimal.Value | null | undefined) => new Decimal(v ?? 0);
export const round = (v: Decimal.Value, dp: number) => D(v).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
export const sum = (vals: Decimal.Value[]) => vals.reduce<Decimal>((a, b) => a.plus(b), D(0));
/** API javobida pul/miqdor raqam sifatida qaytadi (DB da numeric, hisob decimal.js da). */
export const toNum = (v: Decimal.Value | null | undefined) => D(v).toNumber();
export const fmtMoney = (v: Decimal.Value, cur: string) => {
  const [i, f] = round(v, dpOf(cur)).toFixed(dpOf(cur)).split('.');
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${f ? ',' + f : ''} ${cur}`;
};

export interface LineInput { qty: Decimal.Value; price: Decimal.Value; discount?: Decimal.Value | null }
export function lineTotal(l: LineInput, dp: number) {
  const gross = round(D(l.qty).times(l.price), dp);
  return { gross, total: round(gross.minus(l.discount ?? 0), dp) };
}
export function docTotals(lines: LineInput[], overallDiscount: Decimal.Value | null | undefined, dp: number) {
  const subtotal = round(sum(lines.map((l) => lineTotal(l, dp).total)), dp);
  const overall = D(overallDiscount);
  return { subtotal, overall, total: round(subtotal.minus(overall), dp) };
}

/** USD ekvivalenti (2 xona); kurs yo‘q bo‘lsa null. rate — 1 USD necha birlik. */
export const toUsd = (amount: Decimal.Value, rate: Decimal.Value | null | undefined) =>
  rate && D(rate).gt(0) ? toNum(round(D(amount).div(rate), 2)) : null;
