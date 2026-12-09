# خطة تنفيذ الإصلاحات — AssetX Enterprise Platform

**التاريخ:** 2026-12-08  
**الفرع:** `feat/reports-workspace` (آخر commit: `1f7f8b0`)  
**المرجع:** تقييمات النماذج المتعددة + تحقق فعلي من الكود والتشغيل

---

## 1. ملخص الحالة

تمت مراجعة الملاحظات الواردة من تقييمات النماذج، والتحقق من كل بند على حدة في الكود الفعلي.  
هذا الملف يفصل بين:

- **مُصلَح ومُتحقَّق منه** (مع أدلة واختبارات).
- **مقبول بمخاطرة موثقة** (لا يوجد إصلاح آمن حاليًا).
- **مؤجَّل بخطة واضحة** (يحتاج بيئة أو قرارًا).

> ملاحظة: لم تُحذف أي ملفات للمستخدم. الملفان غير المتعقَّبين `AUDIT_REPORT_AR.md` و«مستند نص جيد.txt» تُركا كما هما.

---

## 2. الإصلاحات المنفذة

### F-1 — تجاوز RLS عبر `v_inventory_result` (حرج) ✅

**المشكلة:** العرض المحسوب أُنشئ بدون `security_invoker`، فكان PostgreSQL ينفّذه بصلاحيات المالك الذي يتجاوز RLS، والعرض ممنوح لدور `authenticated`. النتيجة: إمكانية قراءة سجلات جرد تخص مستأجرين آخرين.

**الإصلاح:**
- `db/migrations/029_inventory_result_security_invoker.sql`:
  `ALTER VIEW v_inventory_result SET (security_invoker = true);`
- تسجيل المهاجرة في `backend/src/bootstrap/db-init.ts` و`backend/test/support/db.harness.ts`.
- اختبار انحدار في `backend/test/tenant-isolation.integration.spec.ts`:
  يزرع دورة جرد لكل مستأجر ويؤكد أن مستأجر A لا يرى صفوف B عبر العرض.

**الدليل:** اختبار `tenant-isolation.integration.spec.ts` → 4/4 ناجح، منها اختبار العرض.

---

### F-3 — `Cache-Control: no-store` على كل المسارات ✅

**المشكلة:** `web/next.config.mjs` كان يطبّق `no-store` على `/:path*` بما فيها أصول البناء المُجزَّأة، ما يمنع التخزين المؤقت ويضر بالأداء.

**الإصلاح:**
- إبقاء `no-store` للمسارات الديناميكية.
- إضافة قاعدة لاحقة `/_next/static/:path*` بقيمة
  `public, max-age=31536000, immutable`.
- تم التحقق من توثيق Next 16 المرفق: «آخر ترويسة مطابقة هي التي تفوز»، لذا ترتيب القاعدتين صحيح.

---

### F-4 — الإشعارات: جسم فارغ وقوالب إنجليزية ✅

**المشكلة:** الخلفية تكتب `payload.renderedBody` بينما الويب يقرأ `payload.body ?? payload.message` فقط، والقوالب الافتراضية إنجليزية على منصة عربية أولًا.

**الإصلاح:**
- `web/src/app/(dashboard)/notifications/page.tsx`: القراءة أصبحت
  `renderedBody ?? body ?? message`.
- `backend/src/bootstrap/notification-seed.ts`: تعريب القوالب السبعة الافتراضية.
- `db/migrations/030_translate_default_notification_templates.sql`: تعريب القوالب الموجودة مسبقًا، مع تحديث الصفوف فقط إذا كانت ما تزال تطابق النص الإنجليزي الأصلي (حفاظًا على تخصيص المستأجر).

---

### F-5 — غياب المهلات و Debounce ✅

**الإصلاح:**
- `web/src/lib/api/client.ts`: إضافة `timeoutMs` (افتراضي 30 ثانية) عبر `AbortSignal.timeout` مع تجاوز آمن عند عدم دعم المتصفح.
- `Mobile/AssetXMobile/features/assetx/api.ts`: تغليف `fetch` بـ `AbortController` ومهلة 30 ثانية، مع رمي `NETWORK_REQUEST_FAILED`.
- `web/src/app/(dashboard)/assets/page.tsx`: استخدام `useDebouncedValue(q, 300)` في بحث الأصول.
- تحديث `client.test.ts` ليتحقق من شكل الطلب مع وجود `signal` بدل المقارنة الصارمة.

