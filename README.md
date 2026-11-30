# سجل التحويلات — Qimam Transfers

PWA لتسجيل التحويلات البنكية بالصوت والمستندات (صور / PDF).

- استخراج مجاني على الجهاز: `public/extract.js` + OCR عربي (Tesseract) + قراءة نص PDF (pdf.js)
- اختياري: Gemini (مفتاح المستخدم، يُحفظ على الجهاز فقط) لتحويل الصوت لنص والاستخراج الذكي
- التخزين: IndexedDB على الجهاز، تصدير Excel، نسخة احتياطية JSON

Static site — publish directory `public`, no build step.
