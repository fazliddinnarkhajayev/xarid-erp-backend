import { PipeTransform } from '@nestjs/common';
import { ZodSchema } from 'zod';
import { BusinessException } from '../errors/business.exception';

export class ZodValidationPipe<T> implements PipeTransform {
  constructor(private readonly schema: ZodSchema<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value);
    if (r.success) return r.data;
    const issue = r.error.issues[0];
    throw new BusinessException('VALIDATION', issue.message, issue.path.join('.') || undefined);
  }
}