---

### F-7 — أيقونة و Manifest ✅

- `web/src/app/icon.svg`: أيقونة العلامة (Next يكتشفها تلقائيًا).
- `web/src/app/manifest.ts`: manifest عربي باتجاه `rtl`، ألوان العلامة، وأيقونة SVG.

---

### AUD-M-03 — قفل الدخول لم يكن موزّعًا ✅

**المشكلة:** `serializePerUser` كان يستخدم `Map` داخل العملية فقط؛ مع عدة نسخ خلف موازن حمل، يمكن أن تتجاوز محاولات متوازية فحص القفل قبل تسجيل الفشل.

**الإصلاح:**
- إضافة `withAdvisoryLock(key, task)` إلى `DatabasePort`.
- تنفيذ PostgreSQL: عميل مخصص من الـ pool + `pg_advisory_lock` مع `lock_timeout = 10s`، وتحرير دائم في `finally`.
- تنفيذ PGlite: نفس العقد على الجلسة المدمجة.
- `AuthService.login` يحسب مفتاحًا ثابتًا من `userId` (SHA-256 → int32) ويغلّف القسم الحرج بالكامل.
- اختبارات:
  - `backend/test/postgres-database.unit.spec.ts` (5 اختبارات): المعاملة، التراجع، رفض UUID غير صالح، دورة قفل الاستشارة.
  - `backend/test/auth.integration.spec.ts`: محاولات متوازية ثم التأكد من `ACCOUNT_LOCKED`.

---

### AUD-M-04 / AX-P1-001 — تضارب توثيق الترقيم ✅

- `API/API_Specification.md`: توضيح أن `GET /api/assets` يستخدم `page`/`limit` (استثناء موثق)، بينما بقية النقاط قد تستخدم cursor حسب DTO.
- تحديث صف `/api/assets` ليشمل `limit`.

---

### AUD-L-01 — بناء الويب لا يعمل على Windows ✅

**المشكلة:** `NODE_ENV=production next build && ./scripts/prepare-standalone.sh` صيغة POSIX.

**الإصلاح:**
- `web/scripts/prepare-standalone.mjs`: بديل Node يعمل على Windows/macOS/Linux وينسخ `.next/static` و`public`.
- `web/package.json`: `"build": "next build && node scripts/prepare-standalone.mjs"`.
- لا حاجة لضبط `NODE_ENV` يدويًا؛ `next build` يضبطه.

> يبقى تحديث مرجع CI `sh -n web/scripts/prepare-standalone.sh` ليحذف الفحص القديم؛ مُدرج في المرحلة التالية.

---

### AUD-I-01 — وثائق تصف تقنية غير مطبقة ✅ (جزئيًا)

- `Architecture/Software_Architecture_Document.md`: إضافة قسم «Implementation status» يوضح:
  NestJS 11 + JWT أولي، PGlite/PostgreSQL بدون Prisma، Next.js 16 + React 19،
  Expo/React Native بدل Flutter، ولا Redis في النسخة الحالية.
- `API/API_Specification.md`: تصحيح المصادقة إلى JWT أولي بدل Supabase Auth.
- الوثائق التاريخية (Project Charter، Execution Plan، Test Strategy) تحتوي إشارات Flutter/Supabase/Prisma قديمة؛ مواءمتها الكاملة ضمن خطة الوثائق أدناه.

---

## 3. بنود مقبولة بمخاطرة موثقة

### AUD-M-01 — `npm audit`: 2 High + 5 Moderate

**الواقع:** السلسلة كلها من `exceljs@4.4.0`:

| الحزمة | الخطورة | ملاحظة |
|---|---|---|
| `unzipper` | High | Zip Slip — يستغل الكتابة إلى القرص |
| `exceljs` | High | يعتمد على `unzipper` |
| `archiver` / `archiver-utils` / `glob` / `rimraf` / `zip-stream` | Moderate | سلسلة أدوات ضغط |

