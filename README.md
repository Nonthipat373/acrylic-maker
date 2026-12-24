# Acrylic Maker

https://nonthipat373.github.io/acrylic-maker/

อัปโหลดรูปแล้วดูเป็นสแตนดี้อะคริลิกแบบสามมิติ พร้อมไฟล์ตัดขนาดจริง ทุกอย่างทำงานในเบราว์เซอร์ ไม่มีเซิร์ฟเวอร์

- `npm run dev` เปิดใช้งาน
- push ขึ้น `main` แล้วเว็บอัปเดตเอง (`.github/workflows/pages.yml`)
- `npm run verify` เทสต์ + build + ทดสอบใน Chrome จริง
- `npm run e2e:auto` ทดสอบ "ตัดอัตโนมัติ" บนการ์ดจอ บน CPU และตอนไฟล์การ์ดจอเสีย (รวมอยู่ใน verify แล้ว)
- `uv run tools/build-model.py` สร้างไฟล์โมเดลใหม่จากต้นฉบับของ SkyTNT

`src/geometry.ts` สร้างเส้นตัด, `src/svg.ts` ไฟล์สำหรับโรงงาน, `src/stage.ts` ฉากสามมิติ, `src/finish.ts` เนื้อรุ้งและกลิตเตอร์, `src/palette.ts` สีฉากจากรูป, `src/image.ts` + `src/cutter.ts` + `src/ai.worker.ts` ตัดพื้นหลัง

## ข้อควรรู้

- เนื้อรุ้งและกลิตเตอร์มีผลเฉพาะภาพบนจอ ไม่อยู่ในไฟล์ตัด
- ไฟล์ SVG มีเลเยอร์ `Print`, `White` (หมึกขาวรองพื้น, ซ่อนไว้), `CutContour` หน่วยเป็นมิลลิเมตร
- ช่องเสียบเผื่อ 0.15 มม. (`clearance` ใน `buildBase`) ควรปรับตามเครื่องตัดของร้าน
- "ตัดอัตโนมัติ" ใช้ anime-segmentation ของ SkyTNT (Apache-2.0) ไฟล์อยู่ใน `public/models/anime-seg` พร้อม LICENSE และ NOTICE ต้องแจกไปด้วยกัน
- เครื่องที่มี WebGPU ใช้รุ่น fp16 88 MB นอกนั้นใช้ uint8 44 MB ถ้าการ์ดจอล้มจะเปิด worker ใหม่บน CPU (ลองซ้ำใน worker เดิมไม่ได้ เพราะ transformers.js จำ error แรกไว้ใน `webInitChain`)
- ทุกไฟล์มาจากเว็บนี้เอง โฮสต์ต้องรับไฟล์เดี่ยวขนาด 88 MB ได้
- รูปที่ชนขอบภาพต้องมีกรอบใสในเท็กซ์เจอร์ (`FRAME` ใน `stage.ts`) ไม่งั้นสีขอบจะถูกลากไปถึงเดือย
