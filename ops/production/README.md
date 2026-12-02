# دليل تشغيل AssetX في الإنتاج

هذا هو **المرجع التشغيلي الحالي للإنتاج** في مستودع `assetx-enterprise-platform`. يستهدف خادم Linux واحداً يشغّل Docker Compose، مع PostgreSQL خارج الخادم. الأوامر التالية ينفذها مسؤول تشغيل وقاعدة بيانات، وليست خطوات تطلب من المستخدم النهائي كتابة أسراره في المحادثة.

للقراءة: **tenant** مستأجر، أي مؤسسة مستقلة ببياناتها؛ **migration** ترحيل لتحديث بنية قاعدة البيانات؛ **runtime** تشغيل التطبيق اليومي؛ و**migrator** حساب صيانة بنية القاعدة.

> **حالة التحقق:** وجود هذه الملفات لا يعني أن النظام نُشر أو اجتاز تجربة إنتاج حقيقية. Docker غير متاح في بيئة إعداد هذا التغيير؛ لم تُنفّذ فيها عملية بناء الصور أو تجربة PostgreSQL/TLS/الاستعادة الفعلية. لا يُعتمد الإطلاق قبل تنفيذ الاختبارات على بنية معزولة ثم على البنية المستهدفة وتسجيل نتائجها. التقارير القديمة توثيق لوقتها، وليست شهادة لهذا الإصدار.

## 1. التصميم المدعوم وحدود الثقة

- `gateway` هو Caddy، والخدمة الوحيدة ذات منافذ منشورة؛ الافتراضي **80 و443 فقط**. لا تنشر 3000 أو3001 أومنفذ PostgreSQL بواسطة هذا الملف. عند الحاجة إلى منافذ مضيف مخصصة تضبط `ASSETX_HTTP_PORT` و`ASSETX_HTTPS_PORT` وتطابق عنوان HTTPS العام كما هو موضح أدناه؛ تبقى منافذ Caddy داخل الحاوية 80/443.
- يرسل Caddy المسار العام `/api/*` **مباشرة إلى backend**، ويحذف بادئة `/api` مرة واحدة. مثال: `/api/health/ready` يصل إلى `/health/ready`. بقية الطلبات، ومنها `/login`، تصل إلى web.
- المسار إلى API هو Caddy ثم backend: **وسيط واحد**، ولذلك `TRUST_PROXY_HOPS=1`. لا تضع CDN أوload balancer أوNext proxy آخر أمام API دون مراجعة عنوان العميل، وحدود محاولات الدخول، وTLS، وعدد الوسطاء وإعادة الاختبار.
- شبكة `application` داخلية؛ web لا يتصل بقاعدة البيانات. backend يستخدم شبكة `database` للوصول إلى PostgreSQL الخارجي عبر TLS موثّق الهوية.
- تبقى قيمة `API_PROXY_TARGET=http://backend:3001` **وقت بناء Next ووقت تشغيله**. وجود المسار المباشر عبر Caddy ليس مبرراً لحذف build argument؛ إعادة كتابة المسارات في Next تُحسم أثناء البناء.
- `RUN_MIGRATIONS=false` ثابت في خدمة backend. الترحيلات إجراء صيانة منفصل، لا أثر جانبي لإعادة تشغيل التطبيق.
- مستخدم HTTP هو حساب الدخول الحقيقي `assetx_app`، وليس مالك البيانات أوحساب النسخ. و`authenticated` مجموعة صلاحيات `NOLOGIN` يرث منها الحساب صلاحيات البيانات المعتادة فقط.

المصدر التنفيذي هو [Compose](../../docker-compose.production.yml)، و[Caddyfile](Caddyfile)، و[routes.caddy](routes.caddy). لا تستخدم [ملف staging القديم](../../docker-compose.staging.yml) بديلاً للإنتاج؛ فهو لا يوفّر هذه البوابة أوتركيب شهادة CA.

## 2. ما يجب توفيره قبل التنفيذ

اطلب من مسؤول التشغيل توفير الآتي، **خارج المحادثة وGit**:

1. خادم Linux مُحدّث، Docker Engine وCompose v2 يدعم `up --wait`، ومساحة وذاكرة تكفي للبناء والتشغيل، ووصول إداري محصور. عضوية مجموعة Docker تعادل عملياً صلاحية إدارة الخادم.
2. Node.js 22 على جهاز التشغيل لفاحص Compose واختبار HTTPS، وأدوات PostgreSQL على الخادم (`psql`, `pg_dump`, `pg_restore`) متوافقة مع إصدار المزود. لا تستعمل `pg_dump` أقدم من الخادم. يلزم Bash وأدوات Linux ومنها `flock` وGNU `ln` لاختبار الاستعادة.
3. اسم نطاق فعلي، وسجلات DNS صحيحة بما فيها IPv6 إن نُشر، ووصول عام إلى 80/443، وبريد ACME صالح لإصدار شهادة HTTPS. لا تطلب شهادات عامة أثناء التدريب المعزول.
4. PostgreSQL خارجي مدعوم من المزود، وعنوان DNS يطابق شهادته، وسلسلة CA معتمدة، وسياسة شبكة تسمح بالاتصال من خادم backend وجهات الصيانة المصرح بها فقط. راجع دعم `ltree` و`pg_trgm`؛ الترحيل الأول قد يتجاوز عدم توفرهما، فلا تعتبر نجاحه وحده إثباتاً لتفعيلهما.
5. حساب إدارة قاعدة بيانات، وبيانات دخول منفصلة للترحيلات وللتطبيق وللنسخ، وحساب استعادة معزول عند التدريب. يجب أن يسمح المزود بعقد الصلاحيات أدناه؛ اسم حساب مثل `service_role` ليس دليلاً على ملاءمته.
6. نسخ احتياطية خارج الخادم، وتشفير وصلاحيات واحتفاظ معلوم، وPITR إن كان مطلوباً. **PITR** استعادة إلى نقطة زمنية، و**RPO** أقصى بيانات يمكن فقدها زمنياً، و**RTO** أقصى مدة مقبولة لإعادة الخدمة. اتفق على القيم واختبرها مع المزود، ولا تستنتجها من نجاح `pg_dump`.
7. إصدار مُراجَع، ونافذة صيانة، وصور الإصدار السابق وخطة رجوع، ومسؤول محدد عن قرار الإطلاق.

