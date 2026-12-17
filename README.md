# ADO Auto-Approve

ระบบ Dashboard สำหรับตรวจสอบและอนุมัติ Pull Request บน Azure DevOps โดยออกแบบให้ผู้ใช้งานกลุ่ม `IT Support Approve` สามารถเห็นงาน PR ที่รออนุมัติบน branch `staging` ได้จากหน้าเว็บเดียว พร้อมบันทึกผลการดำเนินการลง SharePoint Log, ตรวจสถานะ Build / Policy, แจ้งเตือน Teams เฉพาะเหตุการณ์สำคัญ, ส่ง Daily / Monthly Summary ผ่าน Teams และ LINE OA, แสดง Report Summary ของการอนุมัติและ Staging builds และมีหน้า Merge Lookup สำหรับช่วยตรวจสอบ CI/CD ของงานประเภท Merge

> อัปเดตล่าสุด: 19 สิงหาคม 2026 (อ้างอิง `main` commit `73795c6`)

Production URL:

- Dashboard: https://mango-wave-09cff3700.7.azurestaticapps.net/dashboard.html
- Applications: https://mango-wave-09cff3700.7.azurestaticapps.net/applications.html
- Operations Hub: https://mango-wave-09cff3700.7.azurestaticapps.net/operations.html
- Activity: https://mango-wave-09cff3700.7.azurestaticapps.net/activity.html
- Merge Lookup: https://mango-wave-09cff3700.7.azurestaticapps.net/merge.html
- Deployment Archive: https://mango-wave-09cff3700.7.azurestaticapps.net/deploy-history.html
- Build Diagnostics: https://mango-wave-09cff3700.7.azurestaticapps.net/build-diagnostics.html
- Audit Logs: https://mango-wave-09cff3700.7.azurestaticapps.net/logs.html
- System Health: https://mango-wave-09cff3700.7.azurestaticapps.net/health.html
- Report (Staging Deployments Summary): https://mango-wave-09cff3700.7.azurestaticapps.net/report.html
- App Service Portal: https://mango-wave-09cff3700.7.azurestaticapps.net/portal.html
- App Service Audit Logs: https://mango-wave-09cff3700.7.azurestaticapps.net/portal-logs.html
- Deployment Monitoring: https://mango-wave-09cff3700.7.azurestaticapps.net/deployment.html
- Deployment Analytics (read-only): https://mango-wave-09cff3700.7.azurestaticapps.net/deployment-analytics.html

## Current Status

สถานะระบบล่าสุด:

- ระบบ deploy บน Azure Static Web Apps
- Azure Functions runtime ใช้ Node.js 22
- Authentication ใช้ Microsoft Entra ID ผ่าน Static Web Apps Auth
- Authorization ของ ADO Auto-Approve ใช้ role `it_support_approve` หรือ `admin`; App Service Portal ใช้ `tester_appservice_manager` หรือ `admin`; ผู้ใช้ที่ login แล้วมีเพียง `authenticated` จะเข้าได้เฉพาะหน้า Applications และจะถูกส่งไปหน้า 403 เมื่อเปิดหน้าที่ไม่มีสิทธิ์
- Azure DevOps action สำคัญใช้ delegated user identity หลังผู้ใช้กด Connect Azure DevOps
- การอ่านคิว PR บน Dashboard ใช้ Azure DevOps Connected user token เพื่อให้เห็นตามสิทธิ์ repository จริงของผู้ใช้ ส่วน system/background jobs และ release/system lookup บางจุดยังใช้ `ADO_PAT` แบบ service credential
- หน้า Applications เป็น launcher กลางตามสิทธิ์ของผู้ใช้ ส่วน Dashboard หลักเป็น read/action page สำหรับ Active PR Queue และ Release approval ที่รอ action
- Operations Hub เป็น read-only application module ใน repo/SWA เดิม โดย Power Automate เป็น automation engine, SharePoint List เป็น incident store และ Managed API ใน `api/` อ่านข้อมูลให้ Dashboard
- MergeCode / MergeCodeProduction ถูกแยกเป็น manual workflow บน Azure DevOps
- Activity เป็นหน้าดู approval log ล่าสุด 24 ชั่วโมง พร้อม filter และ paging
- Audit Logs อ่านจาก SharePoint และเรียงล่าสุดก่อน
- Daily Summary ส่งผ่าน Azure Logic Apps Consumption ไปยัง Teams เวลา 18:00 และ LINE OA เวลา 23:59 Asia/Bangkok
- Monthly Summary สรุปเดือนก่อนหน้าผ่าน Teams เวลา 08:00 และ LINE OA เวลา 08:05 ของวันที่ 1 โดยใช้ token และ duplicate guard แยกตามช่องทาง
- Report Summary รองรับช่วงด่วน วันนี้ / เมื่อวาน / เดือนนี้ / เดือนก่อน, กราฟแนวโน้มรายชั่วโมงหรือรายวัน, เวลาอัปเดตข้อมูลใน timezone `Asia/Bangkok` และค้นหา/เรียง Failed Staging Builds พร้อมเปิด Build Diagnostics เมื่อผู้ใช้ต้องการ
- SharePoint Log Retention รองรับ archive/export ก่อน cleanup โดย default เก็บ 365 วัน
- Branch backup ล่าสุดใช้ `staging` ตัวพิมพ์เล็กเท่านั้น
- Guarded Auto-Approve จะกลับมาทำงานหลัง browser auth refresh ได้ภายใน 10 นาที เฉพาะเมื่อ fresh PR scan สำเร็จ; หาก scan ล้มเหลวระบบจะคงโหมด `OFF` และไม่ส่ง approval
- App Service Portal จัดการเฉพาะ App Service ชื่อ `stg-*` ใน scope ที่กำหนด พร้อมอ่าน setting names, restart แบบมี cooldown และแยก audit log โดยไม่บันทึก setting values

## วัตถุประสงค์

- ลดเวลาการไล่เปิด Azure DevOps หลายหน้าเพื่อตรวจ PR ที่รออนุมัติ
- รวมรายการ PR ที่เกี่ยวข้องกับ `IT Support Approve` ไว้บน Dashboard เดียว
- แสดงสถานะ Approval, Build, Policy และ Attention ให้เห็นเร็ว
- ทำ Approve / Reject PR ปกติผ่านหน้าเว็บได้อย่างปลอดภัย
- ตรวจ Release approval ที่ผูกกับ build run และกด Approve Release ได้เมื่อ Azure DevOps มี pending approval จริง
- ซ่อน action เมื่อผู้ใช้ไม่มีสิทธิ์หรือ vote ไปแล้ว
- บังคับงาน MergeCode / MergeCodeProduction ให้ทำ manual บน Azure DevOps
- บันทึก audit trail ลง SharePoint Log
- ตรวจสอบ log ย้อนหลังจากหน้า Audit Logs
- แจ้ง Teams เฉพาะเคสที่ควรสนใจ เช่น build/policy exception และ Daily Summary
- ช่วยค้นหา CI/CD ที่ต้องใช้สำหรับ PR ประเภท Merge ผ่านหน้า Merge Lookup

## High-Level Architecture

```mermaid
flowchart LR
  User["User / IT Support"] --> SWA["Azure Static Web Apps"]
  SWA --> Frontend["Static Frontend<br/>applications / dashboard / activity / reports / portal"]
  Frontend --> API["Azure Functions API<br/>Node.js 22"]
  API --> ADO["Azure DevOps REST API"]
  API --> Release["Azure DevOps Release API"]
  API --> TokenStore["Azure Table<br/>Encrypted ADO user tokens"]
  API --> LockStore["Azure Table<br/>Approval action locks"]
  API --> SP["SharePoint List<br/>ADO AutoApprove Log"]
  API --> Teams["Teams Webhook"]
  API --> LINE["LINE Messaging API"]
  Frontend --> PortalAPI["App Service Portal API<br/>Azure Functions"]
  PortalAPI --> ARM["Azure Resource Graph / ARM"]
  PortalAPI --> PortalLog["SharePoint List<br/>App Service Portal Log"]
  Logic["Azure Logic Apps<br/>Daily / Monthly schedules"] --> API
```

## Documentation

- [Deployment Monitoring Operations Runbook](docs/deployment-monitoring-operations-th.md)

| Document | Purpose |
|---|---|
| `docs/approve-release-workflow.md` | แผนภาพและ guardrails ของ workflow Approve Release |
| `docs/app-service-portal-runbook.md` | คู่มือติดตั้ง ดูแล และตรวจสอบ App Service Portal |
| `docs/operations-hub/` | Architecture, plans, runbooks และ release evidence ของ Operations Hub |
| `docs/function-app-api-migration-plan.md` | แผนแยก App Service Portal API ไปยัง Azure Function App |
| `docs/TECH-REPORT-TH.md` | รายงานสรุปเทคโนโลยี สถาปัตยกรรม และภาพรวมค่าใช้จ่าย |
| `docs/skills/SKILL.md` | ศูนย์รวมคู่มือกฎเกณฑ์และทักษะการพัฒนาของโปรเจกต์ |

## Main Pages

| Page | Path | Purpose |
|---|---|---|
| Login | `/` | Login ผ่าน Microsoft Entra ID |
| Applications | `/applications.html` | Launcher กลาง แสดง application ตาม role ของผู้ใช้ |
| Operations Hub | `/operations.html` | Dashboard และ Incident tracking จาก Power Automate/SharePoint พร้อมสถานะ Azure DevOps Work Item |
| Dashboard | `/dashboard.html` | ตรวจ Active PR Queue, Approve/Reject PR, ดู Build/Policy/Release และกด Approve Release เมื่อมี pending approval |
| Activity | `/activity.html` | ดู PR ที่ user approve หรือระบบ detect external approval ใน 24 ชั่วโมงล่าสุด พร้อม filter Build Failed / Policy Pending / source และ paging |
| Merge Lookup | `/merge.html` | กรอก PR ID เพื่อหา CI/CD ของงาน Merge |
| Deployment Archive | `/deploy-history.html` | ค้นหา คัดกรอง และดูประวัติการรัน Build & Deploy ย้อนหลังบนระบบ Staging โดยเข้าผ่านหน้า Activity |
| Build Diagnostics | `/build-diagnostics.html` | หน้าวิเคราะห์และแปลความหมายข้อผิดพลาดของ Build Log พร้อมเสนอแนวทางแก้ไขภาษาไทย |
| Audit Logs | `/logs.html` | ค้นหา SharePoint Log ตาม PR, action, source, keyword |
| System Health | `/health.html` | ตรวจ Backend, ADO, SharePoint, Teams, Daily Summary, Last Sync/Notification |
| Forbidden | `/403.html` | แสดงเมื่อผู้ใช้ไม่มีสิทธิ์ |
| Report | `/report.html` | ดู KPI และกราฟแนวโน้มการอนุมัติ/ความสำเร็จของ Staging builds แบบรายวันหรือรายเดือน พร้อม Quick Range, ตัวกรอง scope, Export Excel, ค้นหา/เรียง Failed Builds และเปิด Build Diagnostics รายการที่ต้องการ |
| App Service Portal | `/portal.html` | ค้นหา ดู setting names และ restart App Service ใน scope `stg-*` ตามสิทธิ์ |
| App Service Audit Logs | `/portal-logs.html` | ตรวจสอบประวัติการอ่าน settings และ restart จาก SharePoint Log แยกเฉพาะ portal |

## Dashboard Behavior

หน้า Dashboard แสดงเฉพาะ PR ที่เกี่ยวข้องกับ:

- target branch เริ่มจาก `refs/heads/staging` หรือเป็น MergeCode target branch ที่ระบบรองรับ
- reviewer group มี `IT Support Approve`
- สถานะ active สำหรับ Active PR Queue
- ซ่อน PR ที่ approval complete + policy/build ไม่มีปัญหา + ไม่มี release approval pending เพื่อไม่ให้ค้างใน Active Queue โดยไม่จำเป็น

ข้อมูลที่แสดง:

- Pull Request: PR ID, title, repository, author, created time
- Branch: From / Into
- Approvals: จำนวนที่ approve เทียบ required approval
- Build / Policy: Build Success, Build Failed, Policy Pending, Policy Approved ฯลฯ
- Release: Release expected, Release approval pending, Release approved, Deploying, Deploy succeeded, Deploy failed, No release yet
- Attention: New, Waiting, Warning, Critical, Stale, Manual
- My Approval: สถานะ vote ของผู้ใช้ปัจจุบัน
- Actions: Approve, Reject, Approve Release, History, Open ADO / Open Release ตามสิทธิ์และสถานะ
- ถ้า reviewer group ของผู้ใช้ เช่น `[Buzzebees]\IT Support Approve` vote แล้ว สมาชิกใน group เดียวกันจะเห็นเป็น `Group approved` / `Vote submitted` ไม่แสดงปุ่ม Approve / Reject ซ้ำ

