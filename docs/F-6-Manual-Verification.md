# F-6 — التحقق اليدوي من كوكي refresh (staging)

**الغرض:** تأكيد سلوك ADR-017 في متصفح حقيقي على بيئة HTTPS same-site، بعد نجاح
الاختبارات الآلية (`auth-cookie-mode.e2e` 10/10، `auth-cookies.unit` 12/12،
`auth.integration` 15/15، واختبارات الويب 160/160).

## 0. نتيجة التنفيذ الآلي — 2026-12-09

نُفّذ الفحص في **Chrome حقيقي** عبر Playwright، والسكربت محفوظ في المستودع:
`ops/verification/f6-browser-check.js` (يقبل `BASE_URL` و`EVIDENCE_DIR`).

| البند | النتيجة |
|---|---:|
| الأصل سياق آمن (`https:` + `isSecureContext`) | ✅ |
| عقد تسجيل الدخول (201، بلا `refreshToken`، `no-store`) | ✅ |
| خصائص كوكي refresh: `__Host-` + `HttpOnly` + `Secure` + `SameSite=Lax` + `Path=/` | ✅ |
| كوكي CSRF مقروء من JS بلا `HttpOnly` | ✅ |
| JS لا يرى كوكي refresh، ولا رموز في Local/Session Storage | ✅ |
| إعادة التحميل تُجدّد الجلسة تلقائيًا | ✅ |
| التدوير يغيّر refresh ويُبقي CSRF ثابتًا | ✅ |
| refresh بلا CSRF → `403 CSRF_INVALID`، ومع CSRF → `201` | ✅ |
| تبويبان متوازيان يبقيان مسجّلين | ✅ |
| الخروج يمسح الكوكيز ويُبطل الجلسة (`401` بعدها) | ✅ |
| عقد الجوال: `refreshToken` في الجسم و`X-Client: mobile` بلا كوكيز | ✅ |

### 0.1 تشغيل HTTPS حقيقي (same-site) — **23/23**

البيئة: **بناء ويب إنتاجي** (`npm run build` مع `NEXT_PUBLIC_AUTH_COOKIE_MODE=on`)
يعمل عبر `npm start` (standalone)، ومكشوف بـ**HTTPS بشهادة عامة** عبر
Cloudflare Tunnel، وخلفية `AUTH_COOKIE_MODE=only` و`AUTH_COOKIE_SECURE=true`
على PGlite في الذاكرة، مع `CORS_ORIGIN` مساوٍ لرابط النفق بالضبط.

بذلك مُرّرت `Secure` و`__Host-` و`SameSite=Lax` عبر TLS حقيقي وشهادة موثوقة،
وليس عبر استثناء `localhost` فقط، والويب والـAPI على نفس الأصل عبر rewrite.

**إعادة التنفيذ:**
```bash
# 1) الخلفية — CORS على رابط النفق نفسه
cd backend
AUTH_COOKIE_MODE=only AUTH_COOKIE_SECURE=true \
CORS_ORIGIN=https://<tunnel> PORT=3001 npm run dev:offline

# 2) بناء الويب وتشغيله (الوضع الإنتاجي، لا next dev)
cd web
NEXT_PUBLIC_AUTH_COOKIE_MODE=on API_PROXY_TARGET=http://127.0.0.1:3001 npm run build
PORT=3000 npm start

# 3) نافذة ثالثة: نفق بشهادة موثوقة
cloudflared tunnel --url http://127.0.0.1:3000

# 4) الفحص
BASE_URL=https://<tunnel> node ops/verification/f6-browser-check.js
```

> **ملاحظتان من التشغيل:** (أ) `next dev` خلف نفق يمنع تحميل موارد التطوير
> (`allowedDevOrigins`)، ولهذا استُخدم بناء إنتاجي — وهو الأقرب للإنتاج أصلًا.
> (ب) حواجز مكافحة الفيروسات مثل Kaspersky تحجب الشهادات الذاتية بـ`499`،
> لذا استُخدم نفق بشهادة موثوقة بدل شهادة محلية.