**لماذا مقبول حاليًا:**
- تم التحقق من الشيفرة المثبتة: ExcelJS يستخدم `unzip.Parse({ forceStream: true })` في
  `node_modules/exceljs/lib/stream/xlsx/workbook-reader.js`، أي يقرأ التدفقات في الذاكرة
  ولا يستدعي `Extract` ولا يكتب أي مسار من الأرشيف إلى القرص. ثغرة Zip Slip غير قابلة للاستغلال عبر هذا المسار.
- `archiver` يُستخدم للكتابة فقط عند التصدير، وليس لفك أرشيف مُدخل.

**محفّز إعادة التقييم (إلزامي):**
- أي تحويل للاستيراد إلى عامل خلفي يكتب ملفات، أو قبول أرشيفات مضغوطة من المستخدمين.
- عندها: ترقية ExcelJS إلى إصدار يعتمد `unzipper >= 0.12` أو استبداله، وتشغيل اختبارات الاستيراد/التصدير.

**بوابة CI:** أُضيف `backend/scripts/audit-gate.mjs` ويُستدعى في CI بدل `npm audit` المباشر.
يفشل عند أي ثغرة high/critical خارج قائمة الاستثناء، ويقبل فقط معرّف الاستشارة
`1252168` لـ`unzipper` وسلسلة `exceljs` المعروفة. أي استشارة جديدة داخل هذه الحزم تُفشل البوابة.

---

### AUD-M-02 — اختبارات تكامل غير حتمية تحت التوازي

**الواقع:** لم يُعَد إنتاج فشل `cleanup-name-codes` محليًا؛ الاختبار ينجح 3/3.  
كذلك في التشغيل الكامل الأخير (`npm test` لكل الملفات بحد 30 ثانية) فشل
`asset.e2e.spec.ts` بمهلة داخل `beforeAll` (تهيئة PGlite) أثناء تشغيل 86 ملفًا بالتوازي،
بينما ينجح منفردًا 2/2. CI يشغّل e2e منفصلًا بحد 60 ثانية، لذا لا يتأثر هناك.
**القرار:** لا تغيير في منطق الكود. الإجراء:
- عند الحاجة لتشغيل كل الملفات محليًا، استخدم `--runInBand` أو ارفع مهلة `npm test`.
- مراقبة التكرار؛ إذا تكرر فشل cleanup، يُثبت الاعتماد على الوقت/العشوائية ويُعالج.

---

### F-9 — تعديلات MIME غير ملتزمة

أُدرج الإصلاح في commit `d94f19d` (`fix(imports): reject spreadsheet uploads with invalid MIME types`):
`asset-import.controller.ts` و`master-data-import.controller.ts` يتحققان من MIME للاستيراد، وشجرة
العمل نظيفة (لا تعديلات معلّقة عليه).

---

### F-6 — رموز الوصول محفوظة في `localStorage` ✅ (منفَّذ وفق ADR-017)

**الوضع السابق:** `tokenStore` يحفظ access/refresh tokens في `localStorage`، وأي XSS ناجح يستطيع قراءتها ورفعها.

**المنفَّذ:**
- الخلفية: `backend/src/api/auth/auth-cookies.ts` (قراءة `Cookie` يدويًا بلا `cookie-parser`،
  بادئة `__Host-` عند `Secure` فقط، مقارنة CSRF ثابتة الزمن، فحص `Origin` من `CORS_ORIGIN`).
- `AuthController`: login/refresh/logout مع كوكي `ax_refresh` (`HttpOnly; Secure;
  SameSite=Lax; Path=/; Max-Age=604800`) وكوكي `ax_csrf` مقروء، و`Cache-Control: no-store`،
  ودعم `X-Client: mobile`، ورمز خطأ جديد `CSRF_INVALID` (403).
- `AuthService`: إبطال جلستَي الوصول والتحديث عند logout، واحتواء إعادة الاستخدام عبر
  تتبّع `replaced_by` (CTE تكراري) مع نافذة سماح `AUTH_REFRESH_REUSE_GRACE_SECONDS`
  (افتراضي 30 ثانية) لتفادي حلقة تسجيل خروج بين تبويبين.
