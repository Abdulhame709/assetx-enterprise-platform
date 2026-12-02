# قاعدة بيانات AssetX — المصدر التنفيذي

هذا المجلد مصدر ملفات مخطط PostgreSQL والبيانات المرجعية للمستودع النشط `assetx-enterprise-platform`. **مرجع النشر والإنتاج هو [دليل الإنتاج](../ops/production/README.md)**، و[عمليات قاعدة البيانات](../ops/database/README.md) للتطوير والصيانة. ملفات وتقارير قديمة تصف اختبارات في وقتها؛ ليست إثباتاً تلقائياً لسلامة الإصدار الحالي على مزود حقيقي.

## محتويات المجلد

| المسار | الغرض |
|---|---|
| [migrations/](migrations/) | الترحيلات الرقمية المتتابعة للمخطط وRLS والدوال والمنح والفهارس؛ لا يكفي تطبيق 001 فقط |
| [migrations/001_init.sql](migrations/001_init.sql) | المخطط الأساسي والعلاقات والقيود وRLS وview نتيجة الجرد؛ الأعداد القديمة للجداول والقيود هنا لا تصف كامل الإصدار الحالي |
| [migrations/005_authenticate_user_function.sql](migrations/005_authenticate_user_function.sql) | lookup المصادقة قبل سياق tenant؛ دالة `SECURITY DEFINER`، و`EXECUTE` العام مسحوب |
| [migrations/007_runtime_grants.sql](migrations/007_runtime_grants.sql) | امتيازات runtime الأساسية لمجموعة `authenticated`؛ تضيف الترحيلات اللاحقة منح كائناتها |
| [migrations/017_production_indexes.sql](migrations/017_production_indexes.sql) | فهارس الإنتاج العشرة التي يتحقق من أشكالها فاحص النشر |
| [migrations/018_report_template_resources.sql](migrations/018_report_template_resources.sql) | توسيع قيد موارد قوالب التقارير ليشمل نموذج الجرد الميداني وبقية موارد التصدير |
| [migrations/019_align_permission_catalog.sql](migrations/019_align_permission_catalog.sql) | مواءمة صلاحيات الجهات القائمة مع كتالوج التطبيق: تعبئة `report.create`/`report.delete`/`ai.use` وبقية المفاتيح الناقصة للأدوار الافتراضية دون المساس بالأدوار المخصصة |
| [migrations/020_merge_legacy_status_names.sql](migrations/020_merge_legacy_status_names.sql) | دمج صفوف الحالات الإنجليزية المكررة (`Good`/`Used`/`Damaged`...) في نظيراتها العربية للجهات المستوردة، مع نقل الأصول وحركاتها وسجلات الجرد |
| [migrations/021_inventory_location_workflow.sql](migrations/021_inventory_location_workflow.sql) | نطاق موقع/تصنيف الدورة و`include_descendants`، وفهارس قائمة العمل حسب الموقع، وربط حركة النقل بدورة/سجل الجرد مع فهرس فريد لكل سجل |
| [seed/000_location_types.sql](seed/000_location_types.sql) | أنواع المواقع القياسية؛ يسبق seed إنشاء الموقع الافتراضي |
| [seed/001_seed.sql](seed/001_seed.sql) | الأدوار والحالات والقنوات والفئات والقوالب والإعدادات والموقع الأساسي؛ لا ينشئ مستخدمين |
| [seed/002_permissions.sql](seed/002_permissions.sql) | كتالوج الصلاحيات وربطها بالأدوار؛ يتطلب tenant context |
| [verification/verify.sql](verification/verify.sql) | استعلامات واختبار **يتضمن INSERT**؛ ليس فحص قراءة فقط آمناً للإنتاج |
| [spec/ERD.mmd](spec/ERD.mmd) | رسم العلاقات المرجعي؛ ملفات migration هي المرجع التنفيذي عند الاختلاف |

## الترحيلات: المجموعة الفعلية لا رقم تقرير قديم

حالياً توجد **21 migration**، من `001_init.sql` إلى `021_inventory_location_workflow.sql`. بعد تحديث الإصدار استخرج المجموعة من الملفات نفسها، من جذر المستودع:

```bash
node -e "const f=require('node:fs').readdirSync('db/migrations').filter(n=>/^\d+_.+\.sql$/.test(n)).sort(); console.log('Expected migrations:',f.length); console.log(f.join('\n'))"
```

يطبق [المحمّل الرسمي](../backend/src/bootstrap/migrations.ts) الملفات بالترتيب المعجمي، ويسجل اسم الملف في `public.schema_migrations` ويتجاوز الاسم المسجل. لا تعدّل migration سبق تطبيقها ولا تحذف سجلها لإجبار الإعادة؛ أضف migration مراجعة جديدة. مقارنة العدد وحده لا تكشف ملفاً ناقصاً أوفهارس ذات تعريف غير صحيح.

