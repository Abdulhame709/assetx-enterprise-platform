# التدفق الذكي لجرد المواقع — P1-1

- **التاريخ:** 2026-12-02
- **الفرع:** `feat/production-release-readiness`
- **المرجع:** [خارطة الإكمال](./Platform-Completion-Roadmap-2026-12-01.md) · [مواصفات الجرد الميداني](./Field-Inventory-Location-Workflow-Spec.md) · [مواصفات المساعد الذكي](./AI-Assisted-Location-Inventory-Implementation-Spec.md)

---

## 1. الهدف

تحويل الجرد من قائمة مسطّحة إلى عمل يبدأ من **موقع العمل**: يرى الفريق الأصول المتوقعة في الموقع ونسله، يسجّل ما وجده، ويحصل على:

- قائمة مستقلة لما لم يُجرّد بعد.
- تحذير عند وجود أصل مشابه/مكرر.
- تنبيه عند العثور على الأصل في موقع مختلف، مع سبب الاقتراح.
- اقتراح نقل **معلّق** مرتبط بسجل الجرد والدورة، لا يغيّر موقع الأصل تلقائيًا.

المساعد الذكي (L1) يشرح النتائج فقط، ولا يعدّل أي بيانات.

## 2. قرارات التصميم

| القرار | السبب |
| --- | --- |
| حفظ نطاق الدورة (`scope_location_id` / `scope_category_id` / `include_descendants` / `scope_all`) | استرجاع موقع العمل الذي أُنشئت به اللقطة دون الاعتماد على الذاكرة المحلية |
| إعادة استخدام `asset_movements` ككيان النقل الوحيد | لا جدول اقتراحات موازٍ؛ دورة الاعتماد نفسها |
| ربط الحركة بـ `inventory_cycle_id` و`inventory_record_id` | تتبّع الاقتراح إلى العدّ الذي أنشأه |
| فهرس فريد جزئي على `(tenant_id, inventory_record_id)` | منع تكرار الاقتراح عند إعادة المحاولة أو المزامنة دون اتصال |
| افتراض `actual_location_id = expected_location_id` عند غياب الحقل | «موجود هنا» يجب أن يُحسب مطابقًا لا منقولًا |
| `propose_transfer` داخل دفعة المزامنة | إنشاء العدّ والاقتراح معًا دون اتصال |
| الذكاء الاصطناعي اختياري مع نتيجة حتمية دائمًا | لا يعطّل الجرد عند غياب مزوّد النموذج |

## 3. قاعدة البيانات — الترحيل `021_inventory_location_workflow.sql`

- `inventory_cycles`: أعمدة `scope_location_id`، `scope_category_id`، `include_descendants`، `scope_all`.
  - الدورات القائمة تأخذ `scope_all = true` بما يطابق سلوكها التاريخي (لقطة لكل الأصول النشطة).
- فهارس قائمة العمل:
  - `idx_inventory_records_cycle_location (tenant_id, cycle_id, expected_location_id)`
  - `idx_inventory_records_cycle_actual_location (tenant_id, cycle_id, actual_location_id)`
- ربط الحركة:
  - `asset_movements.inventory_cycle_id` → `inventory_cycles(id)` عند الحذف `SET NULL`.
  - `asset_movements.inventory_record_id` → `inventory_records(id)` عند الحذف `SET NULL`.
  - `idx_movements_inventory_record_unique` فريد جزئي حيث `inventory_record_id IS NOT NULL`.
  - `idx_movements_inventory_cycle` لتجميع اقتراحات الدورة.
- الترحيل إضافي بالكامل، وطُبّق محليًا وسُجّل في `schema_migrations`.

## 4. الباكند

### 4.1 نقاط API

| الطريقة | المسار | الصلاحية | الوظيفة |
| --- | --- | --- | --- |
| `GET` | `/inventory/cycles/:id/locations` | `inventory.view` | توزيع الأصول المتوقعة/المجرّدة/غير المجرّدة/المنقولة لكل موقع مع `path` |
| `GET` | `/inventory/cycles/:id/worklist?location_id=&include_children=` | `inventory.view` | قائمة عمل الموقع (شامل النسل افتراضيًا) + قائمة مستقلة لغير المجرّدة |
| `GET` | `/inventory/cycles/:id/duplicates?asset_id=&location_id=&threshold=` | `inventory.view` | تحذير تشابه/تكرار للقراءة فقط مع أسباب المطابقة |
| `GET` | `/inventory/cycles/:id/transfer-proposals` | `inventory.view` | اقتراحات النقل المنشأة من الدورة |
| `GET` | `/inventory/cycles/:id/insights` | `inventory.view` + `ai.use` | ملخص تفسيري حتمي، ويُحسّن بالنموذج عند توفره |
| `POST` | `/inventory/records/:id/transfer-proposal` | `movement.create` | إنشاء/إرجاع اقتراح نقل معلّق مرتبط بالسجل |

كما أصبح `GET /inventory/cycles/:id/location-suggestions` يتطلب `inventory.view` و`ai.use` معًا.