### Azure DevOps Connection / Identity Policy

หน้า Dashboard มีสถานะ `Azure DevOps` พร้อมปุ่ม Connect / Disconnect สำหรับผูกบัญชี Azure DevOps ของผู้ใช้ที่ login อยู่

นโยบายปัจจุบัน:

- Dashboard PR Queue (`/api/list-prs`) และ Merge Lookup (`/api/merge-lookup`) ใช้ delegated Azure DevOps user token หลัง Connect Azure DevOps เพื่ออ่านข้อมูลตามสิทธิ์ repo ของผู้ใช้คนนั้น
- System/background read path เช่น Daily Summary, Exception Scan, Hourly Sync, Build Failure Scan, health check และ release/system lookup บางจุดยังใช้ `ADO_PAT` เป็น service credential
- Write/action path ใช้ delegated user token หลัง Connect Azure DevOps ได้แก่ Approve PR, Reject PR และ Approve Release
- SharePoint Log บันทึกผู้ดำเนินการจาก Static Web Apps identity และ action ใน Azure DevOps จะเกิดด้วย Azure DevOps identity ของผู้ใช้ที่ connect
- ถ้า Azure DevOps connected token หมดอายุหรือ refresh ไม่สำเร็จ backend จะตอบ `428` พร้อม `connectUrl` และหน้า Dashboard จะพาผู้ใช้กลับไป Connect ใหม่
- Disconnect จะลบ token reference cookie และ token record ใน server-side token store ถ้าเปิดใช้งาน

เหตุผลที่ interactive PR lookup ใช้ delegated user token:

- ลดเคส Dashboard แสดง PR ที่ผู้ใช้ไม่มีสิทธิ์อ่านหรือไม่มีสิทธิ์ action จริงใน Azure DevOps
- ถ้าผู้ใช้ไม่มีสิทธิ์ repo ใด repo หนึ่ง Dashboard จะไม่แสดง PR จาก repo นั้น เหมือนที่ Azure DevOps แสดง `Repository not found`
- หน้า Dashboard แสดง `Queue Loaded As` เพื่อบอกว่า queue รอบนั้นอ่านด้วย Azure DevOps identity ใด
- `/api/list-prs` ดึง active PR แบบ pagination แทนการจำกัดแค่ `$top=100`

เหตุผลที่บาง read path ยังใช้ PAT:

- Background jobs เช่น Daily Summary, Exception Scan, Hourly Sync และ Build Failure Scan ไม่มี interactive user token
- Release/system lookup บางจุดต้องเป็นมุมมองกลางของระบบและไม่ควร block PR queue หลักถ้าผู้ใช้ไม่มี release permission

เป้าหมายระยะถัดไป:

1. เพิ่ม diagnostics endpoint สำหรับ PR รายตัว เช่น `/api/pr-diagnostics?prId=...`
2. พิจารณาย้าย `/api/build-diagnostics` ไป delegated user identity
3. ทำข้อความ error ให้ชัดเมื่อผู้ใช้ไม่มีสิทธิ์ repo, project หรือ release approval
4. คง background jobs ไว้กับ service credential หรือทำ service principal แยก เพราะไม่มี browser session

### Active PR Queue

ใช้สำหรับงานที่ยังรอ approval อยู่ ผู้ใช้ที่มี role `it_support_approve` เท่านั้นจึงจะเข้า Dashboard และเห็นปุ่ม action เฉพาะเมื่อยัง vote ได้

เงื่อนไข action:

- ถ้าผู้ใช้ไม่มี role `it_support_approve` จะเข้า ADO Auto-Approve ไม่ได้และถูกส่งไปหน้า 403
- ถ้าผู้ใช้หรือ reviewer group ของผู้ใช้ approve/reject ไปแล้ว จะแสดง `Vote submitted`
- ถ้าเป็น MergeCode / MergeCodeProduction จะแสดง `Manual in Azure DevOps`
- ถ้างานไม่ใช่ reviewer ของผู้ใช้ จะแสดงสถานะที่เหมาะสมและไม่เปิด action ที่ไม่ควรทำ
- ถ้า PR approval complete แล้ว แต่มี `Release approval pending` จะยังอยู่ใน Active Queue เพื่อให้กด `Approve Release`
- ถ้า PR approval/policy ครบแล้วและไม่มี release approval pending ระบบจะซ่อนออกจาก Active Queue

### Guarded Auto Approve Mode

แผงควบคุมโหมดการทำงานสำหรับกลุ่ม `IT Support Approve` บนหน้า Dashboard ซึ่งรองรับการตั้งค่า 3 โหมดหลัก:
- `OFF` (Normal): ดำเนินการอนุมัติแบบ Manual ทีละรายการผ่านหน้าเว็บ
- `ACTIVE (Manual)` (Dry-run): บอทช่วยจำลองการตรวจ PR คิว แต่จะไม่ส่งคำสั่ง Approve ไปยัง Azure DevOps จริง (มีไว้สำหรับทดสอบ)
- `ACTIVE (Auto-Approve)` (Active): บอทตรวจคิว PR และ Release อัตโนมัติ หากผ่าน Guardrail และเงื่อนไขระบบ จะอนุมัติ (Approve) ให้อัตโนมัติทันที
- หน้าเว็บจะ Reset โหมดกลับเป็น `OFF` เมื่อโหลดหรือ refresh หน้า Dashboard ตามปกติ เพื่อป้องกันการค้างสถานะจาก session ก่อนหน้า
- กรณี Azure Static Web Apps browser session หมดอายุระหว่าง Auto-Approve ระบบจะเก็บโหมดเดิมไว้ใน `sessionStorage` สูงสุด 10 นาที หลัง sign-in กลับมาจะดึง PR ใหม่ในสถานะ `OFF` ก่อน และ Resume โหมดเดิมอัตโนมัติเฉพาะเมื่อ fresh scan สำเร็จ หาก scan ล้มเหลวจะคง `OFF` และไม่ส่ง approval
- เมื่อเปิด `ACTIVE (Manual)` หรือ `ACTIVE (Auto-Approve)` ระบบจะบันทึก expiry เป็น `end_of_day` และแสดง Countdown ถึงเวลา 23:59:59 Asia/Bangkok ของวันนั้น จากนั้นจะกลับเป็น `OFF` อัตโนมัติ
- ขณะเปิดโหมด Active/Dry-run หน้าเว็บจะสแกนคิวซ้ำทุก 60 วินาที และแสดงผลใน Auto Approve Status Console
- หากกด `Refresh PR` ระหว่างที่เปิดโหมด Active/Dry-run ระบบจะถามยืนยันก่อนปิดโหมดกลับเป็น `OFF` แล้วจึงดึงข้อมูล PR ใหม่

### Approval Hold

ระบบรองรับการระงับการทำงานอนุมัติชั่วคราว (Hold) สำหรับ PR บางรายการ เพื่อป้องกันการอนุมัติโดยไม่ตั้งใจ:
- ผู้ใช้ที่มีสิทธิ์สามารถกดปุ่ม **Hold** และระบุเหตุผล (จำเป็น) ได้จากหน้า Dashboard
- ข้อมูลการ Hold จะบันทึกลง SharePoint Log
- ตราบใดที่ PR ยังอยู่ในสถานะ **Hold** ปุ่ม Action ทั้งหมดบนหน้า Dashboard สำหรับ PR นั้น (Approve, Reject, Approve Release) จะถูกปิดใช้งานชั่วคราว
- เมื่อต้องการให้ดำเนินการต่อได้ ให้กดปุ่ม **Unlock** เพื่อปลดล็อกสถานะ Hold

### Release Approval

ระบบตรวจ Classic Release ที่เกี่ยวข้องกับ Build ID ของ PR และแสดงสถานะในคอลัมน์ Release

สถานะ Release ที่รองรับ:

- `Release approval pending`: พบ pending approval จริงใน Azure DevOps และแสดงปุ่ม `Approve Release`
- `Release expected`: คาดว่ามี CD จาก CI/CD mapping แต่ยังไม่พบ pending approval จริง จึงไม่เปิดปุ่ม approve
- `Release approved`: release approval ถูก approve แล้ว
- `Deploying`: release environment กำลัง run / queued / scheduled
- `Deploy succeeded`: release environment deploy สำเร็จ
- `Deploy failed`: release environment failed / canceled / rejected
- `Waiting release`: release พบแล้วแต่ environment ยังไม่เริ่ม
- `No release yet`: ยังไม่พบ release ที่ผูกกับ build
- `Release lookup failed`: ระบบเช็ค release ไม่สำเร็จ

Guardrail:

- ปุ่ม `Approve Release` จะแสดงเฉพาะเมื่อ Azure DevOps แจ้งว่า release approval ยังเป็น `pending`
- ก่อน approve ระบบ re-check release approval ล่าสุดอีกครั้ง
- ระบบไม่ approve จาก mapping อย่างเดียว
- เมื่อ approve สำเร็จ ระบบบันทึก SharePoint Log เป็น action `Release Approved`
- เอกสาร workflow อยู่ที่ `docs/approve-release-workflow.md`

### Activity

หน้า `/activity.html` แสดง PR ที่ผู้ใช้ approve หรือระบบ detect external approval ในช่วงล่าสุด โดย default:

- Lookback: 24 hours
- Page size: 10 items
- มี Previous / Next เพื่อดูรายการทั้งหมดในช่วง lookback

ข้อมูลใน Activity:

- Latest Status: Completed, Build Failed, Policy Pending, Active / Pending
- Approval Source: Dashboard approved หรือ External approved
- Actions: History และ Open ADO

Activity ใช้ SharePoint approval log เป็นจุดตั้งต้น แล้ว enrich สถานะล่าสุดจาก Azure DevOps เพื่อให้เห็นผลจริงหลัง approve เช่น build fail, policy pending หรือ completed

## MergeCode / MergeCodeProduction Workflow

ระบบไม่ approve งาน MergeCode ผ่าน Dashboard เพราะ risk สูงและต้องเลือกขั้นตอนบน Azure DevOps อย่างระมัดระวัง

งานกลุ่มนี้จะถูก highlight และแสดงเป็น manual:

- ไม่มีปุ่ม Approve / Reject ผ่านเว็บ
- มีปุ่ม Open ADO
- แสดงสถานะ Build / Policy และ Attention
- สามารถดู history ได้

แนวทาง manual บน Azure DevOps:

1. เปิด PR จากปุ่ม Open ADO
2. ตรวจ source/target branch
3. ตั้ง Auto-complete ตาม process ของทีม
4. ใช้ merge strategy ที่ถูกต้อง เช่น Merge no fast-forward เมื่อ process กำหนด
5. ตรวจ optional checks ที่เกี่ยวข้อง
6. Approve หรือจัดการต่อบน Azure DevOps โดยตรง

## Merge Lookup

หน้า `/merge.html` ใช้สำหรับค้นหา CI/CD ของ PR ประเภท Merge โดยกรอก PR ID

ผู้ใช้ต้อง Connect Azure DevOps ก่อน ระบบจะใช้ delegated token ของผู้ใช้ทั้งตอนอ่าน PR และค้นหา build run หาก connection ไม่มีหรือ refresh ไม่สำเร็จ หน้าเว็บจะแสดงปุ่ม Connect Azure DevOps แทนการ fallback ไปใช้ `ADO_PAT`

Logic เป็นแบบ Hybrid และแยก “mapping ที่คาดหมาย” ออกจาก “หลักฐาน build ที่เกิดขึ้นจริง”:

1. ดึง PR จริงจาก Azure DevOps และอ่าน repository/source/target branch
2. หา mapping จาก branch rule หรือชื่อ component ใน target branch
3. ตรวจ build ของ target/source branch เฉพาะ CI ที่ mapping คาดหมายไว้ และจำกัดผลตามช่วงเวลา PR
4. หากยังไม่พบ ให้ตรวจ PR status โดยเลือกเฉพาะ build ของ CI ที่อยู่ใน candidate set
5. หาก PR ยังไม่มี build ปัจจุบัน ให้ตรวจ build/PR เก่าของ CI เดียวกันย้อนหลัง 18 เดือน
6. หากยังหา mapping ตรงไม่ได้ จึงใช้ fuzzy matching จาก branch/title เพื่อแสดง Candidate เท่านั้น
7. หาก component เดียวตรงกับหลาย CI/CD mapping pairs ระบบแสดงรายการกำกวมและไม่สุ่มเลือก

