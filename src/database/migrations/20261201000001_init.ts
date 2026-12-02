import type { Knex } from 'knex';

/**
 * Asosiy sxema. Pul: numeric(20,4) (valyuta aniqligi ilovada yaxlitlanadi), miqdor: numeric(18,3).
 * Hujjatlar o‘chirilmaydi — faqat holati o‘zgaradi (DRAFT → CONFIRMED/POSTED → CANCELLED).
 */
export async function up(knex: Knex): Promise<void> {
  const money = (t: Knex.CreateTableBuilder, name: string) => t.decimal(name, 20, 4).notNullable().defaultTo(0);
  const ts = (t: Knex.CreateTableBuilder) => {
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  };
  const id = (t: Knex.CreateTableBuilder) => t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));

  await knex.schema.createTable('currencies', (t) => {
    t.string('code', 3).primary();
    t.string('name').notNullable();
    t.smallint('decimals').notNullable();
  });

  await knex.schema.createTable('companies', (t) => {
    id(t);
    t.string('code', 10).notNullable().unique();
    t.string('name').notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
  });

  await knex.schema.createTable('users', (t) => {
    id(t);
    t.string('name').notNullable();
    t.string('login', 64).notNullable().unique();
    t.string('password_hash').notNullable();
    t.string('role', 32).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
  });

  await knex.schema.createTable('user_companies', (t) => {
    t.uuid('user_id').notNullable().references('users.id').onDelete('CASCADE');
    t.uuid('company_id').notNullable().references('companies.id');
    t.primary(['user_id', 'company_id']);
  });

  await knex.schema.createTable('suppliers', (t) => {
    id(t);
    t.string('name').notNullable();
    t.string('country').notNullable().defaultTo('');
    t.string('contact').notNullable().defaultTo('');
    t.string('phone').notNullable().defaultTo('');
    t.string('email').notNullable().defaultTo('');
    t.string('address').notNullable().defaultTo('');
    t.text('comment').notNullable().defaultTo('');
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
  });
  await knex.raw('create unique index suppliers_name_uq on suppliers (lower(name))');

  await knex.schema.createTable('products', (t) => {
    id(t);
    t.string('name').notNullable();
    t.string('sku', 64).notNullable().unique();
    t.string('category').notNullable().defaultTo('');
    t.string('unit', 16).notNullable();
    money(t, 'price');
    t.string('currency', 3).notNullable().references('currencies.code');
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
  });

  await knex.schema.createTable('warehouses', (t) => {
    id(t);
    t.uuid('company_id').notNullable().references('companies.id');
    t.string('name').notNullable();
    t.string('address').notNullable().defaultTo('');
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
  });

  await knex.schema.createTable('cash_accounts', (t) => {
    id(t);
    t.uuid('company_id').notNullable().references('companies.id');
    t.string('name').notNullable();
    t.string('currency', 3).notNullable().references('currencies.code');
    t.boolean('active').notNullable().defaultTo(true);
    ts(t);
  });

  /** Hujjat raqamlari: PO-001, IN-001, KS-001. Qator FOR UPDATE bilan qulflanadi. */
  await knex.schema.createTable('document_counters', (t) => {
    t.string('prefix', 8).primary();
    t.integer('value').notNullable().defaultTo(0);
  });

  await knex.schema.createTable('purchase_orders', (t) => {
    id(t);
    t.string('number', 32).notNullable().unique();
    t.uuid('company_id').notNullable().references('companies.id');
    t.uuid('supplier_id').notNullable().references('suppliers.id');
    t.string('currency', 3).notNullable().references('currencies.code');
    t.date('date').notNullable();
    t.date('expected_date');
    t.string('status', 16).notNullable().defaultTo('DRAFT');
    money(t, 'overall_discount');
    money(t, 'total');
    t.text('comment').notNullable().defaultTo('');
    t.uuid('created_by').notNullable().references('users.id');
    t.timestamp('confirmed_at', { useTz: true });
    t.uuid('confirmed_by').references('users.id');
    t.timestamp('cancelled_at', { useTz: true });
    t.uuid('cancelled_by').references('users.id');
    t.text('cancel_reason').notNullable().defaultTo('');
    ts(t);
    t.index(['company_id', 'date']);
    t.index(['supplier_id']);
  });
  await knex.raw(`alter table purchase_orders add constraint po_status_chk check (status in ('DRAFT','CONFIRMED','CANCELLED'))`);

  await knex.schema.createTable('purchase_order_lines', (t) => {
    id(t);
    t.uuid('order_id').notNullable().references('purchase_orders.id').onDelete('CASCADE');
    t.integer('line_no').notNullable();
    t.uuid('product_id').notNullable().references('products.id');
    t.string('name').notNullable();
    t.string('sku', 64).notNullable();
    t.string('unit', 16).notNullable();
    t.decimal('qty', 18, 3).notNullable();
    money(t, 'price');
    money(t, 'discount');
    t.index(['order_id']);
  });
  await knex.raw('alter table purchase_order_lines add constraint pol_qty_chk check (qty > 0 and price >= 0 and discount >= 0)');

  await knex.schema.createTable('purchases', (t) => {
    id(t);
    t.string('number', 32).notNullable().unique();
    t.uuid('order_id').notNullable().references('purchase_orders.id');
    t.uuid('company_id').notNullable().references('companies.id');
    t.uuid('supplier_id').notNullable().references('suppliers.id');
    t.string('currency', 3).notNullable().references('currencies.code');
    t.uuid('warehouse_id').notNullable().references('warehouses.id');
    t.date('date').notNullable();
    t.string('status', 16).notNullable().defaultTo('DRAFT');
    t.string('transport_no').notNullable().defaultTo('');
    money(t, 'transport_fee');
    money(t, 'overall_discount');
    money(t, 'total');
    t.text('comment').notNullable().defaultTo('');
    t.uuid('created_by').notNullable().references('users.id');
    t.timestamp('posted_at', { useTz: true });
    t.uuid('posted_by').references('users.id');
    t.timestamp('cancelled_at', { useTz: true });
    t.uuid('cancelled_by').references('users.id');
    t.text('cancel_reason').notNullable().defaultTo('');
    ts(t);
    t.index(['company_id', 'date']);
    t.index(['order_id']);
    t.index(['supplier_id']);
  });
  await knex.raw(`alter table purchases add constraint pur_status_chk check (status in ('DRAFT','POSTED','CANCELLED'))`);

  await knex.schema.createTable('purchase_lines', (t) => {
    id(t);
    t.uuid('purchase_id').notNullable().references('purchases.id').onDelete('CASCADE');
    t.uuid('order_line_id').notNullable().references('purchase_order_lines.id');
    t.uuid('product_id').notNullable().references('products.id');
    t.string('name').notNullable();
    t.string('unit', 16).notNullable();
    t.decimal('qty', 18, 3).notNullable();
    money(t, 'price');
    money(t, 'discount');
    t.index(['purchase_id']);
    t.index(['order_line_id']);
  });
  await knex.raw('alter table purchase_lines add constraint pl_qty_chk check (qty > 0 and price >= 0 and discount >= 0)');

  await knex.schema.createTable('cash_transactions', (t) => {
    id(t);
    t.string('number', 32).notNullable().unique();
    t.uuid('company_id').notNullable().references('companies.id');
    t.uuid('account_id').notNullable().references('cash_accounts.id');
    t.string('currency', 3).notNullable().references('currencies.code');
    t.date('date').notNullable();
    t.string('operation', 32).notNullable();
    t.string('direction', 3).notNullable();
    money(t, 'amount');
    t.string('status', 16).notNullable().defaultTo('DRAFT');
    t.uuid('supplier_id').references('suppliers.id');
    t.string('counterparty').notNullable().defaultTo('');
    t.text('comment').notNullable().defaultTo('');
    t.uuid('created_by').notNullable().references('users.id');
    t.timestamp('posted_at', { useTz: true });
    t.uuid('posted_by').references('users.id');
    t.timestamp('cancelled_at', { useTz: true });
    t.uuid('cancelled_by').references('users.id');
    t.text('cancel_reason').notNullable().defaultTo('');
    ts(t);
    t.index(['company_id', 'date']);
    t.index(['account_id', 'status']);
    t.index(['supplier_id']);
  });
  await knex.raw(`alter table cash_transactions add constraint ct_chk check (
    status in ('DRAFT','POSTED','CANCELLED') and direction in ('IN','OUT') and amount > 0
    and operation in ('OPENING_BALANCE','GENERAL_INCOME','GENERAL_EXPENSE','SUPPLIER_PAYMENT','SUPPLIER_REFUND')
    and (operation not in ('SUPPLIER_PAYMENT','SUPPLIER_REFUND') or supplier_id is not null))`);

  await knex.schema.createTable('payment_allocations', (t) => {
    id(t);
    t.uuid('payment_id').notNullable().references('cash_transactions.id');
    t.uuid('purchase_id').notNullable().references('purchases.id');
    t.decimal('amount', 20, 4).notNullable();
    t.date('date').notNullable();
    t.uuid('created_by').notNullable().references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('reversed_at', { useTz: true });
    t.uuid('reversed_by').references('users.id');
    t.text('reversal_reason').notNullable().defaultTo('');
    t.index(['payment_id']);
    t.index(['purchase_id']);
  });
  await knex.raw('alter table payment_allocations add constraint pa_amount_chk check (amount > 0)');

  /**
   * Ta’minotchi ledger’i: manfiy = biz qarzdormiz, musbat = ta’minotchida avansimiz.
   * Yozuvlar faqat qo‘shiladi; bekor qilish teskari (storno) yozuv bilan.
   */
  await knex.schema.createTable('supplier_ledger_entries', (t) => {
    id(t);
    t.uuid('company_id').notNullable().references('companies.id');
    t.uuid('supplier_id').notNullable().references('suppliers.id');
    t.string('currency', 3).notNullable().references('currencies.code');
    t.date('date').notNullable();
    t.string('entry_type', 32).notNullable();
    t.string('doc_type', 16).notNullable();
    t.uuid('doc_id').notNullable();
    t.string('doc_number', 32).notNullable();
    t.decimal('amount', 20, 4).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['company_id', 'supplier_id', 'currency', 'date']);
    t.unique(['doc_type', 'doc_id', 'entry_type']);
  });

  await knex.schema.createTable('audit_logs', (t) => {
    t.bigIncrements('id');
    t.string('entity', 32).notNullable();
    t.uuid('entity_id').notNullable();
    t.string('action').notNullable();
    t.text('note').notNullable().defaultTo('');
    t.uuid('actor_id').references('users.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['entity', 'entity_id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  for (const t of [
    'audit_logs', 'supplier_ledger_entries', 'payment_allocations', 'cash_transactions', 'purchase_lines', 'purchases',
    'purchase_order_lines', 'purchase_orders', 'document_counters', 'cash_accounts', 'warehouses', 'products',
    'suppliers', 'user_companies', 'users', 'companies', 'currencies',
  ]) {
    await knex.schema.dropTableIfExists(t);
  }
}