الأمثلة تفترض checkout موثوقاً في `/srv/assetx` وملفات خاصة في `/etc/assetx`. بدّل المسارات حسب خادمك، لكن أبقِ الأسرار خارج المستودع وخارج build context.

## 3. تجهيز الملفات الخاصة ومنع تسريب الأسرار

في جلسة تشغيل إدارية مخصصة، دون تسجيل تفصيلي للأوامر أوطباعة البيئة:

```bash
{
  set +x
  set -euo pipefail
  umask 077
  cd /srv/assetx
  # هذه المجموعة تعمل في الجلسة الحالية، فلا يبقى override من جلسة صيانة قديمة.
  unset DATABASE_URL JWT_ACCESS_SECRET JWT_REFRESH_SECRET DB_MIGRATOR_ROLE
  unset ASSETX_RELEASE ASSETX_DOMAIN ASSETX_PUBLIC_ORIGIN ACME_EMAIL POSTGRES_CA_FILE DB_POOL_MAX
  unset ASSETX_BIND_IP ASSETX_HTTP_PORT ASSETX_HTTPS_PORT
  unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES
  unset NODE_TLS_REJECT_UNAUTHORIZED PGSSLMODE PGOPTIONS
  unset INITIAL_ADMIN_PASSWORD INITIAL_ADMIN_PASSWORD_FILE
}
```

جهّز بالآلية الآمنة المعتمدة لديكم:

| الملف خارج المستودع | المحتوى والغرض |
|---|---|
| `/etc/assetx/runtime.env` | نسخة مكتملة من [.env.example](.env.example): بيانات **runtime فقط**، نطاق حقيقي، بريد، ومفتاحا JWT عشوائيان مستقلان، كل منهما 32 محرفاً على الأقل |
| `/etc/assetx/migrator.container.env` | ملف shell موثوق خاص بالصيانة يحتوي `DATABASE_URL` لحساب `assetx_migrator` فقط؛ ليس ملف runtime ولا يُستخدم مع `up` |
| `/etc/assetx/postgres-ca.pem` | شهادة/سلسلة CA العامة للتحقق من PostgreSQL، **وليست المفتاح الخاص للشهادة** |
| `/etc/assetx/pg_service.conf` و`/etc/assetx/pgpass` | إعدادات أدوات PostgreSQL على المضيف، مع كلمات المرور في الملف الخاص أوآلية المزود المعتمدة |

- اجعل الدليل الخاص `0700` والملفات المحتوية على أسرار `0600`، مملوكة لحساب التشغيل المعتمد. لا تلصق URL حقيقياً أوكلمة مرور في أمر، تذكرة، سجل CI أوالمحادثة. لا تستخدم `set -x` أو`env` أو`printenv` أوعرض `docker inspect` غير المنقّح.
- `runtime.env` صيغة Compose dotenv؛ لا تنفذه بواسطة `source`. ملف migrator وحده ملف shell موثوق، يُنشأ باقتباس صحيح بواسطة مدير الأسرار ويُقرأ في **subshell محمية** كما في المثال لاحقاً؛ لا تشغّل ملفاً أرسله طرف غير موثوق.
- ضع `sslmode=verify-full` مرة واحدة في كل URL إنتاجي، ولا تضف `ssl` override أوتعطّل تحقق TLS. شفّر المحارف المحجوزة في كلمات مرور URL ترميزاً صحيحاً.
- داخل الحاويات يكون `sslrootcert=/run/secrets/postgres-ca.pem`؛ أما أدوات المضيف فتستخدم مسار CA على المضيف. اجعل `POSTGRES_CA_FILE` مساراً مطلقاً لملف موجود؛ Compose لا ينشئه تلقائياً.
- backend يعمل بالمستخدم `node`، بمعرّف UID/GID 1000 في الصورة الحالية. يجب أن يقرأ ملف CA المركّب. يمكن أن تكون CA العامة `0644` داخل دليل المضيف الخاص؛ لا تجعلها `0600 root` ثم تتوقع أن يقرأها node. كلمة المرور المركّبة لإنشاء المدير لاحقاً سر مختلف وتحتاج صلاحية قراءة مقيدة مناسبة، لا `0644`.
- `ASSETX_DOMAIN` اسم المضيف وحده، و`ASSETX_PUBLIC_ORIGIN` عنوان HTTPS الكامل الذي يفتحه المستخدم، دون `/` أخيرة أومسار أواستعلام أوبيانات دخول. مثال افتراضي: `https://app.example.invalid`، أو`https://app.example.invalid:8443` مع `ASSETX_HTTPS_PORT=8443`. يرفض فاحص الإنتاج المنفذ الصفري أوعدم تطابق منفذ HTTPS المنشور مع العنوان؛ ترجمة منافذ خارجية مختلفة ليست ضمن هذا العقد المباشر. لا تضف `:443` صراحةً إلى العنوان الافتراضي. يستخدم Caddy هذا العنوان لتحويل HTTP مع حفظ المسار والاستعلام، وتستخدمه الخلفية نفسه لـCORS. يبقى إصدار/تجديد ACME محتاجاً وصول التحديات العام على 80/443؛ منفذ مخصص وحده لا يوفّر ذلك.
- مفتاحا JWT وبيانات الاتصال لا تدخل في متغيرات `NEXT_PUBLIC_*` أوبناء الواجهة. لا تغيّر مفاتيح JWT عند كل نشر؛ دوّرها بإجراء مدروس لأنه يؤثر في الجلسات.
- يستطيع مدير Docker قراءة بيئة الحاويات؛ ملف env لا يحمي من مسؤول خادم مخترق.

**كل أمر Compose يستخدم `--env-file` صريحاً خارج المستودع** واسم المشروع الثابت `assetx-production`. لا تنفّذ `docker compose config` إلى الطرفية؛ المخرجات تحتوي الأسرار. المسار المسموح للفحص:

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml config --format json \
  | node ops/production/check-compose.js