การจับคู่ใช้ Partner Country จาก PR title/source branch/target branch เป็นเงื่อนไขบังคับ:

| Code | Country |
|---|---|
| `TH` | Thailand |
| `VN` | Vietnam |
| `MY` | Malaysia |
| `PH` | Philippines |
| `ID` | Indonesia |

ระบบให้ความสำคัญกับ country code ใน target branch ก่อน title และ source branch ตามลำดับ Pipeline เดิมที่ไม่มี country code ในชื่อหรือ folder จะถือเป็น Thailand เพื่อรองรับข้อมูล legacy และ pipeline ต่างประเทศจะไม่ถูกนำมาเป็น historical evidence ข้ามประเทศ

Azure DevOps ถูกใช้แบบ read-only เท่านั้น ฟีเจอร์นี้ไม่ queue build, แก้ PR, เพิ่ม comment, เปลี่ยน pipeline หรือเขียนข้อมูลกลับ Azure DevOps

ข้อมูลที่แสดง:

- PR ID, title, repo, author, status, created time
- Partner Country code และชื่อประเทศ
- Source branch / target branch
- Recommended CI name
- Recommended CD name
- CI ID / CI folder
- CD ID / CD path
- Mapping source เช่น `branch-rule`, `branch-component-map`, `staging-csv` หรือ `historical-builds`
- Detected build run, status, result, branch, build link
- Historical evidence พร้อม PR/build link และ confidence
- Lookup warning แยกจากกรณีที่ไม่มี build จริง

### Staging CI/CD Mapping

ไฟล์ mapping ที่ระบบใช้งานจริง:

```text
api/shared/stg-ci-cd-map.json
```

ไฟล์นี้ generate จาก CSV ต้นทาง:

| CSV | ความหมาย |
|---|---|
| `pipelines.csv` | รายชื่อ CI |
| `release-pipelines.csv` | รายชื่อ CD |
| `ci_cd_mapping.csv` | Mapping CI -> CD |

ปัจจุบัน import เฉพาะ Staging (`stg`) เข้า repo จำนวนประมาณ 2,892 mappings

เมื่อมี CI/CD ใหม่:

1. อัปเดต CSV ต้นทางก่อน
2. regenerate `api/shared/stg-ci-cd-map.json`
3. ทดสอบด้วย PR ตัวอย่าง
4. commit / push / deploy

ไม่ควรแก้ `stg-ci-cd-map.json` ด้วยมือถ้าไม่จำเป็น เพราะเสี่ยงข้อมูลไม่ตรง CSV ต้นทาง

## Report Summary

หน้า `/report.html` รวมข้อมูลจาก SharePoint Audit Log และ Deployment Archive เพื่อดูประสิทธิภาพการอนุมัติ PR และ Staging builds ใน timezone `Asia/Bangkok`

ตัวกรองและการใช้งาน:

- เลือกรายงานรายวันหรือรายเดือน และกำหนดช่วงเวลาแบบรายชั่วโมงสำหรับรายงานรายวัน
- ปุ่มช่วงด่วน: วันนี้, เมื่อวาน, เดือนนี้ และเดือนก่อน
- เลือก PR Actions ทั้งหมดหรือเฉพาะของผู้ใช้ปัจจุบัน
- เลือก Staging builds ทั้งหมดหรือเฉพาะ build ที่สัมพันธ์กับ PR ในรายงาน
- Export รายละเอียดและสรุปผลเป็นไฟล์ Excel หลังโหลดข้อมูลสำเร็จ

ข้อมูลที่แสดง:

- KPI: จำนวน PR, อัตรา Auto-Approve, จำนวน Staging deploys และอัตราสำเร็จของ build พร้อมตัวเลขประกอบ
- กราฟแนวโน้ม Auto-Approve Rate และ Build Success Rate แบบรายชั่วโมงสำหรับรายงานรายวัน หรือรายวันสำหรับรายงานรายเดือน
- สัดส่วน approval actions, สถานะ deployments, Top Active Repositories และ Top Staging Failures
- เวลา generate รายงานและ timezone เพื่อให้ตรวจ freshness ของข้อมูลได้
- Recent Failed Staging Builds พร้อมค้นหาจาก PR/repository/branch/build/user และเรียงตามเวลาหรือชื่อ repository
- Build Diagnostics โหลดเมื่อกด `ดูสาเหตุของ Build` และ cache ผลต่อ build เพื่อลด request ที่ไม่จำเป็น

API `/api/report-summary` ส่ง `trend`, `generatedAt` และ `timezone` เพิ่มจากข้อมูลสรุปเดิม โดย trend bucket ที่ไม่มีข้อมูลจะใช้ค่า `null` สำหรับ rate เพื่อไม่ให้กราฟตีความเป็น 0% ผิดจากความจริง

## Audit Logs

หน้า `/logs.html` ใช้ตรวจสอบ SharePoint Log

Filter ที่รองรับ:

- PR ID เช่น `342997` หรือ `#342997`
- Action เช่น Approved, Dashboard approved, External approved, Rejected, Notification, Build Failed, Policy Pending, Failed / Error
- Source เช่น Dashboard, Azure DevOps Sync, Teams
- Keyword เช่น user, repo, title, result, reason
- Limit: 50 หรือ 100

ลำดับการแสดง:

- API ดึง log จาก SharePoint ด้วย `lastModifiedDateTime desc`
- Backend sort ซ้ำด้วย `createdAt desc`
- ถ้าเวลาซ้ำ ใช้ `lastModifiedAt` และ `id` เป็น tie-breaker
- ผลลัพธ์บนหน้าเว็บจึงแสดงล่าสุดก่อน

Log source สำคัญ:

- `Dashboard`: action ที่เกิดจากเว็บหรือ sync จาก Azure DevOps
- `Azure DevOps Sync`: external vote ที่ตรวจพบจาก dashboard refresh
- `Teams`: notification หรือ summary
- `Dashboard Test Daily Summary`: การทดสอบ Daily Summary จากหน้า Health

## SharePoint Log

ระบบเขียน log ลง SharePoint List ผ่าน Microsoft Graph

Column สำคัญที่ใช้:

| Column | Purpose |
|---|---|
| `Title` | ชื่อ log item |
| `PR_ID` | PR number |
| `Action` | Approved, Rejected, External Approved, Notification Sent ฯลฯ |
| `User` | ผู้ดำเนินการ |
| `Repository` | repo |
| `PR_Title` | title ของ PR |
| `Target_Branch` | target branch |
| `Result` | ผลลัพธ์ |
| `Reason` | เหตุผลหรือรายละเอียด |
| `Source` | Dashboard, Teams, Azure DevOps Sync |
| `Event_Key` | key กัน duplicate |
| `Build_Status` | build status |
| `Build_Result` | build result |
| `Policy_Status` | policy status |
| `Merge_Status` | merge status |
| `AutoComplete_Status` | auto-complete status |
| `Last_Checked_At` | เวลาตรวจล่าสุด |
| `ADO_Build_URL` | link build |
| `ADO_PR_URL` | link PR |

หมายเหตุ:

- `SHAREPOINT_AUTO_CREATE_LOG_COLUMNS=false` จะปิด auto-create optional columns
- หาก Azure DevOps action สำเร็จแต่ SharePoint log ล้มเหลว ระบบจะแจ้ง error เพื่อให้ตรวจย้อนหลังได้

### SharePoint Log Retention / Cleanup

ระบบรองรับ retention policy สำหรับ SharePoint Log โดยแนวทางหลักคือเก็บข้อมูลใน List 365 วัน และ archive เป็น CSV ก่อน delete

Endpoint:

```text
POST /api/log-retention-cleanup
```

Header:

```text
x-log-retention-token: <LOG_RETENTION_TOKEN หรือ DAILY_SUMMARY_TOKEN>
```

Body สำหรับ dry run:

```json
{
  "dryRun": true,
  "retentionDays": 365,
  "maxItems": 500
}
```

Body สำหรับ cleanup จริง:

```json
{
  "dryRun": false,
  "retentionDays": 365,
  "maxItems": 500,
  "deleteAfterArchive": true
}
```

หลักการทำงาน:

- Query SharePoint List เฉพาะ items ที่ `createdDateTime` เก่ากว่า cutoff
- Export เป็น CSV พร้อม UTF-8 BOM เพื่อเปิดใน Excel ได้ง่าย
- Upload เข้า SharePoint Document Library path ตามรูปแบบ `ADO AutoApprove Archive/YYYY/MM/...csv`
- Delete list items เฉพาะเมื่อ upload archive สำเร็จ
- บันทึก summary log กลับเข้า SharePoint ด้วย action `Log Retention Cleanup`
- Default ของ endpoint คือ `dryRun=true` เพื่อป้องกันการลบโดยไม่ตั้งใจ

แนะนำให้ Azure Logic Apps Consumption เรียก endpoint นี้เดือนละครั้ง เช่น วันที่ 1 เวลา 01:00 Asia/Bangkok

### Azure Table Retention / Cleanup

ระบบรองรับ cleanup สำหรับ Azure Table ที่ระบบสร้างเองเท่านั้น เพื่อลดข้อมูลค้างและลดการเก็บ token/lock เกินจำเป็น:

- `ApprovalLocks`: ลบ record ที่ `expiresAt` เก่าเกิน retention window, default 7 วัน
- `AdoUserTokens`: ลบ encrypted token record ที่ `expiresAt` เก่าเกิน retention window, default 90 วัน
- `AdoDeploymentEvents` และ `AdoDeploymentEventIndex`: ไม่อยู่ใน cleanup scope และไม่ถูกลบอัตโนมัติ เพื่อให้ตรวจสอบประวัติ Deployment ย้อนหลังได้
- ไม่แตะ Azure Functions host/system tables

Endpoint:

```text
POST /api/table-retention-cleanup
```

Header:

```text
x-table-retention-token: <TABLE_RETENTION_TOKEN หรือ LOG_RETENTION_TOKEN หรือ DAILY_SUMMARY_TOKEN>
```

Body สำหรับ dry run:

```json
{
  "dryRun": true,
  "lockRetentionDays": 7,
  "tokenRetentionDays": 90,
  "maxItems": 500
}
```

Body สำหรับ cleanup จริง:

```json
{
  "dryRun": false,
  "lockRetentionDays": 7,
  "tokenRetentionDays": 90,
  "maxItems": 500
}
```

หลักการทำงาน:

- Scan เฉพาะ table `ApprovalLocks` และ `AdoUserTokens`
- Delete เฉพาะ entity ที่หมดอายุเกิน cutoff ตาม retention ที่กำหนด
- Default ของ endpoint คือ `dryRun=true` เพื่อป้องกันการลบโดยไม่ตั้งใจ
- บันทึก summary log กลับเข้า SharePoint ด้วย action `Table Retention Cleanup`

แนะนำให้ Azure Logic Apps Consumption เรียกวันละครั้งหรือสัปดาห์ละครั้ง โดยส่ง `dryRun=false` เมื่อยืนยันผล dry run แล้ว

## System Health

หน้า `/health.html` แสดงรายละเอียดสถานะระบบ

Checks หลัก:

- Auth: ผู้ใช้ login ได้
- Backend: API runtime, uptime, Node version
- Azure DevOps: service PAT/config สำหรับ system/background read path เชื่อมต่อได้ และ Last Sync แสดง queue ที่โหลดด้วย Connected user
- SharePoint Log: site/list/read recent logs ได้
- Teams Webhook: webhook URL ถูก config
- Daily Summary: token และ scheduler พร้อม
- Last Sync: เวลา refresh PR ล่าสุดจาก dashboard
- Last Notification: notification ล่าสุดจาก SharePoint log
- Last Exception Scan: exception scan ล่าสุดจาก SharePoint log
- Last Retention Cleanup: retention cleanup ล่าสุดจาก SharePoint log
- Next Summary: รอบส่งสรุปรายวันถัดไป

Diagnostic Tools:

- Test Teams Notification
- Test Daily Summary
- Scan Build/Policy Alerts
- Test Backend Health

## Teams Notification

ระบบแยก notification ตามประเภทเหตุการณ์เพื่อลด noise:

### MergeCode Manual Notification

