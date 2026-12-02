/**
 * Regression: the request-body parameter must not emit the imported `@Body`
 * decorator as its metatype. The global ValidationPipe (whitelist +
 * forbidNonWhitelisted) would then validate the decorator function as a DTO and
 * reject every property — which is exactly what happened when the local type
 * alias was named `Body`.
 */
import 'reflect-metadata';
import { Body, BadRequestException } from '@nestjs/common';
import { FieldInventoryPlanController, planOrientation } from '../src/api/field-inventory/field-inventory-plan.controller';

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

describe('FieldInventoryPlanController — print orientation', () => {
  it('accepts portrait, landscape and auto', () => {
    expect(planOrientation('portrait')).toBe('portrait');
    expect(planOrientation('landscape')).toBe('landscape');
    expect(planOrientation('auto')).toBe('auto');
  });

  it('keeps the tenant default when the query parameter is absent', () => {
    expect(planOrientation(undefined)).toBeUndefined();
  });

  it('rejects unknown values instead of printing the wrong layout', () => {
    expect(() => planOrientation('sideways')).toThrow(BadRequestException);
  });
});