- على المضيف بعد build: `npm --prefix backend run db:migrate`.
- داخل الصورة الرسمية من `/app`: `node backend/dist/bootstrap/migrate.js`.

يشغّل الأمر بواسطة `assetx_migrator` في إجراء واحد متسلسل محمي؛ لا يوفر المحمّل قفلاً موزعاً أومعاملة شاملة لكل الملفات. يشرح [دليل الإنتاج](../ops/production/README.md) تمرير `DATABASE_URL` بالاسم فقط داخل subshell منفصلة، و`--no-deps` وملف runtime خارجي، دون تسريب حساب المالك إلى خدمة HTTP لاحقة. اترك `RUN_MIGRATIONS=false` في التطبيق. هذه CLIs لا تحمّل ملف `.env` تلقائياً؛ يجب توفير بيئتها صراحةً.

## seed الصحيح وأول مستخدم

استخدم [ops/database/seed-tenant.sh](../ops/database/seed-tenant.sh) بأدوات PostgreSQL الموجودة على المضيف. يتطلب `TENANT_CODE` و`DATABASE_URL`، ويقبل `TENANT_NAME`. يحل/ينشئ tenant، ثم ينفذ في معاملة واحدة:

1. ضبط `app.tenant_id` محلياً.
2. `000_location_types.sql`.
3. `001_seed.sql`.
4. `002_permissions.sql`.

لا تشغّل 001 أو002 وحدهما دون سياق tenant، ولا تتجاوز 000. أوامر المضيف الآمنة باستخدام خدمة libpq و`PGSERVICEFILE` و`PGPASSFILE` خاصين موجودة في [دليل عمليات القاعدة](../ops/database/README.md). السكربت يمرر قيمة الاتصال إلى argv الخاص بـ`psql`؛ لذلك نستخدم معه `DATABASE_URL='service=assetx_seed'` غير السرية بدلاً من URL بكلمة مرور. هذه الصيغة خاصة بأدوات libpq وليست بديلاً لـPostgreSQL URL داخل backend.

الـseed لا ينشئ demo users، لكنه يحتوي قيماً مرجعية وتسميات إعدادات افتراضية يجب مراجعتها. لا تنسخ bootstrap PGlite التجريبي ولا تفعّل `ASSETX_SEED_DEMO` في الإنتاج.

بعد seed، أنشئ أول مدير بالأداة [provision-admin](../backend/src/bootstrap/provision-admin.ts):

- داخل الصورة: `node backend/dist/bootstrap/provision-admin.js`.
- على المضيف: `npm --prefix backend run users:provision-admin` بعد build.
- المتغيرات: `DATABASE_URL` للصيانة و`TENANT_CODE` و`INITIAL_ADMIN_USERNAME` و`PROVISION_ADMIN_CONFIRM=CREATE_FIRST_ADMIN`.
- كلمة مرور خفية مرتين على TTY، أوملف خاص `INITIAL_ADMIN_PASSWORD_FILE`؛ المتغير النصي `INITIAL_ADMIN_PASSWORD` مرفوض.
- ترفض مديراً موجوداً حتى لو كان غير نشط، أوusername موجوداً؛ لا تنشئ tenant ولا تعيد ضبط الحسابات. راجع [الأمر التشغيلي الكامل](../ops/production/README.md) بدلاً من إدخال أسرار في arguments أوالمحادثة.

## RLS والأدوار

**RLS** سياسات تحدد الصفوف المرئية حسب tenant. يعتمد السياق على `current_tenant_id()` الذي يقرأ `app.tenant_id`؛ يضبطه التطبيق من سياق الطلب المصادق. ولإجراء SQL معتمد داخل معاملة، يمكن ضبطه محلياً:

```sql
SELECT set_config('app.tenant_id', '00000000-0000-0000-0000-000000000001', true);
```

هذه هوية توضيحية وليست tenant حقيقياً؛ `true` يجعل الإعداد محلياً للمعاملة. امتلاك بيانات دخول PostgreSQL نفسها أمر حساس؛ لا تمنحها للمتصفح أولمستخدم نهائي ليمرر tenant كما يشاء.