Logic Apps ที่เรียก `POST /api/auto-complete-reconcile` ทุก 5 นาทีจะใช้ Azure DevOps REST API ดึง Active PR ทั้งโปรเจกต์ แล้วกรอง PR ที่ target branch มีคำว่า `MergeCode` เพื่อส่ง Teams แจ้งว่าเป็นงานที่ต้องดำเนินการ Manual พร้อมลิงก์เปิด PR โดยตรง การสแกนส่วนนี้ทำงานแม้ Auto-Approve mode เป็น `normal`

หลักการทำงาน:

- REST polling ทุก 5 นาทีเป็น trigger หลัก โดยใช้ service credential/PAT เดิมของ background job
- กรองเฉพาะ Active PR ที่ไม่ใช่ Draft และมี reviewer group ตาม `ADO_REVIEWER_GROUP`
- Dashboard PR scan เป็น fallback เมื่อผู้ใช้เปิดหน้า Dashboard
- กันข้อความแรกซ้ำด้วย `Event_Key = teams:manual-mergecode:<repository>:<prId>:created`
- เมื่อ REST polling หรือ Dashboard scan พบว่างานยังค้าง จะส่ง reminder ตาม `MERGECODE_REMINDER_HOURS` (default `4,24`) โดยแต่ละ threshold ส่งได้ครั้งเดียว
- บันทึกการส่งสำเร็จลง SharePoint Log เพื่อ audit และใช้ตรวจ duplicate

สามารถปิดเฉพาะ notification กลุ่มนี้ด้วย:

```text
TEAMS_MANUAL_MERGECODE_NOTIFICATIONS=false
```

### Build / Policy Exception Notification

ใช้แจ้งเฉพาะเหตุการณ์ที่ควรสนใจ เพื่อลด noise เช่น:

- build failed
- policy failed
- rejected active PR
- stale/critical attention ตาม logic ที่ระบบกำหนด

ระบบมี endpoint แยกสำหรับ scan exception จาก SharePoint approval log โดยไม่ต้องพึ่งการโหลดหน้า Dashboard:

```text
POST /api/exception-scan
```

Header:

```text
x-exception-scan-token: <EXCEPTION_SCAN_TOKEN หรือ DAILY_SUMMARY_TOKEN>
```

หลักการทำงาน:

- อ่าน approval logs ล่าสุดตามช่วงเวลาที่กำหนด
- ดึง PR / Build / Policy ล่าสุดจาก Azure DevOps
- ส่ง Teams เฉพาะ Build Failed หรือ Policy Failed
- กันส่งซ้ำด้วย `Event_Key` ที่รวม PR, issue type และ build run id เมื่อมีข้อมูล

สามารถปิดด้วย:

```text
TEAMS_EXCEPTION_NOTIFICATIONS=false
```

### Build Failure REST Polling

ถ้า Azure DevOps Service Hook ใช้งานไม่เสถียร ให้ใช้ Azure Logic Apps Consumption เรียก endpoint นี้แทน:

```text
POST /api/build-failure-scan
```

Header:

```text
x-build-failure-scan-token: <BUILD_FAILURE_SCAN_TOKEN หรือ DAILY_SUMMARY_TOKEN>
```

Body ตัวอย่าง:

```json
{
  "lookbackMinutes": 30,
  "maxBuilds": 100
}
```

หลักการทำงาน:

- Query Azure DevOps REST API หา build ที่ `completed` และ `failed` ในช่วงเวลาล่าสุด
- Default lookback คือ 30 นาที และดึงสูงสุด 100 builds
- กรองเฉพาะ pipeline ที่มี environment token เป็น `stg` หรือ `prd` (ไม่แจ้ง `dev`/`uat`) โดยสามารถจำกัด branch เพิ่มได้ผ่าน `BUILD_FAILURE_SCAN_BRANCH_PREFIX`
- สำหรับ build ที่ยังไม่เคยแจ้งเตือน ระบบจะดึง timeline/log แล้ววิเคราะห์ root cause ด้วย diagnostics catalog เดียวกับหน้า `/build-diagnostics.html?buildId=...`
- Teams message จะแสดง root cause summary, error key, failed command, file/line/column, impact chain, warnings และแนวทางแก้ไขถ้าวิเคราะห์ได้
- ส่ง Teams หนึ่งครั้งต่อ build ด้วย `Event_Key` รูปแบบ `teams:build-failed:<buildId>`
- ข้าม Teams อัตโนมัติสำหรับ pipeline/repository ที่มีคำเต็ม `Script` หรือ `Scripts` ทั้ง webhook และ REST polling; ข้อมูล build/deployment ยังคงถูกบันทึกสำหรับ monitoring
- บันทึก SharePoint Log ด้วย source `ADO REST Build Failure Scan`

แนะนำให้ตั้ง Logic Apps เรียกทุก 30 นาที โดยใช้ workflow แบบประหยัด cost เพียง 2 steps: Recurrence + HTTP POST และใช้ `lookbackMinutes` 30 นาที เพื่อให้อยู่ใต้ free tier ประมาณ 2,880 executions/เดือน จาก free tier 4,000 actions/เดือน พร้อมให้ duplicate guard กันการส่งซ้ำ

สำหรับทดสอบโดยไม่ส่ง Teams ให้ใส่:

```json
{
  "dryRun": true,
  "lookbackMinutes": 30
}
```

### Hourly Background Log Sync

ระบบรองรับ background reconciliation job เพื่อเติม audit log ที่อาจตกหล่น โดยไม่ต้องเปิดหน้า `/logs.html` หรือ Dashboard ค้างไว้

Endpoint:

```text
POST /api/hourly-log-sync
```

Header:

```text
x-hourly-sync-token: <HOURLY_SYNC_TOKEN หรือ DAILY_SUMMARY_TOKEN>
```

Body ตัวอย่างสำหรับ Azure Logic Apps Consumption:

```json
{
  "lookbackHours": 48,
  "maxPrs": 100
}
```

หลักการทำงาน:

- Logic Apps Consumption เรียกทุก 1 ชั่วโมง ด้วย HTTP action
- ดึง Active PR และ Completed PR ย้อนหลังตาม `lookbackHours` ที่ target branch ขึ้นต้นด้วย `ADO_TARGET_BRANCH`
- ตรวจ external reviewer vote จาก Azure DevOps แล้วเขียน SharePoint log เฉพาะรายการที่ยังไม่มี
- กันข้อมูลซ้ำด้วย `Event_Key = ado-sync:vote:<prId>:<identity>:<vote>`
- เขียน summary log ต่อชั่วโมงด้วย action `Hourly Log Sync`
- ไม่ต้องเปิด Application Insights / Azure Monitor เพิ่ม; ตรวจสถานะจาก SharePoint summary log และ Logic Apps run history

Free-tier guard:

- Workflow ควรมีเพียง Recurrence + HTTP เป็นหลัก
- รอบทุก 1 ชั่วโมงจะประมาณ 1,440 Logic Apps actions ต่อเดือน ซึ่งต่ำกว่า free grant 4,000 actions/month
- Managed API execution ประมาณ 720 ครั้งต่อเดือน ซึ่งต่ำกว่า Azure Functions free grant มาก

Provision หรือ rotate token และ deploy Logic App แบบ disabled → configure token → enabled:

```
powershell .\scripts\deploy-hourly-log-sync.ps1
```

หน้า Activity รองรับการค้นด้วย PR ID, Build ID หรือ Azure DevOps URL แล้ว หากพบ PR
แต่ไม่มี approval log ระบบจะแสดงเหตุผลโดยตรง และผู้ใช้ role `admin` สามารถกด
`Reconcile Logs` เพื่อเรียก reconciliation แบบ authenticated ได้โดย token ไม่ถูกส่งไป browser

### Auto-Complete Reconciler

ระบบรองรับ background reconciler สำหรับตั้ง auto-complete กลับให้ PR ที่เคยถูก `Auto Approved` แต่ `autoCompleteSetBy` หายไปหลังถูก `Abandoned` แล้วกลับมา `Active`

Endpoint:

```text
POST /api/auto-complete-reconcile
```

Header:

```text
x-auto-complete-reconcile-token: <AUTO_COMPLETE_RECONCILE_TOKEN หรือ DAILY_SUMMARY_TOKEN>
```

Body สำหรับ dry run:

```json
{
  "dryRun": true
}
```

หลักการทำงาน:

- Logic Apps Consumption เรียกทุก 5 นาที ด้วย HTTP action
- ทำงานจริงเฉพาะตอน Auto-Approve mode เป็น `active`; ถ้าเป็น `dry-run` จะ log ว่าจะ reset PR ไหนแต่ไม่ PATCH
- ดึง active PR ทั้ง project ที่ service account/PAT เห็น แล้วกรองคล้าย Active PR Queue
- ถ้า `AUTO_COMPLETE_RECONCILE_REPOS` ว่าง จะ scan ทุก repo ที่เข้าเงื่อนไข Staging; ถ้าตั้งค่า จะจำกัดเฉพาะ repo ที่ระบุ
- Reset เฉพาะ PR ที่ `active`, ไม่ใช่ draft, target เข้า Staging, ไม่มี Approval Hold/skip label, มี reviewer group, `autoCompleteSetBy` ว่าง และเคยมี SharePoint log action `Auto Approved`
- ตั้ง auto-complete กลับทันทีโดยไม่รอ build/policy/reviewer ผ่าน เพราะ Azure DevOps auto-complete จะรอเงื่อนไขเหล่านั้นเอง
- ไม่ bypass policy, ไม่ approve/reject vote, และไม่ complete PR เอง

Console log ตัวอย่าง:

```text
Auto-complete reconciler summary: checked=30 candidates=2 fixed=1 skipped=29 errors=0 dryRun=false
Auto-complete restored: PR #349701 repo=Net_Project.IPOne target=refs/heads/Staging/...
```

### Daily PR Summary

ระบบรองรับการส่งสรุปภาพรวมรายวัน (Daily Summary) ไปยัง 2 ช่องทางหลักตามรอบเวลาที่กำหนด:

1. **MS Teams Daily Summary (รอบ 18:00 น. Asia/Bangkok):**
   * ส่งแจ้งเตือนสรุปรายวันเข้ากลุ่ม MS Teams ผ่าน endpoint:
     ```text
     POST /api/daily-summary
     ```
   * ข้อมูลเป็นสถานะสด ณ เวลา 18:00 น.
   * ใช้ Header: `x-daily-summary-token: <DAILY_SUMMARY_TOKEN>`
2. **LINE OA Daily Summary (รอบ 23:59 น. Asia/Bangkok):**
   * ส่งแจ้งเตือนสรุปรายวันเข้าแชท/กลุ่ม LINE OA ผ่าน endpoint:
     ```text
     POST /api/line-daily-summary
     ```
   * **การคำนวณข้อมูล:** ดึงและรวบรวมข้อมูลสดแบบเรียลไทม์ครบถ้วนตลอดทั้งวัน (00:00 - 23:59 น.) ซึ่งทำให้รายงานของ LINE จะครอบคลุมกิจกรรมทั้งหมด รวมถึง PR ที่มีการอนุมัติหรือสร้างใหม่ในช่วงเวลาหลังรอบส่งของ Teams (18:00 - 23:59 น.) และจะสแกนสถานะคิวรออนุมัติล่าสุด (Active now) ณ เวลาเที่ยงคืนก่อนเริ่มวันถัดไป
   * ใช้ Header: `x-line-daily-summary-token: <LINE_DAILY_SUMMARY_TOKEN>`

ระบบมี duplicate guard ด้วย `Event_Key` ใน SharePoint (`teams:daily-summary:<dateKey>` และ `line:daily-summary:<dateKey>`) เพื่อไม่ให้ส่งซ้ำในวันเดียวกันในแต่ละช่องทางโดยเฉพาะ *(หมายเหตุ: ระบบ Duplicate Guard จะทำการกรองและมองข้าม Log ที่เกิดจากคำสั่งทดสอบ (Test Mode) เสมอ เพื่อไม่ให้ประวัติการกดทดสอบไปขัดขวางการส่งสรุปจริงตอนสิ้นวัน)*

### Monthly PR Summary

ระบบส่งสรุปภาพรวมประจำเดือนเข้า MS Teams และ LINE OA ผ่าน endpoint แยกกัน:

```text
POST /api/monthly-summary       # Teams เวลา 08:00 น.
POST /api/line-monthly-summary  # LINE OA เวลา 08:05 น.
```

แนะนำให้ Azure Logic Apps Consumption เรียกวันที่ 1 ของทุกเดือนตามเวลา
Asia/Bangkok หากไม่ส่ง `reportMonth` ระบบจะเลือกเดือนปฏิทินก่อนหน้าโดยอัตโนมัติ
เช่น Job วันที่ 1 สิงหาคมจะสรุปเดือนกรกฎาคมครบทั้งเดือน

