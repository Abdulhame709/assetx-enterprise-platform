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

### 3.1 الموقع الجديد `assets-dlp` (المعتمد)

الحساب القديم (`abduh772022@gmail.com`) أوقف النشر حتى 2026-12-22 بسبب استهلاك رصيد 300، فأنشأ المالك موقعًا جديدًا على الحساب `abdulhameedsh2012@gmail.com`:

| العنصر | القيمة |
| --- | --- |
| الموقع | https://assets-dlp.netlify.app |
| معرّف الموقع | `1308cb7d-38cb-4139-a9fa-f26ccf578039` |
| المستودع | `Abdulhame709/assetx-enterprise-platform` — فرع الإنتاج `main` |
| أوامر البناء | من `netlify.toml` (`base = web`, `npm ci && npm run build`) |

خطوات التهيئة المنفذة:
1. `netlify link --id 1308cb7d-38cb-4139-a9fa-f26ccf578039` بعد تسجيل الدخول بالحساب الجديد.
2. ضبط المتغيرات الأربعة أعلاه في سياقي `production` و`deploy-preview`.
3. **Project visibility = Public** (وإلا يعيد كل رابط `401` ويحوّل إلى تسجيل دخول Netlify).
4. إيقاف **Auto publishing** إن أردنا منع أي دفع إلى `main` من الوصول للإنتاج قبل الموافقة.

> **بناء ويندوز المحلي:** `netlify deploy --build` يعمل الآن من Windows أيضًا، لأن `web/package.json` يستخدم `next build && node scripts/prepare-standalone.mjs` (سكربت Node عابر للمنصات ينسخ `.next/static` و`public` إلى `.next/standalone`).

### 3.2 المعاينة قبل النشر (سياسة معتمدة)

لا يُنشر إلى الإنتاج إلا بعد اكتمال كل التحسينات وموافقة صريحة.

**المسار المعتمد — Deploy Preview عبر Pull Request:**
```powershell
git switch -c preview/<name>
git push -u origin preview/<name>
gh pr create --base main --fill
# Netlify يبني رابط https://deploy-preview-<n>--assets-dlp.netlify.app
```

**المسار البديل — بناء محلي (Linux/macOS فقط):**
```powershell
# معاينة (رابط مؤقت، لا يمس الإنتاج)
netlify deploy --build --context deploy-preview

# بعد الموافقة فقط
netlify deploy --build --context production --prod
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
- لا نسخ احتياطي مُدار في الخطط المجانية؛ صدّر البيانات قبل أي تجربة مدمّرة. النسخ المحلي ونسخ Neon مضبوطان من **الإعدادات ← النسخ الاحتياطي** على جهاز العمليات (انظر `docs/Backup-Settings.md`)، ولا يعمل زر النسخ من الموقع السحابي نفسه.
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

### 6.1 موقع المعاينة الجديد (2026-12-03)

| العنصر | القيمة |
| --- | --- |
| الويب | https://assets-dlp.netlify.app |
| الحساب | `abdulhameedsh2012@gmail.com` |
| الموقع | `assets-dlp` (`1308cb7d-38cb-4139-a9fa-f26ccf578039`) |
| الربط | GitHub — فرع الإنتاج `main` |
| آخر نشر إنتاجي | `6b196a8f` من `5533bba` — `2026-12-09` |
| آخر معاينة | `deploy-preview-27` من `a63c70e` |

- المتغيرات مضافة لسياقي `production` و`deploy-preview`:
  `API_PROXY_TARGET=https://assetx-api-five.vercel.app` و`NEXT_PUBLIC_AUTH_COOKIE_MODE=off`
  و`NEXT_TELEMETRY_DISABLED=1`.
- الموقع كان **Private** (تسجيل دخول Netlify) وقت الإنشاء؛ يجب تحويله إلى **Public** قبل الاختبار.
- لا يُعاد نشر الإنتاج إلا بموافقة صريحة وبعد اختبار Deploy Preview.

**تحديث 2026-12-09 — الربط والتحقق:**

- البناء الإنتاجي `6b196a8f` (من `5533bba`) نُشر يدويًا عبر
  `netlify api restoreSiteDeploy` لأن **Auto publishing** متوقف؛ ولذلك بقيت
  `assets-dlp.netlify.app` تخدم نشر 2026-12-03 و`/api/health` عليها `500`
  بينما رابط النشر نفسه `6b196a8f--assets-dlp.netlify.app` كان يعيد `200`.
- بعد النشر: `https://assets-dlp.netlify.app/api/health` → `200`
  (`{"status":"ok","database":"ok"}`)، و`/` و`/login` → `200`.
- معاينة الميزات تُبنى تلقائيًا لكل دفع إلى غير `main`؛ دفع `47e4242`
  أُلغي تلقائيًا لأنه **لا يغيّر ملفات الويب** (توثيق وسكربت تحقق فقط)،
  فبقيت معاينة `deploy-preview-27` لأحدث تغيير ويب (`a63c70e`) صالحة.
- `AUTH_COOKIE_MODE` غير مضبوط على Vercel (لا يزال السلوك القديم `off`)؛
  لا يُفعّل `only` إلا بعد اجتياز `docs/F-6-Manual-Verification.md` على
  staging حقيقي بـHTTPS ومطابقة بناء الويب (`NEXT_PUBLIC_AUTH_COOKIE_MODE=on`).
- **إصلاحات اليومين الماضيين لا تظهر على `assets-dlp.netlify.app`** لأنها على
  `feat/reports-workspace` (PR #27) و`main` لم يُدمج بعد؛ المعاينة
  `deploy-preview-27` تُظهرها. خطوات الإطلاق في `docs/F-6-Activation-Runbook.md`.
