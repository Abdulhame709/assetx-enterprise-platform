# استضافة مجانية: Neon + Vercel + Netlify

تاريخ: 2026-12-02

نشر تجريبي **مجاني بالكامل وبلا بطاقة دفع**:

```
المتصفح
  └── Netlify (Next.js)  ──HTTPS──▶  Vercel (NestJS serverless)  ──TLS──▶  Neon (PostgreSQL)
```

| المكوّن | الاستضافة | الخطة |
| --- | --- | --- |
| الواجهة | Netlify | Free |
| الباكند | Vercel (دالة serverless) | Hobby |
| قاعدة البيانات | Neon (Frankfurt) | Free |

> هذا النشر للعرض والاختبار، وليس بديلًا عن متطلبات P0-5 (قاعدة مُدارة إنتاجية باتفاقية خدمة وأسرار إنتاجية). حدود الخطط المجانية في القسم الأخير.

---

## 1. قاعدة البيانات على Neon

1. مشروع `assetx-enterprise-platform` في `AWS Europe Central 1 (Frankfurt)`.
2. نسخ سلسلة الاتصال من **Connect**.
3. **شرط أمني إلزامي** — التطبيق يرفض الإقلاع في الإنتاج إن لم تكن السلسلة تستخدم تحققًا كاملًا للشهادة:
   - استبدل `sslmode=require` بـ `sslmode=verify-full`.
   - احذف `channel_binding` إن وُجد، ولا تضف معامل `ssl`.
4. تطبيق الترحيلات:

   ```powershell
   $env:NODE_ENV = 'production'
   $env:DATABASE_URL = '<connection-string-with-sslmode=verify-full>'
   npm --prefix backend run db:migrate
   ```

   الترحيلات idempotent عبر جدول `schema_migrations`؛ تشغيلها مرة أخرى آمن.

5. بذر المرجعيات في جلسة واحدة (البذر يعتمد على `app.tenant_id`):

   ```sql
   INSERT INTO tenants (tenant_code, name, status)
   VALUES ('demo', 'AssetX Demo', 'active')
   ON CONFLICT (tenant_code) DO NOTHING;

   SELECT set_config('app.tenant_id', (SELECT id::text FROM tenants WHERE tenant_code = 'demo'), false);
   ```

   ثم في نفس الجلسة: `db/seed/000_location_types.sql` ثم `001_seed.sql` ثم `002_permissions.sql`.

6. أول مسؤول (كلمة المرور من ملف، لا من سطر الأوامر):

   ```powershell
   $env:TENANT_CODE = 'demo'
   $env:INITIAL_ADMIN_USERNAME = 'admin'
   $env:PROVISION_ADMIN_CONFIRM = 'CREATE_FIRST_ADMIN'
   $env:INITIAL_ADMIN_PASSWORD_FILE = '<path-to-password-file>'
   npm --prefix backend run users:provision-admin
   ```

---

## 2. الباكند على Vercel

المدخل `backend/api/index.js` يهيّئ تطبيق Nest مرة واحدة لكل نسخة دافئة ثم يسلّم الطلب لمثيل Express مباشرة، و`backend/vercel.json` يحوّل كل المسارات إلى الدالة ويضمّن `dist/**`.

### إعدادات المشروع

| الإعداد | القيمة |
| --- | --- |
| Root Directory | `backend` |
| Framework Preset | `Other` (وليس Container) |
| Build Command | `npm run build` |
| Output Directory | افتراضي (المشروع يحتوي `public/.gitkeep` لأن Vercel يطلب مجلد إخراج ثابتًا) |
| Node.js Version | `22.x` |

> لا ترفع `backend/Dockerfile` ضمن حزمة Vercel؛ الملف مذكور في `backend/.vercelignore` لأنه معدة للنشر الذاتي بسياق جذر المستودع.

### متغيرات البيئة (Production)

