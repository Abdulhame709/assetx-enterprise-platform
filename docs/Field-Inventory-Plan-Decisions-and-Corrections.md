# ملحق قرارات وتصحيحات — «خطة الجرد الميداني حسب الموقع»

**التاريخ:** 2026-12-02 (تحديث Phase 3: 2026-12-03)
**الحالة:** مرجع ملزم — v1 وPhase 3 منفَّذان (انظر §8 و§10)
**الوثيقة المصدر:** `Field Inventory by Actual Location` (النسخة الإنجليزية، 9 صفحات)
**النطاق:** تصحيح ما ورد في الوثيقة مقابل الكود الفعلي، وتثبيت القرارات، وتحديد ما يدخل v1 وما يُؤجَّل.

> هذا الملحق لا يغيّر أي بيانات ولا يعدّل أي كود. هو مرجع للتخطيط والتنفيذ.

---

## 1. ملخص القرار

| # | القرار | الأثر |
| --- | --- | --- |
| D1 | **v1 = خطة + اختيار مواقع متعددة + طباعة بالنموذج الحالي.** محرر السحب (Phase 3) يُنفَّذ كتغيير مستقل لاحقًا. | تسليم قيمة ميدانية سريعة دون تعليقها على أكبر جزء وأكثره تكلفة. |
| D2 | فلتر جديد `location_ids` **مطابقة تامة** افتراضيًا، مع `include_sub_locations` اختياري. دلالة `location_id` والنطاق «من → إلى» **لا تتغير**. | لا كسر للتقارير الحالية، ويحقق «الفروع غير مشمولة افتراضيًا». |
| D3 | التجميع حسب الموقع يستخدم **Bands الموجودة**، ويُوسَّع نص الشريط ليشمل المسار الكامل والعدد. | لا إعادة بناء لمحرك التقرير. |
| D4 | أعمدة الخطة = أعمدة `inventory-form` في الكتالوج، والافتراضي هو **defaults النموذج الحالية (11 عمودًا)لتطابق ما يُطبع اليوم**، مع إمكانية إظهار/إخفاء أي عمود من الـ15. | «كما يُطبع اليوم» و«كل الأعمدة» لا يتعارضان. |
| D5 | الصفوف الفارغة **عالمية** بعد آخر أصل، بحد 500، كما هي الآن. لا حقل `blank_rows` لكل موقع في v1. | لا تغيير في الـpipeline ولا في المولدات الثلاثة. |
| D6 | تنسيق الطباعة في v1 من **إعدادات التقرير الحالية** (عروض/أعمدة/اتجاه). حفظ تنسيق لكل قالب يُؤجَّل إلى Phase 3 مع نموذج `presentation` واضح. لا `template_id` في v1. | لا جدول ثالث ولا FK بلا مرجع. |
| D7 | الصلاحيات: إعادة استخدام `inventory.view` (قراءة/معاينة/عدّادات)، `inventory.create` (إنشاء/تعديل/حذف)، `export.inventory` (طباعة/تصدير). | لا ترحيل لكتالوج الصلاحيات ولا منح أدوار جديد. |
| D8 | الجدولان الجديدان يحملان `tenant_id`، مع `ENABLE RLS` وأربع سياسات و`GRANT` لكل جدول. | عزل مستأجرين فعلي، لا اعتماد على سياسات 001. |
| D9 | تُحفظ `path_snapshot` عند الحفظ لكشف **نقل الموقع**، ويُكشف التعطيل عبر `is_active=false`. | تحذير دقيق عند فتح خطة قديمة دون تجميد البيانات. |
| D10 | المسودة تُحفظ **محليًا في المتصفح**، والحفظ على السيرفر صريح. الحالة `draft → ready` عند الحفظ الصالح؛ `printed` محجوزة للمستقبل. | لا تعقيد تعارضات ولا كتابة خلفية. |
| D11 | سقف الخطة **2000 أصل** افتراضيًا (قابل للضبط بـ`FIELD_INVENTORY_MAX_ASSETS`)، ورفض واضح فوقه. لا تقسيم ملفات في v1. | حماية من تجاوز حد Vercel (60 ثانية) دون ميزة جديدة كاملة. |
| D12 | كل نصوص الواجهة تمر عبر **i18n (ar/en)**، لا نصوص إنجليزية فقط. | توافق مع التطبيق ثنائي اللغة. |
| D13 | الخطة **ليست دورة جرد**: لا snapshot ولا تغيير حالة أصول، وتبقى منفصلة عن `/inventory`. يوضح ذلك نص في الصفحة. | منع الالتباس مع دورة الجرد القائمة. |
| D14 | معاينة v1 = عدّادات لكل موقع + جدول ملخص، والطباعة تُنتج PDF من نفس محرك التقرير. **المطابقة الحرفية بكسل-بكسل بين HTML وPDF تُؤجَّل إلى Phase 3** (PDF-as-preview). | تعريف صادق لحدود v1 بدل ادعاء تطابق غير موجود. |