- الويب: `NEXT_PUBLIC_AUTH_COOKIE_MODE=on` يجعل `token-store` في الذاكرة فقط ويمسح
  المفاتيح القديمة، و`/auth/refresh` عبر الكوكي مع إعادة محاولة واحدة عند خسارة سباق
  التدوير، و`credentials: 'include'` + `X-CSRF-Token` في `client.ts`، وعدم حفظ الجلسة
  الكاملة (بالرموز) في `assetx.session.v1`.
- الجوال: ترويسة `X-Client: mobile` في `Mobile/AssetXMobile/features/assetx/api.ts`.

**التحقق:** `auth-cookies.unit` 12/12 · `auth-cookie-mode.e2e` 10/10 (كوكي/CSRF/Origin/
أوضاع `off|dual|only`/الجوال/إبطال الجلسة) · `auth.integration` 15/15 (احتواء إعادة
الاستخدام ونافذة السماح وlogout) · الويب `tsc` نظيف و160/160 اختبارًا. لا ترحيل قاعدة بيانات.

**تحقق المتصفح (2026-12-09):** نُفّذ `ops/verification/f6-browser-check.js` في Chrome
حقيقي عبر Playwright: **22/22** على `localhost`، ثم **23/23** على **HTTPS حقيقي**
(بناء ويب إنتاجي عبر Cloudflare Tunnel بشهادة موثوقة، وخلفية `only`/`secure`).
يشمل: عقد الدخول، خصائص `__Host-`/`HttpOnly`/`Secure`/`SameSite`، إخفاء refresh عن
JS، التجديد عند إعادة التحميل، التدوير، رفض CSRF (`403`)، التبويبات المتوازية،
الخروج، وعقد الجوال. التفاصيل في `docs/F-6-Manual-Verification.md`.

**التفعيل:** الراية افتراضية `off` (سلوك قديم). على نفس الموقع: خلفية `dual` ثم `only`
مع بناء ويب `NEXT_PUBLIC_AUTH_COOKIE_MODE=on`؛ ويجب تطابق الخلفية والويب. المعاينات
المنفصلة تبقى `off`. تحقق HTTPS مكتمل؛ المتبقي هو **الإطلاق**: دمج PR #27 + الترحيلات
026–030 + نشر الخلفية/الويب ثم `dual` ← `only`، وفق
`docs/F-6-Activation-Runbook.md` وبعد موافقة صريحة.

---

### F-10 — إعادة تمثيل النشر على Docker ✅

**النتيجة:** نُفّذت `ops/production/rehearsal/run.sh` فعليًا على GitHub Actions runner
(`ubuntu-latest`، Docker Engine + Compose v2) من checkout نظيف، **مرتين**:

| التشغيل | Commit | المدة | النتيجة |
|---|---|---:|---:|
| الأول | `1f7f8b0` | 3m38s | ناجح |
| الثاني بعد ترقية الـactions | `c3b90b6` | 4m19s | ناجح |

**ما أُثبت:** بناء صور الإنتاج من commit نظيف، PostgreSQL 18 مع TLS وشهادة داخلية،
migrations متكررة، عزل RLS بدور runtime، إنشاء أول مسؤول، HTTPS smoke، refresh/SSE،
إعادة تشغيل الخلفية، ثم backup/restore كامل. السجل الختامي:
`Isolated release rehearsal passed: TLS PostgreSQL, migrations, runtime RLS, first admin, HTTPS, refresh, SSE, restart and recovery`.

**الأتمتة:** `.github/workflows/production-rehearsal.yml` يشغّله عند دفع الفرع/الوسم أو يدويًا،
بحد 45 دقيقة وتنظيف مساحة القرص. آخر تشغيل:
https://github.com/Abdulhame709/assetx-enterprise-platform/actions/runs/48298634284