```

نجاحه فحص لبنية الإعداد، وليس اتصالاً بقاعدة البيانات ولا تدقيقاً كاملاً للصلاحيات. مع `pipefail` يجب أن ينجح طرفا الأنبوب. لا تحفظ JSON الناتج في artifact أوتضيف `tee`.

## 4. تجهيز أدوار PostgreSQL بأقل صلاحيات

**المثال التالي للمراجعة والتنفيذ الإداري على قاعدة مخصصة جديدة فقط**. الأدوار على مستوى cluster، وقد يكون `authenticated` موجوداً لدى المزود؛ لا تعِد إنشاءه أوتعديله عميانياً في بيئة مشتركة. على قاعدة موجودة راجع الملكية والعضويات والمنح الفعلية، وانقل الملكية بإجراء معتمد؛ لا تستعمل `REASSIGN OWNED` عشوائياً على خادم مشترك.

العقد المطلوب:

| الدور | المسموح | الممنوع |
|---|---|---|
| `assetx_migrator` | دخول محمي، ملكية مخطط وكائنات التطبيق، DDL وقت الصيانة | الاستخدام في خدمة HTTP أومنحه لـ runtime |
| `authenticated` | `NOLOGIN`، و`USAGE` للمخطط وDML المحدد في الترحيلات | ملكية، `CREATE`، `TEMP`، `TRIGGER`، أودور إداري يمكن الوصول إليه |
| `assetx_app` | دخول مباشر، `INHERIT` لعضوية `authenticated`، `CONNECT` للقاعدة وقراءة سجل الترحيلات | ملكية قاعدة/مخطط/جدول/دالة/نوع، `SUPERUSER/BYPASSRLS/CREATEDB/CREATEROLE/REPLICATION`، `CREATE/TEMP/TRIGGER`، أوترقية عبر عضوية/`SET ROLE`/`ADMIN OPTION` |
| `assetx_backup` | قراءة شاملة للنسخ بصلاحية `BYPASSRLS` مستقلة | HTTP أوكونه دوراً يرثه runtime |

نفّذ داخل `psql` الإداري المتصل عبر TLS بالقاعدة المخصصة `assetx`، بعد مراجعة الأسماء وسياسة المزود:

```sql
CREATE ROLE authenticated NOLOGIN INHERIT
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE assetx_migrator LOGIN NOINHERIT
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE assetx_app LOGIN INHERIT
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT authenticated TO assetx_app;

ALTER DATABASE assetx OWNER TO assetx_migrator;
-- PUBLIC يمنح CONNECT وTEMP افتراضياً؛ نلغي الجميع ثم نعيد اللازم فقط.
REVOKE ALL ON DATABASE assetx FROM PUBLIC;
REVOKE ALL ON DATABASE assetx FROM authenticated, assetx_app;
GRANT CONNECT ON DATABASE assetx TO assetx_app;

ALTER SCHEMA public OWNER TO assetx_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM authenticated, assetx_app;
GRANT USAGE ON SCHEMA public TO authenticated;

-- أو استعمل آلية أسرار المزود؛ لا تضع PASSWORD بقيمة نصية في SQL/argv.
\password assetx_migrator
\password assetx_app
```

يطلب `\password` كلمة المرور دون تضمينها في الأمر. اتبع سياسة التشفير والمصادقة لدى المزود. الحسابات المنشأة لا تحصل على كلمة مرور صالحة حتى هذه الخطوة/آلية المزود.

- الترحيلات تمنح DML المطلوب للمجموعة؛ لا تستبدل ذلك بـ `GRANT ALL`، الذي قد يمنح `TRIGGER` وامتيازات غير لازمة.
- إلغاء المنح المباشرة وحده لا يكفي: يجب ألا تمنح `PUBLIC` أومجموعة أخرى يصل إليها runtime هذه الصلاحيات في **أي مخطط قابل للاستخدام**. راجع أدوار الوصول لملفات الخادم وتنفيذ البرامج أيضاً.
- حساب التطبيق لا يكون عضواً مباشراً أوغير مباشر في migrator أوbackup أوأي مالك أوحساب إداري، حتى إن كانت العضوية `NOINHERIT`؛ إمكان `SET ROLE` مرفوض أيضاً.
- دور Supabase المسمى `service_role` قد يتجاوز RLS؛ **ليس بديلاً مكافئاً لـ `authenticated`** ولا يستخدم في HTTP. إن تعذر تحقيق العقد عند مزودك، توقف واطلب مراجعة المسؤول، ولا تتجاوز فحص النشر بتغيير اسم الحساب فقط.

## 5. إعداد أدوات PostgreSQL على المضيف

الحاويات التطبيقية ليست أدوات إدارة PostgreSQL. التهيئة والنسخ الآتيان يستخدمان أدوات المضيف القائمة، لا تركيب `psql` داخل صورة backend.

مثال غير سري لجزء من `/etc/assetx/pg_service.conf`؛ استبدل عنوان المزود الصحيح وكرّر حقول المضيف وTLS لكل خدمة:

```ini
[assetx_seed]
host=database.example.invalid
port=5432
dbname=assetx
user=assetx_migrator
sslmode=verify-full
sslrootcert=/etc/assetx/postgres-ca.pem
```

جهّز الخدمات التالية بنفس سياسة TLS، وكلمات مرورها في `pgpass` الخاص ذي صلاحية `0600` أوآلية مصادقة المزود؛ لا تطبع محتواه:

| اسم الخدمة | الحساب والقاعدة |
|---|---|
| `assetx_admin` | مسؤول المزود، قاعدة `assetx`؛ لإعداد الأدوار والمنح فقط |
| `assetx_seed` | `assetx_migrator`، قاعدة `assetx` |
| `assetx_runtime_host` | `assetx_app`، قاعدة `assetx`؛ مسار CA على المضيف |
| `assetx_backup` | `assetx_backup`، **نفس قاعدة المصدر** |
| `assetx_restore` | حساب الاستعادة المستقل، قاعدة scratch المحددة أدناه فقط |

مثال فتح الجلسة الإدارية دون URL أوكلمة مرور في argv، ودون تحميل `.psqlrc` أوانتظار مطالبة كلمة مرور اتصال:

```bash
PGSERVICEFILE=/etc/assetx/pg_service.conf PGPASSFILE=/etc/assetx/pgpass \
  PGSERVICE=assetx_admin \
  psql --no-password --no-psqlrc --set=ON_ERROR_STOP=1