### 4.2 دلالات المزامنة

- `records.sync` و`records.update` يطبّقان الآن نفس قاعدة `record`:
  - غياب `actual_location_id` مع وجود `actual_quantity` = «وُجد في الموقع المتوقع».
  - `null` صريح يبقى مسحًا متعمدًا.
  - السجل الذي له موقع فعلي مسبق لا يُمسّ عند تعديل الكمية فقط.
- `propose_transfer: true` في حمولة المزامنة:
  - يطبّق العدّ أولًا.
  - ثم ينشئ اقتراح نقل معلّقًا مرتبطًا بالدورة والسجل.
  - فشل الاقتراح لا يُفقد العدّ؛ تُعاد حالة الاقتراح في `proposal` داخل نتيجة المزامنة (`created` / `replayed` / `skipped` / `failed` مع `code`).

### 4.3 ثوابت اقتراح النقل

- لا يُنشأ إلا إذا كان السجل مجرّدًا وله موقع فعلي مختلف عن المتوقع.
- `from_location_id` = الموقع المتوقع، `to_location_id` = الموقع المرصود.
- الحركة تبقى `pending`؛ لا يتغير `assets.location_id` حتى يعتمدها المخوّل.
- إعادة الطلب لنفس السجل تُرجع الحركة نفسها (`replayed: true`) بفضل الفهرس الفريد.

## 5. الويب

في `web/src/app/(dashboard)/inventory/[id]/page.tsx`:

- اختيار **موقع العمل** من قائمة المواقع المتوقعة مع عدّاد `مجرّد/متوقع`.
- مفتاح **تضمين المواقع الفرعية** (يعتمد على `path` نفسه المستخدم في الباكند).
- مفتاح **غير المجرّدة فقط** وعداد `المعروض/الإجمالي`.
- زر **تفسير الفروقات** يعرض الملخص والنتائج والتحذيرات مع شارة المصدر (قواعد حتمية أو نموذج).
- زر اقتراح النقل لسجل «منقول» يستدعي `POST /inventory/records/:id/transfer-proposal` بدل إنشاء حركة عامة، فيظهر الربط بالسجل.

## 6. الجوال

- شاشة قائمة العمل:
  - شريط مواقع مشتق من اللقطة المحفوظة (يعمل دون اتصال).
  - مفتاح «غير المجرّدة فقط».
  - إظهار الموقع المتوقع والموقع المرصود عند الاختلاف.
  - إصلاح «موجود هنا» ليرسل `actual_location_id = expected_location_id`.
- شاشة تحديد الموقع الفعلي:
  - تحفظ العدّ والاقتراح في طابور واحد مع `propose_transfer: true`.
  - لا تستدعي الشبكة مباشرة؛ يُنشأ الاقتراح عند المزامنة، لذلك يعمل دون اتصال.
  - الرسالة توضح أن الاعتماد عبر الويب وأن موقع الأصل لم يتغير.

## 7. الذكاء الاصطناعي (L1)

- `InventoryInsightService` يبني الأدلة من `getSummary` و`getLocationBreakdown`.
- النتيجة الحتمية متاحة دائمًا (`provider = assetx-rules`).
- عند توفر مزوّد نصي، يُطلب JSON صارم ويُدمج فقط بعد التحقق من الشكل؛ أي فشل يعود للنتيجة الحتمية.
- يُسجّل `AI_INVENTORY_EXPLANATION_GENERATED` في التدقيق، ولا تُنشأ حركات أو تعديلات.

## 8. الاختبارات

- `backend/test/inventory-location-workflow.integration.spec.ts` — 7 اختبارات:
  1. حفظ نطاق الدورة.
  2. قائمة العمل حسب الموقع + قائمة غير المجرّدة.
  3. توزيع المواقع مع `path`.
  4. افتراض الموقع المتوقع عند المزامنة (نتيجة `matched`).
  5. اقتراح نقل معلّق مرتبط + عدم تغيير الأصل + منع التكرار.
  6. إنشاء الاقتراح داخل دفعة المزامنة (`propose_transfer`).
  7. تحذير التشابه/التكرار.
- فحوص الويب: `i18n.coverage` تغطي مفاتيح الواجهة وأحداث التدقيق ورموز أخطاء الباكند الجديدة.
- `tsc` للباكند والويب والجوال، وESLint بلا أخطاء.

## 9. حدود معروفة

- لوحة `inventory_team` ما زالت بلا خدمة/واجهة؛ الأدوار تُدار عبر صلاحيات المستخدم.
- تحذير التكرار يقرأ حتى 5000 أصل لكل استدعاء؛ مناسب للجهات الحالية، ويحتاج فهرسة/بحث متجهي عند تضخم البيانات.
- إنشاء الاقتراح يعتمد على مزامنة الجهاز؛ الويب ينشئه فورًا عند الطلب.
- لا تُطبّق الحركة تلقائيًا في أي مسار؛ الاعتماد يبقى عبر `movement.approve`.