> **تحديث 2026-12-03:** D1 وD6 وD14 وصفت تأجيل Phase 3 وقت تثبيت v1. نُفِّذت Phase 3 لاحقًا بطلب المالك: `presentation` محفوظ لكل خطة، ترتيب أعمدة بالسحب/الأسهم، ارتفاع صف، أسطر لكل صفحة، إجمالي، اتجاه محفوظ، ومعاينة تعرض ملف PDF الفعلي. القرارات تبقى صحيحة تاريخيًا، ولا يزال `template_id` خارج النطاق.

---

## 2. تصحيحات على الوثيقة المصدر

| # | ما ورد | التصحيح | الدليل |
| --- | --- | --- | --- |
| C1 | `ReportTemplate` يحتوي `columnWidths` وثلاثة أحجام خطوط | لا يوجد `columnWidths` في الكيان. `titleSize/bodySize/tableSize/footerSize` مستخدمة، و`headingSize` معرّف **غير مستخدم** في مولد PDF | `backend/src/core/entities/report-template.entity.ts`، `backend/src/infrastructure/export/pdf.generator.ts` |
| C2 | قوالب النسب القديمة «تفتح وتعمل كما هي» | `report_templates` تخزن `definition` (أعمدة/فلاتر/ترتيب/تجميع) ولا تخزن تنسيقًا. النسب في `settings.report_designer` لكل مستأجر/تقرير | `db/migrations/010_report_templates.sql`، `settings.service.ts` |
| C3 | الاستعلام عبر `LTREE` | العمود `path` نصي (LTREE-compatible)، والكود يستخدم مطابقة البادئة `LIKE` | `db/migrations/001_init.sql`، `asset.repository.ts` |
| C4 | «الفروع غير مشمولة افتراضيًا» | فلتر `location_id` الحالي **يضم الفروع دائمًا**، والنطاق يضم الطرفين والفروع | `asset.repository.ts` |
| C5 | التجميع حسب الموقع ميزة جديدة | موجود أصلًا Bands في PDF/Excel/المعاينة، وبلا فاصل صفحات. النص الحالي «اسم مُزاح + عدّاد» وليس «اسم + مسار + عدّاد» | `report-groups.ts`، `export-pipeline.service.ts`، `pdf.generator.ts` |
| C6 | «كل أعمدة النموذج افتراضيًا» | نموذج `inventory-form` يعرض **11 من 15** عمودًا افتراضيًا | `report-catalog.ts` |
| C7 | «جدولان فقط ولا ترحيل آخر» | حفظ التنسيق لكل قالب يحتاج حقل `presentation` (ترحيل ثالث) أو حشوًا في JSON. لذلك أُجّل إلى Phase 3 | هذا الملحق، D6 |
| C8 | `template_id` في جدول الخطة | لا يوجد جدول لكيان `ReportTemplate`. أُزيل من v1 | D6 |
| C9 | الصلاحيات غير مذكورة | لا توجد `field_inventory.*`؛ أُعيد استخدام صلاحيات الجرد والتصدير | D7 |
| C10 | RLS «الحالي» | سياسات 001 على قائمة ثابتة؛ الجدولان الجديدان يحتاجان سياسات صريحة | `001_init.sql`، `012_location_types_catalog.sql` |
| C11 | «إذا حُذف الموقع أو نُقل» | الحذف ناعم (`is_active=false`)، والنقل يغيّر `path`؛ لذا تُحفظ `path_snapshot` | `location.repository.ts` |
| C12 | «UI labels English» | التطبيق ثنائي اللغة، والملحق يفرض i18n | D12 |
| C13 | حالة `printed` | لا يمكن كشف الطباعة الفعلية؛ `printed` محجوزة، والحالة العملية `draft/ready` | D10 |
| C14 | `include_sub_locations` + `include_descendants` لكل موقع | تكرار دلالي؛ v1 يعتمد **مفتاحًا عامًا واحدًا** في الخطة | D2/D5 |
| C15 | «الصفوف الفارغة لكل موقع» | الـpipeline يضيفها عالميًا في النهاية؛ v1 يبقيها عالمية | D5 |