| المتغير | القيمة |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | سلسلة Neon مع `sslmode=verify-full` (سرّي) |
| `CORS_ORIGIN` | `https://<site>.netlify.app` |
| `JWT_ACCESS_SECRET` | قيمة عشوائية ≥ 32 حرفًا (سرّي) |
| `JWT_REFRESH_SECRET` | قيمة عشوائية مختلفة ≥ 32 حرفًا (سرّي) |
| `TRUST_PROXY_HOPS` | `1` |

ثم:

```powershell
cd backend
vercel link --project assetx-api
vercel deploy --prod
```

### التحقق

```powershell
curl.exe https://<project>.vercel.app/health/ready
# {"status":"ok","database":"ok","timestamp":"..."}
```

---

## 3. الويب على Netlify

`netlify.toml` يضبط `base = web` وأمر البناء، ويثبّت `@netlify/plugin-nextjs` صراحةً (بدونه تُنشر ملفات `.next` الخام وكل مسار يعيد 404).

متغيرات البيئة (تُدمج وقت البناء، فأعد النشر بعد ضبطها):

| المتغير | القيمة |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | `/api` (المسار النسبي — الأنسب للمعاينات) |
| `API_PROXY_TARGET` | `https://assetx-api-five.vercel.app` |
| `NEXT_PUBLIC_AUTH_MODE` | `real` |
| `NEXT_PUBLIC_DEFAULT_CURRENCY` | `YER` أو العملة المطلوبة |

> لا تضع `NEXT_PUBLIC_API_URL` على `localhost`: التطبيق يستبدلها بـ`/api` تلقائيًا.
> عند استخدام `/api` مع `API_PROXY_TARGET` يمر الطلب من نفس أصل الموقع، فلا حاجة لتعديل `CORS_ORIGIN` مع كل رابط معاينة جديد.

### 3.1 حساب Netlify جديد (بديل الحساب المستهلك)

الحساب الحالي أوقف النشر حتى 2026-12-22 بسبب استهلاك رصيد 300. عند إنشاء حساب/فريق جديد:

**الخيار أ — نقل الموقع الحالي (يبقي العنوان نفسه):**
1. أنشئ الفريق في الحساب الجديد (`adultsdream@gmail.com`).
2. أضف الحساب الجديد عضوًا في فريق الحساب القديم (أو ادعُ القديم إلى الجديد) حتى يظهر الفريقان لنفس المستخدم.
3. من الحساب القديم: **Site configuration → General → Transfer site** واختر الفريق الجديد.
4. يبقى `https://assetx-enterprise-platform.netlify.app` كما هو، وينتقل الرصيد إلى دورة الفريق الجديد.

**الخيار ب — موقع جديد (عنوان جديد):**
1. `netlify link` لربط المستودع/الموقع، أو أنشئ الموقع من لوحة Netlify باسم جديد.
2. اضبط المتغيرات أعلاه ثم `netlify deploy --build`.
3. إذا غيّرت العنوان، حدّث `CORS_ORIGIN` في Vercel أو استخدم proxy `/api` لتجنب CORS.

### 3.2 المعاينة قبل النشر (سياسة معتمدة)

لا يُنشر إلى الإنتاج إلا بعد اكتمال كل التحسينات وموافقة صريحة:

```powershell
# معاينة (رابط مؤقت، لا يمس الإنتاج)
netlify deploy --build

# بعد الموافقة فقط
netlify deploy --build --prod
```

- اختبر المعاينة بالحساب الحقيقي وبصلاحيات فريق الجرد قبل طلب النشر.
- `netlify deploy` بدون `--prod` ينشئ رابط draft مستقلًا، لكنه يستهلك رصيد البناء أيضًا؛ استخدمه عند الحاجة لا لكل تعديل.
- للاختبار المحلي السريع: `npm run dev` مع `API_PROXY_TARGET` في `web`.

---

## 4. حدود الخطط المجانية

