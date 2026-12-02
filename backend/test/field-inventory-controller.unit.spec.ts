/**
 * Regression: the request-body parameter must not emit the imported `@Body`
 * decorator as its metatype. The global ValidationPipe (whitelist +
 * forbidNonWhitelisted) would then validate the decorator function as a DTO and
 * reject every property — which is exactly what happened when the local type
 * alias was named `Body`.
 */
import 'reflect-metadata';
import { Body } from '@nestjs/common';
import { FieldInventoryPlanController } from '../src/api/field-inventory/field-inventory-plan.controller';

describe('FieldInventoryPlanController — request body metadata', () => {
  it.each(['counts', 'create', 'update'])('%s() receives a plain object body', (method) => {
    const types: unknown[] = Reflect.getMetadata(
      'design:paramtypes',
      FieldInventoryPlanController.prototype,
      method,
    );
    expect(Array.isArray(types)).toBe(true);
    expect(types).not.toContain(Body);
    expect(types).toContain(Object);
  });
});
