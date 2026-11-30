# Panduan Deployment & Integrasi Midtrans Snap + Escrow Custody SmartBuild

**Platform:** SmartBuild — Smart Contract Construction & BIM Management  
**Developer:** Autosmart Digital Solutions  
**Target Deployment:** `https://smartcontracthouse.vercel.app/`

---

## 1. Arsitektur Integrasi

```text
[Browser: React + TypeScript + Vite]
   │  (Tidak pernah memegang MIDTRANS_SERVER_KEY / PAYOUT_API_KEY / INTERNAL_GAS_SHARED_SECRET)
   ├── GET  /api/payments/config         ──▶ Memuat Client Key publik, URL Snap.js, & status Mitra Escrow/Payout
   ├── POST /api/auth/session            ──▶ Menerbitkan token sesi HMAC Bearer di memori browser
   ├── GET  /api/payments/ledger         ──▶ Membaca 8 tabel ledger keuangan server-authoritative
   ├── POST /api/midtrans/create-transaction ──▶ Menghitung nominal di server & meminta Snap Token ke Midtrans API
   ├── GET  /api/midtrans/status         ──▶ Rekonsiliasi status transaksi langsung ke Midtrans Status API
   ├── POST /api/escrow/release-request  ──▶ Validasi progres 100%, verifikasi, sengketa=0, & Escrow Custody Adapter
   └── POST /api/escrow/payout           ──▶ Eksekusi pencairan melalui Payout Provider terpisah (jika diaktifkan)
               │
               ▼
[Vercel Serverless Functions / Node.js Express Backend]
   ├── Midtrans Snap & Status API (Sandbox / Production)
   ├── POST /api/midtrans/notification   ◀── Webhook Midtrans (Verifikasi SHA-512 + merchant_id + gross_amount + idempotensi)
   ├── Escrow Custody Provider Adapter   ──▶ Default: ESCROW_PROVIDER_NOT_CONFIGURED (tidak memalsukan HELD_CONFIRMED)
   ├── Contractor Payout Adapter         ──▶ Terpisah dari Midtrans Server Key, default disabled
   └── Server-to-Server Auth             ──▶ Google Apps Script (HEADER/BODY INTERNAL_GAS_SHARED_SECRET)
                                                 │
                                                 ▼
                                   [Google Sheets (18 Tabel Lama + 8 Tabel Ledger Baru)]
```

---

## 2. Daftar Environment Variables di Vercel

> **PENTING:** Penyimpanan Secrets di **Google AI Studio**, **Vercel**, dan **Google Apps Script (`Script Properties`)** bersifat **terpisah**. Pastikan seluruh variabel di bawah ini diisi langsung pada **Vercel Project → Settings → Environment Variables**.

### A. Variabel Server-Only (WAJIB TANPA PREFIX `VITE_`)

