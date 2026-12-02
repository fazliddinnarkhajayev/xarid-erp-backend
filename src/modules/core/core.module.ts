import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { NumberingService } from './numbering.service';
import { LedgerService } from './ledger.service';
import { RegistryService } from './registry.service';

/** Barcha domen modullari ishlatadigan umumiy servislar: audit, hujjat raqamlash, ta’minotchi ledger’i, valyuta/birlik reestri. */
@Global()
@Module({
  providers: [AuditService, NumberingService, LedgerService, RegistryService],
  exports: [AuditService, NumberingService, LedgerService, RegistryService],
})
export class CoreModule {}
