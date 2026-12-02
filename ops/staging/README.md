# دليل AssetX لبيئة staging واختبار الاستعادة

**مرجع النشر الإنتاجي الحالي هو [دليل الإنتاج](../production/README.md).** بيئة staging بيئة اختبار مستقلة قبل الإطلاق، وليست مكاناً لإعادة استخدام بيانات دخول الإنتاج أونسخه دون تصريح. هذا الدليل يوضح علاقتها بالملفات القديمة وبأداة الاستعادة المشتركة.

## اختيار المسار الصحيح

| المسار | الاستخدام |
|---|---|
| [docker-compose.production.yml](../../docker-compose.production.yml) بقيم staging مستقلة | بيئة مماثلة للإنتاج: Linux واحد، Caddy وHTTPS، PostgreSQL خارجي، ومنفذان عامان 80/443 فقط |
| [التدريب المعزول](../production/rehearsal/run.sh) | تجربة قابلة للحذف بصور حقيقية وPostgreSQL/TLS محليين وCA داخلية، دون نشر عام |
| [docker-compose.staging.yml](../../docker-compose.staging.yml) القديم | ملف مساعد لبيئة خاصة؛ ينشر web على 3000 ولا يحتوي Caddy أوتركيب CA أوعقد عزل الإنتاج الكامل |

لا تستخدم الملف القديم أونسخة `.env.example` الموجودة هنا كما هما لإطلاق عام. القالب القديم لا يتضمن إعداد TLS الموثّق المطلوب حالياً ولا تركيب CA؛ وجود `NODE_ENV=production` لا يجعل إعداداته آمنة تلقائياً. لا تعالج الرفض بتعطيل التحقق من الشهادة.

## staging المماثل للإنتاج

استخدم خادماً/محرك Docker وPostgreSQL ونطاقاً وأسراراً ونسخاً خاصة بـstaging، دون تعارض منافذ مع إنتاج قائم. اتبع خطوات [دليل الإنتاج](../production/README.md) بالترتيب، مع استبدال المسارات واسم المشروع مثل:

- ملف runtime من `ops/production/.env.example` محفوظ خارج المستودع في `/etc/assetx-staging/runtime.env`، وليس `ops/staging/.env`.
- ملف migrator محمي **منفصل**؛ لا يدخل حساب المالك في خدمة backend.
- حساب HTTP فعلي غير مالك، يرث `authenticated NOLOGIN`، بلا `BYPASSRLS` أوامتيازات DDL أو`TEMP/TRIGGER` أوإمكان الوصول إلى حسابات أعلى.
- اتصال PostgreSQL بـ`sslmode=verify-full` وCA مقروءة من node UID 1000؛ لا أسرار في argv أومخرجات Compose.
- صور backend/web مرتبطة بـSHA مراجَع، و`RUN_MIGRATIONS=false`، ومسار Caddy مباشر من `/api` إلى backend بوسيط واحد.

مثال فحص بنية الإعداد، من جذر checkout موثوق وفي جلسة نظيفة من متغيرات أقدم كما يشرح دليل الإنتاج:

```bash
(
  set +x
  set -euo pipefail
  docker compose --env-file /etc/assetx-staging/runtime.env --project-name assetx-staging \
    -f docker-compose.production.yml config --format json \
    | node ops/production/check-compose.js
)
```

لا تطبع `config` إلى الطرفية ولاتحفظ JSON كـartifact؛ يتضمن أسراراً. نجاح الفحص لا يثبت اتصال القاعدة أوصلاحياتها.

الترتيب المطلوب قبل بدء الخدمات:

