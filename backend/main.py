import base64
import io
import os
import shutil
import uuid
from datetime import datetime
from pathlib import Path
from typing import Optional

import aiohttp
from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, Field

from .ai_engine import (
    gemini_compose_holding_product,
    gemini_generate_smart_script,
    gemini_poll_veo_operation,
    gemini_start_veo_video,
    gemini_test_key,
    generate_affiliate_script,
    synthesize_dubbing_audio,
)
from .auth import create_access_token, get_current_user, hash_password, require_admin, verify_password
from .config import FACES_DIR, FRONTEND_DIR, IS_VERCEL, PRODUCTS_DIR, UPLOADS_DIR, VIDEO_BASE_TOKEN_COST
from .database import get_db, init_db

app = FastAPI(
    title="CuanKilat AI — Affiliate & Ads Video Studio API",
    version="1.0.0",
    description="Backend API untuk pembuatan konten video produk AI (Avatar Wajah, Foto Produk, AI Dubbing, Sistem Token & Langganan Admin).",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup():
    init_db()


# Ensure database and sample assets are initialized (important for serverless cold starts like Vercel)
init_db()

# Serve uploaded images & generated dubbing audio
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")


# ===================== Pydantic Schemas =====================

class RegisterPayload(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    email: str = Field(..., min_length=5, max_length=120)
    password: str = Field(..., min_length=6, max_length=100)
    business_name: str = ""


class LoginPayload(BaseModel):
    email: str
    password: str


class SubscriptionRequestPayload(BaseModel):
    package_id: int
    payment_method: str = "Transfer Bank / QRIS"
    payment_note: str = ""


class ReviewSubscriptionPayload(BaseModel):
    admin_note: str = ""


class GrantTokenPayload(BaseModel):
    amount: int
    description: str = "Penambahan token manual oleh Admin"


class UpdateUserRolePayload(BaseModel):
    role: str = Field(..., pattern="^(admin|user)$")


class UpdateUserStatusPayload(BaseModel):
    is_active: bool


class AISettingsPayload(BaseModel):
    gemini_api_key: str = ""
    enable_veo: bool = True
    veo_model: str = "veo-2.0-generate-001"


class PackageCreatePayload(BaseModel):
    name: str = Field(..., min_length=2)
    description: str = ""
    tokens: int = Field(..., gt=0)
    price_idr: int = Field(..., ge=0)
    badge: str = ""


class VoiceCreatePayload(BaseModel):
    code: str = Field(..., min_length=3)
    name: str = Field(..., min_length=2)
    language: str = "id-ID"
    gender: str = "Female"
    style: str = ""
    default_rate: str = "+0%"
    default_pitch: str = "+0Hz"


class ScriptGenPayload(BaseModel):
    product_id: Optional[int] = None
    product_name: str = ""
    usp: str = ""
    price_label: str = ""
    tone: str = "ugc"
    cta_text: str = "Klik keranjang kuning sekarang sebelum promo habis!"


class DubbingPreviewPayload(BaseModel):
    script: str = Field(..., min_length=5, max_length=1500)
    voice_code: str = "id-ID-GadisNeural"
    rate: str = "+0%"
    pitch: str = "+0Hz"


class VideoCreatePayload(BaseModel):
    title: str = Field(..., min_length=2, max_length=150)
    face_id: int
    product_id: int
    voice_code: str = "id-ID-GadisNeural"
    rate: str = "+0%"
    pitch: str = "+0Hz"
    script: str = Field(..., min_length=5, max_length=2000)
    aspect_ratio: str = "9:16"
    cta_text: str = "Cek Keranjang Kuning Sekarang!"


# ===================== Helpers =====================

ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}


def _get_ai_settings() -> dict:
    with get_db() as conn:
        rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    kv = {r["key"]: r["value"] for r in rows}
    api_key = kv.get("gemini_api_key") or os.environ.get("GEMINI_API_KEY", "")
    enable_veo = kv.get("enable_veo", "true").lower() != "false"
    veo_model = kv.get("veo_model") or "veo-2.0-generate-001"
    return {
        "gemini_api_key": api_key.strip(),
        "enable_veo": enable_veo,
        "veo_model": veo_model,
    }


def _save_upload_image(upload: UploadFile, dest_dir: Path, prefix: str) -> str:
    ext = Path(upload.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(status_code=400, detail="Format gambar harus JPG, PNG, WEBP, atau GIF.")
    raw_bytes = upload.file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="File gambar kosong.")

    # On Vercel serverless, store compressed JPEG data URL so images never 404 across cold instances
    if IS_VERCEL:
        try:
            img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
            img.thumbnail((800, 800))
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=82)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return f"data:image/jpeg;base64,{b64}"
        except Exception:
            b64 = base64.b64encode(raw_bytes).decode("ascii")
            return f"data:image/png;base64,{b64}"

    filename = f"{prefix}_{uuid.uuid4().hex[:12]}{ext}"
    dest = dest_dir / filename
    dest.write_bytes(raw_bytes)
    rel_folder = dest_dir.name
    return f"/uploads/{rel_folder}/{filename}"


