# F-6 — تشغيل تفعيل كوكي refresh في الإنتاج

**الغرض:** الانتقال الآمن من `AUTH_COOKIE_MODE=off` إلى `dual` ثم `only` على
الإنتاج، بعد نجاح التحقق الآلي على HTTPS حقيقي (23/23) في
`docs/F-6-Manual-Verification.md`.

> **القاعدة:** الكود الحالي موجود على فرع `feat/reports-workspace` (PR #27)،
> و`main` لا يزال على `5533bba`. لذلك **لا يمكن تفعيل F-6 إنتاجيًا قبل دمج
> الفرع ونشر الخلفية والويب**، وهذا أيضًا سبب عدم ظهور إصلاحات اليومين الماضيين
> على `assets-dlp.netlify.app`.

## 0. المتطلبات المسبقة

- [ ] موافقة صريحة على الإطلاق (50 كوميتًا + 5 ترحيلات قاعدة بيانات جديدة).
- [ ] نسخة احتياطية من قاعدة الإنتاج (Neon) قبل الترحيلات.
- [ ] صلاحية على لوحة Vercel لتعديل متغيرات الخلفية (واجهة الويب؛ واجهة
      `api.vercel.com` محجوبة من جهاز التطوير).
- [ ] CI أخضر على الفرع، و`main` أصل للفرع (الدمج fast-forward بلا تعارضات).
- [ ] حساب اختبار إنتاجي معروف الصلاحيات (لا تستخدم حساب مالك).

## 1. الدمج والنشر (يبقى وضع الكوكي `off`)

```bash
# 1) تأكد أن الفرع محدث ومختبر
git switch feat/reports-workspace
git pull --ff-only
gh pr checks 27

# 2) دمج PR #27 بكوميت دمج (بلا squash، للحفاظ على سجل الإصلاحات)
gh pr merge 27 --merge --delete-branch=false
```

ثم:

1. **قاعدة البيانات:** طبّق الترحيلات الجديدة `026`–`030` على Neon
   بالترتيب بعد النسخة الاحتياطية:
   `026_field_inventory_plan_approval`، `027_permission_catalog_alignment`،
   `028_inventory_cycle_added_assets`، `029_inventory_result_security_invoker`،
   `030_translate_default_notification_templates`.
   تحقق من `db/seed/002_permissions.sql` إن كان البذر مطلوبًا.
2. **الخلفية (Vercel):** يبدأ النشر تلقائيًا عند دفع `main`. أبقِ
   `AUTH_COOKIE_MODE` غير مضبوط (أو `off`). تحقق من `/health/ready` و`/health`.
3. **الويب (Netlify):** Auto publishing متوقف، لذا بعد نجاح البناء:
   ```bash
   netlify api listSiteDeploys --data '{\"site_id\":\"1308cb7d-38cb-4139-a9fa-f26ccf578039\",\"per_page\":3}'
   netlify api restoreSiteDeploy --data '{\"site_id\":\"1308cb7d-38cb-4139-a9fa-f26ccf578039\",\"deploy_id\":\"<deploy-id>\"}'
   ```
   أبقِ `NEXT_PUBLIC_AUTH_COOKIE_MODE=off` في هذه المرحلة.
4. تحقق أن الإصلاحات ظهرت: لون زر الدخول على `/login` يصبح `rgb(138, 83, 23)`
   (بدل `rgb(150, 94, 32)`)، ويعمل تبديل اللغة.

## 2. تشغيل `dual` (توافق كامل مع القديم)

1. في Vercel → Environment Variables أضف:
   - `AUTH_COOKIE_MODE=dual`
   - `AUTH_COOKIE_SECURE=true`
   - (`CORS_ORIGIN` يبقى `https://assets-dlp.netlify.app` بالضبط)
2. أعد نشر الخلفية (Redeploy) لتُقرأ المتغيرات.
3. تحقق أن `/api/auth/login` من دومين Netlify يعيد `refreshToken` في الجسم **و**
   يضبط `__Host-ax_refresh` في `Set-Cookie` (الوضع المزدوج).
4. تسجيل دخول عادي من المتصفح يجب أن ينجح (الويب ما زال `off`).

## 3. تشغيل الويب بوضع الكوكي

1. Netlify → Environment Variables:
   `NEXT_PUBLIC_AUTH_COOKIE_MODE=on` (production).
2. أعد بناء الإنتاج (`createSiteBuild`) وانشر البناء الجديد يدويًا.
3. شغّل الفحص على الإنتاج:
   ```bash
   BASE_URL=https://assets-dlp.netlify.app \
   F6_USERNAME=<test-user> F6_PASSWORD=<test-pass> \
   node ops/verification/f6-browser-check.js
   ```
   مع التحقق من:
   - `__Host-ax_refresh`: `HttpOnly; Secure; SameSite=Lax; Path=/`.
   - لا `refreshToken` في جسم استجابة الويب.
   - التجديد عند إعادة التحميل والتدوير، ورفض CSRF (`403`).
   - الجوال (`X-Client: mobile`) ما زال يعمل بـBearer.

## 4. تشغيل `only` والتحقق النهائي

1. غيّر `AUTH_COOKIE_MODE=only` في Vercel وأعد النشر.
2. أعد تنفيذ الفحص في الخطوة 3 (يجب أن يبقى 23/23).
3. راقب أخطاء 401/403 في سجلات الخلفية لمدة 24 ساعة.

## 5. التراجع (Rollback)

| الحالة | الإجراء |
|---|---|
| فشل بعد `only` | `AUTH_COOKIE_MODE=dual` + Redeploy (يبقى الويب `on` عاملًا) |
| فشل في الويب | `NEXT_PUBLIC_AUTH_COOKIE_MODE=off` + إعادة بناء Netlify |
| فشل عام في الإصدار | إرجاع نشر Netlify السابق + `git revert` لدمج PR #27 |
| مشكلة ترحيل | استعادة نسخة Neon الاحتياطية قبل الترحيلات |

> **ملاحظة:** الجوال لا يتأثر (`X-Client: mobile` يبقى Bearer)، والمعاينات
> تبقى `off` دائمًا. لا تُفعّل `only` قبل نجاح الفحص على النطاق الإنتاجي نفسه.