```

## 6. تجهيز الإصدار والصور

تحقق من المستودع النشط `assetx-enterprise-platform`، ومن أن checkout يطابق الإصدار الموافق عليه. لا تنشر عملاً غير محفوظ أوتستعمل فرعاً يتحرك أثناء العملية.

```bash
git status --short
```

```bash
git rev-parse HEAD
```

```bash
node -e "const f=require('node:fs').readdirSync('db/migrations').filter(n=>/^\d+_.+\.sql$/.test(n)).sort(); console.log('Expected migrations:',f.length); console.log(f.join('\n'))"
```

اضبط `ASSETX_RELEASE` في الملف الخاص على **SHA الكامل المراجع، 40 محرفاً**. الصورة المحلية تصبح `assetx-backend:SHA` و`assetx-web:SHA`، وبوابة Caddy مثبتة بإصدار و`sha256` digest في Compose. لا تستخدم `latest` ولاتعد كتابة tag إصدار سابق. Git SHA يربط الصورة بالكود لكنه ليس content digest للصورة؛ سجل معرّفات الصور الفعلية ومصدر بنائها الموثوق واحتفظ بالصور السابقة للرجوع.

حالياً توجد 21 migration من `001_init.sql` إلى `021_inventory_location_workflow.sql`؛ **قائمة الإصدار الفعلية** أعلاه والفاحص الرسمي هما المرجع بعد أي تحديث، وليس رقماً قديماً في تقرير.

بعد فحص Compose في القسم 3، ولإصدار لم تُبنَ صوره بعد فقط، اسحب البوابة ثم ابنِ الصور. إن كانت tags هذا SHA موجودة ومُعتمدة فأعد استخدام صورها المسجلة، ولا تستبدلها بإعادة بناء غير مراجعة:

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml pull gateway
```

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml build --pull backend web
```

لا يبدأ البناء الخدمات. لا تدّع نجاح الصورة قبل بنائها واختبارها فعلياً. راجع مخرجات البناء قبل مشاركتها ولا تضع أسراراً في build arguments.

## 7. الترحيلات ثم الفحص ثم التهيئة الأولى

### أ. نافذة الصيانة والترحيلات

للترقية: تحقق من نسخة احتياطية قابلة للاستعادة قبل تغيير المخطط، ووافق على أثر الترحيلات وتوافق الإصدار السابق معها. أوقف جميع مصادر الكتابة عند احتياج الإجراء إلى سكون المصدر، لا طلبات المتصفح وحدها. مثال إيقاف خدمات هذا المشروع في نافذة الصيانة:

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml stop gateway web backend
```

لا تحتاج القاعدة الجديدة الفارغة إلى «نسخة بيانات سابقة»، لكن يلزم اختبار مسار النسخ والاستعادة قبل قبول الإطلاق. لا تشغّل أي migration يدوياً بديلاً للمحمّل الرسمي، ولا تشغّل jobين معاً. المحمّل ليس قفلاً موزعاً ولا معاملة شاملة لكل الملفات؛ الفشل قد يترك ترحيلات سابقة مطبقة، ويحتاج تشخيصاً لا إعادة عمياء.

شغّل **الأمر الرسمي فقط** في subshell تنتهي قبل أي `up`. القفل التالي يمنع التوازي على هذا الخادم؛ اجعل pipeline محمياً ومتسلسلاً أيضاً، ومنع أي مشغل آخر من تطبيق الترحيلات خارج هذا المسار:

```bash
(
  set +x
  set -euo pipefail
  set -a
  . /etc/assetx/migrator.container.env
  set +a
  : "${DATABASE_URL:?Private migrator connection is required}"
  flock --nonblock /etc/assetx/migrations.lock \
    docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
      -f docker-compose.production.yml run --rm --no-deps -T \
      -e DATABASE_URL backend node backend/dist/bootstrap/migrate.js
)
```

`-e DATABASE_URL` يمرر **اسم المفتاح فقط**؛ لا تكتب قيمته بعده. و`--no-deps` يمنع تشغيل الخدمات التابعة أثناء الصيانة. متغير migrator قد يتقدم على قيمة runtime أثناء تفسير Compose داخل هذه العملية فقط؛ لذلك لا تقرأ ملفه في الجلسة الأم ولا تعِد استعماله مع `up`. ملف الصيانة منفصل، ولا يُضاف URL المالك كمتغير جديد إلى خدمة backend.

بعد الترحيل، ينفذ المسؤول داخل `psql` الإداري:

```sql
GRANT SELECT ON TABLE public.schema_migrations TO assetx_app;
```

لا تمنح التطبيق الكتابة في سجل الترحيلات، ولا تستخدم بيانات migrator لتجاوز خطأ قراءة هذا السجل.

### ب. فحص النشر بحساب runtime الحقيقي

من الجلسة النظيفة، **بلا source لملف migrator**:

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml run --rm --no-deps -T \
  backend node backend/dist/bootstrap/deployment-check.js
```

يستخدم `DATABASE_URL` الخاص بالتطبيق واسم `DB_MIGRATOR_ROLE`، وليس كلمة مروره. الفحص معاملة قراءة فقط في catalogs: تحقق TLS المتفاوض عليه والهوية، ومجموعة الترحيلات المتوقعة، وتعريفات الفهارس العشرة في 017، ودخول runtime المباشر وعضوية `authenticated NOLOGIN` الموروثة، وعدم الملكية وامتيازات DDL أوالترقية القابلة للوصول. لا ينشئ حساباً أوtenant ولا يحاول `CREATE/SET ROLE` لاختبار الصلاحيات.

**حدوده مهمة:** لا يدقق أجسام دوال `SECURITY DEFINER` أوكود extensions اعتباطياً، ولا سياسة الشبكة أوحسابات المزود الخارجية أوكل سلامة الأعمال. يراجعها مسؤول مستقل؛ الدالة ذات `SECURITY DEFINER` تنفذ بسلطة مالكها. نجاح الفحص ليس إذناً بمنح HTTP صلاحيات المالك.

### ج. seed للمستأجر الأول فقط

اختر `tenant_code` حقيقياً ثابتاً: من 2 إلى63 محرفاً، يبدأ بحرف إنجليزي صغير أورقم، وباقيه أحرف صغيرة وأرقام و`_` أو`-`. الأمثلة `org_main` و`Organization name` قيم توضيحية يجب تغييرها.

من جذر المستودع، استخدم [seed-tenant.sh](../database/seed-tenant.sh) القائم مع خدمة libpq الخاصة بالمضيف، فلا يظهر URL سري في argv:

```bash
PGSERVICEFILE=/etc/assetx/pg_service.conf PGPASSFILE=/etc/assetx/pgpass \
  DATABASE_URL='service=assetx_seed' TENANT_CODE=org_main TENANT_NAME='Organization name' \
  bash ops/database/seed-tenant.sh
