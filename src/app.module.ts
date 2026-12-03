import { Controller, Get, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { Knex } from 'knex';
import { DatabaseModule, InjectKnex } from './database/database.module';
import { AuthGuard } from './common/guards/auth.guard';
import { AllExceptionsFilter } from './common/errors/http-exception.filter';
import { Public } from './common/decorators/auth.decorators';
import { CoreModule } from './modules/core/core.module';
import { AuthModule } from './modules/auth/auth.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { UsersModule } from './modules/users/users.module';
import { RolesModule } from './modules/roles/roles.module';
import { ReferencesModule } from './modules/references/references.module';
import { SuppliersModule } from './modules/suppliers/suppliers.module';
import { ClientsModule } from './modules/clients/clients.module';
import { ProductsModule } from './modules/products/products.module';
import { PurchaseOrdersModule } from './modules/purchase-orders/purchase-orders.module';
import { PurchasesModule } from './modules/purchases/purchases.module';
import { CashModule } from './modules/cash/cash.module';
import { PurchaseExpensesModule } from './modules/purchase-expenses/purchase-expenses.module';
import { ReportsModule } from './modules/reports/reports.module';

@Controller('health')
class HealthController {
  constructor(@InjectKnex() private readonly db: Knex) {}
  @Public()
  @Get()
  async health() {
    await this.db.raw('select 1');
    return { status: 'ok' };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: process.env.JWT_SECRET || 'dev-secret-change-me',
        signOptions: { expiresIn: (process.env.JWT_EXPIRES_IN || '12h') as any },
      }),
    }),
    DatabaseModule,
    CoreModule,
    AuthModule,
    CompaniesModule,
    UsersModule,
    RolesModule,
    ReferencesModule,
    SuppliersModule,
    ClientsModule,
    ProductsModule,
    PurchaseOrdersModule,
    PurchasesModule,
    CashModule,
    PurchaseExpensesModule,
    ReportsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
