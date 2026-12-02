/**
 * Field inventory plan persistence port (Clean Architecture).
 */
import {
  CreateFieldInventoryPlanInput,
  FieldInventoryLocationCount,
  FieldInventoryPlan,
  UpdateFieldInventoryPlanInput,
} from '../entities/field-inventory-plan.entity';

export interface FieldInventoryPlanPort {
  list(tenantId: string): Promise<FieldInventoryPlan[]>;
  findById(id: string, tenantId: string): Promise<FieldInventoryPlan | null>;
  create(input: CreateFieldInventoryPlanInput): Promise<FieldInventoryPlan>;
  update(id: string, tenantId: string, patch: UpdateFieldInventoryPlanInput): Promise<FieldInventoryPlan | null>;
  remove(id: string, tenantId: string): Promise<boolean>;
  /** Per-location direct/total asset counts for the selected locations. */
  countAssets(tenantId: string, locationIds: string[], includeSubLocations: boolean): Promise<FieldInventoryLocationCount[]>;
}