```

السكربت يتطلب `DATABASE_URL` و`TENANT_CODE`، ويقبل `TENANT_NAME` (افتراضياً `AssetX TENANT_CODE`). يحل/ينشئ tenant، ثم يضبط `app.tenant_id` محلياً داخل معاملة ويطبق **000 ثم001 ثم002**. قيمة `DATABASE_URL` هنا service string غير سرية تقبلها أدوات PostgreSQL، وليست URL حاوية backend؛ لا تستعملها في متغير runtime أوCLIs التي تتطلب PostgreSQL URL.

**قيد الأداة الحالية:** تستدعي `psql` مع `ON_ERROR_STOP` لكن دون `--no-password --no-psqlrc`. لذا شغّلها من حساب تشغيل خاص، بملفات خدمة/كلمات مرور صالحة وملفات بدء `psql` موثوقة ومراجعة؛ لا تعتمد عليها لتعطيل startup scripts أوالمطالبات تلقائياً. تستعمل أوامر `psql` اليدوية في هذا الدليل العلمين صراحةً. ولا تمرر للسكربت URL يحتوي كلمة مرور لأنه يمرره كوسيط إلى `psql`.

الـseed لا ينشئ مستخدمين تجريبيين. لا تفعّل `ASSETX_SEED_DEMO` في الإنتاج. راجع الإعدادات الافتراضية بعد الدخول، ومنها اسم المؤسسة التوضيحي في seed.

### د. إنشاء أول مدير دون كلمة مرور في البيئة

استخدم أداة الصيانة [provision-admin](../../backend/src/bootstrap/provision-admin.ts) **مرة واحدة** بعد seed. لا تنشئ tenant أوالأدوار بنفسها. بدّل قيمتي tenant واسم المستخدم في المثال، وشغّله من طرفية TTY حقيقية دون pipe أو`-T`:

```bash
(
  set +x
  set -euo pipefail
  set -a
  . /etc/assetx/migrator.container.env
  set +a
  export TENANT_CODE=org_main
  export INITIAL_ADMIN_USERNAME=first_admin
  export PROVISION_ADMIN_CONFIRM=CREATE_FIRST_ADMIN
  unset INITIAL_ADMIN_PASSWORD INITIAL_ADMIN_PASSWORD_FILE
  docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
    -f docker-compose.production.yml run --rm --no-deps --interactive \
    -e DATABASE_URL -e TENANT_CODE -e INITIAL_ADMIN_USERNAME -e PROVISION_ADMIN_CONFIRM \
    backend node backend/dist/bootstrap/provision-admin.js
)
```

تطلب الأداة كلمة المرور **مرتين دون إظهارها**. الحد الأدنى الحالي 10 محارف، وحرف Unicode ورقم، وألا تساوي اسم المستخدم؛ استعمل كلمة مولدة أقوى من الحد الأدنى. المتغير `INITIAL_ADMIN_PASSWORD` مرفوض عمداً؛ لا تضع كلمة المرور في `.env` أوarguments.

للتشغيل غير التفاعلي، يجهّز مدير الأسرار ملفاً مؤقتاً خاصاً يمكن لـnode UID 1000 قراءته عند تركيبه، ثم يستخدم **بديلاً** محمياً:

```bash
(
  set +x
  set -euo pipefail
  set -a
  . /etc/assetx/migrator.container.env
  set +a
  export TENANT_CODE=org_main
  export INITIAL_ADMIN_USERNAME=first_admin
  export PROVISION_ADMIN_CONFIRM=CREATE_FIRST_ADMIN
  unset INITIAL_ADMIN_PASSWORD
  export INITIAL_ADMIN_PASSWORD_FILE=/run/secrets/initial-admin-password
  docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
    -f docker-compose.production.yml run --rm --no-deps -T \
    --volume /etc/assetx/initial-admin.password:/run/secrets/initial-admin-password:ro \
    -e DATABASE_URL -e TENANT_CODE -e INITIAL_ADMIN_USERNAME -e PROVISION_ADMIN_CONFIRM \
    -e INITIAL_ADMIN_PASSWORD_FILE \
    backend node backend/dist/bootstrap/provision-admin.js
)
```

هذا **بديل للأمر التفاعلي، وليس أمراً ثانياً بعد نجاحه**. لا تحتفظ بملف كلمة المرور بعد إجراء التسليم المعتمد. ملفه سطر واحد (يُسمح بنهاية سطر واحدة)، وليس ملف env. ترفض الأداة مديراً موجوداً حتى لو كان غير نشط، وترفض اسم مستخدم موجوداً؛ لا تغيّر كلمة مرور ولا تعيد تفعيل حساب. الاسترداد أوإعادة الضبط إجراء آخر مصرح به، وليس إعادة تشغيل أداة «أول مدير».

على مضيف بُني فيه backend، المقابل هو `npm --prefix backend run users:provision-admin`؛ وعلى الصورة المسار الصحيح هو `node backend/dist/bootstrap/provision-admin.js` من `/app`. لا تخلط بين مسار npm داخل backend ومسار الصورة.

## 8. بدء الخدمة واختبار الإصدار

بعد نجاح الخطوات السابقة وخروج جميع subshells الخاصة بالصيانة:

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml up -d --no-build --wait --wait-timeout 180
```

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml ps
```

```bash
PUBLIC_ORIGIN=https://app.example.invalid SMOKE_HTTP_PORT=80 \
  node ops/production/release-smoke.js