| Variabel | Wajib | Contoh / Nilai Default | Keterangan |
| --- | --- | --- | --- |
| `MIDTRANS_MERCHANT_ID` | Ya (Midtrans) | `G123456789` | Merchant ID dari Dashboard Midtrans Sandbox / Production |
| `MIDTRANS_CLIENT_KEY` | Ya (Midtrans) | `SB-Mid-client-...` | Client Key Midtrans (disalurkan aman ke frontend via `/api/payments/config`) |
| `MIDTRANS_SERVER_KEY` | Ya (Midtrans) | `SB-Mid-server-...` | **RAHASIA.** Hanya digunakan di backend untuk Snap API & Status API |
| `MIDTRANS_SIGNATURE_SECRET_KEY` | Opsional | *(default: `MIDTRANS_SERVER_KEY`)* | Kunci verifikasi SHA-512 webhook Midtrans (resmi menggunakan Server Key) |
| `MIDTRANS_IS_PRODUCTION` | Ya | `false` | `false` untuk Sandbox, `true` untuk Production |
| `SESSION_SECRET` | Disarankan | *(min. 32 karakter acak)* | Kunci penandatanganan HMAC sesi `/api/auth/session` |
| `APPS_SCRIPT_URL` | Ya (Persistensi) | `https://script.google.com/macros/s/.../exec` | URL Web App Google Apps Script untuk sinkronisasi 8 tabel ledger dari backend |
| `INTERNAL_GAS_SHARED_SECRET` | Ya (Persistensi) | *(min. 32 karakter acak)* | Shared secret yang **harus sama persis** dengan Script Properties di Google Apps Script |
| `ESCROW_PROVIDER_NAME` | Opsional | `UNCONFIGURED` | Nama mitra bank / lembaga escrow resmi |
| `ESCROW_PROVIDER_ENABLED` | Ya | `false` | Set `true` **hanya** setelah integrasi API mitra escrow resmi disetujui |
| `ESCROW_PROVIDER_API_URL` | Jika Escrow Aktif | `https://api.mitra-escrow.id` | Base URL API Mitra Escrow |
| `ESCROW_PROVIDER_API_KEY` | Jika Escrow Aktif | *(API key mitra escrow)* | Kredensial API Mitra Escrow |
| `PAYOUT_PROVIDER` | Opsional | `UNCONFIGURED` | Nama penyedia disbursement/payout (mis. Midtrans Iris / Xendit / Bank API) |
| `PAYOUT_PROVIDER_ENABLED` | Ya | `false` | Set `true` **hanya** setelah akun payout resmi aktif dan teruji |
| `PAYOUT_API_KEY` | Jika Payout Aktif | *(Kredensial payout terpisah)* | **TIDAK BOLEH SAMA** dengan `MIDTRANS_SERVER_KEY` |
| `PAYOUT_WEBHOOK_SECRET` | Jika Payout Aktif | *(Webhook secret payout)* | Kunci verifikasi callback dari penyedia payout |
| `PAYOUT_SANDBOX_MODE` | Ya | `true` | `true` saat pengujian Sandbox |

### B. Variabel Publik Frontend (Opsional)

| Variabel | Contoh | Keterangan |
| --- | --- | --- |
| `VITE_APPS_SCRIPT_URL` | `https://script.google.com/macros/s/.../exec` | URL Google Apps Script untuk 18 tabel non-keuangan (proyek, kontrak, BIM, progres) |
| `VITE_APPS_SCRIPT_AUTO_SYNC` | `true` | Mengaktifkan auto-sync 18 tabel proyek/kontrak dari browser |

---

## 3. Pengaturan Dashboard Midtrans Sandbox

1. Login ke **Midtrans Dashboard** dan pastikan switch lingkungan berada pada **Sandbox**.
2. Buka **Pengaturan → Akses Key**, lalu salin:
   - `Merchant ID` → isi ke `MIDTRANS_MERCHANT_ID` di Vercel.
   - `Client Key` (`SB-Mid-client-...`) → isi ke `MIDTRANS_CLIENT_KEY` di Vercel.
   - `Server Key` (`SB-Mid-server-...`) → isi ke `MIDTRANS_SERVER_KEY` di Vercel.
3. Buka **Pengaturan → Konfigurasi / Pembayaran**, lalu isi:
   - **Payment Notification URL:**
     ```text
     https://smartcontracthouse.vercel.app/api/midtrans/notification
     ```
   - **Finish / Unfinish / Error Redirect URL (opsional):**
     ```text
     https://smartcontracthouse.vercel.app/
     ```
4. Simpan pengaturan dan lakukan **Redeploy** di Vercel setelah mengisi Environment Variables.

---

## 4. Migrasi Database Google Sheets (Google Apps Script)

Migrasi bersifat **aman dan tidak menghapus 18 sheet existing**.

1. Buka project Google Apps Script SmartBuild Anda.
2. Perbarui isi file `setup.gs` dan `code.gs` sesuai file terbaru di folder `/gas/setup.gs` dan `/gas/code.gs`.
3. Buka **Project Settings → Script Properties**, lalu tambahkan:
   - Key: `INTERNAL_GAS_SHARED_SECRET`
   - Value: *(harus sama persis dengan `INTERNAL_GAS_SHARED_SECRET` di Vercel)*
