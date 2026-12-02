/**
 * Master-data request DTOs (Location/Category/Model/Employee).
 * Reference: API Spec (DOC-10) · FRS
 */

// Location
export interface CreateLocationDto {
  parent_id?: string;
  name: string;
  location_type?: string;
  responsible_person?: string;
  contact_info?: string;
  description?: string;
}
export interface UpdateLocationDto {
  name?: string;
  location_type?: string;
  responsible_person?: string;
  contact_info?: string;
  description?: string;
}

// Configurable location-type catalog
export interface CreateLocationTypeDto {
  code: string;
  name_ar: string;
  name_en?: string;
  icon_key?: string;
  sort_order?: number;
}
export interface UpdateLocationTypeDto {
  name_ar?: string;
  name_en?: string | null;
  icon_key?: string;
  sort_order?: number;
  is_active?: boolean;
}

// Category
export interface CreateCategoryDto {
  parent_id?: string;
  name: string;
  code?: string;
}
export interface UpdateCategoryDto {
  name?: string;
  parent_id?: string;
  code?: string;
}

// Status (asset status master data — `statuses` table; 022 adds code/description)
export interface CreateStatusDto {
  name: string;
  color?: string;
  code?: string;
  description?: string;
}
export interface UpdateStatusDto {
  name?: string;
  color?: string;
  code?: string;
  description?: string;
}

// Model
export interface CreateModelDto {
  category_id?: string;
  sub_type_id?: string;
  name: string;
  manufacturer?: string;
  supplier?: string;
  description?: string;
  code?: string;
}
export interface UpdateModelDto {
  name?: string;
  category_id?: string;
  sub_type_id?: string;
  manufacturer?: string;
  supplier?: string;
  description?: string;
  code?: string;
}

// Employee
export interface CreateEmployeeDto {
  name: string;
  department?: string;
  phone?: string;
  email?: string;
  job_title?: string;
  employee_code?: string;
}
export interface UpdateEmployeeDto {
  name?: string;
  department?: string;
  phone?: string;
  email?: string;
  job_title?: string;
  employee_code?: string;
}