Request body สำหรับ Logic Apps ประกอบด้วย `source` เป็น `Logic Apps` และ
`scheduledFor` ตามเวลาของแต่ละช่องทาง Teams ใช้ header
`x-monthly-summary-token` ส่วน LINE ใช้ `x-line-monthly-summary-token`
หากไม่ได้ตั้ง token เฉพาะ endpoint จะ fallback ไปใช้ summary token เดิมได้

ตัวอย่าง Logic Apps HTTP action สำหรับ LINE:

```text
Method: POST
URI: https://<host>/api/line-monthly-summary
Header: x-line-monthly-summary-token: <LINE_MONTHLY_SUMMARY_TOKEN>
Body: {"source":"Logic Apps","scheduledFor":"08:05 Asia/Bangkok"}
```

สามารถระบุ `reportMonth` รูปแบบ `YYYY-MM` เพื่อส่งเดือนที่ต้องการ หรือกำหนด
`testMode: true` เพื่อทดสอบด้วย Event Key แยกจากรอบจริง

Provision หรือ rotate token และ deploy LINE Monthly Logic App แบบ
disabled → configure token → enabled:

```powershell
powershell .\scripts\deploy-line-monthly-summary.ps1
```

Teams Monthly ใช้ token แยกและ SecureString deployment เช่นเดียวกัน:

```powershell
powershell .\scripts\deploy-teams-monthly-summary.ps1
```

ข้อมูลประกอบด้วย PR overview, approval performance, build/deployment,
attention snapshot, Top repositories และ comparison กับเดือนก่อนหน้า โดยคำนวณ
จาก ADO, SharePoint Audit Log และ Deployment Archive โดยตรง ไม่ได้นำ Daily Summary
สองรอบมาบวกกัน ระบบกันส่งซ้ำแยกตามช่องทางด้วย Event Key รูปแบบ
`teams:monthly-summary:YYYY-MM` และ `line:monthly-summary:YYYY-MM`
โดย `testMode=true` จะใช้ Event Key แยกจากรอบจริง ข้อความ LINE ใช้รายการแบบ
plain text แทน Markdown table และจำกัด Top repository/PR ที่ต้องติดตามไว้ 5 รายการ

## Authentication และ Authorization

ระบบใช้ Azure Static Web Apps Auth + Microsoft Entra ID

Routes สำคัญ:

| Route | Allowed roles |
|---|---|
| `/dashboard.html` | `it_support_approve` |
| `/activity.html` | `it_support_approve` |
| `/merge.html` | `it_support_approve` |
| `/logs.html` | `it_support_approve` |
| `/health.html` | `it_support_approve` |
| `/report.html` | `it_support_approve` |
| `/deploy-history.html` | `it_support_approve` |
| `/build-diagnostics.html` | `it_support_approve` |
| `/api/userinfo` | `it_support_approve` |
| `/api/list-prs` | `it_support_approve` |
| `/api/merge-lookup` | `it_support_approve` |
| `/api/logs` | `it_support_approve` |
| `/api/report-summary` | `it_support_approve` |
| `/api/pr-history/*` | `it_support_approve` |
| `/api/health` | `it_support_approve` |
| `/api/approve-pr` | `it_support_approve` |
| `/api/reject-pr` | `it_support_approve` |
| `/api/approve-release` | `it_support_approve` |
| `/api/daily-summary` | `anonymous` + header token |
| `/api/monthly-summary` | `anonymous` + header token |
| `/api/line-daily-summary` | `anonymous` + header token |
| `/api/line-monthly-summary` | `anonymous` + header token |
| `/api/sync-deployments` | `anonymous` + header/query token |
| `/api/exception-scan` | `anonymous` + header token |
| `/api/build-failure-scan` | `anonymous` + header token |
| `/api/hourly-log-sync` | `anonymous` + header token |
| `/api/auto-complete-reconcile` | `anonymous` + header token |
| `/api/log-retention-cleanup` | `anonymous` + header token |
| `/api/table-retention-cleanup` | `anonymous` + header token |
| `/api/webhook` | `anonymous` + basic auth |

Role display:

- System roles เช่น `anonymous`, `authenticated` ถูกซ่อนจาก UI
- `it_support_approve` แสดงเป็น `IT Support Approve`
- ถ้าไม่มี approval role ผู้ใช้จะไม่สามารถเข้า ADO Auto-Approve ได้ และ Static Web Apps จะ redirect ไป `/403.html`

## User Profile / Display Name

ค่า user เริ่มต้นมาจาก Static Web Apps client principal ซึ่งมักเป็น email

มี optional Graph lookup:

```text
GRAPH_USER_PROFILE_LOOKUP=true
```

เมื่อตั้งค่านี้ ระบบจะพยายามดึง display name จาก Microsoft Graph ผ่าน app credential

ต้องมี Graph application permission ที่เหมาะสม เช่น `User.Read.All` พร้อม admin consent

ถ้าไม่ได้เปิด feature นี้ ระบบ fallback เป็น email ตามเดิม

## Backend API

| API | Method | Purpose |
|---|---|---|
| `/api/userinfo` | GET | คืน user, roles, permissions |
| `/api/ado-auth-start` | GET | เริ่ม Azure DevOps delegated OAuth flow สำหรับ user ที่ login |
| `/api/ado-auth-callback` | GET | OAuth callback สำหรับแลก code เป็น token และบันทึก token cache |
| `/api/ado-auth-status` | GET | ตรวจสถานะ Azure DevOps connection ของ browser/user ปัจจุบัน |
| `/api/ado-auth-disconnect` | POST | ลบ token reference cookie และ token record ใน server-side store |
| `/api/list-prs` | GET | ดึง Active PR Queue ด้วย Azure DevOps Connected user token ตามสิทธิ์ repo ของผู้ใช้, ทำ pagination active PR และ Activity lookup เมื่อส่ง `includeActivity=true`; ถ้ายังไม่ Connect จะตอบ `428` |
| `/api/approve-pr` | POST | Approve PR ปกติด้วย Azure DevOps identity ของผู้ใช้ที่ Connect แล้ว, set auto-complete, log SharePoint |
| `/api/reject-pr` | POST | Reject PR ปกติด้วย Azure DevOps identity ของผู้ใช้ที่ Connect แล้ว, log SharePoint |
| `/api/approve-release` | POST | Approve Azure DevOps Classic Release pre-deploy approval ที่ยัง pending ด้วย Azure DevOps identity ของผู้ใช้ที่ Connect แล้ว และ log SharePoint |
| `/api/approval-hold` | POST | ตั้งค่า Hold หรือ Release สถานะระงับการอนุมัติของ PR บน Dashboard |
| `/api/auto-approve-settings` | GET/POST | ดึงหรืออัปเดตการตั้งค่าโหมด Guarded Auto Approve |
| `/api/build-diagnostics` | GET/POST | GET วิเคราะห์ failed task logs แบบ read-only; POST พร้อม `sendToTeams: true` ส่ง sanitized diagnostics เข้า Teams |
| `/api/deploy-history` | GET | ดึงข้อมูลประวัติการ Deploy จากไฟล์ CSV บน SharePoint |
| `/api/sync-deployments` | GET/POST | ดึงและประสานประวัติการรัน Build & Deploy จาก Azure DevOps บันทึกเก็บเป็นไฟล์ CSV ตามปีบน SharePoint (โดยคัดกรองยกเว้นพวก Scheduled/Infrastructure system tasks ที่มีชื่อ Pipeline มีคำว่า `schedule` หรือ `scripts` ออกโดยอัตโนมัติ) |
| `/api/report-summary` | GET | ดึง KPI, trend รายชั่วโมง/รายวัน, เวลา generate, scope และรายละเอียด Failed Staging Builds สำหรับ Report Summary |
| `/api/pr-history/{prId}` | GET | อ่าน history ของ PR จาก SharePoint |
| `/api/logs` | GET | อ่าน audit logs จาก SharePoint |
| `/api/health` | GET | ตรวจ system health หลัง login สำหรับผู้ใช้ที่มี role `it_support_approve` |
| `/api/merge-lookup` | GET | ค้นหา CI/CD ของ Merge PR |
| `/api/test-notification` | POST | ทดสอบ Teams notification |
| `/api/test-daily-summary` | POST | ทดสอบ Daily Summary |
| `/api/test-exception-scan` | POST | ทดสอบ Build/Policy exception scan จากหน้า Health |
| `/api/daily-summary` | POST | endpoint สำหรับ Logic Apps scheduler |
| `/api/monthly-summary` | POST | ส่ง Monthly PR Summary เข้า Teams วันที่ 1 ของเดือน |
| `/api/line-daily-summary` | POST | endpoint สำหรับ Logic Apps LINE Daily Summary scheduler (ส่ง 23:59 น.) |
| `/api/line-monthly-summary` | POST | ส่ง Monthly PR Summary เข้า LINE OA วันที่ 1 เวลา 08:05 น. |
| `/api/exception-scan` | POST | endpoint สำหรับสแกน Build/Policy failed จาก approval logs |
| `/api/build-failure-scan` | POST | endpoint สำหรับ Logic Apps polling หา Build failed จาก Azure DevOps REST API โดยตรง |
| `/api/hourly-log-sync` | POST | endpoint สำหรับ Logic Apps hourly background reconciliation เติม external vote log ที่ตกหล่น |
| `/api/auto-complete-reconcile` | POST | endpoint สำหรับ Logic Apps ทุก 5 นาที: scan/notify งาน MergeCode Manual และ reset auto-complete ให้ PR ที่เคย Auto Approved หลัง abandon/reactivate |
| `/api/log-retention-cleanup` | POST | endpoint สำหรับ archive/export/delete SharePoint logs เก่ากว่า retention window |
| `/api/table-retention-cleanup` | POST | endpoint สำหรับลบ Azure Table records เก่าของ `ApprovalLocks` และ `AdoUserTokens` |
| `/api/webhook` | POST | legacy/webhook notification endpoint |

## Important Shared Modules

| File | Purpose |
|---|---|
| `api/shared/ado-client.js` | Azure DevOps REST API client |
| `api/shared/ado-user-token.js` | Azure DevOps delegated OAuth/token lifecycle helper |
| `api/shared/ado-token-store.js` | Azure Table encrypted server-side token store |
| `api/shared/approval-lock-store.js` | Azure Table distributed lock / idempotency store for approve actions |
| `api/shared/auto-complete-reconciler.js` | background logic สำหรับ restore auto-complete หลัง PR abandon/reactivate |
| `api/shared/sharepoint-client.js` | Microsoft Graph / SharePoint List client |
| `api/shared/auth.js` | role / principal helper |
| `api/shared/attention.js` | PR aging / stuck / attention logic |
| `api/shared/approval-hold.js` | ดึงสถานะและบันทึก Log การระงับการอนุมัติ (Hold State) |
| `api/shared/build-diagnostics-catalog.js` | ฐานข้อมูลรูปแบบ Error และกฎการวิเคราะห์ปัญหาของ Build Log |
| `api/shared/build-diagnostics-redactor.js` | ปิดบัง credential/token/private key ก่อน Log ออกจาก backend |
| `api/shared/build-diagnostics-analyzer.js` | Rule Engine canonical result, evidence, confidence และ causal chain |
| `api/shared/build-diagnostics-service.js` | ดึง failed task logs แบบจำกัด concurrency จัดอันดับ Root Cause และรวม partial results |
| `api/shared/notification-service.js` | exception notification orchestration |
| `api/shared/teams-notifier.js` | Teams webhook client |
| `api/shared/line-notifier.js` | LINE Messaging API client |
| `api/shared/merge-pipeline-map.js` | Merge branch rule + Staging CSV lookup |
| `api/shared/stg-ci-cd-map.json` | generated Staging CI/CD mapping |
| `api/shared/user-profile.js` | optional Graph display name lookup |

### Build Diagnostics Data Flow และ Security

`Timeline → failed task logs → normalize/redact → Rule Engine → rank → Dashboard/Teams`