```

اجعل `PUBLIC_ORIGIN` مطابقاً لـ`ASSETX_PUBLIC_ORIGIN` الحقيقي، بما فيه المنفذ غير الافتراضي، و`SMOKE_HTTP_PORT` مطابقاً لمنفذ HTTP المنشور. الاختبار يستخدم HTTPS مع تحقق الشهادة، ويفحص `/login` و`/api/health/live` و`/api/health/ready`، ورفض الوصول غير المصادق إلى مورد محمي، و404 لمسار API مجهول. وعند تحديد `SMOKE_HTTP_PORT` يتحقق أن التحويل يطابق **عنوان HTTPS ومنفذه ومسار الطلب واستعلامه كاملاً**؛ تحويل إلى المضيف نفسه على منفذ خاطئ لا ينجح. يمكن استخدام `bash ops/production/release-smoke.sh` بدلاً من استدعاء Node مباشرة.

فحص الحاوية backend هو **liveness**، أي أن العملية تعمل، ولا يعتمد على قاعدة البيانات. **readiness** تعني جاهزية خدمة الطلبات وقاعدة البيانات؛ لذلك نجاح `up --wait` أوCaddy health وحده غير كافٍ.

لاختبار دخول فعلي وصلاحيات وSSE، استعمل حساب فحص مُصرحاً له وملف كلمة مرور خاصاً على المضيف:

```bash
PUBLIC_ORIGIN=https://app.example.invalid SMOKE_HTTP_PORT=80 \
  SMOKE_ADMIN_USERNAME=approved_smoke_user \
  SMOKE_ADMIN_PASSWORD_FILE=/etc/assetx/smoke-user.password \
  node ops/production/release-smoke.js
```

يجب تقديم اسم المستخدم وملف كلمة المرور معاً. هذا الاختبار **ليس قراءة فقط**: يسجل دخولاً، ويدوّر refresh token مرتين، ويقرأ مورداً مصادقاً، ويفتح SSE ويتحقق من وصوله دون buffering، ثم يسجل خروج جلسة الاختبار ويرفض refresh اللاحق. لا يطبع كلمات المرور أوtokens. راجع أيضاً تدفقات المستخدم الأساسية وعزل المستأجرين بحسابات اختبار معتمدة؛ لا تعتبر نجاح الصفحة الرئيسية دليلاً عليها.

`SMOKE_CA_FILE` لملف CA موثوق عند الحاجة، وليس لتعطيل TLS. المتغيران `SMOKE_CONNECT_IP` و`SMOKE_ASSERT_PROXY_LIMIT` مخصصان لاسم التدريب `assetx.test` فقط؛ لا تستخدم probe لمحاولات الدخول الفاشلة ضد الإنتاج.

## 9. النسخ الاحتياطي وتجربة الاستعادة الآمنة

### حساب المصدر

**لا تستعمل runtime للنسخ**: RLS قد يخفي صفوفاً؛ وملكية الجداول وحدها ليست بديلاً مضموناً لتجاوز RLS عند وجود `FORCE ROW LEVEL SECURITY`. ينفّذ مسؤول المزود المثال الآتي بعد مراجعة السياسة وعلى القاعدة المخصصة، ولا تُمنح عضوية الحساب للتطبيق:

```sql
CREATE ROLE assetx_backup LOGIN NOINHERIT
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
GRANT CONNECT ON DATABASE assetx TO assetx_backup;
GRANT USAGE ON SCHEMA public TO assetx_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO assetx_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO assetx_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE assetx_migrator IN SCHEMA public
  GRANT SELECT ON TABLES TO assetx_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE assetx_migrator IN SCHEMA public
  GRANT SELECT ON SEQUENCES TO assetx_backup;
\password assetx_backup
```

إن وُجدت مخططات تطبيقية أخرى فيجب `USAGE` وقراءة جميع جداولها وتسلسلاتها الحالية والمستقبلية أيضاً، ومنح قراءة large objects إن استُخدمت. `BYPASSRLS` لا يمنح `SELECT` تلقائياً. إذا لم يسمح المزود بهذا الحساب فاستعمل backup/PITR الرسمي للمزود واختبر استعادته؛ لا تدّع أن السكربت التالي يعمل بحساب runtime أوأزل حارسه.

### إعداد هدف scratch يدوياً قبل السكربت

[backup-restore-smoke.sh](../staging/backup-restore-smoke.sh) أداة اختبار، **وليست أداة تجعل الهدف آمناً**. أنشئ مسبقاً قاعدة فارغة معزولة باسم يطابق `assetx_restore_smoke_[a-z0-9_]+`؛ مثال الاسم `assetx_restore_smoke_ticket123`. يلزم حساب استعادة مباشر مستقل عن runtime، يملك قدرة استعادة الكائنات وفحص كل البيانات، و`BYPASSRLS` (أوإدارة المزود المكافئة التي يقبلها الفاحص).

يجهّز مسؤول المزود حساب `assetx_restore` سلفاً مع الصلاحيات المراجعة اللازمة للأرشيف. `BYPASSRLS` وملكية القاعدة وحدهما قد لا يكفيان لاستعادة extensions أوACLs و`ALTER DEFAULT PRIVILEGES FOR ROLE` المصدر؛ `--no-owner` ليس إلغاءً للمنح/الأدوار الأصلية. قد يلزم حساب إدارة استعادة معتمد من المزود كما في التدريب المعزول؛ لا تمنح runtime هذه السلطة ولاتتجاوز أخطاء الاستعادة.

مثال **إداري للمراجعة فقط** يفترض وجود حساب الاستعادة وكفاية صلاحياته، ويفضّل خادم تدريب منفصلاً؛ `CREATE DATABASE` خارج أي معاملة:

```sql
CREATE DATABASE assetx_restore_smoke_ticket123
  OWNER assetx_restore TEMPLATE template0;
REVOKE ALL ON DATABASE assetx_restore_smoke_ticket123
  FROM PUBLIC, authenticated, assetx_app;
