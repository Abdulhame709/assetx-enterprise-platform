# تدقيق Git وجاهزية الإصدار — 2026-12-01

- **المستودع:** `https://github.com/Abdulhame709/assetx-enterprise-platform` (هذه الوثيقة لا تكرّر بيانات الاعتماد)
- **الفرع الحالي:** `feat/production-release-readiness` (متتبَّع إلى `origin/main`)
- **حساب `gh`:** مصادق عليه (`Abdulhame709`)
- **آخر تحديث لـ `origin/main`:** `3e54427` — «Merge pull request #20 from feat/design-pages-rtl-codes»

---

## 1. الخلاصة التنفيذية

- `HEAD` = `origin/main` تمامًا (0 تقدّم / 0 تأخّر) على الفرع الحالي.
- الفرع المحلي `main` **متأخر 13 كوميتًا** عن `origin/main` — يجب مزامنته.
- **لا توجد** Pull Requests مفتوحة.
- آخر تشغيل CI على `main` **ناجح** (2026-11-15).
- يوجد **عمل غير ملتزم** كبير (19 ملفًا معدّلًا + ~20 ملفًا/مجلدًا جديدًا) يمثل ميزات جاهزية إنتاج شبه مكتملة ولم يُرفع بعد.
- مقابل `origin/main`، الفروع التي تحمل **كوميتات فريدة** هي فقط:
  1. `origin/feat/admin-add-user` — متقدم 1 (PR #17 مغلق وغير مدمج، واستُبدل بـ #18 المدمج).
  2. `origin/manus-current-project` — متقدم 2 (قديم، 2026-09-10، متأخر 134).
  3. الفرع المحلي `chore/phase1-hygiene-and-mobile-fixes` — متقدم 2 عن نسخته البعيدة، لكن نسخته البعيدة **متأخرة 56 ولا تحمل شيئًا فريدًا** مقابل `main`.

أي: **لا يوجد محتوى بعيد مهم غير مدمج** سوى تغيير واحد صغير في `feat/admin-add-user` وفرع `manus` القديم.

---

## 2. حالة الفروع مقارنة بـ `origin/main`

| الفرع | متقدم | متأخر | آخر كوميت | التقييم |
| --- | --- | --- | --- | --- |
| `main` (محلي) | 0 | **13** | — | **يجب مزامنته** |
| `feat/production-release-readiness` (حالي) | 0 | 0 | 2026-12-01 | مطابق للريموت |
| `origin/feat/admin-add-user` | **1** | 21 | 2026-10-17 | فريد — حسمه مطلوب |
| `origin/manus-current-project` | **2** | 134 | 2026-09-10 | قديم — يُهمل/يُؤرشف |
| `origin/chore/phase1-hygiene-and-mobile-fixes` | 0 | 56 | 2026-10-10 | لا شيء فريد مقابل main |
| `chore/phase1-hygiene-and-mobile-fixes` (محلي) | 2 vs its remote | — | 2026-10-10 | فريد **محليًا** — يحتاج مراجعة أو حذف |
| `origin/chore/phase1-environment-postgres` | 0 | 78 | 2026-08-28 | مدمج فعليًا |
| `origin/feat/design-system` | 0 | 24 | 2026-10-16 | مدمج (PR #15) |
| `origin/feat/report-center` | 0 | 33 | 2026-10-15 | مدمج |
| `origin/feat/design-pages-reports` | 0 | 12 | 2026-10-17 | مدمج (PR #19) |
| `origin/feat/design-pages-rtl-codes` | 0 | 1 | 2026-11-15 | مدمج (PR #20) |
| `origin/chore/local-backup-and-runbook` | 0 | 52 | 2026-10-14 | مدمج |
| `origin/arena/01a049b5-...` | 0 | 63 | 2026-10-07 | مدمج/مهمل |
| فروع `*-v2` / `feat/arabic-ui` وغيرها | 0 | — | — | مدمجة أو منتهية |

### PRs مغلقة حديثًا

| # | العنوان | الحالة |
| --- | --- | --- |
| 20 | design system, accessibility, data-quality reports and production hardening | **مدموج** 2026-11-15 |
| 19 | unified Checkbox/Select + cleaner report preview table | **مدموج** 2026-11-15 |
| 18 | add "Add user" form | **مدموج** 2026-10-16 |
| 17 | add "Add user" form (النسخة الأولى) | **مغلق بدون دمج** — استُبدل بـ #18 |
| 16 | one clean name = one base code | **مدموج** 2026-10-16 |
| 15 | Feat/design system | **مدموج** 2026-10-15 |

---

## 3. العمل غير الملتزم (Working Tree)

**المجموع:** 19 ملفًا معدّلًا + نحو 20 عنصرًا جديدًا (ملفات/مجلدات) — ما يقارب 832 إضافة و181 حذفًا.

### 3.1 ملفات معدّلة (أمن/إنتاج/CI)

| الملف | الغرض |
| --- | --- |
| `.github/workflows/ci.yml` | تحسينات CI |
| `backend/package.json` | سكربتات/اعتماديات |
| `backend/src/application/auth.service.ts` | تعديل مصادقة (policy/lockout) |
| `backend/src/bootstrap/local-environment.ts` | بيئة محلية |
| `backend/src/bootstrap/migrate.ts` | ترحيل |
| `backend/src/bootstrap/production-config.ts` | إعدادات إنتاج |
| `backend/src/common/sse/sse-manager.ts` | إغلاق SSE |
| `backend/src/main.ts` | bootstrap |
| `backend/test/*.spec.ts` (2) | اختبارات مصاحبة |
| `db/README.md`, `ops/database/README.md`, `ops/staging/README.md` | توثيق |
| `ops/staging/backup-restore-smoke.sh` | فحص نسخ احتياطي |
| `web/Dockerfile`, `web/scripts/prepare-standalone.sh` | بناء الويب |
| `web/src/lib/api/client.ts` + `.test.ts` | عميل API (تدوير 401) |
| `web/src/lib/auth/auth-service.ts` | جلسة المصادقة |

### 3.2 ملفات/مجلدات جديدة

| العنصر | الغرض |
| --- | --- |
| `backend/src/application/password-policy.ts` | سياسة كلمة المرور |
| `backend/src/bootstrap/deployment-check.ts` | فحص جاهزية النشر |
| `backend/src/bootstrap/provision-admin.ts` | إنشاء مدير |
| `backend/test/deployment-check.unit.spec.ts` | اختبار |
| `backend/test/production-maintenance.integration.spec.ts` | اختبار تكامل |
| `backend/test/provision-admin.unit.spec.ts` | اختبار |
| `backend/test/sse-shutdown.unit.spec.ts` | اختبار |
| `docker-compose.production.yml` | نشر إنتاج |
| `ops/production/` | تشغيل إنتاج |
| `ops/staging/backup-restore-preflight.sql` | فحص مسبق |
| `ops/staging/backup-restore-smoke.test.js` | اختبار |
| `ops/staging/backup-restore-verify.sql` | تحقق |
| `scripts/db-apply-017.ps1` | تطبيق ترحيل |
| `scripts/db-update-local.ps1` | تحديث محلي |
| `scripts/start-assetx.bat` | تشغيل (Backend 3001 / Web 3000 / Expo) |
| `web/src/lib/auth/auth-service.test.ts` | اختبار |
| `مستند نص جديد.txt` | ملف مؤقت — **يجب حذفه أو نقله** |

**التقييم:** هذه الحزمة تمثل «جاهزية إصدار الإنتاج» وهي **قريبة من الاكتمال** لكنها غير ملتزمة. المطلوب: مراجعة، تقسيم إلى كوميتات منطقية، ثم PR.

---

## 4. خطة الالتزام والدفع (مقترحة)

### الخطوة 0 — تنظيف

```powershell
# مراجعة الملف المؤقت غير المتعمد
Remove-Item "مستند نص جديد.txt"   # بعد التأكد أنه غير مطلوب
```

### الخطوة 1 — مزامنة `main` المحلي

```powershell
git fetch --all --prune
git switch main
git pull --ff-only origin main        # يجلب الـ13 كوميتًا
git switch feat/production-release-readiness
```

### الخطوة 2 — تقسيم العمل غير الملتزم إلى كوميتات منطقية

1. `feat(backend): password policy and admin provisioning`
   - `password-policy.ts`, `provision-admin.ts` + اختباراتهما
2. `feat(backend): production config and deployment preflight`
   - `production-config.ts`, `deployment-check.ts`, `migrate.ts`, `main.ts`, `local-environment.ts`
3. `feat(backend): graceful SSE shutdown`
   - `sse-manager.ts` + `sse-shutdown.unit.spec.ts`
4. `fix(web): robust 401 token rotation`
   - `client.ts`, `client.test.ts`, `auth-service.ts`, `auth-service.test.ts`
5. `chore(ops): production compose and backup/restore tooling`
   - `docker-compose.production.yml`, `ops/production/`, `ops/staging/*`, `scripts/*`
6. `ci: production readiness workflow`
   - `.github/workflows/ci.yml`, `Dockerfile`, `prepare-standalone.sh`
7. `docs: production readiness notes`
   - ملفات README المحدّثة + مستندات هذا الأسبوع

```powershell
git add backend/src/application/password-policy.ts backend/src/bootstrap/provision-admin.ts backend/test/provision-admin.unit.spec.ts
git commit -m "feat(backend): enforce password policy and add admin provisioning"
# ... وهكذا لكل مجموعة
```

### الخطوة 3 — فحوصات ما قبل الدفع

```powershell
pnpm -r lint
pnpm -r test
pnpm -r build
# تحقق من عدم وجود أسرار
git diff --cached | Select-String -Pattern "password\s*=|DATABASE_URL|JWT_SECRET|postgres://" 
```

### الخطوة 4 — إنشاء PR ودمج

```powershell
git push -u origin feat/production-release-readiness
gh pr create --base main --title "chore: production release readiness" --body "..."
```

### الخطوة 5 — حسم الفروع المتبقية

| الفرع | الإجراء |
| --- | --- |
| `origin/feat/admin-add-user` | مقارنة كوميته الوحيد مع #18 المدمج؛ إن كان زائدًا → PR صغير، وإلا **حذف الفرع** |
| `origin/manus-current-project` | أرشفة/حذف (قديم 134 كوميتًا خلف main) |
| `chore/phase1-hygiene-and-mobile-fixes` (محلي) | مراجعة كوميتيه الفريدين؛ إن كانا مفيدين → cherry-pick، وإلا **حذف محلي** |
| فروع `claude/*`, `worktree-agent-*` | تنظيف محلي |

```powershell
git branch -d chore/phase1-hygiene-and-mobile-fixes     # بعد التأكد
git push origin --delete feat/admin-add-user            # بعد الحسم
git push origin --delete manus-current-project
git fetch --prune
```

---

## 5. حالة CI

- آخر تشغيل على `main`: **ناجح** (2026-11-15).
- التعديل الحالي على `.github/workflows/ci.yml` **لم يُختبر بعد**.
- **مطلوب:** تشغيل CI على فرع العمل قبل أي دمج.

---

## 6. قائمة تحقق جاهزية الإصدار

- [ ] مزامنة `main` المحلي مع `origin/main` (13 كوميتًا).
- [ ] مراجعة وحذف `مستند نص جديد.txt`.
- [ ] تقسيم العمل غير الملتزم إلى 7 كوميتات منطقية.
- [ ] تشغيل lint + test + build محليًا بنجاح.
- [ ] فحص الأسرار في `git diff --cached`.
- [ ] دفع الفرع وإنشاء PR.
- [ ] نجاح CI على PR.
- [ ] حسم `feat/admin-add-user` و`manus-current-project` والفرع المحلي.
- [ ] حذف الفروع المنتهية وتشغيل `git fetch --prune`.
- [ ] التحقق من أن `main` بعد الدمج = `origin/main` (0/0).

---

## 7. المخاطر

| الخطر | الأثر | التخفيف |
| --- | --- | --- |
| دفع عمل غير ملتزم دفعة واحدة | PR ضخم صعب المراجعة | تقسيم إلى كوميتات |
| نسيان فحص الأسرار | تسريب سرّي | grep قبل الدفع |
| بقاء فروع قديمة | لبس في المصدر الصحيح | حذف/أرشفة |
| `main` متأخر | بناء على كود قديم | `pull --ff-only` أولًا |