- วิเคราะห์ failed tasks ทุก task และเลือกสาเหตุที่มีหลักฐานเฉพาะเจาะจงที่สุดเป็น Primary Failure
- API เพิ่ม `status`, `confidence`, `evidence`, `causalChain`, `wrapperErrors`, `missingInformation`, `failedTasks` และ `redactionSummary` โดยรักษาฟิลด์เดิมไว้
- `GET /api/build-diagnostics` ไม่มี side effect และไม่ส่ง Teams; การแจ้งอัตโนมัติมาจาก failure scanner/webhook ซึ่ง deduplicate ด้วย build event key
- Dashboard และ Teams ได้เฉพาะ sanitized snippet/evidence; ห้ามเขียน Raw Log, prompt หรือค่า Secret ลง application logs
- Release นี้ใช้ Rule Engine เท่านั้น ไม่มี AI SDK, AI credential, token cost หรือการส่ง Log ไปยังโมเดลภายนอก
- จุดต่อ AI ในอนาคตต้องคืน canonical schema เดียวกันและอยู่หลัง redaction โดยเปิดผ่าน feature flag/Security review เท่านั้น

## Attention / PR Aging Logic

ระบบแสดง Attention เพื่อช่วยให้เห็น PR ที่ควรรีบตรวจ

ตัวอย่างสถานะ:

| Status | Meaning |
|---|---|
| New | PR ยังใหม่ อยู่ในช่วงเวลาปกติ |
| Waiting | รอ approval เกินช่วงสั้น ๆ |
| Warning | เริ่มรอนาน |
| Critical | รอนานมากหรือมีสัญญาณเสี่ยง |
| Stale | ค้างนานจนควรตรวจ |
| Manual | เป็น MergeCode/MergeCodeProduction ต้องทำใน ADO |
| Ready | approval / policy พร้อมตามเงื่อนไข |

Logic อยู่ใน:

```text
api/shared/attention.js
```

ใช้ร่วมกันใน Dashboard และ Daily Summary เพื่อลดความคลาดเคลื่อน

## Environment Variables

ค่าจริงต้องเก็บใน Azure Static Web Apps Configuration หรือ GitHub Secrets ห้าม commit ลง repo

### Azure DevOps

| Variable | Required | Description |
|---|---:|---|
| `ADO_ORGANIZATION` | Yes | organization จาก `dev.azure.com/<org>` |
| `ADO_PROJECT` | Yes | Azure DevOps project |
| `ADO_PAT` | Yes | Service credential สำหรับ system/background read path เช่น release/system lookup, health check และ daily/exception/hourly sync; Dashboard PR Queue, Merge Lookup และ action Approve / Reject / Approve Release ใช้ delegated user token หลัง Connect Azure DevOps |
| `ADO_RESOLVED_COMMENT_PAT` | Operations Hub reconciliation | PAT ของบัญชี IT Support ที่มี Work Items Read & write สำหรับคอมเมนต์ `✅ MONITORING ALERT RESOLVED` บน Tier 1 เท่านั้น; หากไม่มี API จะไม่ fallback ไปใช้ `ADO_PAT` กลางและจะไม่ปิดใบงานในรอบนั้น |
| `ADO_TARGET_BRANCH` | No | default `refs/heads/staging` |
| `ADO_REVIEWER_GROUP` | No | default `IT Support Approve` |
| `ADO_EXTERNAL_LOG_SYNC` | No | set `false` เพื่อปิด external vote sync log |

### Azure DevOps Delegated User Tokens

ใช้สำหรับให้ปุ่ม Approve / Reject / Approve Release ดำเนินการด้วย Azure DevOps identity ของผู้ที่ login จริง แทน PAT/service account

| Variable | Required | Description |
|---|---:|---|
| `ADO_AUTH_REDIRECT_URI` | Yes | OAuth callback เช่น `https://mango-wave-09cff3700.7.azurestaticapps.net/api/ado-auth-callback` |
| `ADO_TOKEN_STORAGE_CONNECTION_STRING` | Recommended | Azure Storage connection string สำหรับเก็บ encrypted access/refresh token แบบ server-side; ถ้าไม่ตั้งจะ fallback ไป `AzureWebJobsStorage` / `AZURE_STORAGE_CONNECTION_STRING` |
| `ADO_TOKEN_TABLE_NAME` | No | Azure Table name สำหรับ token cache, default `AdoUserTokens` |
| `ADO_TOKEN_STORE_SECRET` | Recommended | secret สำหรับเข้ารหัส token record ใน Azure Table; ถ้าไม่ตั้งจะ fallback ไป `ADO_TOKEN_COOKIE_SECRET` / `AAD_CLIENT_SECRET` |
| `ADO_TOKEN_COOKIE_SECRET` | Recommended | secret สำหรับเข้ารหัส HttpOnly cookie ที่เก็บ token reference และ OAuth state |
| `ADO_AUTH_SCOPE` | No | default `499b84ac-1321-427f-aa17-267ca6975798/.default offline_access openid profile email` |

หมายเหตุ:

- Cookie ฝั่ง browser เก็บเฉพาะ encrypted token reference เมื่อมี server-side token store
- Access token / refresh token ถูกเก็บใน Azure Table แบบ encrypted record
- หากไม่มี Storage connection string ระบบจะ fallback เป็น encrypted HttpOnly cookie เพื่อไม่ให้ flow ใช้งานไม่ได้ แต่ production ระยะยาวควรตั้ง Storage ให้ครบ
- App Registration ต้องมี Web Redirect URI ตรงกับ `ADO_AUTH_REDIRECT_URI` และมี Azure DevOps delegated permissions ที่ admin consent แล้ว
- หลัง callback สำเร็จ Dashboard จะแสดงข้อความ Connected และ clean query `adoConnected=1` ออกจาก URL อัตโนมัติ

### Approval Action Locks

ใช้ Azure Table Storage เป็น distributed lock เพื่อกันผู้ใช้หลายคนหรือหลาย Azure Function instance อนุมัติ PR / Release เดียวกันพร้อมกัน

| Variable | Required | Description |
|---|---:|---|
| `APPROVAL_LOCK_STORAGE_CONNECTION_STRING` | Recommended | Azure Storage connection string สำหรับ lock store; ถ้าไม่ตั้งจะ fallback ไป `AzureWebJobsStorage` / `AZURE_STORAGE_CONNECTION_STRING` |
| `APPROVAL_LOCK_TABLE` | No | Azure Table name สำหรับ lock store, default `ApprovalLocks` |
| `APPROVAL_LOCK_TTL_SECONDS` | No | อายุ lock ระหว่าง processing, default `120` วินาที |
| `APPROVAL_LOCK_COMPLETED_TTL_SECONDS` | No | อายุ idempotency record หลัง approve สำเร็จ, default `600` วินาที |
| `APPROVAL_LOCK_FAILED_TTL_SECONDS` | No | อายุ failed record ก่อน retry ได้, default `15` วินาที |

หมายเหตุ:

- `/api/approve-pr` lock ด้วย `PartitionKey=approve-pr`, `RowKey=<prId>` ก่อนยิง `setAutoComplete` และ `approvePR`
- `/api/approve-release` lock ด้วย `PartitionKey=approve-release`, `RowKey=<approvalId>` ก่อนยิง Release approval
- ถ้า lock store ใช้งานไม่ได้ API จะตอบ `503` และไม่ส่ง approval ไป Azure DevOps เพื่อหลีกเลี่ยงการ approve แบบไม่มีกันชน

### Auth / Role

| Variable | Required | Description |
|---|---:|---|
| `AUTH_REQUIRED_ROLE` | No | default `it_support_approve` |
| `GRAPH_USER_PROFILE_LOOKUP` | No | set `true` เพื่อเปิด Graph display name lookup |

### SharePoint / Graph

| Variable | Required | Description |
|---|---:|---|
| `AAD_TENANT_ID` | Yes | Entra tenant id |
| `AAD_CLIENT_ID` | Yes | app registration client id |
| `AAD_CLIENT_SECRET` | Yes | app registration secret |
| `SHAREPOINT_HOSTNAME` | Yes | เช่น `buzzebees.sharepoint.com` |
| `SHAREPOINT_SITE_PATH` | Yes | เช่น `/sites/ADOAuto-Approve` |
| `SHAREPOINT_LIST_NAME` | No | default `ADO Auto-Approve Log` |
| `SHAREPOINT_AUTO_APPROVE_SETTINGS_ITEM_ID` | No | ID ของ settings item เดิม; เมื่อกำหนด ระบบจะอ่าน/เขียน item นี้โดยตรงและไม่สร้าง settings item ซ้ำ |
| `SHAREPOINT_AUTO_CREATE_LOG_COLUMNS` | No | set `false` เพื่อปิด auto-create optional columns |
| `SHAREPOINT_FALLBACK_STORAGE_CONNECTION_STRING` | No | Azure Storage connection string สำหรับสำรอง Auto Approve settings และ audit log เมื่อ SharePoint ตอบ quota error; ถ้าไม่ตั้งจะใช้ approval-lock/token storage |
| `SHAREPOINT_FALLBACK_SETTINGS_TABLE` | No | default `AutoApproveSettings` |
| `SHAREPOINT_FALLBACK_LOGS_TABLE` | No | default `SharePointFallbackLogs` |

### Teams / Notification

| Variable | Required | Description |
|---|---:|---|
| `TEAMS_WEBHOOK_URL` | For notification | Teams webhook endpoint |
| `TEAMS_BUILD_FAILURE_WEBHOOK_URL` | No | Dedicated Teams Workflow/webhook endpoint for Build Failed alerts; set this to the `แจ้ง Build Error เพื่อตรวจสอบ x Devops` group chat endpoint |
| `TEAMS_EXCEPTION_NOTIFICATIONS` | No | set `false` เพื่อปิด exception alerts |
| `TEAMS_MANUAL_MERGECODE_NOTIFICATIONS` | No | set `false` เพื่อปิดแจ้งเตือนงาน MergeCode / MergeCodeProduction ที่ต้องทำ Manual (default: enabled เมื่อมี Teams webhook) |
| `MERGECODE_REMINDER_HOURS` | No | ชั่วโมงที่ใช้แจ้งเตือนงาน MergeCode Manual ที่ยังค้าง คั่นด้วย comma (default: `4,24`) |
| `MERGECODE_SCAN_REPOS` | No | comma-separated repo allowlist สำหรับ MergeCode REST scan; ถ้าว่างจะตรวจทุก repo ที่ service credential อ่านได้ |
| `DAILY_SUMMARY_TOKEN` | For daily summary | token ที่ Logic Apps ส่งมาใน header |
| `MONTHLY_SUMMARY_TOKEN` | Optional | token สำหรับ Monthly Summary; fallback ไปใช้ `DAILY_SUMMARY_TOKEN` |
| `EXCEPTION_SCAN_TOKEN` | No | token สำหรับ `/api/exception-scan`; ถ้าไม่ตั้งจะ fallback ไปใช้ `DAILY_SUMMARY_TOKEN` |
| `BUILD_FAILURE_SCAN_TOKEN` | No | token สำหรับ `/api/build-failure-scan`; ถ้าไม่ตั้งจะ fallback ไปใช้ `DAILY_SUMMARY_TOKEN` |
| `HOURLY_SYNC_TOKEN` | No | token สำหรับ `/api/hourly-log-sync`; ถ้าไม่ตั้งจะ fallback ไปใช้ `DAILY_SUMMARY_TOKEN` |
| `AUTO_COMPLETE_RECONCILE_TOKEN` | No | token สำหรับ `/api/auto-complete-reconcile`; ถ้าไม่ตั้งจะ fallback ไปใช้ `DAILY_SUMMARY_TOKEN` |
| `AUTO_COMPLETE_RECONCILE_REPOS` | No | comma-separated repo allowlist; ถ้าว่างจะ scan ทุก repo ที่ target branch เข้าเงื่อนไข |
| `AUTO_COMPLETE_RECONCILE_TARGETS` | No | comma-separated target branch patterns เช่น `refs/heads/Staging/*`; ถ้าไม่ตั้งจะใช้ `ADO_TARGET_BRANCH` |
| `AUTO_COMPLETE_RECONCILE_SKIP_LABELS` | No | default `no-auto-complete,manual-complete,hold` |
| `AUTO_COMPLETE_RECONCILE_DRY_RUN` | No | set `true` เพื่อ log candidate โดยไม่ PATCH |
| `AUTO_COMPLETE_RECONCILE_PAGE_SIZE` | No | default `100`, max `500` |
| `AUTO_COMPLETE_RECONCILE_MAX_PAGES` | No | default `10`, max `50` |
| `LOG_RETENTION_TOKEN` | No | token สำหรับ `/api/log-retention-cleanup`; ถ้าไม่ตั้งจะ fallback ไปใช้ `DAILY_SUMMARY_TOKEN` |
| `LOG_RETENTION_DAYS` | No | default `365` |
| `LOG_RETENTION_BATCH_LIMIT` | No | default `500`, max `1000` |
| `LOG_ARCHIVE_FOLDER` | No | default `ADO AutoApprove Archive` |
| `TABLE_RETENTION_TOKEN` | No | token สำหรับ `/api/table-retention-cleanup`; ถ้าไม่ตั้งจะ fallback ไปใช้ `LOG_RETENTION_TOKEN` / `DAILY_SUMMARY_TOKEN` |
| `TABLE_RETENTION_LOCK_DAYS` | No | default `7`, ลบ `ApprovalLocks` ที่หมดอายุเกินจำนวนวันนี้ |
| `TABLE_RETENTION_TOKEN_DAYS` | No | default `90`, ลบ `AdoUserTokens` ที่หมดอายุเกินจำนวนวันนี้ |
| `TABLE_RETENTION_BATCH_LIMIT` | No | default `500`, max `1000` |

