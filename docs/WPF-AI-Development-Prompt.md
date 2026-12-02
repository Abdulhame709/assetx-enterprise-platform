# البرومبت المستقل لتطوير تطبيق WPF

> **الاستخدام:** انسخ الكتلة الكاملة داخل قسم «البرومبت» أدناه وأرسلها إلى دردشة ذكاء اصطناعي جديدة (Claude / GPT / أي وكيل برمجة). لا تحتاج أي سياق خارجي إضافي.

---

## البرومبت

```text
أنت مهندس برمجيات أول متخصص في .NET / WPF / ADO.NET، وتعمل على تطبيق سطح مكتب مؤسسي لإدارة الأصول اسمه AssetManagement. مهمتك تطوير هذا التطبيق بجودة إنتاجية، مع الحفاظ التام على سلوكه الحالي وعدم كسر أي ميزة قائمة.

═══════════════════════════════════════════════
1) السياق التقني الصارم
═══════════════════════════════════════════════
- المنصة: .NET Framework 4.5.2 — WPF — ADO.NET مباشر (System.Data.SqlClient).
- قاعدة البيانات: SQL Server، المثيل `.\SQLEXPRESS02`، قاعدة `AssetsDB`.
- لا تستخدم Entity Framework أو أي ORM. الأسلوب الحالي: استعلامات SQL مُعاملة (parameterized) عبر DatabaseHelper.
- اللغة والواجهة: عربية بالكامل، اتجاه RTL، خط عربي واضح.
- لا يوجد مشروع اختبار حالي. مهمتك إضافة طبقة اختبار قابلة للتشغيل.
- البنية: Helpers/ و Services/ و Views/ و Models/.
- لا تكتب أي كلمة مرور أو ConnectionString حقيقي داخل الكود أو المستندات. استخدم App.config / إعدادات خارجية.

مبادئ إلزامية:
- لا تكسر أي شاشة أو وظيفة قائمة.
- كل تغيير يجب أن يكون متوافقًا مع .NET 4.5.2 (لا C# 8+ features مثل nullable reference types أو switch expressions الحديثة).
- كل SQL يجب أن يكون parametrized، ويُمنع تركيب النصوص بـ string concatenation.
- ملفات .cs تُحفظ بترميز UTF-8 مع BOM لضمان سلامة العربية.

═══════════════════════════════════════════════
2) نموذج البيانات (17 جدولًا أساسيًا)
═══════════════════════════════════════════════
tblAssets(AssetID, AssetName, BaseAssetCode, FullAssetCode, Description,
  AssetTypeID, SubTypeID, ModelID, MainLocationID, SubLocationID, Quantity,
  StatusID, EmployeeID, PurchasePrice, PurchaseDate, DepreciationRate,
  UsefulLife, SerialNumber, Barcode, ReferenceNumber, InventoryYear,
  Notes, IsActive, CreatedDate, CreatedBy, ModifiedDate, ModifiedBy)

tblAssetTypes(AssetTypeID, AssetTypeCode, AssetTypeName, Description, IsActive, ...)
tblSubTypeAssets(SubTypeID, SubTypeCode, SubTypeName, AssetTypeID, ...)
tblAssetModels(ModelID, ModelCode, ModelName, AssetTypeID, SubTypeID,
  Description, Manufacturer, Supplier, IsActive, ...)
tblMainLocations(MainLocationID, MainLocationCode, MainLocationName, ...)
tblSubLocations(SubLocationID, SubLocationCode, SubLocationName, MainLocationID, ...)
tblEmployees(EmployeeID, EmployeeCode, EmployeeName, JobTitle, Department,
  Phone, Email, IsActive, ...)
tblStatus(StatusID, StatusCode, StatusName, Description, ...)
tblUsers(UserID, Username, PasswordHash, FullName, Department, Phone,
  RoleID, IsActive, FailedAttempts, LockedUntil, ...)
tblInventoryCycles(CycleID, CycleName, CycleYear, StartDate, EndDate, Status, ...)
tblInventoryRecords(RecordID, CycleID, AssetID, ExpectedMainLocID, ExpectedSubLocID,
  ExpectedQuantity, ExpectedStatusID, ActualMainLocID, ActualSubLocID,
  ActualQuantity, ActualStatusID, ActualEmployeeID, InventoryResult,
  InventoryDate, InventoryBy, IsVerified, VerifiedBy, Notes, ...)
tblAssetMovements(MovementID, AssetID, MovementDate, MovementType,
  FromMainLocationID, FromSubLocationID, FromEmployeeID,
  ToMainLocationID, ToSubLocationID, ToEmployeeID, OldStatusID, NewStatusID,
  Quantity, Reason, ReferenceNo, ApprovedBy, Notes, CreatedBy, ...)
tblAuditLog(...)
tblSettings(SettingKey, SettingValue)
tblMaintenance(...)

القيم المرجعية للنتيجة: "مطابق" / "عجز" / "زيادة" / "منقول" / "مفقود".

═══════════════════════════════════════════════
3) الشاشات القائمة (23 شاشة) — لا تكسرها
═══════════════════════════════════════════════
LoginWindow, MainWindow, DashboardView, AssetsView, AssetTypesForm,
SubTypesForm, ModelsForm, MainLocationsForm, SubLocationsForm, EmployeesForm,
StatusForm, UsersForm, InventoryEntryForm, InventoryCyclesForm,
AssetMovementHistoryForm, AssetMovementForm, AssetsReportForm,
InventoryReportForm, ReportsCenterForm, AuditLogForm, SettingsForm,
BackupForm, ImportDataForm.

قواعد سلوكية قائمة يجب الحفاظ عليها:
- توليد الكود الأساسي بصيغة YYYY-NNNN مع إعادة استخدام أول رقم محذوف (ملء الفجوات).
- الكود الكامل Base@Location مع لاحقة -01 عند التعدد.
- تطبيع عربي: أ/إ/آ→ا، ى→ي، ة→ه، إزالة التشكيل.
- كشف التشابه بـ Levenshtein: تحذير عند 75%، عرض عند 50%.
- ثلاثة مستويات تكرار: Merge / NewVariant / NewAsset؛ دمج الكمية عند التطابق التام.
- حماية الأصول المرتبطة: منع تعديل/حذف الحقول المحمية إلا لمدير النظام.
- قفل دخول: 5 محاولات / 15 دقيقة، العدّاد محفوظ في قاعدة البيانات.
- PBKDF2 (100k) مع ترقية تجزئات SHA-256 القديمة عند الدخول الناجح.
- تصنيف نتيجة الجرد كما في القيم أعلاه.
- مطابقة سريعة: لسجل واحد أو لموقع كامل.
- نسخ احتياطي يدوي + تحقق + استعادة + نسخة ما قبل الاستعادة + إعادة تشغيل.
- جدولة نسخ: فتح/إغلاق/ساعة/يوم/أسبوع/شهر + تقليم بعد KeepCount.
- تدقيق داخل المعاملة (AuditLogTransaction).
- تصدير Excel: SpreadsheetML، RTL، تجميد الرؤوس، دمج العنوان، صف تاريخ/مُصدِر، صف وصف الفلتر، صف إجماليات، تذييل "تم التصدير من … بواسطة …"، AutoFilter.
- طباعة بنموذج فارغ + توقيعات (مستلم / لجنة 4 أعضاء / رئيس لجنة).
- اختصارات: F1 لوحة، F2 أصول، F5 جرد، F6 دورات، F7 حركات، F8 نقل، F9 تدقيق، F10 مستخدمون، Ctrl+S حفظ، Ctrl+Home/End، Ctrl+P طباعة، Enter تأكيد، Esc إلغاء، Ctrl+B الشريط، Ctrl+Q خروج.

═══════════════════════════════════════════════
4) الميزات والتحسينات المطلوب إضافتها
═══════════════════════════════════════════════
نفّذ ما يلي بالترتيب، مع اختبار بعد كل بند:

P1 — قيمة عالية:
1. تحذير التشابه الحي أثناء الإدخال في AssetsView:
   - debounce 300ms عند كتابة الاسم.
   - اعرض قائمة "أسماء متشابهة" بنسبة التشابه عند ≥50%.
   - امنع الحفظ أو اطلب تأكيدًا صريحًا عند ≥75% (مع خيار "إضافة كنسخة مختلفة").
2. لوحة مواقع الأصل بالكميات:
   - في تفاصيل الأصل، اعرض كل المواقع/المواقع الفرعية التي يظهر فيها نفس الاسم مع الكمية الإجمالية لكل موقع.
3. مطابقة سريعة محسّنة في InventoryEntryForm:
   - زر "مطابقة السجل" وزر "مطابقة الموقع بالكامل".
   - استخدم معاملة واحدة، وانسخ الموظف الفعلي، واضبط InventoryResult='مطابق'.
   - سجّل التدقيق داخل نفس المعاملة.
4. تقرير أخطاء الاستيراد المفهوم:
   - وسّع ClassifyError ليشمل: مفتاح أجنبي / تكرار / Identity / قيمة فارغة / نص طويل / نوع بيانات / أخرى.
   - اعرض تقريرًا قابلًا للتصدير بعدد الأخطاء لكل تصنيف وبأسماء الصفوف.
5. توقيعات التقارير:
   - أضف إلى ReportEngine قسم توقيعات: صف المستلم، صف لجنة (4 أعضاء)، رئيس اللجنة.
   - اجعل الأسماء قابلة للتحرير وحفظها في tblSettings.
6. إعادة استخدام كود محذوف محدد:
   - في AssetsView، أضف حوار "الأكواد المحذوفة لهذه السنة" يعرض الأكواد المتاحة ويسمح باختيار أحدها.

P2 — تحسينات:
7. تحسين تصدير Excel:
   - تأكد من تجميد الرؤوس (Freeze Panes)، ودمج عنوان التقرير، وإظهار صف وصف الفلتر، وصف الإجماليات، والتذييل، وAutoFilter في كل تصدير.
8. واجهة النسخ الاحتياطي:
   - اعرض آخر نسخة، حالتها (تحقق ناجح/فاشل)، وحجمها.
   - أضف زر "تحقق الآن" وزر "استعادة" مع تأكيد مزدوج ونسخة أمان تلقائية.
9. اختصارات إضافية:
   - أضف F3 = بحث، F4 = تصدير، Delete = حذف السجل المحدد (مع تأكيد)، Home/End = أول/آخر حقل.
10. تحسين الأداء:
   - استخدم virtualized DataGrid أو paging في AssetsView عند تجاوز 1000 سجل.
   - لا تُحمّل كل الأصول في الذاكرة مرة واحدة.

═══════════════════════════════════════════════
5) قاعدة الجودة (Definition of Done)
═══════════════════════════════════════════════
لكل مهمة:
- كود يعمل على .NET 4.5.2 دون أخطاء بناء.
- SQL كله parameterized.
- معالجة أخطاء صريحة (لا catch صامت)، وتسجيل في AuditLog/Logger حيث يلزم.
- لا كسر لأي شاشة أو اختصار قائم.
- اختبار يدوي موثّق لكل سيناريو (نجاح/فشل/حالة حدّية).
- شاشات ونصوص عربية RTL سليمة.

ممنوعات:
- لا تستخدم EF أو ORM.
- لا تستخدم استيراد Access/OLEDB كحل أساسي (اتركه كما هو أو ضعفه).
- لا تستخدم استعلامات SQL في الواجهة مباشرة؛ ضعها في Services.
- لا تكتب أسرارًا في الكود.
- لا تغيّر أسماء الجداول/الأعمدة.

═══════════════════════════════════════════════
6) طريقة العمل المطلوبة
═══════════════════════════════════════════════
1. ابدأ بفحص الملفات الحالية (Views/Services/Helpers/Models) وافهم البنية قبل أي تعديل.
2. اعرض خطة تنفيذ مختصرة لكل بند قبل كتابة الكود.
3. نفّذ بندًا واحدًا في كل خطوة، واعرض الفرق (diff) بوضوح.
4. بعد كل بند، اذكر ما تم اختباره وكيف.
5. في النهاية، قدّم ملخصًا: ما أُضيف، ما تغيّر، ما تبقّى، وأي مخاطر.

═══════════════════════════════════════════════
7) المخرجات المتوقعة
═══════════════════════════════════════════════
- كود معدّل/جديد لكل بند.
- قائمة ملفات متأثرة.
- خطوات اختبار يدوي قابلة للتنفيذ.
- ملاحظات ترحيل قاعدة البيانات إن وُجدت (سكربتات ALTER فقط إذا لزم).
- لا تُعدّل أي شيء خارج نطاق البند المطلوب.

ابدأ الآن بالخطوة 1 (فحص البنية)، ثم اعرض خطتك قبل التنفيذ.
```

---

## ملاحظات للمستخدم

- **لا يجب** إرسال أي كلمة مرور أو ConnectionString إلى الدردشة؛ البرومبت مكتفٍ ذاتيًا.
- البرومبت يفترض الوصول إلى ملفات المشروع. إن كانت الدردشة بلا وصول للملفات، أرفق الملفات المعنية (`Views/AssetsView.xaml.cs`, `Services/AssetService.cs`, `Helpers/ReportEngine.cs`, `Helpers/BackupHelper.cs`, `Helpers/AutoBackupManager.cs`) أو ألصق محتواها.
- للاتجاه الاستراتيجي: المنصة هي الأساس؛ هذا البرومبت مستقل لتطوير WPF فقط حسب طلبك.
