# NEXUS Hosting Yo'riqnomasi (Windows + Tailscale Funnel)

Bu loyiha **production** rejimda bitta port (`127.0.0.1:4000`) orqali API, WebSocket (Socket.IO) va tayyor frontend (`client/dist`) ni birga serve qiladi.

## 1. SMTP sozlash (`server/.env`)

`server/.env` faylida quyidagi qatorlarni to'ldiring:

```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-user
SMTP_PASS=your-password-or-api-key
SMTP_FROM="NEXUS <no-reply@your-domain.com>"
```

Mashhur provayderlar uchun:
- **Gmail** (2FA + 16 xonali App Password): `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_SECURE=false` (yoki `465` + `true`)
- **Resend**: `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=resend`, `SMTP_PASS=re_...`
- **Brevo**: `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`

Ulanishni tekshirish:
```powershell
node scripts/test-smtp.mjs
```

## 2. Frontendni qayta build qilish (kod o'zgarganda)

```powershell
npm run build
```

## 3. Serverni doimiy (production) rejimda ishga tushirish

Fondan (crash bo'lsa 3 soniyada qayta yonadigan qilib):
```powershell
Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PWD\scripts\start-prod.ps1`"" -WindowStyle Hidden
```

Loglarni ko'rish:
```powershell
Get-Content server\logs\server.log -Tail 50 -Wait
```

To'xtatish:
```powershell
.\scripts\stop-prod.ps1
```

## 4. Tailscale Funnel (HTTPS/WSS) yoqish

Ochiq internetga HTTPS orqali chiqarish:
```powershell
tailscale funnel --bg 4000
tailscale funnel status
```

URL: `https://desktop-4ucisqu.tail348807.ts.net`

Faqat o'z Tailscale qurilmalaringiz uchun ochish (ochiq internet emas):
```powershell
tailscale funnel reset
tailscale serve --bg 4000
```

O'chirish:
```powershell
tailscale funnel reset
```

> Eslatma: agar `tailscale funnel` birinchi marta ruxsat so'rasa, chiqqan havolani ochib Tailscale Admin panelida Funnel ni yoqing.

## 5. Kompyuter yonganda avtomatik ishga tushirish (ixtiyoriy)

```powershell
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PWD\scripts\start-prod.ps1`"" -WorkingDirectory "$PWD"
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "NEXUS-Messenger-Prod" -Action $action -Trigger $trigger -Settings $settings -Force
```

O'chirish uchun:
```powershell
Unregister-ScheduledTask -TaskName "NEXUS-Messenger-Prod" -Confirm:$false
```

## 6. Zaxira nusxa (Backup)

Muhim ma'lumotlar quyidagi joylarda saqlanadi:
- `server/data/nexus.db` (+ `nexus.db-wal`, `nexus.db-shm`)
- `server/uploads/`
- `server/.env`

Backup olishdan oldin serverni to'xtatish tavsiya etiladi (yoki SQLite WAL fayllarini ham birga nusxalang).