**تنبيهات Actions:** أُزيلت بالكامل؛ رُقّيت `actions/checkout` و`actions/setup-node` إلى `v7`
(تعمل على `node24`)، و`pnpm/action-setup` إلى `v6`، و`gitleaks-action` إلى `v3`،
ورُفع Node في `uptime.yml` إلى 22. التحقق: عدد annotations على `c3b90b6` = 0.

**الحدود:** بروفة معزولة بشهادة داخلية وبيانات fixture، وليست نشرًا إنتاجيًا فعليًا؛
لا تختبر DNS/ACME العام ولا PostgreSQL مُدار ولا PITR/RPO/RTO. تبقى هذه اختبارات
نشر/staging منفصلة عن F-10.

---

### a11y — تدقيق محلي منفَّذ

تم تنفيذ جولة تدقيق على المكوّنات المشتركة والصفحات الأساسية، وإصلاح ما يلي:

- **التباين (WCAG AA):** كانت `success` و`warning` في الثيم الفاتح و`primary` في emerald
  و`ink-faint` في midnight/graphite تحت 4.5:1، ووُجد أن `text-brand` على `bg-brand-soft`
  و`bg-<tone>/10` يهبط تحت الحد. أُعيد ضبط tokens الألوان في `globals.css` للثيمات الخمسة،
  وأُضيفت `bg-success-soft` / `bg-warning-soft` الناقصتان في `tailwind.config.ts` (بشفافية 10%
  لتبقى AA)، مع بوابة `web/scripts/check-contrast.mjs` (`npm run a11y:contrast`) تفحص 240 زوجًا
  وتعمل في CI.
- **النصوص/الأيقونات على الأسطح الداكنة:** كانت `text-white` تُستخدم على `bg-brand` و`bg-success`
  و`bg-danger`، وهي تباين منخفض في ثيمَي midnight/graphite (الألوان الدلالية فاتحة هناك).
  استُبدلت بـ`text-brand-fg` أو `text-surface` في `Button` و`Avatar` و`SkipLink` وشرائح
  `reports`، فصارت AA في الثيمات الأربعة.
- **التبويبات:** `tablist` صار له اسم وصولي (`aria-label`)، و`type="button"`، ودعم `Home/End`
  إضافة إلى أسهم RTL الموجودة (تم التحقق بالمفاتيح فعليًا).
- **الجداول:** إضافة `scope="col"` في `EnterpriseTable` و`DataTable` وجداول الصيانة والأصل
  واستيراد البيانات والجرد.
- **صف الجرد القابل للنقر:** صار قابلاً للتركيز (`tabIndex`) ويستجيب لـ Enter/Space، مع
  `aria-current` بدل `aria-selected` خارج سياق grid.
- **الحوارات:** زر إغلاق `Modal` صار `type="button"` (كان قد يُرسل نموذجًا داخليًا)، وأُخفيت
  الأيقونات الزخرفية عن قارئ الشاشة، وأُضيف حبس التركيز (Tab trap) إلى `Drawer` ونافذة معاينة
  PDF في الجرد الميداني مع الإغلاق بـ Escape واستعادة التركيز.
- **الرسوم البيانية:** أشرطة `BarList` والـ`Donut` أصبحت زخرفية (`aria-hidden`) لأن القيم
  مكرّرة نصيًا بجوارها، وحلقة درجة الامتثال صارت `role="img"` مع اسم يذكر النسبة.
- **الإعلانات الديناميكية:** `LoadingState` يحمل `role="status"`، و`ErrorState` يحمل
  `role="alert"`، ونتائج البحث داخل `aria-live="polite"`.
- تم التحقق سابقًا من `Toast` (`aria-live`) و`SearchableSelect` (ARIA كامل) و`Modal`
  (focus trap واستعادة التركيز) ورابط تخطي المحتوى و`aria-current` في التنقل والفتات.

**التحقق بالمتصفح (Lighthouse/axe):** 14 صفحة أساسية × 4 ثيمات × لغتين — درجة الوصولية 100
على كل الصفحات، بما فيها تفاصيل الأصل ونافذة تغيير كلمة المرور. أُصلحت خلالها ثلاث ملاحظات:
عدم تطابق اسم زر اللغة المرئي مع `aria-label`، واسم زر المستخدم (الأحرف المختصرة)، وتباين شارة
عدّ في شرائح التقارير.