---

## 3. النموذج البياناتي المعتمد (v1)

### 3.1 `field_inventory_plans`

| العمود | النوع | ملاحظات |
| --- | --- | --- |
| `id` | uuid PK | `gen_random_uuid()` |
| `tenant_id` | uuid NOT NULL | FK `tenants(id)` |
| `title` | text NOT NULL | 2–120 حرفًا |
| `planned_date` | date NOT NULL | يوم الزيارة |
| `include_sub_locations` | boolean NOT NULL DEFAULT false | المفتاح العام |
| `hidden_columns` | text[] NOT NULL DEFAULT '{}' | أعمدة مخفية فقط |
| `status` | text NOT NULL DEFAULT 'draft' | `draft|ready|printed` |
| `notes` | text NULL | ≤500 |
| `created_by` | uuid NULL | FK `users(id) ON DELETE SET NULL` |
| `created_at` / `updated_at` | timestamptz | trigger `set_updated_at()` |

قيود وفهارس: `UNIQUE (id, tenant_id)` لدعم FK المركّب، وفهرس `(tenant_id, planned_date DESC, created_at DESC)`.

### 3.2 `field_inventory_plan_locations`

| العمود | النوع | ملاحظات |
| --- | --- | --- |
| `tenant_id` | uuid NOT NULL | للـRLS |
| `plan_id` | uuid NOT NULL | FK مركّب `(plan_id, tenant_id)` → الخطة، `ON DELETE CASCADE` |
| `location_id` | uuid NOT NULL | FK `locations(id)`، `ON DELETE CASCADE` |
| `path_snapshot` | text NULL | لكشف النقل |
| `created_at` | timestamptz | |

المفتاح الأساسي: `(plan_id, location_id)` — يمنع تكرار الموقع. فهرس `(tenant_id, location_id)`.

**لا** يوجد `include_descendants` لكل صف، ولا `blank_rows` لكل صف، ولا `template_id` — بحسب D2/D5/D6.

---

## 4. عقد فلتر التصدير

يُضاف إلى `assets` و`inventory-form` فقط:

| المعامل | النوع | الدلالة |
| --- | --- | --- |
| `location_ids` | uuid[] (مفصولة بفواصل) | الأصول الموجودة **حرفيًا** في هذه المواقع عند `include_sub_locations=false` |
| `include_sub_locations` | boolean | عند `true` يضم كل الفروع (أي عمق) للمواقع المختارة |

قواعد:

- إذا وُجد `location_ids` فهو يسبق `location_id`/النطاق ولا يُدمج معه.
- `location_id` و`location_from_id/to_id` يحتفظان بدلالتهما الحالية تمامًا.
- الحد الأقصى 100 موقع في الطلب، وكلها UUID صحيحة، وكلها من نفس المستأجر.
- الفلتر يُطبَّق في `AssetRepository.search` و`searchAdvanced` بنفس SQL.

---

## 5. الصلاحيات والتدقيق

| العملية | الصلاحية |
| --- | --- |
| قائمة/قراءة/معاينة/عدّادات | `inventory.view` |
| إنشاء/تعديل/حذف خطة | `inventory.create` |
| طباعة/تصدير الخطة | `export.inventory` |

أحداث تدقيق جديدة: `FIELD_INVENTORY_PLAN_CREATED`، `FIELD_INVENTORY_PLAN_UPDATED`، `FIELD_INVENTORY_PLAN_DELETED`، `FIELD_INVENTORY_PLAN_EXPORTED`.

---

## 6. حدود v1 (ما لا يدخل)

> **تحديث 2026-12-03:** نُفِّذت Phase 3 لاحقًا بطلب صريح من المالك، فما يلي لم يعد خارج النطاق: محرر ترتيب الأعمدة بالسحب، وحفظ `presentation` لكل خطة، و`PDF-as-preview`. تبقّى خارج النطاق: `template_id`، وتقسيم الملفات تلقائيًا، والصفوف الفارغة لكل موقع، وحالة `printed` التلقائية، وصلاحيات `field_inventory.*` المستقلة.

