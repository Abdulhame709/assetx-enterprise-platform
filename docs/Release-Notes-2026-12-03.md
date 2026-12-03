# ملاحظات إصدار AssetX — 2026-12-03

- **الوسم:** `v2026.12.03`
- **الفرع:** `main`
- **النطاق:** الجرد الميداني (Phase 3) + صلاحيات فريق الجرد + أدوات تشغيل

---

## 1. جديد هذه النسخة

### خطة الجرد الميداني — Phase 3

- حفظ تنسيق الطباعة **مع كل خطة** في عمود `presentation` (JSONB):
  - ترتيب الأعمدة وظهورها/إخفاؤها (سحب أو أسهم).
  - ارتفاع الصف: `compact` / `normal` / `tall`.
  - أسطر لكل صفحة (`0` = حسب سعة الورقة، والحد الأقصى 50).
  - سطر الإجماليات.
  - اتجاه محفوظ: `auto` / `portrait` / `landscape`.
- اختيار اتجاه الطلب يسبق المحفوظ، ثم المحفوظ، ثم إعداد المؤسسة/مصمم التقارير.
- `hidden_columns` يبقى متزامنًا، والخطط القديمة تُقرأ بلا backfill.
- رفض التنسيق غير الصالح بـ`FIELD_INVENTORY_PRESENTATION_INVALID` بدل طباعة صفحة فارغة.
- **معاينة PDF** تعرض الملف الفعلي داخل iframe، فالمعاينة = الطباعة.

### الصلاحيات

- دور `Inventory Team` يحصل على `inventory.create` و`export.inventory` إضافة إلى `inventory.view` (الترحيل `024`)، مع رفع `permission_version`.

### أدوات التشغيل

- `ops/uat/field-inventory-uat.js`: قبول ميداني آلي (17 فحصًا).
- `ops/load/smoke.js`: حمل دخان + فحص 429.
- `ops/monitoring/check-endpoints.js` + `.github/workflows/uptime.yml`: مراقبة كل 15 دقيقة من GitHub.
- `backend/scripts/backup-posture.js`: فحص جاهزية PITR/الأرشفة.
- `ops/production/rotate-jwt-secrets.js`: تدوير أسرار Vercel دون طباعتها.
- `scripts/backup-neon.ps1` + `scripts/backup-neon.cmd`: نسخة احتياطية عند الطلب من Neon (ليست يومية)، مع تحقق `pg_restore` واحتفاظ بآخر 10 نسخ.
- `scripts/db-restore-check.ps1`: صار يدعم `-AdminPassword` للتشغيل غير التفاعلي.

### البيانات الفعلية في الإنتاج

- نُقلت بيانات المستأجر الحقيقي من قاعدة `assetx` المحلية إلى Neon: **273 موقعًا، 1984 أصلًا (1968 نشطًا)، 90 موظفًا، 89 فئة، 18 حالة، 4 حركات**.
- نُقل اسم المؤسسة والشعار وإعدادات التقارير، وأُخذت نسخة Neon قبل النقل.

---

## 2. قاعدة البيانات

| الترحيل | المحتوى | الحالة على Neon |
| --- | --- | --- |
| `024_inventory_team_field_permissions.sql` | منح صلاحيات فريق الجرد + رفع `permission_version` | ✅ مطبَّق |
| `025_field_inventory_plan_presentation.sql` | `presentation jsonb NOT NULL DEFAULT '{}'` + قيد كونه كائنًا | ✅ مطبَّق |

الترحيلان إضافيان فقط: لا حذف ولا تعديل لبيانات قائمة.

---

## 3. التحقق

- باكند: 259 اختبار وحدة + 367 اختبار تكامل + e2e ناجحة في CI.
- ويب: 136 اختبار Vitest، و`tsc --noEmit`، و`next build` ناجح.
- UAT إنتاجي بهوية فريق الجرد: 17 فحصًا ناجحًا على `https://assetx-api-five.vercel.app`.
- حمل دخان محلي: 40 طلبًا/تزامن 10، p95 = 988ms، صفر أخطاء، 429 في 7/12.
- استعادة نسخة احتياطية: طابقت كل الجداول (1984 أصلًا، 273 موقعًا، 17212 حدث تدقيق).
- مراقبة GitHub: تشغيل يدوي ناجح.

---

## 4. الرجوع (Rollback)

1. **الويب/الباكند:** أعد نشر الوسم السابق من لوحة Vercel/Netlify أو `git revert` للالتزام ثم push.
2. **قاعدة البيانات:** الترحيلان إضافيان، فلا يلزم رجوعهما لعمل النسخة السابقة. للتنظيف الاختياري:
   ```sql
   ALTER TABLE field_inventory_plans DROP COLUMN IF EXISTS presentation;
   DELETE FROM role_permissions rp
   USING roles r, permissions p
   WHERE rp.role_id = r.id AND rp.permission_id = p.id
     AND r.name = 'Inventory Team'
     AND p.module_name IN ('inventory.create', 'export.inventory');
   ```
3. **الجلسات:** أي تدوير لأسرار JWT يُبطل الجلسات الحالية؛ أعد تسجيل الدخول بعد النشر.

> لم يُجرَّب الرجوع على بيئة staging في هذه الجولة؛ يبقى بند G9 مفتوحًا جزئيًا حتى تجربته هناك.
