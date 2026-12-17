# Project Planning → Deployment Notification

สถานะเอกสาร: แผนปัจจุบัน ณ 3 ธันวาคม 2026 (Asia/Bangkok)
สถานะโครงการ: **Flow รุ่น v1.0.41 ใช้งานจริงและ Sync SQL → SharePoint ได้; ปรับเงื่อนไขแจ้งเตือนเป็น `400 → 210`**
Flow ที่ใช้งานอยู่: `OperationsHub-ProjectPlanningDeploymentNotificationv1.0.41`
เป้าหมายรุ่นถัดไป: เปิดใช้งาน Teams/LINE สำหรับ transition `400 → 210`
Environment: `buzzeebees.com (default)`  
ผู้ดูแล Flow: `IT Support`

เอกสารนี้เป็นแผนของระบบแจ้งเตือน Deployment จาก Project Planning แยกจาก Deployment Report และ Operations Hub Incident Automation เดิม

## 1. เป้าหมายที่ต้องส่งมอบ

ระบบต้องทำงานทุกวันดังนี้:

1. อ่าน `dbo.Internal_ProjectPlanning` เฉพาะรายการที่ `TargetDate` เป็นวันที่ปัจจุบัน
2. เก็บข้อมูล SQL row ที่อ่านได้ลง SharePoint list `Project Planning Deployment Notifications`
3. ใช้ `TaskPlanningID` เป็น business key เพื่อ update รายการเดิม และ create เฉพาะรายการที่ยังไม่มี
4. เก็บสถานะล่าสุดและสถานะก่อนหน้า เพื่อประเมิน transition `400 → 210`
5. ส่งข้อความเฉพาะเมื่อพบการเปลี่ยนจาก `400` เป็น `210`
6. ส่ง Microsoft Teams ไปยัง `Test Monitor Send Message` และส่ง LINE พร้อมบันทึกผลแยกช่องทาง
7. ตรวจสอบย้อนหลังได้จาก SharePoint และหน้า Notification Log โดยไม่ปะปนกับ Deployment Report เดิม

ผู้ใช้ยืนยันว่าไม่จำเป็นต้องทำ SIT/UAT แยกก่อนใช้งานจริง แต่ต้องทดสอบ run, dedup, transition และผลการส่งข้อความอย่างน้อยหนึ่งรอบก่อนเปิด notification action จริง

## 2. ความหมายของสถานะ

| Status | ความหมาย | การทำงานของ Flow |
|---:|---|---|
| `400` | Ready to Deploy / พร้อมเริ่ม Build | เก็บเป็น baseline หรืออัปเดตข้อมูล; ไม่แจ้ง |
| `210` | Swap and Submit to Test หลัง Build/Deploy สำเร็จ | แจ้ง Teams/LINE เมื่อสถานะก่อนหน้าคือ `400` |
| `410` | Deploy Done หลัง Tester ทดสอบและปิดใบงาน | เก็บสถานะและประวัติ; ไม่แจ้งซ้ำ |

สถานะอื่นอยู่นอกเงื่อนไขแจ้งเตือนปัจจุบัน

## 3. สถาปัตยกรรมปัจจุบัน

```text
Recurrence
  ↓
SQL Server: dbo.Internal_ProjectPlanning
  filter: TargetDate วันนี้
  ↓
Get SharePoint items
  ↓
Apply to each SQL row
  ├─ Get items for row (TaskPlanningID)
  ├─ ถ้ามีรายการเดิม → Update item
  └─ ถ้าไม่มีรายการเดิม → Create item
  ↓
ประเมิน PreviousSourceStatus → SourceStatus
  ↓
ถ้า 400 → 210 และยังไม่เคยแจ้ง → Teams → LINE
```

SQL เป็น read-only; SharePoint เป็นสำเนาข้อมูลล่าสุดแบบคอลัมน์ 1:1 กับ SQL และเป็น notification log; `TaskPlanningID` คือ key สำหรับ upsert

## 4. SharePoint data model

รายการที่ใช้:

- Site: `https://buzzebees.sharepoint.com/sites/ADOAuto-Approve`
- List: `Project Planning Deployment Notifications`
- Connection: `it-support@buzzebees.com`

### 4.1 ข้อมูลจาก SQL