### LINE / Notification

| Variable | Required | Description |
|---|---:|---|
| `LINE_CHANNEL_ACCESS_TOKEN` | For LINE notification | Channel Access Token (Long-lived) ของ LINE OA |
| `LINE_TARGET_ID` | For LINE notification | ID ปลายทางที่ต้องการส่งข้อความ (Group ID `C...` หรือ User ID `U...`) |
| `LINE_DAILY_SUMMARY_TOKEN` | For LINE summary | Token ที่ตั้งไว้เพื่อใช้ตรวจสอบสิทธิ์ใน header สำหรับ `/api/line-daily-summary` |
| `LINE_MONTHLY_SUMMARY_TOKEN` | Optional | Token สำหรับ `/api/line-monthly-summary`; fallback ไปใช้ `MONTHLY_SUMMARY_TOKEN`, `LINE_DAILY_SUMMARY_TOKEN` หรือ `DAILY_SUMMARY_TOKEN` |

### Webhook

| Variable | Required | Description |
|---|---:|---|
| `WEBHOOK_USERNAME` | For webhook | basic auth username |
| `WEBHOOK_PASSWORD` | For webhook | basic auth password |
| `ADO_DEPLOYMENT_EVENTS_ENABLED` | No | set `true` to persist supported deployment events; disabled by default |
| `ADO_DEPLOYMENT_EVENT_STORAGE_CONNECTION_STRING` | For deployment events | Azure Table Storage connection string; falls back to `AzureWebJobsStorage` |
| `ADO_DEPLOYMENT_EVENT_TABLE` | No | deployment event table name; default `AdoDeploymentEvents` |
| `STAGING_BRANCH_REF` | No | default `refs/heads/staging` |

### Dashboard Options

| Variable | Required | Description |
|---|---:|---|
| `COMPLETED_PR_LOOKBACK_HOURS` | No | default `24` |
| `COMPLETED_PR_DISPLAY_LIMIT` | No | default `10` |

## Deployment

ระบบ deploy ผ่าน GitHub Actions:

```text
.github/workflows/azure-static-web-apps.yml
```

Workflow deploy เมื่อ push เข้า:

- `main`
- `master` (รองรับไว้ แต่ปัจจุบันใช้ `main`)

Azure Static Web Apps config:

```text
public/staticwebapp.config.json
```

Runtime:

```json
{
  "platform": {
    "apiRuntime": "node:22"
  }
}
```

## Branch Policy / Backup

Branch ที่ใช้ปัจจุบัน:

| Branch | Purpose |
|---|---|
| `main` | production/current stable version |
| `staging` | backup branch ล่าสุด ชี้ commit เดียวกับ `main` |

หมายเหตุ:

- ไม่มี `Staging` ตัวพิมพ์ใหญ่แล้ว
- ไม่มี `backup/pre-node22-20260602` แล้ว
- หากต้อง backup สถานะล่าสุด ให้ push `main` ไป `staging`

ตัวอย่าง:

```powershell
git push origin main:staging
```

## Local Validation

ก่อน push ควรตรวจ:

```powershell
git status --short --branch
node --check public\core.js
node --check public\dashboard.js
node --check public\activity.js
node --check public\logs.js
node --check public\health.js
node --check public\merge.js
node --check public\build-diagnostics.js
node --check public\deploy-history.js
node --check api\userinfo\index.js
node --check api\health\index.js
node --check api\list-prs\index.js
node --check api\approve-pr\index.js
node --check api\reject-pr\index.js
node --check api\approve-release\index.js
node --check api\pr-history\index.js
node --check api\logs\index.js
node --check api\merge-lookup\index.js
node --check api\approval-hold\index.js
node --check api\auto-approve-settings\index.js
node --check api\ado-auth-start\index.js
node --check api\ado-auth-callback\index.js
node --check api\ado-auth-status\index.js
node --check api\ado-auth-disconnect\index.js
node --check api\shared\ado-user-token.js
node --check api\shared\ado-token-store.js
node --check api\build-diagnostics\index.js
node --check api\deploy-history\index.js
node --check api\sync-deployments\index.js
node --check api\report-summary\index.js
node --check api\shared\line-notifier.js
node --check api\daily-summary\index.js
node --check api\line-daily-summary\index.js
node --check api\exception-scan\index.js
node --check api\build-failure-scan\index.js
node --check api\hourly-log-sync\index.js
node --check api\auto-complete-reconcile\index.js
node --check api\shared\auto-complete-reconciler.js
node --check api\log-retention-cleanup\index.js
node --check api\table-retention-cleanup\index.js
node --check api\webhook\index.js
node -e "JSON.parse(require('fs').readFileSync('public/staticwebapp.config.json','utf8')); console.log('SWA public config JSON: OK')"
```

หลัง push ควรตรวจ:

- GitHub Actions conclusion = success
- หน้า Dashboard โหลดได้
- `/api/health` หลัง login ได้ผล healthy หรือ warning ตาม config จริง
- Audit Logs เรียงล่าสุดก่อน
- Merge Lookup ค้น PR ตัวอย่างได้

## Acceptance Criteria

ระบบควรผ่านเงื่อนไขต่อไปนี้:

| Area | Expected |
|---|---|
| Login | ผู้ใช้ login ผ่าน Entra ID ได้ |
| ADO Connect | ผู้ใช้ Connect Azure DevOps ได้, กลับมา Dashboard พร้อม success notice, และสถานะแสดง Connected |
| Role | ผู้ใช้ `IT Support Approve` เห็น action ที่ควรเห็น |
| No role | ผู้ใช้ login แล้วแต่ไม่มี `it_support_approve` ถูก redirect ไปหน้า 403 และเรียก user-facing API ไม่ได้ |
| Load PR | Dashboard โหลด PR ได้และปุ่มกลับเป็น `Refresh PR` |
| Active PR Queue | แสดง PR ที่รอ approval ถูกต้อง |
| My Approval | แสดง `You approved`, `Vote submitted`, หรือสถานะรออนุมัติถูกต้อง |
| MergeCode | ไม่เปิด automation action และแสดง manual workflow |
| Activity | แสดง approval log ล่าสุด 24 ชั่วโมง, filter ได้, paging ได้ และปุ่ม History ใช้งานได้ |
| Build / Policy | แสดง Build Failed / Policy Failed ได้เมื่อมีข้อมูล |
| Release | แสดง Release expected / pending / approved / deploy status ได้ถูกต้อง และปุ่ม Approve Release แสดงเฉพาะ pending approval |
| Guarded Auto Approve | สามารถตั้งค่าโหมด OFF / ACTIVE (Manual) / ACTIVE (Auto-Approve) พร้อมแสดง Console Log และ Countdown |
| Approval Hold | ปรับเปลี่ยนสถานะ Hold / Unlock และจำกัด Action การควบคุมของ PR ได้ถูกต้อง |
| Deployment Archive | แสดงและค้นหาประวัติการ Deploy Staging ย้อนหลัง คัดกรองตาม Repository, Branch และดึงไฟล์ CSV จาก SharePoint |
| Build Diagnostics | ตรวจสอบ Timeline วิเคราะห์หา Failed Task และแปลรายละเอียดออกมาได้อย่างถูกต้องพร้อมส่ง Teams |
| Report | แสดง KPI และ trend การอนุมัติ/ความสำเร็จของบิลด์แบบรายวันหรือรายเดือน, Quick Range, data freshness/timezone, filter scope, Export Excel และค้นหา/เรียง Failed Builds พร้อมโหลด diagnostics เมื่อกดดู โดยคัดกรอง scheduled system tasks และซิงก์ข้อมูลเบื้องหลังสำเร็จ |
| SharePoint Log | action ผ่านเว็บมี log |
| User Identity Action | Approve / Reject / Approve Release ใน Azure DevOps แสดง identity ของผู้ใช้ที่ Connect ไม่ใช่ service PAT |
| Audit Logs | ค้นหาได้และเรียงล่าสุดก่อน |
| Daily Summary | ส่ง Teams เวลา 18:00 และ LINE OA เวลา 23:59 ผ่าน Logic Apps โดยไม่ duplicate ข้ามรอบจริงของแต่ละช่องทาง |
| Monthly Summary | ส่งสรุปเดือนก่อนหน้าทาง Teams เวลา 08:00 และ LINE OA เวลา 08:05 ของวันที่ 1 โดยใช้ token และ Event Key แยกตามช่องทาง |
| Health | ตรวจ Backend, ADO, SharePoint, Teams, Daily Summary ได้ |
| Merge Lookup | กรอก PR แล้วได้ CI/CD เมื่อมี mapping |

## Troubleshooting

### Dashboard ไม่โหลด PR

ตรวจ:

- `ADO_ORGANIZATION`
- `ADO_PROJECT`
- ผู้ใช้ Connect Azure DevOps แล้วหรือยัง
- Azure DevOps connected user token หมดอายุหรือ refresh ไม่ผ่านหรือไม่
- ผู้ใช้มีสิทธิ์อ่าน project/repository ใน Azure DevOps หรือไม่
- target branch / reviewer group ถูกต้องหรือไม่
- ถ้าเป็น system/background job ให้ตรวจ `ADO_PAT` และ scope อ่านข้อมูล

หมายเหตุ: การโหลดคิว PR บน Dashboard ใช้ Azure DevOps Connected user token แล้ว ดังนั้นผู้ใช้แต่ละคนอาจเห็น PR ไม่เท่ากันตามสิทธิ์ repository จริง

### Approve / Reject ไม่ขึ้น

ตรวจ:

- ผู้ใช้มี role `it_support_approve` หรือไม่
- ผู้ใช้ Connect Azure DevOps แล้วหรือยัง
- PR เป็น MergeCode หรือไม่
- ผู้ใช้ vote ไปแล้วหรือยัง
- Static Web Apps role invitation / role assignment ถูกต้องหรือไม่

### Connect Azure DevOps ไม่สำเร็จ

ตรวจ:

- `AAD_TENANT_ID`, `AAD_CLIENT_ID`, `AAD_CLIENT_SECRET`
- `ADO_AUTH_REDIRECT_URI` ตรงกับ Web Redirect URI ใน App Registration ทุกตัวอักษร
- App Registration มี Azure DevOps delegated permissions และ admin consent แล้ว
- browser ไม่บล็อก cookie ของ domain Static Web Apps
- `ADO_TOKEN_COOKIE_SECRET` และ `ADO_TOKEN_STORE_SECRET` ไม่เปลี่ยนไปมาระหว่าง deploy โดยไม่ตั้งใจ
- ถ้าใช้ server-side token store ให้ตรวจ `ADO_TOKEN_STORAGE_CONNECTION_STRING` หรือ `AzureWebJobsStorage` และ Azure Table `AdoUserTokens`

### Approve / Reject แจ้งว่า Azure DevOps connection required

สาเหตุหลักคือ delegated token ไม่มี, หมดอายุ, refresh ไม่ผ่าน หรือ token record ถูกลบ

แนวทางแก้:

1. กด Connect Azure DevOps ใหม่จาก Dashboard
2. ถ้ายังไม่หาย ให้ Disconnect แล้ว Connect ใหม่
3. ตรวจ token store และ App Registration permissions
4. ตรวจว่า Azure DevOps account ของผู้ใช้มีสิทธิ์ใน project/repository/release approval จริง

### SharePoint Log ไม่ขึ้น

ตรวจ:

- `AAD_TENANT_ID`, `AAD_CLIENT_ID`, `AAD_CLIENT_SECRET`
- Graph permission เช่น Sites.ReadWrite.All
- `SHAREPOINT_HOSTNAME`, `SHAREPOINT_SITE_PATH`, `SHAREPOINT_LIST_NAME`
- optional columns มีครบหรือ auto-create ถูกปิดอยู่หรือไม่

