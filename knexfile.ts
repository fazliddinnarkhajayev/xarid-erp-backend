import 'dotenv/config';
import type { Knex } from 'knex';
import { buildKnexConfig } from './src/database/knex.config';

const config: Knex.Config = buildKnexConfig(process.env);
module.exports = config;
