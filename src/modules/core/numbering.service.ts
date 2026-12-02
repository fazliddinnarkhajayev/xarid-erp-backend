import { Injectable } from '@nestjs/common';
import { Knex } from 'knex';

export type DocPrefix = 'PO' | 'IN' | 'KS' | 'XR';

@Injectable()
export class NumberingService {
  /**
   * Keyingi hujjat raqami. UPSERT qatorni tranzaksiya oxirigacha qulflaydi,
   * shuning uchun parallel so‘rovlar bir xil raqam ololmaydi; rollback bo‘lsa raqam ham qaytadi.
   */
  async next(trx: Knex.Transaction, prefix: DocPrefix): Promise<string> {
    const { rows } = await trx.raw<{ rows: { value: number }[] }>(
      `insert into document_counters (prefix, value) values (?, 1)
       on conflict (prefix) do update set value = document_counters.value + 1
       returning value`,
      [prefix],
    );
    return `${prefix}-${String(rows[0].value).padStart(3, '0')}`;
  }
}
