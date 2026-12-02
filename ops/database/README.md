# عمليات قاعدة بيانات AssetX

هذا هو فهرس تشغيل قاعدة البيانات في المستودع النشط `Abdulhame709/assetx-enterprise-platform`. **للنشر على خادم فعلي اتبع [دليل الإنتاج الحالي](../production/README.md)**؛ يتضمن إعداد الأدوار وTLS وCompose والنسخ والاستعادة وأول مدير بالترتيب. لا تطبّق أوامر تقارير قديمة بوصفها runbook حالياً.

## 1. المسارات المدعومة

| البيئة | المسار | الحدود |
|---|---|---|
| PostgreSQL محلي للتطوير | ملفات `db/migrations/` بواسطة CLI الرسمي، ثم seed لمستأجر محدد | قاعدة وحسابات خاصة بالتطوير، لا اعتماد على PGlite لإثبات جاهزية الإنتاج |
| PGlite محلي | fallback مدمج عند غياب `DATABASE_URL` في تشغيل التطوير والاختبارات | bootstrap تجريبي مستقل، يتضمن tenant ومديراً محلياً؛ ليس قاعدة إنتاج دائمة ولا دليلاً على تطبيق كل ترحيلات إصدار PostgreSQL |
| staging | [دليل staging](../staging/README.md) مع موارد وأسرار مستقلة | يفضّل bundle الإنتاج على خادم اختبار مستقل؛ ملف staging القديم ليس إعداد إنتاج آمن جاهزاً |
| الإنتاج | PostgreSQL خارجي وTLS موثّق وjob صيانة منفصل | لا fallback، ولا demo users، ولا migrations عند إعادة تشغيل خدمة HTTP |

عند وجود `DATABASE_URL` يستخدم backend `PostgresDatabase`. عند غيابه في التطوير يستخدم PGlite؛ **الإنتاج يرفض الإقلاع دون اتصال حقيقي وأسرار صحيحة**. متغير `ASSETX_SEED_DEMO=1` يخص بيانات العرض المحلية الاختيارية؛ عدم تفعيله لا يحوّل bootstrap المحلي إلى مسار إنتاج، ولا ينبغي تمكينه في الإنتاج.

## 2. فصل الأدوار وTLS

ينشئ مسؤول PostgreSQL الأدوار خارج migration job؛ التطبيق لا يحتاج `CREATEROLE`:

- `assetx_migrator`: حساب صيانة محمي يملك كائنات التطبيق وينفذ DDL. لا يوضع URL الخاص به في runtime ولا تُمنح عضويته للتطبيق.
- `authenticated`: مجموعة `NOLOGIN` لها امتيازات البيانات المطلوبة في الترحيلات.
- `assetx_app`: حساب دخول HTTP الحقيقي، غير مالك، يرث مجموعة `authenticated`. لا `SUPERUSER/BYPASSRLS/CREATEDB/CREATEROLE/REPLICATION` ولا `CREATE/TEMP/TRIGGER` أوعضوية/`SET ROLE`/`ADMIN OPTION` تتيح الترقية.
- النسخ والاستعادة: حسابات مستقلة تقرأ جميع البيانات؛ **ليست runtime**. `BYPASSRLS` لا يمنح القراءة تلقائياً، وملكية جدول ليست ضماناً لقراءة كاملة مع `FORCE RLS`.

يجب إلغاء امتيازات قاعدة البيانات الافتراضية لـ`PUBLIC`، بما فيها `CONNECT` و`TEMP`، ثم منح runtime `CONNECT` فقط على مستوى القاعدة. يُلغى `CREATE` العام على schema `public`، وتظل امتيازات الجدول DML المحددة لا `GRANT ALL`. بعد migration يُمنح runtime `SELECT ON public.schema_migrations`، لا الكتابة في السجل. راجع الامتيازات الموروثة وكل المخططات، لا المنح المباشرة فقط.

دور المزود `service_role` **ليس مرادفاً لـ`authenticated`**؛ قد يتجاوز RLS. لا يستخدم backend حساب مالك أودوراً إدارياً في HTTP، ولا يتسلم المتصفح بيانات دخول PostgreSQL أصلاً.

في الإنتاج والصيانة الإنتاجية يلزم `NODE_ENV=production` واتصال PostgreSQL بـ`sslmode=verify-full` دون `ssl` override أوتعطيل تحقق TLS، مع CA واسم DNS مطابق للشهادة. داخل الصورة مسار CA هو `/run/secrets/postgres-ca.pem`، وعلى المضيف مساره الخاص الفعلي. تأكد أن node UID 1000 يقرأ CA المركّبة. المثال الإداري للأدوار وخدمات libpq موجود في [دليل الإنتاج](../production/README.md).