**المتبقي:** لا شيء حاجز؛ يبقى فحص دوري عند إضافة مكوّنات جديدة.

---

## 4. خطة المراحل التالية

### المرحلة 1 — تثبيت الإصلاحات الحالية (فورًا)

1. تشغيل الاختبارات الكاملة:
   - `backend: npm test`
   - `web: npm test` و`npx tsc --noEmit`
   - بناء الويب: `npm run build` للتأكد من سكربت Node الجديد.
2. مراجعة `git diff` ثم commit واحد أو أكثر منظّم:
   - `fix(security): enforce RLS on inventory result view`
   - `fix(auth): database-wide advisory lock for login lockout`
   - `fix(web): timeouts, debounce, notification body, caching, manifest`
   - `fix(build): cross-platform standalone preparation`
   - `docs: align API pagination/auth and mark actual stack`
3. تنظيف مرجع CI القديم `sh -n web/scripts/prepare-standalone.sh`.

### المرحلة 2 — التحقق على PostgreSQL حقيقي

نُفِّذ محليًا على PostgreSQL 18.3: قاعدة معزولة `assetx_verify_20261208` أُنشئت من نسخة
`assetx` ثم طُبِّقت عليها الترحيلات `001`→`030` بـ `npm run db:migrate`. التحقق آلي عبر
`backend/scripts/verify-postgres-runtime.js` (`npm run verify:postgres`) ولا يترك بيانات:

1. ✅ `v_inventory_result` يحمل `security_invoker=true` (‏`reloptions` = `{security_invoker=true}`).
2. ✅ عزل المستأجرين: مستأجران تجريبيان داخل معاملة تُلغى (rollback)؛ بدور `authenticated`
   و`app.tenant_id = A` يعيد العرض صف A فقط (1) وصفرًا من B، والعكس صحيح. قبل تطبيق `029`
   كان يعيد صفوف المستأجرين معًا.
3. ✅ قفل الدخول عبر نسختين: مثيلان مستقلان لـ `PostgresDatabase` (مجمّعا اتصالات منفصلان)
   ينفذان read-modify-write على عدّاد: النتيجة 2 مع القفل، و1 بدونه (ضابط سلبي يثبت أن الاختبار
   ذو معنى). وعلى مستوى الخدمة (بهاشار سريع حتمي لعزل منطق العدّاد عن زمن bcrypt): 10 محاولات
   دخول خاطئة متزامنة موزّعة على مثيلَي `AuthService` سجّلت 5 إخفاقات بالضبط و5
   `ACCOUNT_LOCKED`، وكلمة المرور الصحيحة مرفوضة أثناء القفل.
4. ✅ اختبار استعادة نسخة احتياطية بعد الترحيلات الجديدة — نُفِّذ محليًا عبر
   `ops/staging/backup-restore-smoke.sh`:
   - المصدر `assetx_restore_src_20261209` (نسخة من `assetx` + الترحيلات `001`→`030`).
   - الهدف `assetx_restore_smoke_20261209` من `template0` بعد سحب `CONNECT` عن `PUBLIC` وعن
     `assetx_app` (شرط السكربت الصارم).
   - السكربت تحقق من هوية/جلسة/عزل قاعدة الـscratch قبل النسخ وبعده، وقارن digest المخطط
     والفهارس والدوال وملخصات البيانات الخاصة.
   - بعد الاستعادة: 30 ترحيلًا (`030_translate_default_notification_templates.sql`)،
     `security_invoker=true`، 3 قوالب إشعار عربية، 1984 أصلًا و1968 سجل جرد.
   - `verify:postgres` على قاعدة الاستعادة: 7/7.
   - حُذفت القاعدتان بعد الانتهاء؛ لم تُمَس قاعدة `assetx`.
   - **ملاحظة Windows:** في المحاولة الأولى رفض التحقق الصارم للعزل بعد `pg_restore` (حالة
     الـscratch لم تكن مطابقة لحظيًا)؛ بعد إعادة تهيئة قاعدة الـscratch وبالسكربت نفسه دون أي
     تعديل نجح التشغيل كاملًا. لم يُغيَّر السكربت.

