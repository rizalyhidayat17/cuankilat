# CuanKilat AI — Studio Konten Produk Iklan & Affiliate

Aplikasi Full-Stack untuk pembuatan konten video produk berbasis AI (Foto Wajah AI, Foto Produk, Naskah Affiliate otomatis, AI Dubbing Neural Indonesia) dilengkapi **Admin Dashboard**, **Registrasi Pengguna**, dan **Sistem Langganan Token yang dikontrol Admin**.

## Rekomendasi Stack & Framework
- **Backend**: **Python 3.12 + FastAPI + Uvicorn** (standar industri untuk AI pipeline, mendukung async TTS/Video/Image API, dokumentasi OpenAPI otomatis di `/docs`)
- **Database**: **SQLite** (`cuankilat.db`, siap jalan tanpa konfigurasi, mudah dimigrasikan ke PostgreSQL untuk skala produksi)
- **AI Dubbing Engine**: **Microsoft Edge Neural TTS (`edge-tts`)** dengan suara natural Indonesia (`id-ID-GadisNeural`, `id-ID-ArdiNeural`) + fallback Web Speech API
- **Frontend**: **HTML5 + Tailwind CSS + Modular ES6 JavaScript + HTML5 Canvas Video Compositor & WebM Exporter**

## Cara Menjalankan
```powershell
.\venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```
Buka di browser:
- Aplikasi Utama: `http://127.0.0.1:8000`
- Dokumentasi API (Swagger): `http://127.0.0.1:8000/docs`

## Akun Demo Bawaan
- **Admin**: `admin@cuankilat.ai` / `admin123` (Akses penuh Admin Dashboard: upload foto wajah, upload foto produk, kelola suara AI dubbing, setujui langganan token & beri token user)
- **Creator (Pihak Luar)**: `creator@cuankilat.ai` / `creator123` (Dimulai dengan **0 Token** — wajib mengajukan langganan token ke Admin sebelum bisa generate video)

## Deploy ke Vercel
Proyek ini sudah dilengkapi `vercel.json` dan `api/index.py` (entrypoint ASGI FastAPI):
1. Import repository GitHub ini di [vercel.com/new](https://vercel.com/new).
2. Klik **Deploy** (Vercel otomatis mendeteksi Python + `requirements.txt` + `vercel.json`).
3. Tambahkan environment variable `CUANKILAT_SECRET_KEY` di pengaturan proyek Vercel untuk keamanan token JWT.

> **Catatan Serverless Vercel**: Saat berjalan di Vercel, SQLite & folder `uploads/` otomatis diarahkan ke `/tmp/cuankilat` (ephemeral/sementara saat instance sleep). Untuk produksi permanen di Vercel, disarankan menghubungkan database eksternal seperti **Supabase (PostgreSQL)** dan penyimpanan file seperti **Vercel Blob / Cloudinary / S3**.