- ~~محرر السحب وإعادة ترتيب الأعمدة وتغيير ارتفاع الصف (Phase 3).~~ ✅ منجز
- ~~حفظ تنسيق لكل قالب، وحقل `presentation`، و`template_id`.~~ حفظ `presentation` لكل خطة منجز؛ `template_id` ما زال خارج النطاق.
- ~~PDF-as-preview والمطابقة بكسل-بكسل.~~ ✅ المعاينة تعرض ملف PDF الفعلي (مطابقة تامة).
- تقسيم الملفات تلقائيًا عند تجاوز السقف.
- الصفوف الفارغة لكل موقع.
- حالة `printed` التلقائية.
- صلاحيات `field_inventory.*` المستقلة.

---

## 7. اختبارات القبول لـv1

1. خطة بتاريخ وموقعين: تُنشأ، تظهر في القائمة، وتُعاد بالتفاصيل.
2. `include_sub_locations=false`: التقرير يحتوي أصول الموقعين حرفيًا فقط، ولا أصول فروعهما.
3. `true`: يضم كل الفروع، والعدّاد الكلي يتغير فورًا.
4. موقع بلا أصول: يظهر بعدّاد 0 وتحذير، ولا يمنع الطباعة.
5. موقع معطّل أو منقول: يظهر تحذير عند فتح الخطة.
6. مستأجر آخر لا يرى الخطة ولا يطبعها (RLS).
7. عمود مخفي: لا يظهر في PDF/Excel، ويظهر عند إعادة إظهاره.
8. تجاوز السقف: رفض برسالة واضحة، دون ملف ناقص.
9. الطباعة تُنتج PDF متسقًا مع الأعمدة والاتجاه والتوقيعات الحالية.
10. لا تغيير في دلالة تقارير `location_id` والنطاق الحالية (اختبارات انحدار).

---

## 8. خطة المراحل بعد التثبيت

| المرحلة | المحتوى | الحالة |
| --- | --- | --- |
| 1 | الترحيل + الجدولان + الفلتر + الخدمة/الـAPI + الطباعة + الاختبارات | **منجزة** |
| 2 | تبويب الخطة + شجرة الاختيار + العدّادات + الحفظ + الطباعة | **منجزة** |
| 3 | محرر السحب وحفظ التنسيق لكل خطة + PDF-as-preview | **منجزة** (2026-12-03) |
| 4 | قبول ميداني ونشر | بعد 1 و2 (UAT المحلي منجز) |

---

## 9. مراجع

- `backend/src/application/export/providers/inventory-form-export.provider.ts`
- `backend/src/application/export/export-pipeline.service.ts`
- `backend/src/core/constants/report-groups.ts`
- `backend/src/infrastructure/export/pdf.generator.ts`
- `backend/src/infrastructure/repositories/asset.repository.ts`
- `backend/src/application/settings.service.ts`
- `backend/src/core/constants/report-catalog.ts`
- `db/migrations/001_init.sql`، `010_report_templates.sql`، `012_location_types_catalog.sql`

---

## 10. حالة التنفيذ (v1)

### 10.1 ما نُفِّذ

| الطبقة | الملف | المحتوى |
| --- | --- | --- |
| قاعدة البيانات | `db/migrations/023_field_inventory_plans.sql` | جدولا `field_inventory_plans` و`field_inventory_plan_locations`، قيود الطول والتاريخ، RLS، 4 سياسات لكل جدول، GRANT. |
| النطاق | `backend/src/core/entities/field-inventory-plan.entity.ts` | أنواع الخطة والموقع والعدادات. |
| العقد | `backend/src/core/ports/field-inventory-plan.port.ts` | CRUD + `countAssets`. |
| التخزين | `backend/src/infrastructure/repositories/field-inventory-plan.repository.ts` | CRUD، `path_snapshot`، `moved`، عدّ مباشر/كلي. |
| الخدمة | `backend/src/application/field-inventory-plan.service.ts` | تحقق، تحذيرات، سقف الأصول، تدقيق. |
| الـAPI | `backend/src/api/field-inventory/field-inventory-plan.controller.ts` | CRUD + `locations` + `counts` + `summary` + `preview` + `export`. |
| الفلتر | `backend/src/core/ports/asset.port.ts` · `asset.repository.ts` · `export.controller.ts` · `report-meta.service.ts` | `location_ids` + `include_sub_locations` في `search`/`searchAdvanced` وفي التصدير. |
| الويب | `web/src/features/field-inventory/*` · `web/src/app/(dashboard)/field-inventory/page.tsx` | تبويب مستقل، شجرة مواقع، عدّادات حية، تحذيرات، معاينة، طباعة/تصدير. |
| الترجمة | `web/src/lib/i18n.tsx` · `web/src/lib/api/errors.ts` | مفاتيح `fieldInventory.*` وأحداث التدقيق وأكواد الأخطاء بالعربية والإنجليزية. |

