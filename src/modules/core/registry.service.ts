import { Injectable, OnModuleInit } from '@nestjs/common';
import { Knex } from 'knex';
import { InjectKnex } from '../../database/database.module';
import { setCurrencies } from '../../common/utils/money';
import { setUnits } from '../../common/utils/units';

/**
 * Valyuta va o‘lchov birliklari aniqligini xotiraga yuklaydi (hisob-kitoblarda sinxron kerak).
 * Bitta instansiya uchun yetarli; bir nechta instansiyada o‘zgarish boshqalarga qayta ishga tushganda yetadi.
 */
@Injectable()
export class RegistryService implements OnModuleInit {
  constructor(@InjectKnex() private readonly db: Knex) {}

  async onModuleInit() {
    await this.reload();
  }

  async reload() {
    const [cur, units] = await Promise.all([
      this.db('currencies').select('code', 'name', 'decimals', 'active', 'usd_rate'),
      this.db('units').select('code', 'name', 'decimals', 'active'),
    ]);
    setCurrencies(cur);
    setUnits(units);
  }
}