GRANT CONNECT ON DATABASE assetx_restore_smoke_ticket123 TO assetx_restore;
```

إن كان التدريب على cluster منفصل، يجب أن توجد فيه أسماء كل الأدوار التي تشير إليها منح الأرشيف، مثل `authenticated` و`assetx_migrator` و`assetx_backup`، وكذلك **login runtime الفعلي** المطلوب للفحص؛ لا تنسخ أسرار الإنتاج أوصلاحياته الإدارية إليها. امنع runtime من الاتصال بقاعدة scratch وراجع عضوياته هناك أيضاً. يجب ألا يكون أي دور يمكن أن يصل إليه runtime مالكاً للهدف، وألا تمنحه عضوية مستعادة/موروثة حق `CONNECT`. امنع أيضاً اتصال التطبيقات وأي خدمة أوشخص غير مصرح له عبر شبكة المزود.

- يجب أن تكون القاعدة فارغة من كائنات المستخدم وextensions غير `plpgsql` وdefault ACLs وغيرها مما يرفضه preflight؛ قاعدة فيها جداول قديمة ليست هدفاً مقبولاً.
- أغلق جلسة التجهيز وأي مراقبة/connection pool يتصل بالهدف قبل الاختبار. **لا جلسات أخرى**، ولا سكربت لقتل الجلسات كي يمر الحارس.
- ألغِ `PUBLIC CONNECT` وحق runtime **الفعلي بما فيه الموروث** قبل الاختبار. مجرد عدم توزيع URL ليس عزلاً.
- السكربت لا ينشئ الهدف، ولا يسقط قاعدة أويمسحها، ولا يغيّر المنح، ولا يطرد الجلسات؛ ولا يستخدم `--clean` أو`--create`. إذا رفض هدفاً فلا توسّع صلاحيات التطبيق ولا تعِد توجيهه إلى قاعدة قائمة.

### تشغيل المقارنة في نافذة مصدر ساكنة

طابق checkout مع ترحيلات قاعدة المصدر بالضبط، وأوقف **كل** الكتابات بما فيها jobs والتكاملات في نافذة صيانة معلومة. جهّز دليل إخراج خاصاً موثوقاً؛ مسار `BACKUP_FILE` **يجب ألا يكون موجوداً، ولا symlink حتى إن كان مكسوراً**. المثال التالي يستخدم أسماء خدمات libpq فلا تظهر كلمات مرور أوURLs سرية في arguments الأدوات:

```bash
(
  set +x
  set -euo pipefail
  umask 077
  export PGSERVICEFILE=/etc/assetx/pg_service.conf
  export PGPASSFILE=/etc/assetx/pgpass
  export DATABASE_URL='service=assetx_runtime_host'
  export BACKUP_DATABASE_URL='service=assetx_backup'
  export RESTORE_DATABASE_URL='service=assetx_restore'
  export APP_RUNTIME_ROLE=assetx_app
  export RESTORE_DISPOSABLE_CONFIRM=empty-isolated-scratch
  export BACKUP_FILE=/var/backups/assetx/new-approved-rehearsal.dump
  bash ops/staging/backup-restore-smoke.sh
)
```

الاسم أعلاه توضيحي جديد لكل مرة، وليس أمراً لاستبدال backup قائم. لا تستخدم `ALLOW_DESTRUCTIVE_RESTORE` القديم؛ ليس عقد التأكيد الحالي. المتغيرات المطلوبة:

| المتغير | المعنى |
|---|---|
| `DATABASE_URL` | اتصال لقراءة **هوية المصدر الحية**؛ لا يفترض السكربت أن اختلاف نص URL يعني اختلاف قاعدة |
| `BACKUP_DATABASE_URL` | حساب النسخ الشامل، ويجب أن يقود إلى نفس المصدر الحي |
| `RESTORE_DATABASE_URL` | حساب الاستعادة على الهدف الفارغ المعزول فقط |
| `APP_RUNTIME_ROLE` | **اسم حساب الدخول الفعلي** `assetx_app`، لا المجموعة `authenticated` |
| `RESTORE_DISPOSABLE_CONFIRM` | القيمة الدقيقة `empty-isolated-scratch` بعد تجهيز الهدف، وليست إذناً للسكربت لمسحه |
| `BACKUP_FILE` | اختياري: ملف جديد يُنشر دون استبدال بعد نجاح الفحص؛ إن حُذف المتغير تزال النسخة المؤقتة ولا يبقى backup دائم |

تتضمن الحواجز: تحقق الهوية الحية للمصدر/حساب النسخ/الهدف، وصلاحية قراءة كل البيانات، وفراغ الهدف وعزله، وإعادة فحصه قبل الاستعادة وبعدها. تستعيد الأداة بمعاملة واحدة ودون تغيير ملكية المصدر؛ وتفحص سجل الترحيلات المطابق للمستودع، وتعريفات الفهارس ودوال محددة وصلاحياتها، وملخصات بيانات خاصة لجميع الصفوف/الأعمدة والتسلسلات وlarge objects المدعومة، لا مجرد عدد جداول. لا تطبع الصفوف أوالملخصات التفصيلية؛ وترفض foreign tables غير المشمولة.

**حدود الإثبات:** لـ`pg_dump` snapshot خاص، وقراءات المقارنة قبل/بعد/بعد الاستعادة snapshots مستقلة؛ تساويها لا يثبت عدم وقوع كتابات بين القراءات ولا يضمن اتساق backup حي كامل بهذا الاختبار. لذلك هو تدريب **مصدر ساكن** وليس ضمان نسخ online أوPITR أوتعافٍ كامل. لا يعد هذا اختباراً لكل الدوال وextensions وسياسات المزود. النتيجة لا تثبت تلقائياً أن النسخة الموجودة خارج الخادم قابلة للاسترداد ضمن RPO/RTO.

بعد التدريب يراجع المسؤول الهدف المعزول ويتخلص منه بإجراء منفصل ومصرح به. السكربت لا يسقطه تلقائياً ولا يحوّله إلى قاعدة تشغيل. لا تشغّل أياً من هذه الخطوات على حساب أوbackup حالي دون تصريح مناسب للبيئة المستهدفة.

## 10. التشغيل المستمر والرجوع

- احتفظ بالـvolumes المسماة `gateway_data` و`gateway_config`، وباسم مشروع Compose الثابت. `/data` يحفظ شهادات Caddy وحالة ACME؛ فقده قد يؤدي إلى إعادة الإصدار وحدود المزود. خطط لنسخه واستعادته مع صلاحياته. **لا تستخدم `down -v` في إجراءات التحديث أوالرجوع.**
- راقب HTTPS وصلاحية الشهادات وDNS، و`/api/health/ready` من خارج الحاويات، ومعدلات 5xx و401/429 غير الطبيعية، وlatency، وpool قاعدة البيانات، واتصالاتها ومساحتها، ومساحة الخادم والذاكرة وإعادة التشغيل، وعمر آخر backup ونتيجة الاستعادة/PITR. عين وجهة تنبيه وشخص استجابة؛ تحديد حجم logs في Compose ليس منصة مراقبة مركزية.
- لا تنشر raw logs أوenvironment/Compose JSON ضمن tickets. ملفات النسخ تشمل بيانات جميع المستأجرين؛ تعامل معها كأسرار، مع تشفير وتخزين خارج الخادم وضبط وصول واحتفاظ واختبار استعادة دوري.
- حدّث الصور والإضافات والأدوات بإصدارات مُراجعة؛ صلاحيات ومسارات وشهادات هذا الدليل تحتاج إعادة فحص بعد أي تعديل للبنية.

عند فشل migration أوpreflight أوsmoke: **أوقف الإطلاق** واحتفظ بالأدلة المنقحة. للرجوع بالتطبيق، تأكد أولاً أن المخطط الحالي يدعم الإصدار السابق، ثم أعد `ASSETX_RELEASE` في ملف runtime إلى SHA السابق وصوره المحفوظة وCompose/Caddy الموافقين له. أعد فحص الإعداد وشغّل دون بناء ودون pull غير مقصود، ثم أعد smoke:

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml config --format json \
  | node ops/production/check-compose.js
```