### 10.2 المسارات

| المسار | الصلاحية |
| --- | --- |
| `GET /field-inventory-plans` | `inventory.view` |
| `POST /field-inventory-plans` | `inventory.create` |
| `GET /field-inventory-plans/:id` | `inventory.view` |
| `PATCH /field-inventory-plans/:id` | `inventory.create` |
| `DELETE /field-inventory-plans/:id` | `inventory.create` |
| `POST /field-inventory-plans/counts` | `inventory.view` |
| `GET /field-inventory-plans/locations` | `inventory.view` |
| `GET /field-inventory-plans/:id/summary` | `inventory.view` |
| `GET /field-inventory-plans/:id/preview` | `inventory.view` |
| `GET /field-inventory-plans/:id/export?format=pdf\|xlsx\|csv&lang=ar\|en&orientation=auto\|portrait\|landscape` | `export.inventory` |

### 10.3 دلالات التنفيذ

- الطباعة تُبنى من **المواقع المحفوظة في الخطة**، لا من معاملات الطلب، فلا تختلف الورقة عمّا حُفظ.
- اتجاه الورقة يُمرَّر لكل طباعة/معاينة (`orientation=auto|portrait|landscape`)؛ `auto` يترك إعداد المؤسسة/مصمم التقارير، و`portrait`/`landscape` يفرضان الاتجاه. القيمة غير المعروفة تُرفض بـ`INVALID_EXPORT_ORIENTATION`.
- منذ Phase 3 يمكن حفظ `presentation` مع الخطة، وفيه `orientation` محفوظ. القيمة المحفوظة `auto` لا تفرض شيئًا؛ اختيار الطلب يسبق المحفوظ، ثم المحفوظ، ثم إعداد المؤسسة.
- `presentation` (ترحيل `025`) يحفظ: ترتيب الأعمدة وظهورها، `row_height` (`compact|normal|tall`)، `orientation`، `rows_per_page` (0–50، و0 = حسب سعة الصفحة)، و`show_totals`. المخفي يظل متزامنًا مع `hidden_columns` للقرّاء القدامى، والخطط القديمة ذات `presentation = {}` تُقرأ من `hidden_columns` بلا backfill.
- **عرض العمود الفردي ليس ضمن Phase 3 داخل الخطة:** الأعمدة تُرتَّب وتُظهر/تُخفى، ويُضبط ارتفاع الصف، لكن عرض كل عمود يُحسب تلقائيًا لكل خطة. العرض اليدوي موجود على مستوى المؤسسة في **الإعدادات → مصمم التقارير → عرض الأعمدة** لتصنيف `inventory-form` (نسبة مئوية من 3 إلى 60 لكل عمود، ويُطبق على تصدير كل الخطط وليس خطة واحدة).
- **منذ 2026-12-03** أصبح مصمم التقارير يضبط أيضًا **ارتفاع الصف** (`تلقائي/مضغوط/عادي/مرتفع`) و**حجم الخط** (7–16 نقطة) لكل تقرير في النظام، ويُطبقان على PDF وExcel. ارتفاع صف الخطة يغلب العام، أما عرض الأعمدة وحجم الخط فالعام يسري على الخطة أيضًا. إضافة عرض لكل خطة على حدة بند منفصل إن لزم.
- التنسيق غير الصالح (اتجاه/ارتفاع صف/أسطر صفحة غير معروفة، أو إخفاء كل الأعمدة) يُرفض بـ`FIELD_INVENTORY_PRESENTATION_INVALID` بدل طباعة صفحة فارغة أو اتجاه خاطئ.
- المعاينة من `GET /field-inventory-plans/:id/preview` بصلاحية `inventory.view`، والطباعة/التصدير من `.../export` بصلاحية `export.inventory` وحدها.
- قائمة المواقع تأتي من `GET /field-inventory-plans/locations` بصلاحية `inventory.view`، فلا يشترط تبويب الخطة صلاحية إدارة المواقع.
- `hidden_columns` تُحفظ كقائمة أعمدة مخفية من كتالوج `inventory-form` (15 عمودًا). القائمة الفارغة تعني «افتراضيات النموذج الحالية» (11 عمودًا)، والواجهة تبدأ من هذه الافتراضيات.
- العدّادات تعتمد `is_active = true` مثل تقارير الأصول، والعدّ الكلي يضم الفروع عبر بادئة `path`.
- سقف الخطة `FIELD_INVENTORY_MAX_ASSETS` (الافتراضي 2000، ومنصوص في `backend/.env.example`). التجاوز يمنع التصدير برسالة `FIELD_INVENTORY_TOO_MANY_ASSETS` ولا يقصّ الصفوف.
- التحذيرات: `LOCATION_INACTIVE`، `LOCATION_MOVED` (بمقارنة `path_snapshot` بالمسار الحالي)، `LOCATION_EMPTY`، `PLAN_EMPTY`، وتجاوز السقف.

