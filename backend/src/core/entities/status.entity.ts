/**
 * Status entity — asset status master data (ENT-STATUS).
 * Reference: Data Dictionary (DOC-24) TB-STATUS · AAB §13.9 (StatusColor)
 * `code` and `description` were added by 022_wpf_missing_fields (WPF parity).
 */
export interface Status {
  id: string;
  tenant_id: string;
  name: string;
  color: string | null; // hex color (StatusColor)
  code: string | null;
  description: string | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}