ملف [provision-runtime-role.sql](../staging/provision-runtime-role.sql) القديم ينشئ `authenticated` إن غاب فقط؛ **لا ينشئ `assetx_app` ولايضبط عضوياته وعزل قاعدة البيانات تلقائياً**.

## 3. الترحيلات الرسمية

المصدر هو أسماء ملفات `db/migrations/` الرقمية المرتبة، وسجل `public.schema_migrations`. حالياً توجد 17 ملفاً، حتى `017_production_indexes.sql`. لا تعتمد على رقم ثابت بعد تغيير الإصدار؛ اعرض المجموعة الفعلية من جذر المستودع:

```bash
node -e "const f=require('node:fs').readdirSync('db/migrations').filter(n=>/^\d+_.+\.sql$/.test(n)).sort(); console.log('Expected migrations:',f.length); console.log(f.join('\n'))"
```

يتجاوز المحمّل أسماء الملفات المسجلة. هذا لا يبرر تعديل ملف مطبق أوحذف سجله، ولايوفر قفلاً موزعاً أومعاملة شاملة لكل الملفات؛ اجعل التشغيل متسلسلاً في job محمي، وراجع الفشل الجزئي قبل الإعادة. تطبيق `001_init.sql` وحده ليس تثبيتاً للإصدار الحالي.

على **مضيف تطوير محلي معزول** بُني فيه backend، بعد تجهيز قاعدة وأدوار التطوير، يمكن لمسؤول التشغيل تحميل ملف shell موثوق خاص بالصيانة خارج المستودع في subshell فقط:

```bash
npm --prefix backend run build
```

```bash
(
  set +x
  set -euo pipefail
  set -a
  . /etc/assetx-local/migrator.env
  set +a
  export NODE_ENV=development
  npm --prefix backend run db:migrate
)
```

لا يحتوي هذا الملف كلمات مرور مطبوعة في الأمر ولايُحفظ في Git. المثال للتطوير فقط؛ لا تستخدم `NODE_ENV=development` لتجاوز TLS في قاعدة سحابية أوإنتاجية. هذه الـCLIs لا تحمّل `.env` المحلية تلقائياً؛ تمرر البيئة صراحةً. تحميل `.env` عند إقلاع HTTP المحلي مسار آخر.

داخل صورة backend الرسمية الأمر هو `node backend/dist/bootstrap/migrate.js` من `/app`؛ على المضيف npm يستخدم `backend/dist/bootstrap/migrate.js` عبر script الحزمة. في الإنتاج يلزم مثال `flock` وsubshell المحمية في [دليل الإنتاج](../production/README.md)، مع `run --rm --no-deps -e DATABASE_URL` و`--env-file` خارجي. مرّر **اسم المفتاح فقط**؛ لا تضع URL المالك بعد `-e` ولا تقرأه في جلسة ستنفذ `up`. أبقِ `RUN_MIGRATIONS=false` في خدمة HTTP.

## 4. تهيئة مستأجر دون مستخدمين تجريبيين

ينفذ [seed-tenant.sh](seed-tenant.sh) بأدوات PostgreSQL المثبتة على المضيف، وليس داخل صورة backend. يتطلب `DATABASE_URL` و`TENANT_CODE`؛ ويقبل `TENANT_NAME` (افتراضياً `AssetX TENANT_CODE`). يجب أن يطابق الكود `^[a-z0-9][a-z0-9_-]{1,62}$`، أي من 2 إلى63 محرفاً.

الترتيب الفعلي:

1. إنشاء tenant نشط إن لم يوجد، أوحل هويته بالـcode دون إعادة تسمية الموجود أوإعادة تفعيله تلقائياً.
2. فتح معاملة وضبط `app.tenant_id` محلياً.
3. `db/seed/000_location_types.sql`، ثم `db/seed/001_seed.sql`، ثم `db/seed/002_permissions.sql`، ثم `COMMIT`.

ملف 000 لازم قبل إنشاء الموقع الافتراضي في 001. لا تعكس الترتيب ولا تشغّل seed تابعاً لمستأجر بلا سياق. هذه الملفات لا تنشئ demo users؛ راجع إعدادات المؤسسة الافتراضية بعد أول دخول.

مثال بخدمة libpq خاصة على المضيف، دون URL بكلمة مرور في argv:

```bash
PGSERVICEFILE=/etc/assetx/pg_service.conf PGPASSFILE=/etc/assetx/pgpass \
  DATABASE_URL='service=assetx_seed' TENANT_CODE=org_main TENANT_NAME='Organization name' \
  bash ops/database/seed-tenant.sh
```