SharePoint ต้องมีคอลัมน์คู่กับ SQL ทุกฟิลด์ที่ Flow อ่านมา โดย map `dbo.Internal_ProjectPlanning.ID` ไปยัง `TaskPlanningID` เพราะ SharePoint มี system `ID` อยู่แล้ว ห้ามสร้าง/ใช้ชื่อ `ID` ซ้ำแทน business key

ฟิลด์ SQL ที่ต้องเก็บ ได้แก่:

`ProjectName`, `Owner`, `SubmitDate`, `TargetDate`, `TargetYear`, `TargetWeek`, `TargetDayOfWeek`, `TargetDay`, `IsPrepared`, `Remark`, `AdditionalRequiredJson`, `Priority`, `Status`, `CompletedDate`, `CreatedBy`, `CreatedDate`, `LastModifiedBy`, `LastModifiedDate`, `DeployType`, `Developer`, `ProjectManager`, `SourceControlNumber`, `BackupPath`, `GetType`, `Description`, `ReleaseRequestID`, `VersionNumber`, `SVNProjectName`, `Server`, `BackupCode`, `ProductionLabel`, `CheckSize`, `DeployDocumentLink`, `StageOneDate`, `StageTwoDate`, `StageThreeDate`, `StageFourDate`, `ProductionStagingLink`, `DocumentSourceCode`, `DocumentCheckAzureProduction`, `DocumentGetMerge`, `DocumentCheckInstance`, `DocumentModule`, `DocumentPlugin`, `DocumentCheckTypeMobile`, `DocumentOther`, `DocumentTableVersion`, `BackupFile`, `Tester`, `StoreFeature`, `UserStoryIds`, `UserStoryHashtag`, `DocumentReleaseRequestOnlineID`, `HasDeployLateReasonLog`, `HasSwapBackReasonLog`, `EpicWorkItemId` และ `TaskPlanningID`

ชนิดข้อมูลให้ยึด SQL: `int` → Number, `bit` → Yes/No, `datetime` → Date and Time, `nvarchar` สั้น → Single line of text, ส่วน Description/Remark/JSON/User Story/ข้อความยาว → Multiple lines of text

### 4.2 คอลัมน์ควบคุม Flow

| คอลัมน์ | ชนิด | หน้าที่ |
|---|---|---|
| `NotificationKey` | Single line of text | key ของ notification/transition |
| `PreviousSourceStatus` | Number | สถานะก่อนหน้า |
| `SourceStatus` | Number | สถานะล่าสุดจาก SQL |
| `TeamsStatus` | Choice | `Pending`, `Sent`, `Failed`, `Skipped` |
| `TeamsSentAt` | Date and Time | เวลาส่ง Teams สำเร็จ |
| `LineStatus` | Choice | `Pending`, `Sent`, `Failed`, `Skipped` |
| `LineSentAt` | Date and Time | เวลาส่ง LINE สำเร็จ |
| `SourceLastModified` | Date and Time | ค่า LastModifiedDate จาก SQL |
| `LastAttemptAt` | Date and Time | เวลาพยายามส่งล่าสุด |
| `FlowRunId` | Single line of text | trace run |
| `TransitionKey` | Single line of text | ป้องกัน transition เดิมซ้ำ |
| `ErrorMessage` | Multiple lines of text | ข้อผิดพลาดที่ sanitize แล้ว |

### 4.3 ข้อจำกัดของ `PreviousSourceStatus` และประวัติการเปลี่ยนแปลง

`PreviousSourceStatus` ใน Main list เป็นเพียงสถานะก่อนหน้าทันทีของรอบซิงก์ล่าสุด ไม่ใช่ประวัติสะสม เมื่อ Flow อัปเดต `SourceStatus` เสร็จ ทั้งสองคอลัมน์จึงอาจเท่ากันได้ เช่น `400/400` หรือ `410/410` ซึ่งเป็นพฤติกรรมที่คาดหมายเมื่อรอบล่าสุดไม่พบ transition ใหม่

หากต้องการตรวจว่า Task เปลี่ยนสถานะกี่ครั้งและเปลี่ยนจากอะไรเป็นอะไร ต้องมีรายการแยกชื่อ `Project Planning Deployment Status History` โดยมีคอลัมน์ `Title`, `TaskPlanningID` (Number), `PreviousStatus` (Number), `CurrentStatus` (Number), `ChangedAt` (Date and Time), `TransitionKey` (Single line of text), `FlowRunId` (Single line of text) และ `ProjectName` (Single line of text)