### 0.2 تشغيل localhost — **22/22**

نفس السيناريو على `http://localhost:3000` (سياق موثوق في Chrome) مع `next dev`،
ونجح 22/22. هذا التشغيل أسرع للتكرار اليومي، لكنه لا يثبت مسار TLS؛ التشغيل
0.1 هو الدليل المعتمد لشرط ADR-017.

> **الحد المتبقي:** اجتياز نفس السيناريو على **نطاق staging الإنتاجي** بعد
> دمج الكود ونشر الخلفية والويب، ثم تفعيل `AUTH_COOKIE_MODE=only`. خطوات
> التفعيل في `docs/F-6-Activation-Runbook.md`.

## 1. المتطلبات قبل البدء

- [ ] رابط staging بـHTTPS، والويب والـAPI على **نفس الموقع** (Caddy أو Next rewrite).
- [ ] الخلفية: `AUTH_COOKIE_MODE=only` و`AUTH_COOKIE_SECURE=true`، و`CORS_ORIGIN` يساوي أصل الويب بالضبط.
- [ ] الويب مبني بـ`NEXT_PUBLIC_AUTH_COOKIE_MODE=on` (قيمة build-time).
- [ ] حساب اختبار بصلاحيات معروفة (لا تستخدم حسابًا إنتاجيًا).
- [ ] متصفح حديث + DevTools (F12).

> على `http://localhost` يعتبر Chrome الأصل موثوقًا، لذا تبقى أسماء `__Host-`
> وخاصية `Secure` فعّالة إذا كان `AUTH_COOKIE_SECURE=true`. أما على HTTP غير
> محلي (أو مع `AUTH_COOKIE_SECURE=false`) فتُسقط البادئة إلى `ax_*`.

## 2. الفحوصات في المتصفح

### ف-1: تسجيل الدخول
1. افتح DevTools → **Network** وفعّل **Preserve log**.
2. سجّل الدخول.
3. افتح طلب `POST /auth/login` وتحقق:
   - [ ] الحالة `201`.
   - [ ] جسم الاستجابة يحتوي `accessToken` و`user`، و**لا يحتوي `refreshToken`**.
   - [ ] ترويسة `Cache-Control: no-store`.
   - [ ] `Set-Cookie: __Host-ax_refresh=...; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`.
   - [ ] `Set-Cookie: __Host-ax_csrf=...` **بدون** `HttpOnly` (لأن JS يقرأه).

### ف-2: الكوكي والتخزين
1. **Application → Cookies** → أصل التطبيق:
   - [ ] `__Host-ax_refresh` موجود، و`HttpOnly` مفعّل، و`Secure` مفعّل، و`SameSite=Lax`، و`Path=/`.
   - [ ] لا توجد قيمة `Domain` (host-only).
2. **Console**:
   ```js
   document.cookie
   ```
   - [ ] يظهر `__Host-ax_csrf` فقط، ولا يظهر `__Host-ax_refresh`.
3. **Application → Local Storage / Session Storage**:
   - [ ] لا يوجد `assetx.access.v1` ولا `assetx.refresh.v1` ولا `assetx.session.v1`.

### ف-3: إعادة التحميل
1. اضغط F5.
2. راقب Network:
   - [ ] طلب واحد `POST /auth/refresh` يعيد `201` ويضبط كوكي refresh جديدة.
   - [ ] تبقى مسجّلًا، وتعمل الطلبات اللاحقة.
   - [ ] لا رموز في التخزين بعد التحميل.

### ف-4: التدوير
1. بعد إعادة التحميل، قارن قيمة `__Host-ax_refresh` قبل وبعد:
   - [ ] القيمة تغيّرت (تدوير فعلي).
   - [ ] قيمة `__Host-ax_csrf` بقيت كما هي (لتفادي كسر التبويبات المتوازية).