4. Jalankan fungsi `setupSmartBuildDatabase()` di `setup.gs` **sekali** untuk membuat 8 sheet ledger keuangan baru secara aman:
   - `payment_transactions`
   - `escrow_accounts`
   - `escrow_ledger`
   - `escrow_release_requests`
   - `payout_transactions`
   - `webhook_events`
   - `payment_audit_logs`
   - `escrow_provider_config`
5. Klik **Deploy → Manage Deployments → Edit → New Version → Deploy** agar perubahan `code.gs` aktif.
6. Pastikan akses browser `UPSERT_TABLE` kini secara otomatis menolak penulisan ke 8 tabel ledger keuangan (hanya server Vercel dengan `INTERNAL_GAS_SHARED_SECRET` yang dapat memperbaruinya).

---

## 5. Cara Uji Midtrans Sandbox End-to-End

1. Pastikan `MIDTRANS_IS_PRODUCTION=false` serta `MIDTRANS_MERCHANT_ID`, `MIDTRANS_CLIENT_KEY`, dan `MIDTRANS_SERVER_KEY` sudah terpasang di Vercel.
2. Buka aplikasi → buat 1 proyek & kontrak manual → masuk ke menu **Escrow Smart Contract**.
3. Klik **Bayar Dana Proyek (Midtrans Snap)** → pilih metode (QRIS / Virtual Account / E-Wallet) → klik **Lanjutkan ke Midtrans Snap**.
4. Popup **Midtrans Snap Sandbox** akan terbuka menggunakan `snapToken` asli dari server.
5. Gunakan **Midtrans Payment Simulator** (`https://simulator.sandbox.midtrans.com/`) untuk membayar nomor VA / QRIS yang muncul.
6. Midtrans akan mengirim webhook ke `POST /api/midtrans/notification`. Server akan:
   - Memverifikasi `SHA-512(order_id + status_code + gross_amount + MIDTRANS_SERVER_KEY)`.
   - Memvalidasi `merchant_id`, `gross_amount`, dan `order_id`.
   - Mencatat event di `webhook_events` secara idempotent.
   - Mengubah `payment_status` menjadi `PAID` (`Pembayaran Berhasil`).
   - Membiarkan `custody_status` tetap jujur (`NOT_CONFIGURED` jika `ESCROW_PROVIDER_ENABLED=false`, atau `AWAITING_PROVIDER_CONFIRMATION` / `HELD_CONFIRMED` sesuai konfirmasi resmi Mitra Escrow).
7. Klik **Cek Status Transaksi** (`GET /api/midtrans/status`) untuk memverifikasi sinkronisasi ulang dari Midtrans Status API.

---

## 6. Checklist Aktivasi Production & Mitra Escrow/Payout

Jangan aktifkan mode Production sebelum seluruh butir berikut selesai:

- [ ] Verifikasi legalitas & akun Midtrans Production selesai, lalu ganti kredensial ke Production (`MIDTRANS_IS_PRODUCTION=true`).
- [ ] Perjanjian kerjasama & kredensial API **Mitra Escrow / Bank Penahan Dana berizin** selesai (`ESCROW_PROVIDER_ENABLED=true`, `ESCROW_PROVIDER_API_URL`, `ESCROW_PROVIDER_API_KEY`).
- [ ] Akun **Payout / Disbursement Provider** terpisah (mis. Midtrans Iris / Bank API) telah disetujui dan `PAYOUT_API_KEY` (berbeda dari `MIDTRANS_SERVER_KEY`) telah teruji (`PAYOUT_PROVIDER_ENABLED=true`, `PAYOUT_SANDBOX_MODE=false`).
- [ ] Rekening bank kontraktor telah diverifikasi di profil pengguna (tidak hardcoded di source code dan berbeda dari rekening penyetor).
- [ ] Seluruh pengujian webhook duplikat, pembatalan, kadaluarsa, sengketa aktif, dan audit trail lolos di Sandbox.