Flow จะสร้างรายการใน History list เฉพาะเมื่อมี Main list เดิมและ `SourceStatus` เดิมไม่เท่ากับสถานะ SQL ปัจจุบัน ส่วนรายการใหม่ให้เป็น baseline โดยยังไม่ถือเป็น transition แจ้งเตือน วิธีนี้ทำให้การนับจำนวนครั้งไม่ขึ้นกับการเขียนทับ Main list และไม่ต้องพึ่ง `SourceSnapshotJson`

## 5. สิ่งที่ดำเนินการเรียบร้อยแล้ว

- ยืนยันความหมายสถานะ `400 = Ready to Deploy`, `210 = Swap and Submit to Test`, `410 = Deploy Done`
- ยืนยัน SQL source `stg-sql-buzzebees.dbo.Internal_ProjectPlanning`
- เชื่อมต่อ SQL ด้วย `IT SQL connector` ได้สำเร็จ
- สร้าง/นำเข้าและเปิดใช้งาน Flow รุ่นก่อนหน้าใน Power Automate
- จัดทำแพ็กเกจ `OperationsHub-ProjectPlanningDeploymentNotificationv1.0.36.zip` แต่ Import ใน environment ไม่สำเร็จ จึงยังไม่ถือเป็นรุ่นใช้งาน
- ยืนยันจาก run จริงของ `.35` ว่า SQL → SharePoint และการค้นหารายการด้วย `TaskPlanningID` ทำงานสำเร็จ
- จัดทำแพ็กเกจ `.38` จากฐาน `.35` เพื่อเพิ่มการบันทึก `PreviousSourceStatus` และ `TransitionKey` แต่ Import ไม่ผ่าน จึงไม่ใช้รุ่นนี้
- จัดทำแพ็กเกจ `.39` โดยคงโครงสร้าง package/manifest ของรุ่น `.35` ที่ Import ได้ และเพิ่มเฉพาะ `PreviousSourceStatus` กับ `TransitionKey` ในขั้นตอน Update item; รอผู้ใช้ Import และทดสอบ
- ปรับ query ให้เลือกข้อมูลตาม `TargetDate` ของวันนี้ และไม่กรองเฉพาะ `Status=210`
- เพิ่ม `Get items for row` เพื่อค้นหา SharePoint ด้วย `TaskPlanningID`
- เพิ่มเงื่อนไข `SourceItemExists`
- ตรวจ run ล่าสุดแล้ว: `Get rows V2`, `Get items`, `Apply to each SourceRow` สำเร็จ
- ยืนยันจาก run จริงว่ารายการเดิมเข้า True branch และ `Update item` สำเร็จด้วย HTTP 200 จึงไม่สร้างซ้ำ
- รองรับรายการใหม่เข้า False branch เพื่อสร้างรายการใหม่
- มีคอลัมน์ข้อมูล SQL แยกครบตามแบบจำลอง 1:1 เช่น `Description`, `ReleaseRequestID`, `UserStoryIds`, `UserStoryHashtag`
- ใช้ชื่อเวอร์ชันตามมาตรฐาน `OperationsHub-ProjectPlanningDeploymentNotificationv1.0.xx`

## 6. สถานะงานปัจจุบัน

| งาน | สถานะ | หมายเหตุ |
|---|---|---|
| SQL connectivity | เสร็จแล้ว | อ่านข้อมูลได้ |
| Daily TargetDate scope | เสร็จแล้ว | อ่านรายการของวันปัจจุบัน |
| Full-row snapshot | อยู่ระหว่างยืนยัน | `.35` เขียนข้อมูลเข้า SharePoint ได้; ต้องตรวจครบทุกคอลัมน์ใน environment จริง |
| SharePoint upsert/dedup | ผ่านการทดสอบในรุ่นก่อนหน้า | รายการเดิม update; รายการใหม่ create; ต้องยืนยันซ้ำหลัง Import `.35` |
| Previous/current status | มีโครงสร้างแล้ว | ต้องตรวจค่าหลัง run ในรายการจริง |
| Transition `400 → 210` | ปรับเป็นเงื่อนไขหลักแล้ว | ต้องทดสอบ transition จริง |
| Teams notification | อยู่ระหว่างเปิดใช้งาน | ใช้ห้อง `Test Monitor Send Message` |
| LINE notification | API รองรับ status `210` แล้ว | ต้องผูก HTTP action, token และ target ให้ครบ |
| Notification Log page | มีแผน/โค้ดแยกจาก report เดิม | ต้องตรวจ production |
| Production cutover | ยังไม่เสร็จ | คง `.35` เป็นรุ่นใช้งานจนกว่าจะมีแพ็กเกจรุ่นใหม่ที่ Import และทดสอบผ่าน |