1. جهّز الأدوار وملكية migrator وألغِ منح قاعدة البيانات الافتراضية لـ`PUBLIC` ومنها `TEMP`، ثم امنح runtime `CONNECT` فقط للقاعدة. ألغِ `CREATE` العام على المخطط.
2. ابنِ الإصدار المراجع. شغّل CLI الترحيل الرسمي `node backend/dist/bootstrap/migrate.js` كإجراء متسلسل محمي، بواسطة migrator، مع `run --no-deps -e DATABASE_URL` (اسم المفتاح فقط)، و`--env-file` خارج المستودع. مثال subshell و`flock` الكامل موجود في دليل الإنتاج؛ لا تقرأ URL المالك في جلسة ستنفذ `up` لاحقاً.
3. امنح `assetx_app` قراءة `public.schema_migrations` بعد الترحيلات، وشغّل `node backend/dist/bootstrap/deployment-check.js` **بحساب runtime** مع اسم `DB_MIGRATOR_ROLE`. فحصه قراءة catalogs وTLS، وليس تدقيقاً كاملاً لدوال `SECURITY DEFINER` أوسياسات المزود.
4. نفّذ [seed-tenant.sh](../database/seed-tenant.sh) بأدوات المضيف وخدمة libpq خاصة: يحل/ينشئ tenant ثم يضبط سياقه، ويطبق `000_location_types.sql` ثم `001_seed.sql` ثم `002_permissions.sql`. لا تستخدم demo users على بيئة مشتركة أومكشوفة.
5. أنشئ أول مدير بواسطة `node backend/dist/bootstrap/provision-admin.js`، مع `TENANT_CODE` و`INITIAL_ADMIN_USERNAME` و`PROVISION_ADMIN_CONFIRM=CREATE_FIRST_ADMIN`، وكلمة مرور خفية مرتين على TTY أوملف `INITIAL_ADMIN_PASSWORD_FILE` خاص. المتغير النصي `INITIAL_ADMIN_PASSWORD` مرفوض؛ الأداة لا تعيد ضبط مدير موجود.
6. ابدأ الخدمات ثم اختبر HTTPS وreadiness والصلاحيات وعزل المستأجرين وrefresh/SSE/logout. `/api/health/ready` هو المسار الخارجي الصحيح عبر Caddy؛ فحص حاوية backend liveness وحده لا يكفي.
7. اختبر النسخ والاستعادة المعزولة، والرجوع بالصور، وRPO/RTO/PITR الحقيقي عند المزود قبل اعتماد الإطلاق.

مثال smoke بلا بيانات دخول، بعد تجهيز وتشغيل البيئة وفق الدليل:

```bash
PUBLIC_ORIGIN=https://staging.example.invalid SMOKE_HTTP_PORT=80 \
  node ops/production/release-smoke.js
```

بدّل النطاق إلى نطاق staging الحقيقي. الاختبار المصادق الاختياري يحتاج `SMOKE_ADMIN_USERNAME` و`SMOKE_ADMIN_PASSWORD_FILE` معاً، ويُحدث جلسات وتدوير tokens وتسجيل خروج؛ لا يصح وصفه بأنه قراءة فقط.

## عقد أداة backup/restore الحالي

[backup-restore-smoke.sh](backup-restore-smoke.sh) لا يجهز قاعدة الهدف ولا يحذفها أويمسح محتواها. يستخدم [preflight](backup-restore-preflight.sql) و[verification](backup-restore-verify.sql)، ويتطلب:

| المتغير | العقد |
|---|---|
| `DATABASE_URL` | اتصال لقراءة هوية قاعدة المصدر الحية |
| `BACKUP_DATABASE_URL` | **حساب نسخ مستقل عن runtime** على المصدر نفسه؛ `BYPASSRLS` وقراءة جميع الجداول والتسلسلات و`USAGE` للمخططات، مع امتيازات large objects عند وجودها |
| `RESTORE_DATABASE_URL` | اتصال حساب مستقل يملك الاستعادة والفحص الشامل إلى قاعدة scratch مجهزة مسبقاً |
| `APP_RUNTIME_ROLE` | اسم حساب دخول HTTP الحقيقي، مثل `assetx_app`؛ لا تضع `authenticated` |
| `RESTORE_DISPOSABLE_CONFIRM` | القيمة الدقيقة `empty-isolated-scratch` |
| `BACKUP_FILE` | اختياري، مسار إخراج **جديد غير موجود وليس symlink** داخل دليل خاص موثوق؛ دون هذا المتغير تزال النسخة المؤقتة بعد الاختبار |

يجب أن يكون الهدف:

- قاعدة موجودة فارغة معزولة، باسم يطابق `assetx_restore_smoke_[a-z0-9_]+` ومختلفة عن المصدر الحي حتى عند اختلاف aliases.
- بلا جلسات أخرى وبلا كائنات مستخدم سابقة؛ أداة الفحص لا تطرد الجلسات ولاتحوّل قاعدة مستخدمة إلى هدف صالح.
- بلا `CONNECT` لـ`PUBLIC` أوruntime **بما فيه المنح الموروثة والملكية القابلة للوصول**، قبل الاستعادة وبعدها. يجب أن توجد الأدوار المشار إليها في منح الأرشيف على cluster التدريب دون منحها الاتصال بالهدف.

المتغير القديم `ALLOW_DESTRUCTIVE_RESTORE` ليس التأكيد الحالي. لا تستخدم `--clean` أو`--create`، ولا تمنح التطبيق حساب النسخ لتجاوز RLS. إذا كان المزود لا يسمح بحساب نسخ شامل فاختبر آلية backup/PITR الرسمية لديه بدلاً من الادعاء أن backup بحساب runtime كامل.

الأوامر الكاملة لإنشاء الأدوار وتجهيز scratch وتشغيل الأداة دون كلمات مرور في argv موجودة في [قسم النسخ والاستعادة بدليل الإنتاج](../production/README.md). يمكن استخدام service strings غير سرية مثل `service=assetx_backup` مع `PGSERVICEFILE` و`PGPASSFILE` خاصين، و`verify-full` ومسار CA على المضيف.

تحتاج المقارنة إلى **مصدر ساكن من كل الكتابات** وcheckout مطابق لترحيلاته. تتحقق من مجموعة الترحيلات وتعريفات فهارس ودوال محددة وملخصات بيانات خاصة شاملة، لا مجرد عدد جداول. لـ`pg_dump` snapshot مستقل عن قراءات المقارنة؛ نجاح المقارنة لا يثبت عدم حدوث كتابة بين القراءات ولايضمن backup حياً متسقاً أوPITR أوRPO/RTO.

## التدريب المعزول وحالة التنفيذ

على Linux مخصص، ومحرك Docker محلي عبر Unix socket وCompose v2 وNode 22 وOpenSSL وGit، ومن checkout جديد نظيف منفصل قابل للحذف **دون ignored files أوbuild artifacts** (حتى `node_modules` و`.env` و`.claude`). لا يلزم `npm ci` على المضيف:

```bash
ALLOW_ISOLATED_REHEARSAL=true bash ops/production/rehearsal/run.sh
```

يرفض runner صور backend/web الموسومة مسبقاً بـSHA الحالي حتى لا يستبدل صور نشر قائمة. يُنشئ موارده الفريدة وبياناته المؤقتة ومنافذ loopback وCA داخلية، وينظف موارده المملوكة له؛ لا تستخدم override الخاص به يدوياً ضد مشروع قائم، ولاتطلب له شهادة عامة.

**لم تُنفّذ تجربة الصور/قاعدة البيانات/TLS/الاستعادة الفعلية لهذا التغيير لأن Docker غير متاح.** لا تعني الفحوص الثابتة أوالتقارير التاريخية أن staging الحقيقي نُشر أواجتاز القبول. سجّل نتائج تنفيذ فعلية قبل الإطلاق.

## الرجوع والمراجع

أوقف الترقية عند فشل أي بوابة قبول. أعد صور التطبيق السابقة ذات SHA معلوم فقط إن كانت متوافقة مع المخطط الحالي، واحفظ volumes شهادات Caddy. لا تنفّذ DB downgrade أعمى أوتحذف سجلات migration؛ الاستعادة أومعالجة البيانات قرار تشغيلي منفصل.

- [دليل الإنتاج الحالي](../production/README.md)
- [عمليات قاعدة البيانات](../database/README.md)
- [فهرس قاعدة البيانات وتحذيرات ملفات الاختبار](../../db/README.md)
- [تقرير staging التاريخي](../../docs/Staging-Rehearsal-Report.md) — سجل سابق، لا تعليمات نشر حالية ولا إثبات لهذا الإصدار.