### 10.4 التحقق المنفَّذ

- `backend`: بناء TypeScript ناجح، و`field-inventory-plan.integration.spec.ts` = 9 اختبارات ناجحة (الفلتر، العدّادات، CRUD، عزل المستأجر، الأعمدة، السقف، المعاينة، التحذيرات، تصدير PDF، واتجاه الورقة طولي/عرضي).
- انحدار: `location-filter` و`asset.integration` و`export.integration` و`report-export-content` و`report-center` و`search.integration` و`reporting.integration` و`security.integration` ناجحة.
- `web`: `tsc --noEmit` ناجح، و133 اختبار Vitest ناجح، وبناء Next.js الإنتاجي ناجح مع المسار `/field-inventory`.
- الترحيل `023` يُطبَّق داخل أداة الاختبار `backend/test/support/db.harness.ts`، ما يضمن اختبار RLS والجداول الجديدة فعليًا.
- التحقق الحي (2026-12-02) على النشر المجاني: الترحيل `023` مطبَّق على Neon (الجدولان + 4 سياسات RLS لكل جدول)، و`/health/ready` يعيد `{"status":"ok","database":"ok"}`.
- اختبار حي كامل: خطة بموقعين وأصلين → عدّادات `direct=1,1`، ملخص `total=2` بلا تحذيرات، معاينة ar/en بـ11 عمودًا وصفّي أصول ونطاقي مواقع، وملفات PDF عربي/إنجليزي وXLSX/CSV صالحة. حُذفت بيانات الاختبار المؤقتة وأُعيدت قاعدة العرض إلى حالتها (موقع واحد، بلا أصول أو خطط).
- سبب عطل حي أُصلح قبل الاختبار: كان اسم النوع المحلي `Body` يجعل TypeScript يُصدر مصمّم `@Body` نفسه كـmetatype، فيرفض `ValidationPipe` كل خصائص الطلب. أُعيدت التسمية إلى `PlanBody` وأُضيف اختبار `field-inventory-controller.unit.spec.ts` (3 حالات).
- اتجاه الطباعة (2026-12-03): زر/منتقي في صفحة الخطة (`auto` / `portrait` / `landscape`) يمرّر `orientation` إلى المعاينة والطباعة والتصدير. اختبار محلي فعلي: PDF طولي `595×842` وعرضي `842×595`، معاينة `landscape`، و`sideways` رُفض بـ`400`. أُضيف اختبار تكامل لاتجاه الورقة واختبار وحدة للتحقق من القيم واختبار ويب لتمرير المعامل.
- تحقق حي بعد النشر (2026-12-03): على `https://assetx-api-five.vercel.app` أُنشئت خطة مؤقتة على `Headquarters`، فأعاد PDF الطولي `595×842` والعرضي `842×595`، والمعاينة `landscape`، ورُفض `sideways` بـ`400`. حُذفت الخطة وعاد عدد الخطط إلى صفر.

### 10.5 التحقق المنفَّذ لـPhase 3 والصلاحيات (2026-12-03)

