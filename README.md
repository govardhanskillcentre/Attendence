# GSC Student Attendance Management System — Admin Web Portal

Formal institutional web console for **Govardhan Skill Centre (GSC)**, connected directly to the deployed Google Apps Script Web App (`GSC_Student_Attendance_System` 12-sheet Google Spreadsheet).

## Key Features
- **Admin-Only Password Login**: Uses the exact same Administrator password stored in Google Sheets `AdminUsers` (`GSC@2028` by default, or any updated password set from either the Android app or website).
- **Live Cloud Management**: Manage Students (plus CSV import), Teachers (create/edit/reset password/activate), Courses & Sections, Batch Student & Multi-Course Teacher Assignments, Course-First Attendance Marking, Audit Logs, 2–30 Day Absentee Alerts, Devices, Holidays, Settings, and Backups.
- **Reports & Valid Excel Export**: Daily, Monthly (`January`–`December` month names), and Yearly/Analytics reports with verified OOXML `.xlsx` downloads and formatted Print/PDF output.

## Deployment
Upload the `/website` folder (`index.html`, `styles.css`, `app.js`) to **Firebase Hosting**, **GitHub Pages**, **Netlify**, **Cloudflare Pages**, or serve locally over HTTPS/HTTP:

```bash
cd website
python3 -m http.server 8080
```
