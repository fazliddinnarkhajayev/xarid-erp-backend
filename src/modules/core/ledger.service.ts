import { Injectable } from '@nestjs/common';
import { Knex } from 'knex';
import { InjectKnex } from '../../database/database.module';
import { dpOf, round, toNum } from '../../common/utils/money';

export type LedgerEntryType = 'PURCHASE' | 'PURCHASE_REVERSAL' | 'PAYMENT' | 'PAYMENT_REVERSAL' | 'REFUND' | 'REFUND_REVERSAL' | 'EXPENSE' | 'EXPENSE_REVERSAL';

export const LEDGER_LABELS: Record<LedgerEntryType, string> = {
  PURCHASE: 'Xarid',
  PURCHASE_REVERSAL: 'Xarid storno',
  PAYMENT: 'Ta’minotchiga to‘lov',
  PAYMENT_REVERSAL: 'To‘lov storno',
  REFUND: 'Ta’minotchidan vozvrat',
  REFUND_REVERSAL: 'Vozvrat storno',
  EXPENSE: 'Xarid xarajati',
  EXPENSE_REVERSAL: 'Xarajat storno',
};

export interface LedgerEntryInput {
  companyId: string;
  supplierId: string;
  currency: string;
  date: string;
  entryType: LedgerEntryType;
  docType: 'purchase' | 'cash' | 'expense';
  docId: string;
  docNumber: string;
  /** Ishorali: manfiy = qarzimiz oshdi, musbat = qarzimiz kamaydi / avans. */
  amount: string;
}

/**
 * Ta’minotchi bilan hisob-kitob ledger’i. Balans = SUM(amount) kompaniya + ta’minotchi + valyuta kesimida.
 * Taqsimotlar (allocation) ledger’ga ta’sir qilmaydi — ular faqat qaysi to‘lov qaysi xaridni yopganini ko‘rsatadi.
 */
@Injectable()
export class LedgerService {
  constructor(@InjectKnex() private readonly db: Knex) {}

  record(trx: Knex.Transaction, e: LedgerEntryInput) {
    return trx('supplier_ledger_entries').insert({
      company_id: e.companyId, supplier_id: e.supplierId, currency: e.currency, date: e.date,
      entry_type: e.entryType, doc_type: e.docType, doc_id: e.docId, doc_number: e.docNumber, amount: e.amount,
    });
  }

  /** Ta’minotchining kompaniya/valyuta kesimidagi balanslari (faqat harakat bo‘lganlari). */
  async balances(supplierIds: string[], companyIds: string[]) {
    if (!supplierIds.length || !companyIds.length) return [];
    const rows = await this.db('supplier_ledger_entries as l')
      .join('companies as c', 'c.id', 'l.company_id')
      .whereIn('l.supplier_id', supplierIds)
      .whereIn('l.company_id', companyIds)
      .groupBy('l.supplier_id', 'l.company_id', 'c.name', 'c.code', 'l.currency')
      .orderBy([{ column: 'c.code' }, { column: 'l.currency' }])
      .select('l.supplier_id', 'l.company_id', 'c.name as company_name', 'c.code as company_code', 'l.currency')
      .sum({ balance: 'l.amount' });
    return rows.map((r: any) => ({
      supplierId: r.supplier_id as string,
      company: { id: r.company_id as string, name: r.company_name as string, code: r.company_code as string },
      currency: r.currency as string,
      balance: toNum(round(r.balance, dpOf(r.currency))),
    }));
  }

  async balance(companyId: string, supplierId: string, currency: string, before?: string) {
    const q = this.db('supplier_ledger_entries').where({ company_id: companyId, supplier_id: supplierId, currency });
    if (before) q.where('date', '<', before);
    const [{ s }] = await q.sum({ s: 'amount' });
    return round(s ?? 0, dpOf(currency));
  }

  entries(companyId: string, supplierId: string, currency: string, from?: string, to?: string) {
    const q = this.db('supplier_ledger_entries').where({ company_id: companyId, supplier_id: supplierId, currency });
    if (from) q.where('date', '>=', from);
    if (to) q.where('date', '<=', to);
    return q.orderBy([{ column: 'date' }, { column: 'created_at' }]).select('*');
  }
}