- الترحيل `024_inventory_team_field_permissions.sql` يمنح «فريق الجرد» `inventory.create` و`export.inventory` ويرفع `permission_version`؛ طُبِّق محليًا وتأكدت الصلاحيات الثلاث في توكِن الدخول.
- الترحيل `025_field_inventory_plan_presentation.sql` يضيف `presentation jsonb NOT NULL DEFAULT '{}'`؛ طُبِّق محليًا.
- `backend` وحدة: 259 اختبارًا ناجحًا، منها 9 لـ`field-inventory-controller.unit.spec.ts` تغطي ترتيب الأعمدة المحفوظ، الاتجاه المحفوظ، وارتفاع الصف/الأسطر/الإجمالي.
- `backend` تكامل: 367 اختبارًا ناجحًا، منها 10 لـ`field-inventory-plan.integration.spec.ts`، مع اختبار يثبت حفظ `presentation` وترتيب الأعمدة وتزامن `hidden_columns` ورفض `sideways` وإخفاء كل الأعمدة، واختبارات PDF بالاتجاهين.
- `web`: 136 اختبار Vitest ناجحًا (منها جلب PDF للمعاينة)، و`tsc --noEmit` و`next build` الإنتاجي ناجحان.
- UAT محلي فعلي بهوية «فريق الجرد»: 17 فحصًا ناجحًا — إنشاء خطة، تنسيق Phase 3، معاينة بالترتيب المحفوظ، تجاوز اتجاه لكل طلب، PDF طولي/عرضي، XLSX/CSV، ورفض الوصول المجهول.
- حمل دخان: 40 طلبًا بتزامن 10، p95 = 988ms، صفر أخطاء، و429 في 7 من 12 محاولة دخول خاطئة.

### 10.6 التحقق الحي بعد النشر (2026-12-03)

- الترحيلان `024` و`025` طُبِّقا على Neon: عمود `presentation` من نوع `jsonb NOT NULL DEFAULT '{}'`، ودور `Inventory Team` يملك `inventory.view` و`inventory.create` و`export.inventory`، و`permission_version = 2`.
- UAT على `https://assetx-api-five.vercel.app` بهوية «فريق الجرد»: 17 فحصًا ناجحًا، بما فيه حفظ التنسيق، ترتيب المعاينة، اتجاه لكل طلب، PDF طولي `595×842` وعرضي `842×595`، XLSX/CSV، ورفض المجهول. حُذفت الخطة، وعُطِّل مستخدم الاختبار.
- CI أخضر لكل الوظائف (باكند/ويب/جوال/أمن/إعادة تمرين الإنتاج)، ونُشر الويب على Netlify (تأكد وجود كود المعاينة في حزمة `/_next`) والباكند على Vercel (حالة `READY`).
- فحص المراقبة: شُغِّل `.github/workflows/uptime.yml` يدويًا على GitHub ونجح (`AssetX uptime` → success)، فيفحص API وقاعدة البيانات وصفحات الويب الرئيسية كل 15 دقيقة من خارج الاستضافة.
- اختبار واجهة إنتاجي على Netlify: أُنشئت خطة من الصفحة، ثُم غُيّر ترتيب عمود وارتفاع الصف إلى «مرتفع»، وبعد إعادة التحميل بقي الترتيب والارتفاع محفوظين، وفُتحت «معاينة PDF» على `blob:` للملف الفعلي، ثم حُذفت الخطة وعاد عدد الخطط إلى صفر.
- البيانات الفعلية (2026-12-03): نُقلت بيانات المستأجر الحقيقي إلى Neon — 273 موقعًا، 1984 أصلًا (1968 نشطًا)، 90 موظفًا، 89 فئة، 18 حالة، 4 حركات — مع اسم المؤسسة والشعار وإعدادات التقارير. تحقق API الإنتاج: `/assets` يعيد `total=1968`، و`/locations` و`/employees` تعيد البيانات العربية.
- يبقى اختبار جرد ميداني فعلي على جهاز/جوال (عدّ + مزامنة + اعتماد) هو ما يغلق G6 نهائيًا.

### 10.7 المتبقي (خارج v1 والمرحلة 3)

- الصفوف الفارغة لكل موقع، وحالة `printed` التلقائية، وتقسيم الملفات تلقائيًا.
- قبول ميداني إنتاجي على دورة جرد حقيقية + إغلاق G1/G3/G4/G9 التشغيلية.

> **تحديث صلاحيات:** الترحيل `024` أغلق ثغرة G7؛ لم يعد فريق الجرد بحاجة إلى منح يدوي.
