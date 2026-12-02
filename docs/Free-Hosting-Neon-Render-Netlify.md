# استضافة مجانية: Neon + Render + Netlify

تاريخ: 2026-12-02

هذه الوثيقة تصف نشرًا تجريبيًا **مجانيًا بالكامل** للمنصة:

```
المتصفح
  └── Netlify (Next.js)  ──HTTPS──▶  Render (NestJS API)  ──TLS──▶  Neon (PostgreSQL)
```

- **Netlify**: الويب (Next.js) — خطة Free.
- **Render**: الباكند (NestJS) — خطة Free (خدمة ويب واحدة).
- **Neon**: قاعدة PostgreSQL — خطة Free.

> هذا النشر للعرض والاختبار، وليس بديلًا عن متطلبات P0-5 (قاعدة مُدارة إنتاجية بمواصفات اتفاقية خدمة وأسرار إنتاجية). حدود الخطط المجانية موضّحة في القسم الأخير.

---

## 1. قاعدة البيانات على Neon

1. إنشاء مشروع باسم `assetx-enterprise-platform` في منطقة `AWS Europe Central 1 (Frankfurt)` لقربها من Render Frankfurt.
2. نسخ سلسلة الاتصال من زر **Connect** في لوحة Neon.
3. **شرط أمني إلزامي**: التطبيق يرفض الإقلاع في الإنتاج إن لم تكن السلسلة تستخدم تحققًا كاملًا للشهادة:
   - استبدل `sslmode=require` بـ `sslmode=verify-full`.
   - احذف `channel_binding` إن وُجد.
   - لا تضف معامل `ssl`.
4. تطبيق الترحيلات:

   ```powershell
   $env:DATABASE_URL = '<connection-string-with-sslmode=verify-full>'
   npm --prefix backend run db:migrate
   ```

5. بذر البيانات الأساسية (مستأجر + أدوار + صلاحيات + أنواع مواقع) في جلسة واحدة، لأن البذر يعتمد على `app.tenant_id`:

   ```sql
   INSERT INTO tenants (tenant_code, name, status)
   VALUES ('demo', 'AssetX Demo', 'active')
   ON CONFLICT (tenant_code) DO NOTHING;

   SELECT set_config('app.tenant_id', (SELECT id::text FROM tenants WHERE tenant_code = 'demo'), false);
   ```

   ثم في نفس جلسة `psql`:

   ```powershell
   psql $env:DATABASE_URL -f db/seed/000_location_types.sql -f db/seed/001_seed.sql -f db/seed/002_permissions.sql
   ```

   > على Windows قد يرفض `psql` شهادة Neon. استخدم Node (`pg`) للاتصال كما في `backend/src/bootstrap/migrate.ts` أو شغّل البذر عبر سكربت Node يعيد استخدام نفس الجلسة.

6. إنشاء أول مسؤول (كلمة المرور من ملف، لا من سطر الأوامر ولا من `.env`):

   ```powershell
   $env:TENANT_CODE = 'demo'
   $env:INITIAL_ADMIN_USERNAME = 'admin'
   $env:PROVISION_ADMIN_CONFIRM = 'CREATE_FIRST_ADMIN'
   $env:INITIAL_ADMIN_PASSWORD_FILE = '<path-to-password-file>'
   npm --prefix backend run users:provision-admin
   ```

---

## 2. الباكند على Render

الملف `render.yaml` في جذر المستودع يعرّف خدمة `assetx-api` (خطة Free، منطقة Frankfurt).

1. من لوحة Render: **New → Blueprint** واختيار المستودع `assetx-enterprise-platform`.
2. تعبئة المتغيرين المطلوبين عند الإنشاء:
   - `DATABASE_URL`: سلسلة Neon مع `sslmode=verify-full`.
   - `CORS_ORIGIN`: عنوان موقع Netlify، مثل `https://<site>.netlify.app`.
3. `JWT_ACCESS_SECRET` و`JWT_REFRESH_SECRET` يولّدهما Render تلقائيًا (قيمتان مختلفتان بطول كافٍ).
4. أمر البدء يشغّل الترحيلات ثم الخادم:

   ```
   npm --prefix backend run db:migrate && node backend/dist/main.js
   ```

5. التحقق بعد النشر:

   ```
   GET https://<service>.onrender.com/health/ready
   ```

---

## 3. الويب على Netlify

الملف `netlify.toml` يضبط `base = web` وأمر البناء، وNetlify يثبّت محوّل OpenNext تلقائيًا.

1. ربط المستودع بموقع Netlify (Build command: `npm ci && npm run build`، Publish: `.next`، Base: `web`).
2. متغيرات البيئة:
   - `NEXT_PUBLIC_API_URL`: `https://<service>.onrender.com`
   - `API_PROXY_TARGET`: نفس عنوان الباكند (احتياطي لمسار `/api` الداخلي)
   - `NEXT_PUBLIC_AUTH_MODE`: `real`
   - `NEXT_PUBLIC_DEFAULT_CURRENCY`: `YER` أو العملة المطلوبة
3. أعد النشر بعد ضبط المتغيرات، لأن قيم `NEXT_PUBLIC_*` تُدمج وقت البناء.

> لا تضع `NEXT_PUBLIC_API_URL` على `localhost`: التطبيق يستبدلها تلقائيًا بـ`/api` لتجنّب توجيه المتصفح إلى جهاز المستخدم.

---

## 4. حدود الخطط المجانية

| المكوّن | الحد | الأثر |
| --- | --- | --- |
| Render Free | 512 MB RAM، نوم بعد ~15 دقيقة خمول | أول طلب بعد النوم يستغرق ~50 ثانية |
| Neon Free | حوسبة تتوقف عند الخمول، تخزين محدود | أول استعلام يستيقظ خلال أجزاء من الثانية |
| Netlify Free | حدّ بناء/نطاق ترددي شهري | مناسب للعرض لا للأحمال الإنتاجية |

قيود معروفة:

- نسخة واحدة فقط من الباكند، لذا ميزات المزامنة اللحظية (SSE) تفقد الاتصال عند إعادة النشر أو النوم.
- لا نسخ احتياطي مُدار في الخطة المجانية؛ صدّر البيانات قبل أي تجربة مدمّرة.
- يجب تدوير أسرار JWT وكلمة مرور قاعدة البيانات عند تحويل النشر إلى إنتاجي.

---

## 5. استكشاف الأخطاء

| العرض | السبب المرجّح | الحل |
| --- | --- | --- |
| `PRODUCTION_CONFIG_INVALID: ... sslmode=verify-full` | سلسلة Neon تحتوي `sslmode=require` أو معامل `ssl` | عدّل السلسلة كما في القسم 1 |
| `PRODUCTION_CONFIG_INVALID: secrets shorter than 32` | سر JWT قصير أو مولّد يدويًا | أعد توليد القيم في Render |
| الخدمة تنام ويظهر خطأ شبكة أول مرة | خطة Render Free | أعد المحاولة أو افتح `/health/live` للتنشيط |
| `401` بعد إعادة النشر | تغيّر أسرار JWT | سجّل الدخول من جديد |
