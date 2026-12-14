import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
IS_VERCEL = bool(os.environ.get("VERCEL"))
DATA_ROOT = Path("/tmp/cuankilat") if IS_VERCEL else BASE_DIR
DB_PATH = DATA_ROOT / "cuankilat.db"
UPLOADS_DIR = DATA_ROOT / "uploads"
FACES_DIR = UPLOADS_DIR / "faces"
PRODUCTS_DIR = UPLOADS_DIR / "products"
AUDIO_DIR = UPLOADS_DIR / "audio"
COMPOSITES_DIR = UPLOADS_DIR / "composites"
VIDEOS_DIR = UPLOADS_DIR / "videos"
FRONTEND_DIR = BASE_DIR / "frontend"

# Ensure upload folders exist
for d in (UPLOADS_DIR, FACES_DIR, PRODUCTS_DIR, AUDIO_DIR, COMPOSITES_DIR, VIDEOS_DIR):
    d.mkdir(parents=True, exist_ok=True)

# Security
SECRET_KEY = os.environ.get("CUANKILAT_SECRET_KEY", "cuankilat-super-secret-key-change-in-production-2026")
TOKEN_EXPIRY_HOURS = 72

# Token Pricing Config
VIDEO_BASE_TOKEN_COST = 10
DUBBING_PREVIEW_TOKEN_COST = 0  # Free preview so users can test voice before rendering

# Default Indonesian & English Neural AI Voices (Microsoft Edge TTS)
DEFAULT_VOICES = [
    {
        "code": "id-ID-GadisNeural",
        "name": "Gadis — UGC Affiliate Ramah",
        "language": "id-ID",
        "gender": "Female",
        "style": "Natural, ceria, cocok untuk review TikTok & Shopee Video",
        "default_rate": "+5%",
        "default_pitch": "+2Hz",
    },
    {
        "code": "id-ID-ArdiNeural",
        "name": "Ardi — Hard Selling & Tech Review",
        "language": "id-ID",
        "gender": "Male",
        "style": "Tegas, persuasif, cocok untuk iklan FB/IG Ads & gadget",
        "default_rate": "+8%",
        "default_pitch": "+0Hz",
    },
    {
        "code": "en-US-JennyNeural",
        "name": "Jenny — Global Brand Presenter",
        "language": "en-US",
        "gender": "Female",
        "style": "Warm, clear, great for international affiliate ads",
        "default_rate": "+0%",
        "default_pitch": "+0Hz",
    },
    {
        "code": "en-US-GuyNeural",
        "name": "Guy — High-Energy Ad Narrator",
        "language": "en-US",
        "gender": "Male",
        "style": "Energetic, punchy, great for product promos",
        "default_rate": "+5%",
        "default_pitch": "+0Hz",
    },
]