| المكوّن | الحد | الأثر |
| --- | --- | --- |
| Vercel Hobby | تنفيذ دالة حتى 60 ثانية، بارد عند الخمول | أول طلب بعد خمول يستغرق ثوانٍ |
| Neon Free | حوسبة تتوقف عند الخمول، تخزين محدود | أول استعلام يستيقظ خلال أجزاء من الثانية |
| Netlify Free | حد بناء ونطاق ترددي شهري | مناسب للعرض لا للأحمال الإنتاجية |

قيود معروفة:

- الدوال serverless لا تحتفظ باتصالات طويلة؛ ميزات البث اللحظي (SSE) تحتاج خادمًا دائمًا.
- لا نسخ احتياطي مُدار في الخطط المجانية؛ صدّر البيانات قبل أي تجربة مدمّرة.
- يجب تدوير أسرار JWT وكلمة مرور قاعدة البيانات عند تحويل النشر إلى إنتاجي.

---

## 5. استكشاف الأخطاء

| العرض | السبب المرجّح | الحل |
| --- | --- | --- |
| `PRODUCTION_CONFIG_INVALID: ... sslmode=verify-full` | السلسلة تحتوي `sslmode=require` أو معامل `ssl` | عدّل السلسلة كما في القسم 1 |
| `PRODUCTION_CONFIG_INVALID: secrets shorter than 32` | سر JWT قصير | أعد توليد القيم |
| `Container service must specify an entrypoint` | إعداد المشروع `Framework Preset = Container` | اجعله `Other` واحذف Dockerfile من حزمة Vercel |
| `No Output Directory named "public"` | لا يوجد مجلد إخراج ثابت | أبقِ `backend/public/.gitkeep` |
| `404` على كل مسارات Netlify | محوّل Next لم يُشغَّل | تأكد من `[[plugins]] package = "@netlify/plugin-nextjs"` |
| `401` بعد إعادة النشر | تغيّر أسرار JWT | سجّل الدخول من جديد |

---

## 6. حالة النشر الفعلي (2026-12-02)

| المكوّن | العنوان |
| --- | --- |
| الويب | https://assetx-enterprise-platform.netlify.app |
| الباكند | https://assetx-api-five.vercel.app |
| فحص الصحة | `https://assetx-api-five.vercel.app/health/ready` → `200` |
| مشروع Vercel | `assetx-api` (`prj_fRt6qpsUchiVszaxXQxzmgh7rW62`) |
| موقع Netlify | `cd4a3f8d-bfae-4ef8-b96e-c2c26cfb4054` |
| قاعدة Neon | `tiny-leaf-09083542` — Frankfurt |

نتائج التحقق:

- 23 ترحيلًا مطبّقًا (آخرها `023_field_inventory_plans.sql`)، مستأجر `demo` مع 7 أدوار و63 صلاحية و180 ربط دور-صلاحية.
- `/health/ready` يعيد `{"status":"ok","database":"ok"}`.
- تسجيل الدخول من واجهة Netlify بـ`admin` ينجح وينتقل إلى `/dashboard`.
- صفحة `/assets` تستدعي الـAPI مباشرة وتعيد قائمة (فارغة حاليًا) بحالة 200.
- CORS: طلب `OPTIONS` من أصل Netlify يعيد `204`.
- الجرد الميداني: `/field-inventory` يعيد `200`، و`GET /field-inventory-plans` بلا توكن `401`. اختبار حي بخطة موقعين وأصلين نجح (عدّادات، ملخص، معاينة ar/en، PDF ar/en، XLSX، CSV).

أتمتة النشر:

- **Vercel**: مشروع مرتبط بـGitHub (فرع الإنتاج `main`)؛ أي دفع إلى `main` ينشر إنتاجًا تلقائيًا.
- **Netlify**: Build Hook + Webhook GitHub على حدث `push`؛ أي دفع إلى `main` يعيد البناء تلقائيًا.

> قاعدة العرض فارغة من الأصول (Inspection/Inventory) لأنها لم تُبذر ببيانات تشغيلية.