```bash
docker compose --env-file /etc/assetx/runtime.env --project-name assetx-production \
  -f docker-compose.production.yml up -d --no-build --pull never --wait --wait-timeout 180
```

**لا تنفذ downgrade أعمى لقاعدة البيانات، ولاتحذف سجل migration لإعادتها.** عند تغيير بيانات غير متوافق، يقرر المسؤول forward-fix أوmigration عكسية مُراجعة أوالاستعادة/PITR مع قبول أثر فقد البيانات والزمن. رجوع صور التطبيق لا يرجع قاعدة البيانات ولايعوّض اختبار الاستعادة.

## 11. بوابة قبول الإطلاق والتدريب المعزول

لا تضع علامة نجاح إلا بدليل تنفيذ محفوظ دون أسرار:

- [ ] بناء صور SHA المراجَع وتسجيل هوياتها، وفحص Compose عبر الأنبوب الآمن.
- [ ] PostgreSQL وCA وTLS حقيقي، وقيود شبكة وأدوار وملكية دون امتيازات runtime إضافية.
- [ ] ترحيلات متسلسلة بحساب الصيانة، ثم `SELECT` لسجلها وفحص deployment بحساب runtime.
- [ ] seed الصحيح، وأول مدير بإجراء خفي، دون demo users أوكلمة مرور مكشوفة.
- [ ] HTTPS وتحويل HTTP إلى الأصل والمنفذ الصحيحين مع حفظ المسار والاستعلام، وreadiness وعزل `/api`، واختبار مصادق يشمل refresh/SSE/logout وعزل المستأجرين.
- [ ] تدريب استعادة إلى هدف فارغ معزول، وفحص النسخ الخارجية وPITR وRPO/RTO لدى المزود.
- [ ] مراقبة وتنبيهات وخطة رجوع مجربة، وحفظ شهادات Caddy والنسخ خارج الخادم.

مسار التدريب المحمي هو [rehearsal/run.sh](rehearsal/run.sh). على **checkout جديد نظيف منفصل وقابل للحذف، دون ملفات ignored أوbuild artifacts أيضاً** (حتى `node_modules` و`.env` و`.claude`)، ومحرك Docker محلي مخصص للتجربة عبر Unix socket على Linux، مع Compose v2 وNode 22 وOpenSSL وGit. لا يلزم `npm ci` على المضيف للتدريب؛ البناء داخل الصور:

```bash
ALLOW_ISOLATED_REHEARSAL=true bash ops/production/rehearsal/run.sh
```

يرفض runner العمل دون التأكيد، أوعند تعذر فحص Git أوعدم نظافة checkout، أوعند استعمال محرك Docker بعيد. يُنشئ مشروعاً ودليلاً مؤقتاً فريدين، واعتمادات fixture فقط، ومنافذ loopback مؤقتة وCA داخلية؛ ويمسح متغيرات الاتصال والأسرار و`SMOKE_*` الموروثة قبل إنشاء إعداداته. لا يستخدم بيانات الإنتاج ولا يطلب شهادات عامة ولا ينشر إصداراً عاماً.

صور التدريب لها أسماء مستقلة لكل تشغيل، مثل `assetx-rehearsal-<random>-backend:<HEAD_SHA>` و`assetx-rehearsal-<random>-web:<HEAD_SHA>`؛ تبقى علامة SHA كاملة، لكن لا يكتب التدريب فوق صور الإنتاج `assetx-backend:<SHA>` و`assetx-web:<SHA>` ولا يشترك تشغيلان في أسمائهما. لا تحذف صور نشر قائمة لتشغيل التدريب. التنظيف مخصص لموارده وصوره التي أنشأها؛ وإذا فشل يبلغ عن موارده المتبقية للمراجعة.

يحجز التدريب أولاً منافذ عشوائية على `127.0.0.1`، ثم يكتشفها ويثبت أرقامها و`ASSETX_PUBLIC_ORIGIN` المطابق في ملفه الخاص، ويعيد إنشاء backend وgateway ويتحقق من عدم تغير المنافذ قبل smoke. يفحص [فاحص التدريب المحدود](rehearsal/check-compose.js) هوية المشروع وSHA والنطاق والقاعدة الاصطناعية وربط loopback قبل تكييف نسخة الإعداد لفاحص الإنتاج: يبدل أسماء صور التدريب في النسخة فقط، ويستبدل المنفذين الصفريين بقيم 80/443 **في فحص مرحلة الحجز الأولية فقط**. الفحص النهائي يستخدم المنافذ الفعلية؛ فاحص الإنتاج نفسه لا يقبل منفذاً صفرياً أوعنوان HTTPS غير مطابق.

الغرض منه اختبار البناء وPostgreSQL/TLS والترحيلات وruntime وأول مدير وHTTPS وrefresh/SSE وإعادة التشغيل والاستعادة المعزولة. هذه **وظيفة runner وليست نتائج محققة هنا**؛ لم يُنفّذ لعدم توفر Docker. لا تشغّل override الخاص به على مشروع قائم، ولا تعتبر وجوده أونجاح فحوصه الثابتة نتيجة تدريب فعلي.

## مراجع حالية

- [تشغيل قاعدة البيانات والتطوير المحلي](../database/README.md)
- [دليل staging وحدود الملف القديم](../staging/README.md)
- [فهرس ملفات قاعدة البيانات وتحذيرات verification](../../db/README.md)
- [فاحص إعداد Compose](check-compose.js) و[اختبار الإصدار](release-smoke.js)
- [فاحص runtime](../../backend/src/bootstrap/deployment-check.ts) و[CLI الترحيل الرسمي](../../backend/src/bootstrap/migrate.ts)
