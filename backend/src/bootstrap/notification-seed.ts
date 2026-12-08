/**
 * Notification template seed — inserts the notification templates used by the
 * NotificationService event→template mapping. Reuses notification_templates table.
 */
import { DatabasePort } from '../core/ports/database.port';

const TEMPLATES: Array<{ name: string; subject: string; body: string }> = [
  { name: 'inventory_assigned', subject: 'تكليف بجرد مخزون', body: 'تم تكليفك بجرد حملة {{cycle}}.' },
  { name: 'inventory_completed', subject: 'اكتمال جرد المخزون', body: 'اكتملت حملة الجرد {{cycle}}.' },
  { name: 'approval_required', subject: 'مطلوب موافقة', body: 'الإجراء {{action}} يتطلب موافقتك.' },
  { name: 'asset_transferred', subject: 'نقل أصل', body: 'تم نقل الأصل {{asset_name}}.' },
  { name: 'asset_created', subject: 'إنشاء أصل', body: 'تم إنشاء الأصل {{asset_name}}.' },
  { name: 'asset_status_changed', subject: 'تغيير حالة أصل', body: 'تغيّرت حالة الأصل {{asset_name}} إلى {{status_name}}.' },
  { name: 'compliance_warning', subject: 'تحذير امتثال', body: 'تحذير امتثال: {{check}} — العدد {{count}}.' },
];

export async function seedNotificationTemplates(db: DatabasePort, tenantId: string): Promise<void> {
  for (const t of TEMPLATES) {
    await db.query(
      `INSERT INTO notification_templates (tenant_id, name, subject, body)
       SELECT $1, $2, $3, $4
       WHERE NOT EXISTS (
         SELECT 1 FROM notification_templates WHERE tenant_id = $1 AND name = $2
       )`,
      [tenantId, t.name, t.subject, t.body],
    );
  }
}
