# AssetX — Staging Rehearsal Report

**المستودع:** `Abdulhame709/assetx-enterprise-platform`  
**النطاق:** PostgreSQL محلي مؤقت يحاكي مسار staging، دون أسرار أو بيانات إنتاجية.

## النتيجة التنفيذية

نجح أول rehearsal فعلي لمسار PostgreSQL. تم تشغيل جميع migrations السبعة على قاعدة `assetx_rehearsal` باستخدام migration job مستقل، ثم أُعيد تشغيل job مرة ثانية دون تكرار في `schema_migrations`. كما نجح backup/restore smoke test عبر `pg_dump` و`pg_restore` إلى قاعدة منفصلة، واستُعيد المخطط ودالة `authenticate_user` وبيانات sentinel.

هذه النتيجة تثبت قابلية مسار migration والنسخ/الاستعادة في بيئة PostgreSQL محلية، لكنها لا تعادل اعتماد production؛ فما زال يلزم تنفيذ الاختبار على مزود PostgreSQL/Supabase الفعلي، مع TLS ونسخ احتياطية مُدارة وقياس RPO/RTO.

## مصفوفة النتائج

| الاختبار | النتيجة | الدليل |
|---|---:|---|
| PostgreSQL متاح محلياً | ناجح | `pg_isready` على `127.0.0.1:5432` |
| تطبيق migrations لأول مرة | ناجح | `schema_migrations` احتوى 7 إصدارات |
| إعادة تطبيق migrations | ناجح | بقي العدد 7، والتكرار 0 |
| الجداول الحرجة | ناجح | `auth_sessions` و`password_reset_tokens` و`schema_migrations` موجودة |
| auth lookup function | ناجح | `authenticate_user` موجودة في `pg_proc` |
| عزل users بين مستأجرين | ناجح | اختباران مخصصان في `tenant-isolation.integration.spec.ts` |
| refresh rotation/replay | ناجح | اختبار المصادقة يرفض التوكن القديم ويقبل البديل |
| backup/restore | ناجح | sentinel data والمخطط والدالة استُعيدت إلى قاعدة منفصلة |

## قرار الصلاحيات

أظهر rehearsal أن migration runner لا ينبغي أن ينشئ أدوار PostgreSQL؛ فقد فشل التشغيل الأول عندما حاول `assetx_migrator` إنشاء دور `authenticated` دون CREATEROLE. تم تصحيح الإجراء التشغيلي بتوفير `ops/staging/provision-runtime-role.sql` ليُشغّل مرة واحدة بواسطة مسؤول PostgreSQL، ثم يعمل migration runner بصلاحيات DDL على قاعدة يملكها migrator دون الحاجة إلى إنشاء أدوار.

هذا الفصل مقصود: مسؤول المنصة ينشئ الأدوار، وmigration job يطبق المخطط، وruntime role يخدم HTTP فقط. لا ينبغي منح backend صلاحية CREATEROLE أو استخدام مالك قاعدة البيانات في كل طلب.

## بروفة النشر المعزولة على Docker (F-10) — 2026-12-09

**النتيجة:** ناجحة مرتين متتاليتين. شُغّل `ops/production/rehearsal/run.sh` على GitHub
Actions runner (`ubuntu-latest`، Docker Engine + Compose v2) من checkout نظيف:

| التشغيل | Commit | المدة | النتيجة | الرابط |
|---|---|---:|---:|---|
| الأول | `1f7f8b0` | 3m38s | ناجح | https://github.com/Abdulhame709/assetx-enterprise-platform/actions/runs/48295589126 |
| الثاني (بعد ترقية الـactions) | `c3b90b6` | 4m19s | ناجح | https://github.com/Abdulhame709/assetx-enterprise-platform/actions/runs/48298634284 |

| البند | النتيجة | الدليل |
|---|---:|---|
| بناء صور الإنتاج من commit نظيف | ناجح | `Production images built from the clean release checkout` |
| PostgreSQL TLS + migrations متكررة + RLS + أول مسؤول | ناجح | خرج السكربت النهائي |
| HTTPS smoke + refresh/SSE + restart + backup/restore | ناجح | `Isolated release rehearsal passed: ... restart and recovery` |
| تنظيف الموارد | ناجح | المشروع والصور والـvolumes أُزيلت تلقائيًا |
| تنبيهات deprecation في Actions | 0 | GitHub annotations = 0 بعد ترقية `checkout`/`setup-node` إلى v7 و`gitleaks` إلى v3 |

**الحدود:** هذه بروفة معزولة بشهادة داخلية وبيانات fixture، وليست نشرًا إنتاجيًا فعليًا؛
لا تختبر DNS/ACME العام ولا مزود PostgreSQL مُدار ولا PITR/RPO/RTO. أُضيف
`.github/workflows/production-rehearsal.yml` لإعادة التشغيل على runner متاح.

## القيود المتبقية قبل production

لم يُنفذ rehearsal على Supabase أو PostgreSQL خارجي فعلي، ولم تُختبر استعادة نقطة زمنية PITR أو قياسات RPO/RTO. كذلك لم تُشغّل الجولة الكاملة لجميع suites على هذه البيئة بسبب ضغط الذاكرة في sandbox؛ نجحت الاختبارات المركزة الخاصة بالمصادقة والعزل، ويجب تشغيل المجموعة الكاملة على runner بذاكرة أعلى أو على دفعات. لاحقًا شُغّلت كل اختبارات الخلفية الوحدوية (306/306) وe2e (78/78) محليًا بنجاح، إضافة إلى 160/160 لاختبارات الويب.
