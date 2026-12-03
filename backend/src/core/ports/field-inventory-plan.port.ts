/**
 * Field inventory plan persistence port (Clean Architecture).
 */
import {
  ApproveFieldInventoryPlanInput,
  CreateFieldInventoryPlanInput,
  FieldInventoryLocationCount,
  FieldInventoryPlan,
  UpdateFieldInventoryPlanInput,
} from '../entities/field-inventory-plan.entity';

export interface FieldInventoryPlanPort {
  list(tenantId: string): Promise<FieldInventoryPlan[]>;
  /** Plans approved into one annual cycle (newest first). */
  listByCycle(tenantId: string, cycleId: string): Promise<FieldInventoryPlan[]>;
  findById(id: string, tenantId: string): Promise<FieldInventoryPlan | null>;
  create(input: CreateFieldInventoryPlanInput): Promise<FieldInventoryPlan>;
  update(id: string, tenantId: string, patch: UpdateFieldInventoryPlanInput): Promise<FieldInventoryPlan | null>;
  /** Mark the plan approved into a cycle; returns null when it is not found. */
  approve(id: string, tenantId: string, input: ApproveFieldInventoryPlanInput): Promise<FieldInventoryPlan | null>;
  remove(id: string, tenantId: string): Promise<boolean>;
  /** Per-location direct/total asset counts for the selected locations. */
  countAssets(tenantId: string, locationIds: string[], includeSubLocations: boolean): Promise<FieldInventoryLocationCount[]>;
}
