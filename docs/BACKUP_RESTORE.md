# النسخ الاحتياطي والاستعادة — قاعدة `lamies-production`

هذا الدليل لنسخة مشفرة تُحفظ على جهازك فقط. لا ترفع أي نسخة أو مفتاح إلى GitHub، ولا ترسلها في أي محادثة.

## متى؟

- أسبوعيًا على الأقل.
- قبل كل نشر أو ترحيل للمخطط، وقبل أي تعديل جماعي على الحسابات أو المحتوى.
- خطة Turso المجانية تتيح استرجاع نقطة زمنية ليوم واحد فقط، فالنسخة المشفرة هي الحماية الأساسية.

احتفظ بآخر 4 نسخ أسبوعية على الأقل، في مكانين: قرص خارجي، ومجلد سحابي خاص.

## ما تحتاجه مرة واحدة

- Node.js 22 أو أحدث، ونسخة من المستودع: `npm ci`.
- GnuPG: على ويندوز [Gpg4win](https://gpg4win.org)، وعلى macOS `brew install gnupg`، وعلى لينكس مثبت غالبًا.
- رمز Turso **للقراءة فقط** خاص بالنسخ الاحتياطي، أفضل من رمز الإنتاج:
  ```sh
  turso db tokens create lamies-production --read-only
  ```
  أو من لوحة Turso: Database → Create Token → Read-only.
- كلمة مرور تشفير طويلة (20 حرفًا على الأقل)، محفوظة في مدير كلمات المرور. **بدونها لا يمكن فتح النسخة.**

## أخذ نسخة (Bash: لينكس وmacOS وGit Bash)

```sh
cd lamies
export DB_PROVIDER=turso
export TURSO_DATABASE_URL='libsql://lamies-production-ehabgis.aws-eu-central-1.turso.io'
IFS= read -rs -p 'Turso read-only token: ' TURSO_AUTH_TOKEN; echo; export TURSO_AUTH_TOKEN
npm run -s db:backup | gpg --symmetric --cipher-algo AES256 -o "lamies-production-$(date -u +%Y%m%d).sql.gpg"
unset TURSO_AUTH_TOKEN
```

يطلب `gpg` كلمة مرور التشفير مرتين. البيانات تُكتب مشفرة مباشرة؛ لا يُنشأ ملف غير مشفر.

## أخذ نسخة (ويندوز)

في PowerShell، ثم تنفيذ الأنبوب داخل `cmd` لأنه ينقل البايتات كما هي:

```powershell
cd lamies
$env:DB_PROVIDER = 'turso'
$env:TURSO_DATABASE_URL = 'libsql://lamies-production-ehabgis.aws-eu-central-1.turso.io'
$t = Read-Host 'Turso read-only token' -AsSecureString
$env:TURSO_AUTH_TOKEN = [System.Net.NetworkCredential]::new('', $t).Password
$name = "lamies-production-$(Get-Date -Format yyyyMMdd).sql.gpg"
cmd /c "npm run -s db:backup | gpg --symmetric --cipher-algo AES256 -o $name"
Remove-Item Env:TURSO_AUTH_TOKEN; Remove-Variable t
```

## التحقق من كل نسخة (إلزامي)

يستعيد النسخة إلى ملف SQLite **جديد** على جهازك ويفحصه، ولا يلمس قاعدة الإنتاج:

```sh
gpg --decrypt lamies-production-YYYYMMDD.sql.gpg | node scripts/db-restore-check.mjs ./restore-check.sqlite
```

على ويندوز: `cmd /c "gpg --decrypt <الملف> | node scripts/db-restore-check.mjs restore-check.sqlite"`.

النتيجة السليمة:
- `"integrity": "ok"`
- `"foreignKeyProblems": 0`
- `"schema": { "initialized": true, "version": 6 }` (أو 5 لنسخة أُخذت قبل V5.1.4)
- أعداد الجداول، مثل `users` و`nodes` و`rewards`، قريبة مما تتوقعه.

بعد التحقق احذف `restore-check.sqlite`، فهو غير مشفر.

## الاستعادة الفعلية (عند الكارثة فقط)

لا تستعد فوق قاعدة الإنتاج الحالية. استعد إلى قاعدة **جديدة**، ثم انقل الاتصال إليها:

1. أوقف الكتابة: من Render اضغط Suspend للخدمة.
2. أنشئ قاعدة جديدة وحمّل النسخة إليها:
   ```sh
   turso db create lamies-production-restore
   gpg --decrypt lamies-production-YYYYMMDD.sql.gpg | turso db shell lamies-production-restore
   ```
3. افحصها:
   ```sh
   export TURSO_DATABASE_URL='<رابط القاعدة الجديدة>'
   npm run db:init -- --check
   ```
   يجب أن يظهر `Schema: version 7` (منذ V5.1.5).
4. أنشئ رمز قراءة وكتابة للقاعدة الجديدة. ضع في Render:
   - `TURSO_DATABASE_URL` الجديد؛
   - `TURSO_AUTH_TOKEN` الجديد.
5. شغّل الخدمة: Resume. ثم تحقق من دخول المدير، والمنهج، وتقدم الطلاب.
6. لا تحذف القاعدة القديمة حتى تتأكد من سلامة الجديدة.

لا تحذف متغيرات Turso لتعود إلى SQLite: الخادم يرفض البدء بدونها مع `DB_PROVIDER=turso`، وهذا مقصود. التفاصيل في `docs/PERSISTENT_STORAGE_V5.1.3.md` (خطة الرجوع).

## ما لا تشمله النسخة

- ملفات الرفع: الرفع معطل على Turso حتى يتوفر تخزين وسائط دائم.
- وسائط الدروس المضمنة في التطبيق: موجودة في المستودع نفسه.
- أسرار التشغيل، مثل رموز Turso وCloudflare: تبقى في Render ومدير كلمات المرور فقط.