## 7. ขั้นตอนถัดไป

1. สร้าง SharePoint list `Project Planning Deployment Status History` ตาม schema ในข้อ 4.3 โดยไม่ลบ Main list หรือข้อมูลเดิม
2. เพิ่มใน Flow ให้เปรียบเทียบ `SourceStatus` เดิมกับ `Status` ปัจจุบันจาก SQL
3. ถ้าค่าต่างกัน ให้ `Create item` ใน History list; ถ้าเท่ากันให้ข้าม เพื่อไม่สร้างประวัติซ้ำ
4. คงการ upsert Main list และ `PreviousSourceStatus` เดิมไว้ ไม่ใช้เป็น audit log
5. ทดสอบ 3 กรณี: รายการใหม่เป็น baseline, `400 → 210` สร้าง History/Notification 1 รายการ, `210 → 410` เก็บประวัติแต่ไม่แจ้งซ้ำ, รันซ้ำโดยสถานะเดิมไม่สร้างซ้ำ
6. ตรวจจาก History list ว่าสามารถนับจำนวน transition และดูค่าเก่า/ค่าใหม่ได้จริง
7. เพิ่ม/เปิด Teams action ไปยัง `Test Monitor Send Message`
8. บันทึก `TeamsStatus`, `TeamsSentAt`, `ErrorMessage` และเชื่อม LINE ผ่าน API route
9. ทดสอบ retry แยกช่องทาง ตรวจ duplicate key/concurrency และตรวจว่าไม่มี Flow เดิมส่งซ้ำ ก่อนประกาศใช้งาน production

## 8. เกณฑ์ถือว่างานเสร็จ

- ข้อมูล TargetDate วันนี้ถูกเก็บใน SharePoint ครบทุกฟิลด์ที่กำหนด
- การรันซ้ำไม่สร้างรายการซ้ำ โดยใช้ `TaskPlanningID`
- baseline `400` ไม่ส่งข้อความ
- transition `400 → 210` ส่ง Teams/LINE ครั้งเดียวต่อ `TransitionKey`
- transition `210 → 410` ไม่ส่งข้อความซ้ำ และยังบันทึกประวัติได้
- retry ได้โดยไม่ส่งช่องทางที่สำเร็จแล้วซ้ำ
- SharePoint ตรวจสอบสถานะและเวลาแยก Teams/LINE ได้
- Flow ทำงานต่อเนื่องและไม่มี sender เดิมส่งซ้ำ

## 9. ข้อควรระวัง

- ห้ามแก้ schema หรือข้อมูล SQL จาก Flow
- ห้ามใส่ password/token/connection string ลงเอกสาร ZIP source หรือ run output
- ห้ามใช้ SharePoint system `ID` แทน `TaskPlanningID`
- ห้ามสร้าง row ใหม่ทุก polling รอบเมื่อ `TaskPlanningID` เดิมมีอยู่แล้ว
- ข้อมูลจาก SQL ต้องเก็บในคอลัมน์ SharePoint โดยตรง ไม่เก็บซ้ำเป็น JSON
- `PreviousSourceStatus` ไม่ใช่ audit history; ห้ามใช้คอลัมน์นี้เพื่อสรุปจำนวนครั้งที่สถานะเปลี่ยน
- ห้ามสร้าง History row เมื่อสถานะ SQL เท่ากับ `SourceStatus` เดิม เพราะจะทำให้เกิดรายการซ้ำทุก polling รอบ
- ตารางต้นทางเป็น current-state table หากเปลี่ยนหลายครั้งระหว่างรอบ polling อาจเห็นเฉพาะสถานะปลายทาง

## 10. Notification Log

Notification Log ต้องเป็นเมนูแยกจาก Deployment Report เดิม เพื่อไม่ให้ผู้ใช้สับสน โดยแสดงอย่างน้อย Task Planning ID, Project Name, SourceStatus, PreviousSourceStatus, TransitionKey, TeamsStatus, LineStatus, เวลาอัปเดต และข้อผิดพลาดที่ไม่เปิดเผย secret

หน้านี้เป็น read-only สำหรับตรวจสอบข้อมูลและ log ไม่เปลี่ยนข้อมูลต้นทาง