# ===================== Auth Endpoints =====================

@app.post("/api/auth/register")
def register(payload: RegisterPayload):
    email = payload.email.strip().lower()
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail="Email sudah terdaftar. Silakan login.")
        cur = conn.execute(
            """INSERT INTO users (name, email, password_hash, business_name, role, token_balance, is_active, created_at)
               VALUES (?, ?, ?, ?, 'user', 0, 1, ?)""",
            (payload.name.strip(), email, hash_password(payload.password), payload.business_name.strip(), now),
        )
        user_id = cur.lastrowid
        user = dict(
            conn.execute(
                "SELECT id, name, email, business_name, role, token_balance, is_active, created_at FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
        )
    token = create_access_token(user["id"], user["email"], user["role"])
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.post("/api/auth/login")
def login(payload: LoginPayload):
    email = payload.email.strip().lower()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Email atau password salah.")
    if not row["is_active"]:
        raise HTTPException(status_code=403, detail="Akun Anda sedang dinonaktifkan oleh Admin.")
    user = {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "business_name": row["business_name"],
        "role": row["role"],
        "token_balance": row["token_balance"],
        "is_active": row["is_active"],
        "created_at": row["created_at"],
    }
    token = create_access_token(user["id"], user["email"], user["role"])
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.get("/api/auth/me")
def me(user: dict = Depends(get_current_user)):
    ai_cfg = _get_ai_settings()
    return {
        "user": user,
        "video_token_cost": VIDEO_BASE_TOKEN_COST,
        "gemini_enabled": bool(ai_cfg["gemini_api_key"]),
        "veo_enabled": bool(ai_cfg["gemini_api_key"] and ai_cfg["enable_veo"]),
    }


# ===================== Public / Shared Assets =====================

@app.get("/api/assets/faces")
def list_faces(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute(
            """SELECT f.*, u.name AS uploader_name
               FROM face_avatars f
               LEFT JOIN users u ON u.id = f.uploaded_by
               WHERE f.is_active = 1 AND (f.is_public = 1 OR f.uploaded_by = ?)
               ORDER BY f.id DESC""",
            (user["id"],),
        ).fetchall()
    return {"items": [dict(r) for r in rows]}


@app.get("/api/assets/products")
def list_products(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute(
            """SELECT p.*, u.name AS uploader_name
               FROM products p
               LEFT JOIN users u ON u.id = p.uploaded_by
               WHERE p.is_active = 1 AND (p.is_public = 1 OR p.uploaded_by = ?)
               ORDER BY p.id DESC""",
            (user["id"],),
        ).fetchall()
    return {"items": [dict(r) for r in rows]}


@app.get("/api/assets/voices")
def list_voices(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM voice_presets WHERE is_active = 1 ORDER BY id ASC"
        ).fetchall()
    return {"items": [dict(r) for r in rows]}


# ===================== Token Packages & Subscriptions =====================

@app.get("/api/packages")
def list_packages():
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM token_packages WHERE is_active = 1 ORDER BY price_idr ASC"
        ).fetchall()
    return {"items": [dict(r) for r in rows], "video_token_cost": VIDEO_BASE_TOKEN_COST}


@app.post("/api/subscriptions/request")
def create_subscription_request(payload: SubscriptionRequestPayload, user: dict = Depends(get_current_user)):
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        pkg = conn.execute(
            "SELECT * FROM token_packages WHERE id = ? AND is_active = 1",
            (payload.package_id,),
        ).fetchone()
        if not pkg:
            raise HTTPException(status_code=404, detail="Paket token tidak ditemukan.")
        cur = conn.execute(
            """INSERT INTO subscription_requests
               (user_id, package_id, package_name, tokens_requested, price_idr, payment_method, payment_note, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)""",
            (
                user["id"],
                pkg["id"],
                pkg["name"],
                pkg["tokens"],
                pkg["price_idr"],
                payload.payment_method.strip() or "Transfer Bank / QRIS",
                payload.payment_note.strip(),
                now,
            ),
        )
        req_row = dict(conn.execute("SELECT * FROM subscription_requests WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {
        "message": "Permintaan langganan token berhasil dikirim! Menunggu persetujuan Admin.",
        "request": req_row,
    }


@app.get("/api/subscriptions/me")
def my_subscriptions(user: dict = Depends(get_current_user)):
    with get_db() as conn:
        reqs = conn.execute(
            "SELECT * FROM subscription_requests WHERE user_id = ? ORDER BY id DESC",
            (user["id"],),
        ).fetchall()
        txs = conn.execute(
            "SELECT * FROM token_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 50",
            (user["id"],),
        ).fetchall()
    return {
        "token_balance": user["token_balance"],
        "requests": [dict(r) for r in reqs],
        "transactions": [dict(t) for t in txs],
    }


# ===================== Creator Studio (Upload, AI Script, Dubbing, Video) =====================

@app.post("/api/studio/upload-face")
def studio_upload_face(
    image: UploadFile = File(...),
    name: str = Form("Foto Wajah Saya"),
    gender: str = Form("Female"),
    style: str = Form("Custom Upload"),
    user: dict = Depends(get_current_user),
):
    image_url = _save_upload_image(image, FACES_DIR, "user_face")
    now = datetime.utcnow().isoformat()
    clean_name = (name or "").strip() or "Foto Wajah Saya"
    with get_db() as conn:
        cur = conn.execute(
            """INSERT INTO face_avatars (name, gender, style, image_url, uploaded_by, is_public, is_active, created_at)
               VALUES (?, ?, ?, ?, ?, 0, 1, ?)""",
            (clean_name, gender.strip(), style.strip(), image_url, user["id"], now),
        )
        row = dict(conn.execute("SELECT * FROM face_avatars WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {"message": "Foto wajah Anda berhasil diupload!", "item": row}


@app.post("/api/studio/upload-product")
def studio_upload_product(
    image: UploadFile = File(...),
    name: str = Form("Produk Saya"),
    category: str = Form("Produk Pilihan"),
    price_label: str = Form(""),
    usp: str = Form(""),
    user: dict = Depends(get_current_user),
):
    image_url = _save_upload_image(image, PRODUCTS_DIR, "user_prod")
    now = datetime.utcnow().isoformat()
    clean_name = (name or "").strip() or "Produk Saya"
    with get_db() as conn:
        cur = conn.execute(
            """INSERT INTO products (name, category, price_label, usp, affiliate_url, image_url, uploaded_by, is_public, is_active, created_at)
               VALUES (?, ?, ?, ?, '', ?, ?, 0, 1, ?)""",
            (clean_name, category.strip(), price_label.strip(), usp.strip(), image_url, user["id"], now),
        )
        row = dict(conn.execute("SELECT * FROM products WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {"message": "Foto produk Anda berhasil diupload!", "item": row}


@app.post("/api/studio/generate-script")
async def studio_generate_script(payload: ScriptGenPayload, user: dict = Depends(get_current_user)):
    prod_name = payload.product_name
    usp = payload.usp
    price_label = payload.price_label
    prod_img_url = ""
    if payload.product_id:
        with get_db() as conn:
            prod = conn.execute("SELECT * FROM products WHERE id = ?", (payload.product_id,)).fetchone()
            if prod:
                prod_name = prod_name or prod["name"]
                usp = usp or prod["usp"]
                price_label = price_label or prod["price_label"]
                prod_img_url = prod["image_url"] or ""

    ai_cfg = _get_ai_settings()
    if ai_cfg["gemini_api_key"]:
        smart_script = await gemini_generate_smart_script(
            api_key=ai_cfg["gemini_api_key"],
            product_image_url=prod_img_url,
            product_name=prod_name,
            usp=usp,
            price_label=price_label,
            tone=payload.tone,
            cta_text=payload.cta_text,
        )
        if smart_script:
            return {"script": smart_script, "engine": "gemini_vision"}

    script = generate_affiliate_script(
        product_name=prod_name,
        usp=usp,
        price_label=price_label,
        tone=payload.tone,
        cta_text=payload.cta_text,
    )
    return {"script": script, "engine": "template"}


@app.post("/api/studio/preview-dubbing")
async def studio_preview_dubbing(payload: DubbingPreviewPayload, user: dict = Depends(get_current_user)):
    audio_url, engine_status = await synthesize_dubbing_audio(
        text=payload.script,
        voice_code=payload.voice_code,
        rate=payload.rate,
        pitch=payload.pitch,
    )
    return {"audio_url": audio_url, "engine": engine_status}


@app.post("/api/studio/videos")
async def studio_create_video(payload: VideoCreatePayload, user: dict = Depends(get_current_user)):
    cost = VIDEO_BASE_TOKEN_COST
    with get_db() as conn:
        fresh_user = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        if fresh_user["token_balance"] < cost:
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail=f"Token tidak mencukupi! Dibutuhkan {cost} token untuk membuat video AI (Saldo Anda: {fresh_user['token_balance']} token). Silakan ajukan langganan token ke Admin.",
            )
        face = conn.execute("SELECT * FROM face_avatars WHERE id = ? AND is_active = 1", (payload.face_id,)).fetchone()
        if not face:
            raise HTTPException(status_code=404, detail="Foto wajah AI tidak ditemukan.")
        product = conn.execute("SELECT * FROM products WHERE id = ? AND is_active = 1", (payload.product_id,)).fetchone()
        if not product:
            raise HTTPException(status_code=404, detail="Foto produk tidak ditemukan.")

    # 1. Synthesize real Indonesian AI dubbing audio
    audio_url, engine_status = await synthesize_dubbing_audio(
        text=payload.script,
        voice_code=payload.voice_code,
        rate=payload.rate,
        pitch=payload.pitch,
    )

    # 2. Realistic Gemini AI Pipeline (Nano Banana 'Holding Product' + Veo Video)
    ai_cfg = _get_ai_settings()
    composite_image_url = ""
    veo_operation = ""
    render_mode = "canvas"
    ai_pipeline_note = "canvas_mode"

    if ai_cfg["gemini_api_key"]:
        comp_url, comp_bytes, comp_status = await gemini_compose_holding_product(
            api_key=ai_cfg["gemini_api_key"],
            face_image_url=face["image_url"],
            product_image_url=product["image_url"],
            product_name=product["name"],
            aspect_ratio=payload.aspect_ratio,
        )
        if comp_url:
            composite_image_url = comp_url
            render_mode = "gemini_photo"
            ai_pipeline_note = comp_status
            if ai_cfg["enable_veo"] and comp_bytes:
                op_name, veo_status = await gemini_start_veo_video(
                    api_key=ai_cfg["gemini_api_key"],
                    composite_bytes=comp_bytes,
                    product_name=product["name"],
                    aspect_ratio=payload.aspect_ratio,
                    veo_model=ai_cfg["veo_model"],
                )
                if op_name:
                    veo_operation = op_name
                    render_mode = "veo_processing"
                    ai_pipeline_note = f"{comp_status} + {veo_status}"
                else:
                    ai_pipeline_note = f"{comp_status} ({veo_status})"
        else:
            ai_pipeline_note = comp_status

    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        fresh_user = conn.execute("SELECT token_balance FROM users WHERE id = ?", (user["id"],)).fetchone()
        if fresh_user["token_balance"] < cost:
            raise HTTPException(status_code=402, detail="Saldo token tidak mencukupi.")
        new_balance = fresh_user["token_balance"] - cost
        conn.execute("UPDATE users SET token_balance = ? WHERE id = ?", (new_balance, user["id"]))
        conn.execute(
            """INSERT INTO token_transactions (user_id, amount, type, description, balance_after, created_by, created_at)
               VALUES (?, ?, 'debit', ?, ?, ?, ?)""",
            (user["id"], -cost, f"Generate Video AI: {payload.title.strip()}", new_balance, user["id"], now),
        )
        cur = conn.execute(
            """INSERT INTO video_projects
               (user_id, title, face_id, product_id, voice_code, script, aspect_ratio, cta_text, audio_url,
                composite_image_url, video_url, veo_operation, render_mode, tokens_used, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, 'ready', ?)""",
            (
                user["id"],
                payload.title.strip(),
                payload.face_id,
                payload.product_id,
                payload.voice_code,
                payload.script.strip(),
                payload.aspect_ratio,
                payload.cta_text.strip(),
                audio_url,
                composite_image_url,
                veo_operation,
                render_mode,
                cost,
                now,
            ),
        )
        video_id = cur.lastrowid
        project = dict(
            conn.execute(
                """SELECT v.*,
                          f.name AS face_name, f.image_url AS face_image_url,
                          p.name AS product_name, p.image_url AS product_image_url, p.price_label AS product_price, p.category AS product_category
                   FROM video_projects v
                   LEFT JOIN face_avatars f ON f.id = v.face_id
                   LEFT JOIN products p ON p.id = v.product_id
                   WHERE v.id = ?""",
                (video_id,),
            ).fetchone()
        )

    return {
        "message": "Video konten produk AI berhasil dibuat!",
        "project": project,
        "token_balance": new_balance,
        "dubbing_engine": engine_status,
        "ai_pipeline": ai_pipeline_note,
    }


@app.get("/api/studio/videos/{video_id}/veo-status")
async def studio_poll_veo_status(video_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM video_projects WHERE id = ?", (video_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Video tidak ditemukan.")
    if row["user_id"] != user["id"] and user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Akses ditolak.")

    if row["render_mode"] == "veo_ready" and row["video_url"]:
        return {"done": True, "render_mode": "veo_ready", "mp4_stream_url": f"/api/studio/videos/{video_id}/mp4"}

    if not row["veo_operation"]:
        return {"done": True, "render_mode": row["render_mode"], "mp4_stream_url": ""}

    ai_cfg = _get_ai_settings()
    poll = await gemini_poll_veo_operation(ai_cfg["gemini_api_key"], row["veo_operation"])
    if not poll["done"]:
        return {"done": False, "render_mode": "veo_processing", "mp4_stream_url": ""}

    if poll["video_uri"]:
        with get_db() as conn:
            conn.execute(
                "UPDATE video_projects SET video_url = ?, render_mode = 'veo_ready' WHERE id = ?",
                (poll["video_uri"], video_id),
            )
        return {"done": True, "render_mode": "veo_ready", "mp4_stream_url": f"/api/studio/videos/{video_id}/mp4"}

    # Veo finished with error -> gracefully keep the photorealistic Gemini composite photo mode
    with get_db() as conn:
        conn.execute("UPDATE video_projects SET render_mode = 'gemini_photo' WHERE id = ?", (video_id,))
    return {"done": True, "render_mode": "gemini_photo", "mp4_stream_url": "", "error": poll.get("error", "")}


@app.get("/api/studio/videos/{video_id}/mp4")
async def studio_stream_veo_mp4(video_id: int, token: Optional[str] = None):
    """Stream generated Google Veo MP4 securely without exposing GEMINI_API_KEY to the client."""
    with get_db() as conn:
        row = conn.execute("SELECT video_url FROM video_projects WHERE id = ?", (video_id,)).fetchone()
    if not row or not row["video_url"]:
        raise HTTPException(status_code=404, detail="File video Veo belum tersedia.")
    ai_cfg = _get_ai_settings()
    if not ai_cfg["gemini_api_key"]:
        raise HTTPException(status_code=400, detail="GEMINI_API_KEY belum dikonfigurasi.")

    target_url = row["video_url"]
    sep = "&" if "?" in target_url else "?"
    signed_url = f"{target_url}{sep}key={ai_cfg['gemini_api_key']}"

    async def iter_video():
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=120)) as session:
            async with session.get(signed_url) as resp:
                if resp.status != 200:
                    raise HTTPException(status_code=502, detail="Gagal mengambil stream video dari Google Veo.")
                async for chunk in resp.content.iter_chunked(65536):
                    yield chunk

    return StreamingResponse(iter_video(), media_type="video/mp4")


@app.get("/api/studio/videos")
def list_videos(all: bool = False, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        if all and user["role"] == "admin":
            rows = conn.execute(
                """SELECT v.*, u.name AS creator_name, u.email AS creator_email,
                          f.name AS face_name, f.image_url AS face_image_url,
                          p.name AS product_name, p.image_url AS product_image_url, p.price_label AS product_price, p.category AS product_category
                   FROM video_projects v
                   LEFT JOIN users u ON u.id = v.user_id
                   LEFT JOIN face_avatars f ON f.id = v.face_id
                   LEFT JOIN products p ON p.id = v.product_id
                   ORDER BY v.id DESC"""
            ).fetchall()
        else:
            rows = conn.execute(
                """SELECT v.*,
                          f.name AS face_name, f.image_url AS face_image_url,
                          p.name AS product_name, p.image_url AS product_image_url, p.price_label AS product_price, p.category AS product_category
                   FROM video_projects v
                   LEFT JOIN face_avatars f ON f.id = v.face_id
                   LEFT JOIN products p ON p.id = v.product_id
                   WHERE v.user_id = ?
                   ORDER BY v.id DESC""",
                (user["id"],),
            ).fetchall()
    return {"items": [dict(r) for r in rows]}


@app.delete("/api/studio/videos/{video_id}")
def delete_video(video_id: int, user: dict = Depends(get_current_user)):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM video_projects WHERE id = ?", (video_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Video tidak ditemukan.")
        if row["user_id"] != user["id"] and user["role"] != "admin":
            raise HTTPException(status_code=403, detail="Tidak diizinkan menghapus video ini.")
        conn.execute("DELETE FROM video_projects WHERE id = ?", (video_id,))
    return {"message": "Video berhasil dihapus."}


# ===================== Admin Dashboard Endpoints =====================

@app.get("/api/admin/overview")
def admin_overview(admin: dict = Depends(require_admin)):
    with get_db() as conn:
        total_users = conn.execute("SELECT COUNT(*) AS c FROM users WHERE role = 'user'").fetchone()["c"]
        pending_subs = conn.execute("SELECT COUNT(*) AS c FROM subscription_requests WHERE status = 'pending'").fetchone()["c"]
        total_videos = conn.execute("SELECT COUNT(*) AS c FROM video_projects").fetchone()["c"]
        total_faces = conn.execute("SELECT COUNT(*) AS c FROM face_avatars WHERE is_active = 1").fetchone()["c"]
        total_products = conn.execute("SELECT COUNT(*) AS c FROM products WHERE is_active = 1").fetchone()["c"]
        total_tokens_users = conn.execute("SELECT COALESCE(SUM(token_balance), 0) AS s FROM users WHERE role = 'user'").fetchone()["s"]
        total_revenue = conn.execute(
            "SELECT COALESCE(SUM(price_idr), 0) AS s FROM subscription_requests WHERE status = 'approved'"
        ).fetchone()["s"]
    return {
        "total_users": total_users,
        "pending_subscriptions": pending_subs,
        "total_videos": total_videos,
        "total_faces": total_faces,
        "total_products": total_products,
        "total_tokens_users": total_tokens_users,
        "total_revenue_idr": total_revenue,
    }


@app.post("/api/admin/faces")
def admin_upload_face(
    name: str = Form(...),
    gender: str = Form("Female"),
    style: str = Form("UGC Reviewer"),
    image: UploadFile = File(...),
    admin: dict = Depends(require_admin),
):
    image_url = _save_upload_image(image, FACES_DIR, "face")
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """INSERT INTO face_avatars (name, gender, style, image_url, uploaded_by, is_public, is_active, created_at)
               VALUES (?, ?, ?, ?, ?, 1, 1, ?)""",
            (name.strip(), gender.strip(), style.strip(), image_url, admin["id"], now),
        )
        row = dict(conn.execute("SELECT * FROM face_avatars WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {"message": "Foto wajah AI berhasil diupload!", "item": row}


@app.delete("/api/admin/faces/{face_id}")
def admin_delete_face(face_id: int, admin: dict = Depends(require_admin)):
    with get_db() as conn:
        conn.execute("UPDATE face_avatars SET is_active = 0 WHERE id = ?", (face_id,))
    return {"message": "Foto wajah AI berhasil dihapus."}


@app.post("/api/admin/products")
def admin_upload_product(
    name: str = Form(...),
    category: str = Form("Skincare"),
    price_label: str = Form(""),
    usp: str = Form(""),
    affiliate_url: str = Form(""),
    image: UploadFile = File(...),
    admin: dict = Depends(require_admin),
):
    image_url = _save_upload_image(image, PRODUCTS_DIR, "prod")
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """INSERT INTO products (name, category, price_label, usp, affiliate_url, image_url, uploaded_by, is_public, is_active, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)""",
            (name.strip(), category.strip(), price_label.strip(), usp.strip(), affiliate_url.strip(), image_url, admin["id"], now),
        )
        row = dict(conn.execute("SELECT * FROM products WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {"message": "Foto produk berhasil diupload!", "item": row}


@app.delete("/api/admin/products/{product_id}")
def admin_delete_product(product_id: int, admin: dict = Depends(require_admin)):
    with get_db() as conn:
        conn.execute("UPDATE products SET is_active = 0 WHERE id = ?", (product_id,))
    return {"message": "Produk berhasil dihapus."}


@app.post("/api/admin/voices")
def admin_add_voice(payload: VoiceCreatePayload, admin: dict = Depends(require_admin)):
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        existing = conn.execute("SELECT id FROM voice_presets WHERE code = ?", (payload.code.strip(),)).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail="Kode suara AI sudah ada.")
        cur = conn.execute(
            """INSERT INTO voice_presets (code, name, language, gender, style, default_rate, default_pitch, is_active, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)""",
            (
                payload.code.strip(),
                payload.name.strip(),
                payload.language.strip(),
                payload.gender.strip(),
                payload.style.strip(),
                payload.default_rate.strip(),
                payload.default_pitch.strip(),
                now,
            ),
        )
        row = dict(conn.execute("SELECT * FROM voice_presets WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {"message": "Preset suara AI Dubbing ditambahkan!", "item": row}


@app.delete("/api/admin/voices/{voice_id}")
def admin_delete_voice(voice_id: int, admin: dict = Depends(require_admin)):
    with get_db() as conn:
        conn.execute("UPDATE voice_presets SET is_active = 0 WHERE id = ?", (voice_id,))
    return {"message": "Preset suara dihapus."}


@app.get("/api/admin/subscriptions")
def admin_list_subscriptions(status_filter: Optional[str] = None, admin: dict = Depends(require_admin)):
    with get_db() as conn:
        if status_filter in ("pending", "approved", "rejected"):
            rows = conn.execute(
                """SELECT sr.*, u.name AS user_name, u.email AS user_email, u.business_name
                   FROM subscription_requests sr
                   JOIN users u ON u.id = sr.user_id
                   WHERE sr.status = ?
                   ORDER BY sr.id DESC""",
                (status_filter,),
            ).fetchall()
        else:
            rows = conn.execute(
                """SELECT sr.*, u.name AS user_name, u.email AS user_email, u.business_name
                   FROM subscription_requests sr
                   JOIN users u ON u.id = sr.user_id
                   ORDER BY CASE sr.status WHEN 'pending' THEN 0 ELSE 1 END, sr.id DESC"""
            ).fetchall()
    return {"items": [dict(r) for r in rows]}


@app.post("/api/admin/subscriptions/{req_id}/approve")
def admin_approve_subscription(req_id: int, payload: ReviewSubscriptionPayload, admin: dict = Depends(require_admin)):
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        sr = conn.execute("SELECT * FROM subscription_requests WHERE id = ?", (req_id,)).fetchone()
        if not sr:
            raise HTTPException(status_code=404, detail="Permintaan langganan tidak ditemukan.")
        if sr["status"] != "pending":
            raise HTTPException(status_code=400, detail=f"Permintaan ini sudah berstatus '{sr['status']}'.")
        user_row = conn.execute("SELECT token_balance FROM users WHERE id = ?", (sr["user_id"],)).fetchone()
        new_balance = user_row["token_balance"] + sr["tokens_requested"]

        conn.execute("UPDATE users SET token_balance = ? WHERE id = ?", (new_balance, sr["user_id"]))
        conn.execute(
            """UPDATE subscription_requests
               SET status = 'approved', admin_note = ?, reviewed_by = ?, reviewed_at = ?
               WHERE id = ?""",
            (payload.admin_note.strip() or "Disetujui oleh Admin", admin["id"], now, req_id),
        )
        conn.execute(
            """INSERT INTO token_transactions (user_id, amount, type, description, balance_after, created_by, created_at)
               VALUES (?, ?, 'credit', ?, ?, ?, ?)""",
            (
                sr["user_id"],
                sr["tokens_requested"],
                f"Langganan Paket {sr['package_name']} disetujui Admin",
                new_balance,
                admin["id"],
                now,
            ),
        )
    return {"message": f"Langganan disetujui! +{sr['tokens_requested']} token ditambahkan.", "new_balance": new_balance}


@app.post("/api/admin/subscriptions/{req_id}/reject")
def admin_reject_subscription(req_id: int, payload: ReviewSubscriptionPayload, admin: dict = Depends(require_admin)):
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        sr = conn.execute("SELECT * FROM subscription_requests WHERE id = ?", (req_id,)).fetchone()
        if not sr:
            raise HTTPException(status_code=404, detail="Permintaan langganan tidak ditemukan.")
        if sr["status"] != "pending":
            raise HTTPException(status_code=400, detail=f"Permintaan ini sudah berstatus '{sr['status']}'.")
        conn.execute(
            """UPDATE subscription_requests
               SET status = 'rejected', admin_note = ?, reviewed_by = ?, reviewed_at = ?
               WHERE id = ?""",
            (payload.admin_note.strip() or "Ditolak oleh Admin", admin["id"], now, req_id),
        )
    return {"message": "Permintaan langganan ditolak."}


@app.get("/api/admin/users")
def admin_list_users(admin: dict = Depends(require_admin)):
    with get_db() as conn:
        rows = conn.execute(
            """SELECT u.id, u.name, u.email, u.business_name, u.role, u.token_balance, u.is_active, u.created_at,
                      (SELECT COUNT(*) FROM video_projects v WHERE v.user_id = u.id) AS video_count,
                      (SELECT COUNT(*) FROM subscription_requests sr WHERE sr.user_id = u.id AND sr.status = 'pending') AS pending_subs
               FROM users u
               ORDER BY u.id DESC"""
        ).fetchall()
    return {"items": [dict(r) for r in rows]}


@app.patch("/api/admin/users/{user_id}/role")
def admin_update_user_role(user_id: int, payload: UpdateUserRolePayload, admin: dict = Depends(require_admin)):
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="Tidak dapat mengubah role akun Anda sendiri.")
    with get_db() as conn:
        u = conn.execute("SELECT id, name FROM users WHERE id = ?", (user_id,)).fetchone()
        if not u:
            raise HTTPException(status_code=404, detail="User tidak ditemukan.")
        conn.execute("UPDATE users SET role = ? WHERE id = ?", (payload.role, user_id))
    label = "Admin" if payload.role == "admin" else "User Luar (Creator)"
    return {"message": f"Role {u['name']} diubah menjadi {label}."}


@app.patch("/api/admin/users/{user_id}/status")
def admin_update_user_status(user_id: int, payload: UpdateUserStatusPayload, admin: dict = Depends(require_admin)):
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="Tidak dapat menonaktifkan akun Anda sendiri.")
    with get_db() as conn:
        u = conn.execute("SELECT id, name FROM users WHERE id = ?", (user_id,)).fetchone()
        if not u:
            raise HTTPException(status_code=404, detail="User tidak ditemukan.")
        conn.execute("UPDATE users SET is_active = ? WHERE id = ?", (1 if payload.is_active else 0, user_id))
    st_label = "diaktifkan" if payload.is_active else "dinonaktifkan"
    return {"message": f"Akun {u['name']} berhasil {st_label}."}


@app.post("/api/admin/users/{user_id}/grant-tokens")
def admin_grant_tokens(user_id: int, payload: GrantTokenPayload, admin: dict = Depends(require_admin)):
    if payload.amount == 0:
        raise HTTPException(status_code=400, detail="Jumlah token tidak boleh 0.")
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        u = conn.execute("SELECT id, name, token_balance FROM users WHERE id = ?", (user_id,)).fetchone()
        if not u:
            raise HTTPException(status_code=404, detail="User tidak ditemukan.")
        new_balance = max(0, u["token_balance"] + payload.amount)
        conn.execute("UPDATE users SET token_balance = ? WHERE id = ?", (new_balance, user_id))
        tx_type = "credit" if payload.amount > 0 else "debit"
        conn.execute(
            """INSERT INTO token_transactions (user_id, amount, type, description, balance_after, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (user_id, payload.amount, tx_type, payload.description.strip() or "Penyesuaian token Admin", new_balance, admin["id"], now),
        )
    return {"message": f"Saldo token {u['name']} diperbarui menjadi {new_balance} token.", "token_balance": new_balance}


@app.post("/api/admin/packages")
def admin_create_package(payload: PackageCreatePayload, admin: dict = Depends(require_admin)):
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """INSERT INTO token_packages (name, description, tokens, price_idr, badge, is_active, created_at)
               VALUES (?, ?, ?, ?, ?, 1, ?)""",
            (payload.name.strip(), payload.description.strip(), payload.tokens, payload.price_idr, payload.badge.strip(), now),
        )
        row = dict(conn.execute("SELECT * FROM token_packages WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {"message": "Paket token baru berhasil dibuat.", "item": row}


@app.delete("/api/admin/packages/{pkg_id}")
def admin_delete_package(pkg_id: int, admin: dict = Depends(require_admin)):
    with get_db() as conn:
        conn.execute("UPDATE token_packages SET is_active = 0 WHERE id = ?", (pkg_id,))
    return {"message": "Paket token dinonaktifkan."}


@app.get("/api/admin/ai-settings")
def admin_get_ai_settings(admin: dict = Depends(require_admin)):
    cfg = _get_ai_settings()
    key = cfg["gemini_api_key"]
    masked = f"{key[:6]}...{key[-4:]}" if len(key) > 12 else ("Terpasang" if key else "")
    return {
        "has_key": bool(key),
        "masked_key": masked,
        "from_env": bool(os.environ.get("GEMINI_API_KEY")),
        "enable_veo": cfg["enable_veo"],
        "veo_model": cfg["veo_model"],
    }


@app.post("/api/admin/ai-settings")
async def admin_save_ai_settings(payload: AISettingsPayload, admin: dict = Depends(require_admin)):
    now = datetime.utcnow().isoformat()
    key_to_save = payload.gemini_api_key.strip()
    if key_to_save:
        ok, msg = await gemini_test_key(key_to_save)
        if not ok:
            raise HTTPException(status_code=400, detail=f"Gemini API Key tidak valid: {msg}")

    with get_db() as conn:
        if key_to_save:
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES ('gemini_api_key', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                (key_to_save, now),
            )
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES ('enable_veo', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            ("true" if payload.enable_veo else "false", now),
        )
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES ('veo_model', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            (payload.veo_model.strip() or "veo-2.0-generate-001", now),
        )
    return {"message": "Pengaturan Google Gemini AI (Nano Banana + Veo) berhasil disimpan & aktif!"}


# ===================== Frontend SPA Serving =====================

@app.get("/")
@app.get("/api/index.py")
def serve_index():
    return FileResponse(str(FRONTEND_DIR / "index.html"))


app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")
