-- AssetX Enterprise Platform — translate default notification templates
-- Migration ID: 030_translate_default_notification_templates
--
-- Earlier seeds inserted English-only notification templates on an Arabic-first
-- platform. Translate the built-in defaults to Arabic. Only rows that still
-- contain the exact original English text are updated, so tenant customizations
-- are preserved.

WITH defaults(name, old_subject, old_body, new_subject, new_body) AS (
  VALUES
    ('inventory_assigned',  'Inventory Campaign Assigned', 'You have been assigned to inventory campaign {{cycle}}.', 'تكليف بجرد مخزون', 'تم تكليفك بجرد حملة {{cycle}}.'),
    ('inventory_completed', 'Inventory Campaign Completed', 'Campaign {{cycle}} has been completed.',                 'اكتمال جرد المخزون', 'اكتملت حملة الجرد {{cycle}}.'),
    ('approval_required',   'Approval Required', 'Action {{action}} requires your approval.',                         'مطلوب موافقة', 'الإجراء {{action}} يتطلب موافقتك.'),
    ('asset_transferred',   'Asset Transferred', 'Asset {{asset_name}} has been transferred.',                       'نقل أصل', 'تم نقل الأصل {{asset_name}}.'),
    ('asset_created',       'Asset Created', 'Asset {{asset_name}} has been created.',                                'إنشاء أصل', 'تم إنشاء الأصل {{asset_name}}.'),
    ('asset_status_changed','Asset Status Changed', 'Asset {{asset_name}} status changed to {{status_name}}.',       'تغيير حالة أصل', 'تغيّرت حالة الأصل {{asset_name}} إلى {{status_name}}.'),
    ('compliance_warning',  'Compliance Warning', 'Compliance warning: {{check}} count {{count}}.',                  'تحذير امتثال', 'تحذير امتثال: {{check}} — العدد {{count}}.')
)
UPDATE notification_templates nt
SET subject = d.new_subject,
    body = d.new_body
FROM defaults d
WHERE nt.name = d.name
  AND nt.subject = d.old_subject
  AND nt.body = d.old_body;
