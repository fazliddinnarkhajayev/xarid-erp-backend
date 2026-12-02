import Decimal from 'decimal.js';
import { DEFAULT_UNITS } from '../../database/reference-data';
import { invalid } from '../errors/business.exception';

/** O‘lchov birliklari reestri (xotirada, RegistryService yuklaydi). decimals — miqdor kasr xonalari. */
export const UNITS: Record<string, { name: string; decimals: number; active: boolean }> = Object.fromEntries(
  DEFAULT_UNITS.map((u) => [u.code, { name: u.name, decimals: u.decimals, active: true }]),
);
export function setUnits(rows: { code: string; name: string; decimals: number; active: boolean }[]) {
  for (const k of Object.keys(UNITS)) delete UNITS[k];
  for (const r of rows) UNITS[r.code] = { name: r.name, decimals: r.decimals, active: r.active };
}

/** Miqdor birlikning aniqligidan oshmasin: "dona" uchun 2,5 rad etiladi. */
export function assertQty(qty: Decimal.Value, unit: string, productName: string, field?: string) {
  const u = UNITS[unit];
  if (!u) return;
  if (new Decimal(qty).decimalPlaces() > u.decimals) {
    const rule = u.decimals === 0 ? 'butun son' : `ko‘pi bilan ${u.decimals} kasr xona`;
    throw invalid('QTY_PRECISION', `${productName}: miqdor (${u.name}) ${rule} bo‘lsin.`, field);
  }
}