### ف-5: الحماية من CSRF
من **Console** على نفس الأصل:
```js
await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
```
- [ ] النتيجة `403` ورمز `CSRF_INVALID` (لأن ترويسة `X-CSRF-Token` غائبة).

ثم جرّب مع الرمز:
```js
const csrf = document.cookie.split('; ').find((c) => c.startsWith('__Host-ax_csrf='))?.split('=')[1];
await fetch('/api/auth/refresh', {
  method: 'POST',
  credentials: 'include',
  headers: { 'X-CSRF-Token': decodeURIComponent(csrf) },
});
```
- [ ] النتيجة `201` مع `accessToken` جديد.

### ف-6: الخروج
1. اضغط تسجيل الخروج.
2. تحقق:
   - [ ] `POST /auth/logout` يعيد `201`.
   - [ ] `Set-Cookie` يمسح الكوكيين (`Expires=Thu, 01 Jan 1970`).
   - [ ] اختفت الكوكيز من Application → Cookies.
   - [ ] إعادة تحميل الصفحة تُبقي المستخدم غير مسجّل.
   - [ ] `POST /auth/refresh` بعد الخروج يعيد `401`.

### ف-7: تبويبان متوازيان
1. افتح التطبيق في تبويبين مسجّلين.
2. اضغط F5 في التبويبين خلال ثانية تقريبًا.
3. تحقق:
   - [ ] يبقى الاثنان مسجّلين (قد يفشل طلب واحد ويُعاد تلقائيًا مرة واحدة).
   - [ ] لا حلقة تسجيل خروج ولا قفز متكرر لصفحة الدخول.

### ف-8 (اختياري): الجوال
- [ ] تطبيق الجوال يرسل `X-Client: mobile`.
- [ ] login يعيد `refreshToken` في الجسم ولا يضبط كوكيز.
- [ ] refresh بالجسم يعمل ويعيد زوجًا جديدًا.

## 3. أوامر API مساعدة (bash/curl)

استبدل القيم، واستخدم حساب اختبار فقط:

```bash
BASE="https://staging.example.com/api"
ORIGIN="https://staging.example.com"
USER="test-user"
PASS="***"

# login: لاحظ Set-Cookie وجسم الاستجابة
curl -i -c jar.txt -H 'Content-Type: application/json' -H "Origin: $ORIGIN" \
  -d "{\"username\":\"$USER\",\"password\":\"$PASS\"}" "$BASE/auth/login"

csrf=$(awk '$6 ~ /ax_csrf$/ {print $7}' jar.txt)

# refresh بدون CSRF → يجب 403 CSRF_INVALID
curl -i -b jar.txt -X POST -H "Origin: $ORIGIN" "$BASE/auth/refresh"

# refresh مع CSRF → يجب 201
curl -i -b jar.txt -c jar.txt -X POST -H "Origin: $ORIGIN" \
  -H "X-CSRF-Token: $csrf" "$BASE/auth/refresh"

# origin أجنبي → يجب 403
curl -i -b jar.txt -X POST -H "Origin: https://evil.example" \
  -H "X-CSRF-Token: $csrf" "$BASE/auth/refresh"
```

## 4. معايير القبول

| # | المعيار | النتيجة |
|---|---|---:|
| 1 | login لا يعيد refreshToken في الجسم، ويضبط كوكي HttpOnly/Secure | ☐ |
| 2 | JS لا يقرأ كوكي refresh، ولا توجد رموز في التخزين | ☐ |
| 3 | reload يجدّد الجلسة تلقائيًا | ☐ |
| 4 | rotation يغيّر refresh ويُبقي CSRF | ☐ |
| 5 | refresh بدون CSRF أو من origin أجنبي → 403 | ☐ |
| 6 | logout يمسح الكوكيز ويُبطل الجلسة | ☐ |
| 7 | تبويبان لا يسببان حلقة خروج | ☐ |
| 8 | الجوال يحتفظ بعقد Bearer + `X-Client: mobile` | ☐ |

**التوقيع:** من نفّذ الفحص: __________ · التاريخ: __________ · البيئة: __________