5. ✅ محاكاة staging مُدار معزولة (بدل انتظار بيئة خارجية) على PostgreSQL 18.3:
   عنقود مؤقت على `127.0.0.1:55433` (`initdb`) بشهادة محلية (CA + `localhost` بـ SAN
   `DNS:localhost` و`IP:127.0.0.1`) و`ssl=on` و`ssl_min_protocol_version=TLSv1.2`.
   - الترحيلات `001`→`030` طُبِّقت عبر اتصال `sslmode=verify-full` (TLSv1.3).
   - دور `assetx_app`: LOGIN بلا `superuser/bypassrls/createdb/createrole/replication`،
     وعضو `authenticated` (مكافئ دور المزوّد).
   - `pg_hba`: `hostssl ... scram-sha-256` و`hostnossl ... reject` → الاتصال بدون TLS مرفوض.
   - بدور runtime: العرض `v_inventory_result` وجدول `assets` يعيدان صف المستأجر A فقط،
     و`CREATE TABLE` مرفوض، و`SET ROLE postgres` مرفوض.
   - `verify:postgres` عبر TLS: 7/7.
   - أُوقف العنقود وحُذف دليله المؤقت بالكامل.

**ملاحظة موثّقة (منخفضة الخطورة):** أثناء التحقق بكلمة مرور bcrypt الحقيقية (cost 12) على جهاز
بطيء، تجاوزت 10 محاولات متزامنة مهلة `lock_timeout = 10s`، فظهر خطأ قاعدة بيانات خام بدل
`ACCOUNT_LOCKED`. عولج ذلك في `AuthService.login`: أي خطأ بـ SQLSTATE `55P03`
(`lock_not_available`) يُحوَّل الآن إلى `ACCOUNT_LOCKED` (HTTP 429) بدل 500، مع اختبار وحدة
يضمن عدم حجب أخطاء قاعدة البيانات الأخرى.

### المرحلة 3 — الوصولية واللغة العربية

1. تدقيق a11y: أُنجز محليًا (تباين الثيمات الخمسة، تبويبات، جداول، صفوف قابلة للنقر، حوارات،
   Lighthouse/axe على الصفحات الأساسية في اللغتين والثيمات الأربعة). يبقى فحص دوري للمكوّنات الجديدة.
2. إعلانات الحالات الديناميكية: `Toast` ونتائج البحث (`aria-live="polite"`)، وحالات التحميل
   والخطأ (`role="status"` / `role="alert"`) — مُنفَّذ.
3. تدقيق الترجمة: مفاتيح i18n المتبقية، أسماء التصدير، تنسيق الأرقام/التواريخ العربية، اتجاه الطباعة في التقارير المصدّرة.

### المرحلة 4 — الأداء والموثوقية

1. قياس زمن استجابة `/assets` مع البحث بعد الـ debounce، وتحديد ما إذا كان cursor pagination مطلوبًا فعليًا.
2. إضافة مهلات/إعادة محاولة موحّدة لبقية عملاء `fetch` في الويب (التصدير، الاستيراد) كما فُعل في `apiFetch`.
3. مراجعة فهارس الاستعلامات الثقيلة (تقارير، جرد، تدقيق).
4. مراقبة أخطاء الإنتاج (structured logs موجودة) وإضافة مؤشرات لمعدل فشل الدخول.

### المرحلة 5 — الوثائق

1. مواءمة الوثائق التاريخية: `Project_Charter.md`، `Project_Execution_Plan.md`، `Test_Strategy.md`، `Security_Architecture.md`، `Database_Design_Specification.md` — إما بتصحيح الجدول أو بإضافة صندوق «حالة التنفيذ» كما في SAD.
2. تحديث `PROJECT_CONTEXT.md` و`docs/Technical-Debt-Register.md` بحالة البنود المغلقة.
3. تحديث `web/DEVELOPER_SETUP.md` لوصف سكربت البناء الجديد بدل `.sh`.

---

