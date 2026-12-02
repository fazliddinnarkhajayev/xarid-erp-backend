import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import knex, { Knex } from 'knex';
import { buildKnexConfig } from './knex.config';

export const KNEX = Symbol('KNEX');
export const InjectKnex = () => Inject(KNEX);

@Global()
@Module({
  providers: [{ provide: KNEX, useFactory: () => knex(buildKnexConfig(process.env)) }],
  exports: [KNEX],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@InjectKnex() private readonly db: Knex) {}
  async onApplicationShutdown() {
    await this.db.destroy();
  }
}