بدّل كود/اسم المؤسسة. تعرّف خدمة `assetx_seed` المضيف والقاعدة وحساب migrator و`sslmode=verify-full` و`sslrootcert` بمسار المضيف. تكون ملفاتها خارج المستودع وخاصة؛ `PGPASSFILE` بصلاحية `0600`. سلسلة `service=...` تقبلها أدوات libpq المستخدمة هنا؛ ليست PostgreSQL URL صالحاً لمتغير backend.

**قيد السكربت:** يمرر قيمة `DATABASE_URL` إلى `psql` كوسيط، لذلك لا تعطه URL يحوي سراً على جهاز مشترك. ولا يضيف `--no-password --no-psqlrc`؛ استخدم حساب تشغيل خاصاً وملفات بدء `psql` موثوقة ومراجعة، ومصادقة مجهزة دون تفاعل. الأوامر اليدوية التشخيصية أدناه تستخدم العلمين صراحةً. لا تُغيّر أسرار أوحسابات قائمة لمجرد تشغيل مثال.

## 5. أول مدير وفحص النشر

بعد الترحيلات وseed، أداة أول مدير هي:

- داخل الصورة: `node backend/dist/bootstrap/provision-admin.js`.
- على المضيف بعد build: `npm --prefix backend run users:provision-admin`.

تتطلب `DATABASE_URL` للصيانة، و`TENANT_CODE` و`INITIAL_ADMIN_USERNAME` و`PROVISION_ADMIN_CONFIRM=CREATE_FIRST_ADMIN`. تستقبل كلمة المرور مرتين خفياً على TTY أومن ملف `INITIAL_ADMIN_PASSWORD_FILE` خاص. **ترفض `INITIAL_ADMIN_PASSWORD` النصي** والـarguments، وترفض مديراً أوusername موجوداً حتى لو كان المدير غير نشط. ليست أداة reset ولا تنشئ tenant أوrole؛ استعمل [الأوامر المحمية الكاملة](../production/README.md) ولا تضع كلمة المرور في env.

فاحص النشر هو `node backend/dist/bootstrap/deployment-check.js` داخل الصورة، أو`npm --prefix backend run deployment:check` على المضيف. يشغّل **ببيانات دخول runtime المباشرة**، مع `DB_MIGRATOR_ROLE` اسماً فقط. يفحص الترحيلات والفهارس العشرة في 017 وTLS والملكية والامتيازات القابلة للوصول وعضوية `authenticated NOLOGIN` الموروثة، عبر catalogs ومعاملة قراءة فقط. لا تعالج رفضه بإعطائه URL المالك.

لا يدقق هذا الفحص أجسام دوال `SECURITY DEFINER` أوكل extensions أوحسابات وسياسات الوصول الخارجية. يتطلب ذلك مراجعة مسؤول. كما لا يغني عن اختبارات HTTP المصادقة وعزل المستأجرين والنسخ والاستعادة الفعلية.

## 6. التشخيص الآمن وحدود ملفات verification

لقراءة سجل الترحيلات بحساب runtime عبر خدمة المضيف، دون كلمة مرور في argv أوملفات بدء psql، وبعد منح `SELECT` للسجل:

```bash
PGSERVICEFILE=/etc/assetx/pg_service.conf PGPASSFILE=/etc/assetx/pgpass \
  PGSERVICE=assetx_runtime_host \
  psql --no-password --no-psqlrc --set=ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SELECT current_user, session_user;
SELECT version FROM public.schema_migrations ORDER BY version;
COMMIT;
SQL
```

قارن **الأسماء** بملفات الإصدار، لا العدد وحده. يجب أن يتطابق login الفعلي مع المستخدم الحالي، لا جلسة مسؤول نفذت `SET ROLE` فقط. وغياب سجلات tenant بلا سياق ليس وحده إثبات سلامة RLS.

ملفات التحقق ليست كلها قراءة فقط:

| الملف | الأثر والحدود |
|---|---|
| [verify-rls.sql](verify-rls.sql) | ينشئ tenant probe داخل معاملة، ويستخدم `SET LOCAL ROLE authenticated` وسياقين ثم `ROLLBACK`؛ **كتابة متراجَع عنها، وليست قراءة فقط أوإثبات دخول runtime المباشر**. tenant الافتراضي `local_assetx` ويمكن تغييره بمتغير psql `tenant_code` |
| [db/verification/verify.sql](../../db/verification/verify.sql) | يحتوي `INSERT` لمستأجر `verify_t1` دون rollback شامل؛ قد يترك بيانات. ليس health check آمناً للإنتاج |
| [deployment-check.ts](../../backend/src/bootstrap/deployment-check.ts) | فحص catalogs بمعاملة قراءة فقط واتصال runtime؛ له حدود التدقيق المذكورة أعلاه |
| [backup-restore-smoke.sh](../staging/backup-restore-smoke.sh) | يقرأ المصدر ويكتب هدف scratch معزولاً سبق تجهيزه؛ ليس فحص قراءة فقط لكل العملية |

لا تشغّل ملفات probe القديمة روتينياً على إنتاج أوtenant حقيقي. استخدم بيئة اختبار معتمدة؛ baseline seed قد يعطي 7 أدوار و`probe_roles=0`، لكن كتالوج أدوار مستأجر مخصص قد يختلف. لا تعِد تسوية بياناته إلى رقم المثال. لم تُنفّذ ملفات probe أوتُغيّر أي قاعدة ضمن تحديث التوثيق هذا.

## 7. النسخ والاستعادة وحالة الجاهزية

النسخ بحساب شامل مستقل `BYPASSRLS` مع كل منح القراءة، أوبآلية المزود الرسمية، لا runtime. الأداة الحالية تتطلب `DATABASE_URL` لهوية المصدر و`BACKUP_DATABASE_URL` و`RESTORE_DATABASE_URL` و`APP_RUNTIME_ROLE` الفعلي و`RESTORE_DISPOSABLE_CONFIRM=empty-isolated-scratch`. الهدف قاعدة فارغة موجودة باسم `assetx_restore_smoke_[a-z0-9_]+`، بلا جلسات أخرى، ومع إلغاء `PUBLIC CONNECT` وruntime CONNECT الفعلي. الأداة لا تجعل الهدف آمناً ولا تحذفه أوتطرد جلساته، ولا تستخدم `--clean/--create`.

أي `BACKUP_FILE` يجب أن يكون مساراً جديداً غير موجود وليس symlink. المقارنة تتطلب مصدراً ساكناً، وتحققها لا يضمن backup online متسقاً ولاPITR أوRPO/RTO. راجع [العقد الكامل وأوامر التجهيز](../production/README.md) و[ملخص staging](../staging/README.md) قبل أي تنفيذ.

التدريب المحمي [rehearsal/run.sh](../production/rehearsal/run.sh) يتطلب `ALLOW_ISOLATED_REHEARSAL=true` وcheckout Linux جديداً نظيفاً قابلاً للحذف **دون ignored files أوbuild artifacts** (بما فيها `node_modules` و`.env` و`.claude`)، ومحرك Docker محلياً عبر Unix socket وCompose v2 وNode 22/OpenSSL/Git، ودون tags صور SHA الحالية القائمة. ينشئ بياناته وCA محليتين دون شهادات عامة. **لم يُنفّذ تدريب الصور/PG/TLS/الاستعادة الفعلي لهذا التغيير، لعدم توفر Docker**؛ لا تغير حالة قاعدة الإنتاج إلى «متحقق» استناداً إلى فحوص ثابتة أوتقرير تاريخي.

## الملفات المرجعية

| الملف | الوظيفة |
|---|---|
| [دليل الإنتاج](../production/README.md) | المرجع التشغيلي الحالي للأدوار وTLS والنشر والرجوع والنسخ |
| [db/README.md](../../db/README.md) | فهرس المصدر التنفيذي للمخطط والـseed وتحذيرات الاختبارات |
| `db/migrations/` | ملفات المخطط الرقمية؛ المصدر المتوقع بحسب الإصدار |
| `db/seed/000_location_types.sql` | أنواع المواقع القياسية قبل seed الأساسي |
| `db/seed/001_seed.sql` | المراجع والأدوار والإعدادات الأساسية، لا مستخدمون |
| `db/seed/002_permissions.sql` | كتالوج الصلاحيات وربطه بالأدوار ضمن tenant |
| [migrate.ts](../../backend/src/bootstrap/migrate.ts) | CLI الرسمي للترحيلات |
| [postgres.database.ts](../../backend/src/infrastructure/database/postgres.database.ts) | pool والمعاملات وسياق tenant لكل طلب |
| [seed-tenant.sh](seed-tenant.sh) | حل/إنشاء tenant وتطبيق 000 ثم001 ثم002 |
| [تقرير rehearsal السابق](../../docs/Staging-Rehearsal-Report.md) | سجل تاريخي فقط؛ لا يثبت حالة الإصدار الحالي |