- runtime هو login فعلي مثل `assetx_app`، **غير مالك**، يرث مجموعة `authenticated NOLOGIN` وصلاحيات DML المطلوبة فقط.
- حسابات المالك و`SUPERUSER/BYPASSRLS` قد تتجاوز سياسات الصفوف؛ نجاح استعلام بها لا يثبت العزل.
- `service_role` لدى Supabase **ليس مكافئاً لـ`authenticated`** وقد يتجاوز RLS؛ لا تستخدمه لحركة HTTP.
- يجب أن يخلو runtime وكل دور يمكن الوصول إليه من الملكية وامتيازات الإدارة و`CREATE/TEMP/TRIGGER` والترقية. ألغِ افتراضيات قاعدة البيانات لـ`PUBLIC`، ومنها `TEMP`، و`CREATE` العام على المخطط. امنحه `CONNECT` فقط للقاعدة وقراءة `public.schema_migrations` بعد الترحيل.
- migrator يملك كائنات التطبيق ويعمل في الصيانة فقط. حساب النسخ مستقل ويحتاج قراءة شاملة و`BYPASSRLS` أوبديلاً رسمياً من المزود، وليس runtime.

تفاصيل SQL وأذونات CA و`verify-full` في [دليل الإنتاج](../ops/production/README.md). اسم الدور وحده ليس دليلاً على صلاحياته.

## التحقق: ما الذي يقرأ وما الذي يكتب؟

| الأداة | ما تثبته وحدود الأثر |
|---|---|
| [deployment-check](../backend/src/bootstrap/deployment-check.ts) | اتصال runtime مباشر، catalogs بمعاملة قراءة فقط، TLS فعلي موثّق، الترحيلات المتوقعة وفهارس 017 والملكية/الامتيازات والعضوية؛ يتطلب اسم `DB_MIGRATOR_ROLE` و`SELECT` لسجل الترحيلات |
| [ops/database/verify-rls.sql](../ops/database/verify-rls.sql) | **يكتب tenant probe ثم يتراجع بـ`ROLLBACK`** ويستخدم `SET LOCAL ROLE authenticated`؛ ليس قراءة فقط ولا إثبات دخول runtime المباشر. مكانه اختبار معتمد لا مراقبة إنتاج دورية |
| [verification/verify.sql](verification/verify.sql) | يتضمن إنشاء tenant `verify_t1` بـ`INSERT` **دون rollback شامل**؛ قد يترك بيانات، فلا تشغّله على الإنتاج باعتباره استعلامات تشخيص فقط |
| [backup-restore-smoke.sh](../ops/staging/backup-restore-smoke.sh) | يقرأ المصدر ويكتب هدفاً فارغاً معزولاً مجهزاً مسبقاً؛ ليس اختباراً بلا آثار، ولاينشئ الهدف أويمسحه |

فاحص النشر لا يدقق أجسام `SECURITY DEFINER` والـextensions الاعتباطية أوسياسات الشبكة وحسابات المزود الخارجية؛ يلزم تدقيقها منفصلاً. كما لا يغني عن اختبارات HTTP المصادقة وعزل tenant حقيقيين بحسابات اختبار معتمدة.

اختبار الاستعادة الحالي يشترط هوية مصدر فعلية، وحساب نسخ شامل مستقل، وهدفاً موجوداً فارغاً باسم `assetx_restore_smoke_[a-z0-9_]+`، وإلغاء `PUBLIC` وruntime `CONNECT` الفعلي، ودون جلسات أخرى، وتأكيد `RESTORE_DISPOSABLE_CONFIRM=empty-isolated-scratch`. لا يستخدم `--clean/--create`. مسار إخراج backup يجب ألا يكون موجوداً أو رابطاً رمزياً. تفاصيل المتغيرات والحدود في [دليل الإنتاج](../ops/production/README.md): المقارنة لمصدر ساكن، ولا تضمن backup online متسقاً أوPITR أوRPO/RTO.

## حالة الأدلة الحالية

اختبارات PGlite أواختبارات unit أوتقارير «verified» السابقة لا تكفي لإثبات صلاحية صور Docker أوأدوار PostgreSQL أوTLS أوالاستعادة لهذا الإصدار. **Docker غير متاح في بيئة هذا التغيير؛ لم يُنفّذ تدريب الصور/PG/TLS/restore الفعلي هنا**. التدريب المحمي في [ops/production/rehearsal/run.sh](../ops/production/rehearsal/run.sh) يتطلب تأكيد `ALLOW_ISOLATED_REHEARSAL=true` وcheckout Linux جديداً نظيفاً منفصلاً قابلاً للحذف، **دون ignored files أوbuild artifacts** مثل `node_modules` و`.env` و`.claude`، ومحرك Docker محلياً ومتطلباته؛ يستخدم CA وبيانات اختبار فقط، لا شهادات عامة. راجع دليل الإنتاج قبل تشغيله.

## مراجع التصميم

هذه مواصفات مرجعية، لا بدائل للأوامر التشغيلية الحالية:

- [مواصفات تصميم قاعدة البيانات](../Database/Database_Design_Specification.md)
- [قاموس البيانات](../Engineering-Specifications/04_Database_Data_Dictionary.md)
- [مواصفات الكيانات](../Engineering-Specifications/01_Entity_Specifications.md)
- [معمارية الأمان](../Security/Security_Architecture.md)