## 5. نتائج التحقق المنفَّذة

| الفحص | النتيجة |
|---|---|
| `backend` نوعي (tsc) | نجح |
| `backend` — `tenant-isolation.integration.spec.ts` | 4/4 (منها اختبار العرض) |
| `backend` — `auth.integration.spec.ts` | 12/12 (منها التزامن والقفل) |
| `backend` — `postgres-database.unit.spec.ts` | 5/5 |
| `backend` — `asset.e2e.spec.ts` منفردًا | 2/2 |
| `backend` — `npm test` كامل | 85/86 ملفًا، 749/751 اختبارًا؛ الفشل الوحيد مهلة تهيئة تحت التوازي (أعلاه) |
| `web` — `npx tsc --noEmit` | نجح |
| `web` — `vitest run` | 26 ملفًا / 157 اختبارًا |
| `web` — `npm run a11y:contrast` | 240 زوجًا / 5 مجموعات tokens فوق AA 4.5:1 |
| `web` — Lighthouse (14 صفحة × 4 ثيمات × لغتين) | درجة الوصولية 100 في كل التشغيلات |
| `web` — `npm run build` | نجح؛ standalone يحتوي 74 ملف static و`server.js` |
| `web` — `npm run lint` | 0 أخطاء (45 تحذيرًا سابقًا) |
| `Mobile` — `npm run check` | نجح |
| `Mobile` — `vitest run` | 15/15 |
| `backend` — `npm run verify:postgres` على PostgreSQL 18.3 | 7/7: `security_invoker`، عزل مستأجرين حقيقي، قفل عبر نسختين + ضابط سلبي، 5/5 قفل دخول |
| `backend` — `auth-lock-timeout.unit.spec.ts` | 2/2 (تحويل `55P03` إلى `ACCOUNT_LOCKED` دون حجب أخطاء أخرى) |
| `ops/staging/backup-restore-smoke.sh` (استعادة كاملة محليًا) | نجح: هوية/عزل الـscratch، 30 ترحيلًا، تطابق digest للمخطط والفهارس والدوال والبيانات |
| `backend` — `verify:postgres` على قاعدة الاستعادة | 7/7 |
| محاكاة staging مُدار (TLS + أدوار المزوّد) | نجحت: TLSv1.3 بـ`verify-full`، رفض non-TLS، RLS على العرض والجدول، منع DDL و`SET ROLE` |
| `node scripts/audit-gate.mjs` | نجح (لا ثغرات حاجزة) |

---

## 6. أوامر التحقق المرجعية

```bash
# Backend
cd backend
npm test
npx tsc --noEmit

# Web
cd web
npx tsc --noEmit
npm test
npm run build

# قاعدة البيانات (PostgreSQL حقيقي معزول/staging) — بعد npm run build
cd backend
DATABASE_URL="postgres://..." npm run verify:postgres

# فحص سريع للخيار نفسه
psql "$DATABASE_URL" -c "SELECT reloptions FROM pg_class WHERE relname='v_inventory_result';"
```

---

## 7. معايير الإغلاق

- [ ] جميع اختبارات backend/web ناجحة على CI.
- [ ] بناء Web يعمل على Windows وLinux.
- [x] اختبار العرض `v_inventory_result` يثبت العزل على PostgreSQL حقيقي (PostgreSQL 18.3 معزول).
- [x] قفل الدخول مثبت عبر نسختين (مثيلان مستقلان، PostgreSQL 18.3 معزول).
- [x] اختبار استعادة نسخة احتياطية بعد الترحيلات الجديدة (قاعدة معزولة، ثم حُذفت).
- [x] محاكاة staging مُدار: TLS إلزامي، دور runtime مكافئ للمزوّد، ولا تجاوز RLS ولا DDL.
- [x] `npm run build` للويب ينتج standalone يحتوي `.next/static`.
- [x] تقرير a11y يغطي كل الحوارات والنماذج الأساسية (Lighthouse/axe: 14 صفحة × 4 ثيمات × لغتين، درجة 100).
- [ ] لا إشارات مضللة في الوثائق المعتمدة إلى تقنيات غير مطبقة.