### Audit Logs ไม่เรียงล่าสุดก่อน

ระบบแก้ให้ใช้ `lastModifiedDateTime desc` แล้ว หากพบผิดปกติให้ตรวจ:

- SharePoint list item modified time
- API `/api/logs`
- filter บนหน้าเว็บ
- browser cache

### Merge Lookup หาไม่ครบ

แยกสาเหตุ:

- ไม่มี build run บน target branch
- component ใน target branch ไม่ตรงกับชื่อ/alias ใน `stg-ci-cd-map.json`
- CI มีหลาย CD mapping หรือชื่อ component ไม่ตรงกับรูปแบบ branch ปัจจุบัน
- CI ยังไม่มีคู่ CD ใน mapping CSV

การดูแลระยะยาว:

- เพิ่ม/แก้ mapping ที่ระดับ component หรือ pipeline เมื่อมี pipeline ใหม่ ไม่เพิ่ม rule ตามเลข PR
- ตรวจให้ component name ใน target branch ตรงกับ CI/CD name ใน mapping CSV และมี CI/CD definition ID, ประเทศ และ environment ครบ
- ใช้ target branch เป็นตัวระบุ component หลัก; PR title และ source branch เป็นข้อมูลประกอบสำหรับ candidate เท่านั้น
- เมื่อ target branch ระบุ component ไม่ได้จึงค่อยแสดง fuzzy candidate; ถ้า component เดียวชนหลาย CI/CD mapping ให้แสดงรายการที่ชนพร้อมหลักฐาน แทนการสุ่มเลือก
- สำหรับ PR ที่ไม่มี build run ระบบยังค้น mapping ของ CI/CD ได้ แต่ต้องแสดง mapped-only จนกว่าจะมี run/status ที่ยืนยัน CI จริง

### Daily Summary ไม่ส่ง

ตรวจ:

- Logic Apps enabled หรือไม่
- Schedule 18:00 Asia/Bangkok
- `DAILY_SUMMARY_TOKEN`
- `TEAMS_WEBHOOK_URL`
- SharePoint duplicate `Event_Key`

## Maintenance Workflow

### เพิ่ม CI/CD mapping ใหม่

1. เพิ่มข้อมูลใน CSV ต้นทาง
2. regenerate `api/shared/stg-ci-cd-map.json`
3. ทดสอบ PR ตัวอย่างบน `/merge.html`
4. commit / push
5. monitor production

### เพิ่ม rule Merge เฉพาะ pattern

เพิ่ม rule เฉพาะเมื่อ target branch หรือชื่อ CI/CD ไม่มีชื่อ component ที่เทียบกันได้จาก mapping ปกติ ให้เพิ่มหนึ่ง rule ต่อ branch/pipeline pattern ที่ใช้ร่วมกัน ห้ามเพิ่ม rule ตามเลข PR

แก้:

```text
api/shared/merge-pipeline-map.js
```

ใช้เมื่อ CSV mapping อย่างเดียวไม่พอ เช่น target branch pattern ไม่สามารถหา CI จาก build run ได้

### ปรับ Attention Logic

แก้:

```text
api/shared/attention.js
```

เพราะใช้ร่วมกันทั้ง Dashboard และ Daily Summary

### Backup ล่าสุดไป staging

```powershell
git push origin main:staging
git ls-remote --heads origin main staging
```

## ข้อจำกัดและความเสี่ยง

- MergeCode / MergeCodeProduction ต้องทำ manual บน Azure DevOps เพื่อความปลอดภัย
- ถ้า `ADO_PAT` หมดอายุ ระบบ background jobs, health check และ release/system lookup บางจุดอาจอ่านข้อมูลไม่ได้
- ถ้า delegated user token หมดอายุหรือ refresh ไม่ผ่าน ผู้ใช้ต้อง Connect Azure DevOps ใหม่ก่อนโหลด Dashboard PR Queue หรือทำ Approve / Reject / Approve Release
- Dashboard PR Queue เป็นมุมมองตามสิทธิ์ Azure DevOps ของผู้ใช้แต่ละคน จึงอาจเห็น PR ไม่เท่ากันถ้า repo permission ไม่เท่ากัน
- ถ้า Graph permission หรือ SharePoint config มีปัญหา action อาจสำเร็จแต่ log ไม่ครบ
- Staging CI/CD mapping เป็น snapshot จาก CSV ต้อง regenerate เมื่อข้อมูลต้นทางเปลี่ยน
- Daily Summary มี duplicate guard แต่ถ้ามีการเปลี่ยน `Event_Key` logic อาจทำให้ส่งซ้ำได้
- Azure DevOps policy บางแบบอาจไม่สะท้อนใน PR statuses โดยตรง จึงมี fallback branch build สำหรับ MergeCode

## App Service Portal

App Service Portal เป็น application ใหม่ใน Static Web App เดิม ใช้ Microsoft Entra ID เดียวกับ ADO Auto-Approve และเข้าใช้งานผ่าน `/applications.html`

### Routes และ role

- `/applications.html` เปิดให้ `authenticated` เพื่อแสดง launcher หรือ empty state หลัง login
- ADO Auto-Approve pages/APIs จำกัด role `it_support_approve` และ `admin`
- `/portal.html`, `/api/appservices`, `/api/appservice-settings`, `/api/restart-appservice` จำกัด role `tester_appservice_manager` และ `admin`
- Frontend role check ใช้เพื่อ UX เท่านั้น ทุก App Service API ต้องตรวจ role และ resource scope ใน backend เสมอ

### App Service scope

ระบบจัดการเฉพาะ Buzzebees Staging App Services ใน scope นี้:

```text
Subscription: f9bca0f4-1e5b-487f-a2ef-a6578a936ef1
Resource group mode: ALL / subscription-wide
App name prefix: stg-
```

App ที่ไม่ขึ้นต้นด้วย `stg-` ต้องไม่ถูก list, read settings, หรือ restart ผ่าน portal. เมื่อ `APP_SERVICE_RESOURCE_GROUP=ALL` ระบบจะ list `stg-*` App Services ทั้ง subscription ด้วย Azure Resource Graph แล้วใช้ resource group จริงของแต่ละ app สำหรับ read settings และ restart.

หน้า `/portal.html` แสดง App Services แบบ client-side pagination เพื่อไม่ให้ตารางยาวเกินไป โดยค่าเริ่มต้นแสดงครั้งละ 100 รายการ, เลือกเป็น 200 รายการได้, และมีปุ่ม First / Prev / เลขหน้า / Next / Last สำหรับไปยังหน้าที่ต้องการ.

Production verification ล่าสุดหลัง deploy hotfix:

```text
Scope: All resource groups
Configured resource group: ALL
Total matching apps: 1241
Running apps: 1016
Backend list response time: ~3 seconds
```

### Environment variables

| Name | Required | Default / Notes |
| --- | --- | --- |
| `AZURE_TENANT_ID` | Yes | `36f04887-ce29-484c-900e-f23ad3f60b77` |
| `APP_SERVICE_SUBSCRIPTION_ID` | No | default `f9bca0f4-1e5b-487f-a2ef-a6578a936ef1` |
| `APP_SERVICE_RESOURCE_GROUP` | No | default `Default-STG-TH-ServicesBackEnd-All-Group`; set `ALL`, `*`, or `subscription` to list matching App Services across the whole subscription |
| `APP_SERVICE_NAME_PREFIX` | No | default `stg-` |
| `APP_SERVICE_PORTAL_ROLE` | No | default `tester_appservice_manager` |
| `APP_SERVICE_RESTART_ROLES` | No | comma-separated roles allowed to restart through the API; defaults to `APP_SERVICE_PORTAL_ROLE` plus `admin` |
| `APP_SERVICE_FUNCTION_BASE_URL` | Required for portal proxy | Function App base URL, for example `https://func-ado-auto-approve-appservice-api.azurewebsites.net` |
| `APP_SERVICE_PROXY_SECRET` | Required for portal proxy | shared backend-to-backend secret set on both SWA API and the portal Function App |
| `APP_SERVICE_CACHE_TTL_SECONDS` | No | default `60` |
| `APP_SERVICE_ARM_REQUEST_TIMEOUT_SECONDS` | No | default `30`; timeout per Azure Resource Graph / ARM REST request |
| `APP_SERVICE_ENABLE_SLOW_LIST_FALLBACK` | No | default disabled; set `true` only for diagnostics to allow the slower ARM resources fallback when Resource Graph fails |
| `APP_SERVICE_RESTART_COOLDOWN_SECONDS` | No | default `300` |
| `APP_SERVICE_SHAREPOINT_HOSTNAME` | No | fallback to `SHAREPOINT_HOSTNAME` |
| `APP_SERVICE_SHAREPOINT_SITE_PATH` | No | fallback to `SHAREPOINT_SITE_PATH` |
| `APP_SERVICE_SHAREPOINT_LIST_NAME` | No | default `App Service Portal Log` |
| `APP_SERVICE_SHAREPOINT_AUTO_CREATE_COLUMNS` | No | set `false` ถ้าจัดเตรียม columns เอง |

App Service audit ใช้ Graph app credential ชุดเดิมได้ถ้ามีอยู่แล้ว: `AAD_TENANT_ID`, `AAD_CLIENT_ID`, `AAD_CLIENT_SECRET`

### Azure และ SharePoint setup

1. Enable System-Assigned Managed Identity ให้ Azure Function App `func-ado-auto-approve-appservice-api`
2. Assign RBAC ให้ Function App managed identity ไม่ใช่ SWA managed API identity
3. Production ปัจจุบันใช้ `Website Contributor` ที่ subscription scope เพื่อรองรับ `APP_SERVICE_RESOURCE_GROUP=ALL`
4. ถ้าต้องจำกัด scope ให้แคบลง ให้ assign role เฉพาะ resource groups หรือ selected apps ที่ต้องการให้ portal จัดการ และตั้ง `APP_SERVICE_RESOURCE_GROUP` ให้ตรงกับ scope นั้น
5. Preferred custom role actions:
   - `Microsoft.Web/sites/read`
   - `Microsoft.Web/sites/config/read`
   - `Microsoft.Web/sites/restart/action`
6. Configure Static Web Apps authentication roles: `it_support_approve`, `tester_appservice_manager`, `admin`
7. สร้าง SharePoint List ชื่อ `App Service Portal Log`

### App Service Portal backend implementation notes

- `/api/appservices` บน SWA เป็น proxy ไปยัง Function App เฉพาะ App Service Portal API
- Function App ใช้ Managed Identity ขอ ARM token และเรียก Azure Resource Graph สำหรับ list `stg-*` แบบ subscription-wide
- Resource Graph paging ต้องใช้ `$top` และ `$skipToken`; มี guard กัน repeated skip token และ page count เกินคาด เพื่อป้องกัน request ค้างจน proxy timeout
- Settings และ Restart ยังคงใช้ `@azure/arm-appservice` โดยอ้างอิง resource group จริงของ app ที่ได้จาก list
- GitHub Actions workflow `Azure Functions App Service Portal API CI/CD` deploy เฉพาะ `appservice-api` และ shared modules ที่ portal ใช้

### Audit policy

- Settings read log ต้องเก็บเฉพาะ setting key names ไม่เก็บ values
- Restart log ต้องเก็บ app service name, user, roles, result, reason, timestamp/event key
- App Service audit ต้องแยกจาก ADO Auto-Approve log
- ห้าม log setting values ใน SharePoint, Function logs, browser console, `localStorage`, หรือ `sessionStorage`

## Summary

ADO Auto-Approve เป็นระบบช่วยรวมงานอนุมัติ PR บน staging ให้ทีมเห็นในหน้าเดียว พร้อม action ที่ควบคุมสิทธิ์, audit trail บน SharePoint, notification เฉพาะเรื่องสำคัญ, daily summary และเครื่องมือค้นหา CI/CD สำหรับ PR ประเภท Merge

หลักการสำคัญของระบบคือ:

- PR ปกติทำผ่าน Dashboard ได้
- action สำคัญใน Azure DevOps ทำด้วย delegated user identity หลัง Connect Azure DevOps
- Dashboard PR Queue อ่านด้วย delegated user identity หลัง Connect Azure DevOps ส่วน background jobs และ system lookup ยังใช้ service credential
- PR MergeCode / MergeCodeProduction ต้องทำ manual บน Azure DevOps
- ข้อมูล log และ health ต้องตรวจสอบย้อนหลังได้
- notification ต้องลด noise และเน้นเหตุการณ์ที่ต้องสนใจ
- backup ล่าสุดใช้ branch `staging` เพียง branch เดียว
