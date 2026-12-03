import { Injectable } from '@nestjs/common';
import { Knex } from 'knex';
import { InjectKnex } from '../../database/database.module';

export type AuditEntity = 'order' | 'purchase' | 'cash' | 'supplier' | 'product' | 'user' | 'company'
  | 'currency' | 'unit' | 'country' | 'product_category' | 'expense_category' | 'purchase_expense_type' | 'role' | 'client';

@Injectable()
export class AuditService {
  constructor(@InjectKnex() private readonly db: Knex) {}

  /** entityId null — kod bilan kalitlangan ma’lumotnomalar (valyuta, birlik, mamlakat): kod note’da. */
  log(trx: Knex | Knex.Transaction, entity: AuditEntity, entityId: string | null, action: string, actorId: string | null, note = '') {
    return trx('audit_logs').insert({ entity, entity_id: entityId, action, actor_id: actorId, note });
  }

  async history(entity: AuditEntity, entityId: string) {
    const rows = await this.db('audit_logs as a')
      .leftJoin('users as u', 'u.id', 'a.actor_id')
      .where({ 'a.entity': entity, 'a.entity_id': entityId })
      .orderBy('a.id', 'asc')
      .select('a.id', 'a.action', 'a.note', 'a.created_at as at', 'u.name as actor');
    return rows.map((r) => ({ ...r, id: Number(r.id) }));
  }
}
