import base64
import io
import os
import uuid
from pathlib import Path
from typing import Optional, Tuple

import aiohttp
import edge_tts
from PIL import Image

from .config import AUDIO_DIR, COMPOSITES_DIR, IS_VERCEL, UPLOADS_DIR, VIDEOS_DIR

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"


def load_image_bytes(image_url: str) -> Tuple[Optional[bytes], str]:
    """Load raw image bytes and MIME type from either a data: URL or /uploads/... path."""
    if not image_url:
        return None, "image/jpeg"
    if image_url.startswith("data:"):
        try:
            header, b64_data = image_url.split(",", 1)
            mime = header.split(";")[0].replace("data:", "") or "image/jpeg"
            return base64.b64decode(b64_data), mime
        except Exception:
            return None, "image/jpeg"
    if image_url.startswith("/uploads/"):
        rel = image_url.replace("/uploads/", "", 1)
        path = UPLOADS_DIR / rel
        if path.exists():
            ext = path.suffix.lower()
            mime = "image/png" if ext == ".png" else ("image/webp" if ext == ".webp" else "image/jpeg")
            return path.read_bytes(), mime
    return None, "image/jpeg"


def _save_composite_bytes(raw_bytes: bytes) -> str:
    """Save generated composite image (data URL on Vercel, file locally)."""
    if IS_VERCEL:
        try:
            img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
            img.thumbnail((900, 1200))
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=85)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return f"data:image/jpeg;base64,{b64}"
        except Exception:
            b64 = base64.b64encode(raw_bytes).decode("ascii")
            return f"data:image/png;base64,{b64}"
    filename = f"comp_{uuid.uuid4().hex[:12]}.jpg"
    dest = COMPOSITES_DIR / filename
    try:
        img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        img.save(dest, format="JPEG", quality=90)
    except Exception:
        dest.write_bytes(raw_bytes)
    return f"/uploads/composites/{filename}"


def generate_affiliate_script(
    product_name: str,
    usp: str = "",
    price_label: str = "",
    tone: str = "ugc",
    cta_text: str = "Klik keranjang kuning sekarang sebelum promo habis!",
) -> str:
    """Fallback local template generator for Indonesian affiliate scripts."""
    product_name = (product_name or "Produk Unggulan Ini").strip()
    usp_clean = (usp or "kualitas premium dengan hasil nyata yang langsung terasa").strip()
    price_part = f" Harganya cuma {price_label} aja!" if price_label else ""

    if tone == "hardsell":
        return (
            f"Stop scroll dulu! Kamu wajib tau tentang {product_name}. "
            f"Dengan keunggulan {usp_clean}, produk ini udah jadi rebutan banyak orang.{price_part} "
            f"Stok promo terbatas banget hari ini. {cta_text}"
        )
    elif tone == "problem_solution":
        return (
            f"Capek udah coba berbagai cara tapi hasilnya gitu-gitu aja? "
            f"Kenalin nih, {product_name}! Solusi praktis karena punya {usp_clean}.{price_part} "
            f"Buktikan sendiri perubahannya sekarang juga. {cta_text}"
        )
    elif tone == "fomo":
        return (
            f"Gila sih, {product_name} lagi diskon gede-gedean hari ini! "
            f"Bayangin kamu bisa dapetin {usp_clean}.{price_part} "
            f"Jangan nunggu kehabisan baru nyesel. {cta_text}"
        )
    else:
        return (
            f"Jujur nyesel banget baru tau {product_name} sekarang! "
            f"Seriusan deh, aku paling suka karena {usp_clean}.{price_part} "
            f"Buat kamu yang lagi cari produk terbaik dan worth it banget, {cta_text}"
        )


async def gemini_generate_smart_script(
    api_key: str,
    product_image_url: str,
    product_name: str = "",
    usp: str = "",
    price_label: str = "",
    tone: str = "ugc",
    cta_text: str = "Klik keranjang kuning sekarang!",
) -> Optional[str]:
    """Use Gemini 2.5 Flash Vision to read the product photo and craft a natural Indonesian UGC ad script."""
    if not api_key:
        return None
    img_bytes, mime = load_image_bytes(product_image_url)
    tone_map = {
        "ugc": "gaya review jujur UGC TikTok/Shopee Video yang santai, natural, akrab, seperti teman merekomendasikan",
        "hardsell": "gaya hard selling iklan FB/IG Ads yang tegas, to-the-point, dan persuasif",
        "problem_solution": "gaya problem-solution (mulai dari masalah sehari-hari lalu tunjukkan produk sebagai solusi cepat)",
        "fomo": "gaya flash sale FOMO yang antusias dan menekankan promo terbatas",
    }
    prompt = (
        "Kamu adalah copywriter iklan affiliate Indonesia kelas dunia. "
        f"Lihat foto produk ini dan buat 1 naskah voiceover pendek (maksimal 45-55 kata, durasi baca ~12-18 detik) dalam Bahasa Indonesia dengan {tone_map.get(tone, tone_map['ugc'])}.\n"
        f"Info tambahan — Nama produk: {product_name or '(baca langsung dari label/foto produk)'}, "
        f"Harga: {price_label or '(jika tidak disebutkan, tidak usah sebut angka harga)'}, "
        f"Keunggulan: {usp or '(simpulkan manfaat utama dari tampilan produk di foto)'}.\n"
        f"Akhiri dengan ajakan: {cta_text}\n"
        "PENTING: Tulis HANYA teks naskah yang akan dibacakan suara dubbing, tanpa tanda kutip, tanpa emoji, tanpa keterangan adegan."
    )
    parts = [{"text": prompt}]
    if img_bytes:
        parts.append({"inlineData": {"mimeType": mime, "data": base64.b64encode(img_bytes).decode("ascii")}})

    url = f"{GEMINI_BASE_URL}/models/gemini-2.5-flash:generateContent?key={api_key}"
    payload = {"contents": [{"parts": parts}]}
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as session:
            async with session.post(url, json=payload) as resp:
                if resp.status != 200:
                    return None
                data = await resp.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
                return text.strip('"').strip("'")
    except Exception:
        return None


async def gemini_compose_holding_product(
    api_key: str,
    face_image_url: str,
    product_image_url: str,
    product_name: str = "",
    aspect_ratio: str = "9:16",
) -> Tuple[str, Optional[bytes], str]:
    """
    Use Google Gemini Image Generation (Nano Banana / gemini-2.5-flash-image) to create
    a photorealistic scene where the exact person is naturally holding and promoting the exact product.
    Returns (composite_image_url, raw_bytes, status_message).
    """
    if not api_key:
        return "", None, "no_gemini_key"

    face_bytes, face_mime = load_image_bytes(face_image_url)
    prod_bytes, prod_mime = load_image_bytes(product_image_url)
    if not face_bytes or not prod_bytes:
        return "", None, "missing_source_images"

    ratio_desc = {
        "9:16": "vertical 9:16 portrait framing (TikTok / Instagram Reels style)",
        "1:1": "square 1:1 social media framing",
        "16:9": "horizontal 16:9 widescreen YouTube framing",
    }.get(aspect_ratio, "vertical 9:16 portrait framing")

    prompt = (
        f"Create a single photorealistic, high-resolution commercial UGC photograph in {ratio_desc}. "
        "The EXACT person from the FIRST image (preserve their exact face, hair, skin tone, expression, and clothing) "
        "is looking directly at the camera with a warm, enthusiastic promotional smile, naturally HOLDING the EXACT product "
        f"from the SECOND image ({product_name or 'the product'}) in their hands near chest level so the product label and packaging are clearly visible and readable. "
        "Realistic hand grip and natural finger placement around the product, realistic proportions, soft modern bright home-studio lighting, "
        "shallow depth of field background, shot on smartphone / Sony A7IV like a real Indonesian TikTok/Shopee affiliate creator. "
        "Do NOT add any text, watermark, borders, split-screen, or floating circles — make it look 100% like one real single photograph."
    )

    payload = {
        "contents": [
            {
                "parts": [
                    {"text": prompt},
                    {"inlineData": {"mimeType": face_mime, "data": base64.b64encode(face_bytes).decode("ascii")}},
                    {"inlineData": {"mimeType": prod_mime, "data": base64.b64encode(prod_bytes).decode("ascii")}},
                ]
            }
        ],
        "generationConfig": {
            "responseModalities": ["TEXT", "IMAGE"],
        },
    }

    # Try primary Nano Banana model, fallback to preview image model if needed
    models_to_try = ["gemini-2.5-flash-image", "gemini-2.0-flash-exp-image-generation"]
    last_err = "unknown_error"

    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=45)) as session:
        for model_name in models_to_try:
            url = f"{GEMINI_BASE_URL}/models/{model_name}:generateContent?key={api_key}"
            try:
                async with session.post(url, json=payload) as resp:
                    data = await resp.json()
                    if resp.status != 200:
                        last_err = data.get("error", {}).get("message", f"HTTP {resp.status}")
                        continue
                    candidates = data.get("candidates", [])
                    for cand in candidates:
                        for part in cand.get("content", {}).get("parts", []):
                            inline = part.get("inlineData") or part.get("inline_data")
                            if inline and inline.get("data"):
                                img_raw = base64.b64decode(inline["data"])
                                comp_url = _save_composite_bytes(img_raw)
                                return comp_url, img_raw, f"gemini_image:{model_name}"
                    last_err = "no_image_returned"
            except Exception as exc:
                last_err = str(exc)

    return "", None, f"gemini_image_failed:{last_err}"


async def gemini_start_veo_video(
    api_key: str,
    composite_bytes: bytes,
    product_name: str = "",
    aspect_ratio: str = "9:16",
    veo_model: str = "veo-2.0-generate-001",
) -> Tuple[str, str]:
    """
    Start an asynchronous Google Veo Image-to-Video job from the 'person holding product' composite image.
    Returns (operation_name, status_message).
    """
    if not api_key or not composite_bytes:
        return "", "skipped"

    veo_ratio = "9:16" if aspect_ratio == "9:16" else "16:9"
    prompt = (
        "Photorealistic UGC affiliate video advertisement. The person in the image looks directly at the camera, "
        "smiles warmly, speaks enthusiastically with natural lip and facial movement, and gently gestures/tilts "
        f"the product ({product_name or 'product'}) they are holding to showcase it clearly to the viewer. "
        "Natural blinking, realistic hand motion, steady authentic creator lighting, high definition, no distortion on the product label."
    )

    payload = {
        "instances": [
            {
                "prompt": prompt,
                "image": {
                    "bytesBase64Encoded": base64.b64encode(composite_bytes).decode("ascii"),
                    "mimeType": "image/jpeg",
                },
            }
        ],
        "parameters": {
            "aspectRatio": veo_ratio,
            "personGeneration": "allow_adult",
        },
    }

    url = f"{GEMINI_BASE_URL}/models/{veo_model}:predictLongRunning?key={api_key}"
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=25)) as session:
            async with session.post(url, json=payload) as resp:
                data = await resp.json()
                if resp.status != 200:
                    err_msg = data.get("error", {}).get("message", f"HTTP {resp.status}")
                    return "", f"veo_unavailable:{err_msg}"
                op_name = data.get("name", "")
                if op_name:
                    return op_name, f"veo_started:{veo_model}"
                return "", "veo_no_operation"
    except Exception as exc:
        return "", f"veo_error:{exc}"


async def gemini_poll_veo_operation(api_key: str, operation_name: str) -> dict:
    """Poll a running Google Veo operation. Returns {done, video_uri, error}."""
    if not api_key or not operation_name:
        return {"done": True, "video_uri": "", "error": "Missing API key or operation"}

    url = f"{GEMINI_BASE_URL}/{operation_name}?key={api_key}"
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as session:
            async with session.get(url) as resp:
                data = await resp.json()
                if resp.status != 200:
                    return {"done": True, "video_uri": "", "error": data.get("error", {}).get("message", f"HTTP {resp.status}")}
                if not data.get("done"):
                    return {"done": False, "video_uri": "", "error": ""}
                if data.get("error"):
                    return {"done": True, "video_uri": "", "error": data["error"].get("message", "Veo error")}

                # Extract generated video URI from response
                resp_obj = data.get("response", {})
                samples = (
                    resp_obj.get("generateVideoResponse", {}).get("generatedSamples")
                    or resp_obj.get("generatedSamples")
                    or resp_obj.get("predictions")
                    or []
                )
                video_uri = ""
                if samples:
                    first = samples[0]
                    video_uri = first.get("video", {}).get("uri", "") or first.get("uri", "")
                return {"done": True, "video_uri": video_uri, "error": "" if video_uri else "Video URI tidak ditemukan."}
    except Exception as exc:
        return {"done": False, "video_uri": "", "error": str(exc)}


async def gemini_test_key(api_key: str) -> Tuple[bool, str]:
    """Validate Gemini API key quickly."""
    if not api_key:
        return False, "API Key kosong."
    url = f"{GEMINI_BASE_URL}/models/gemini-2.5-flash?key={api_key}"
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=12)) as session:
            async with session.get(url) as resp:
                if resp.status == 200:
                    return True, "Gemini API Key valid dan siap digunakan!"
                data = await resp.json()
                return False, data.get("error", {}).get("message", f"HTTP {resp.status}")
    except Exception as exc:
        return False, str(exc)


async def synthesize_dubbing_audio(
    text: str,
    voice_code: str = "id-ID-GadisNeural",
    rate: str = "+0%",
    pitch: str = "+0Hz",
) -> Tuple[str, str]:
    """Synthesize real neural AI dubbing MP3 using Microsoft Edge TTS."""
    filename = f"dub_{uuid.uuid4().hex[:12]}.mp3"
    output_path: Path = AUDIO_DIR / filename

    try:
        communicate = edge_tts.Communicate(text=text, voice=voice_code, rate=rate, pitch=pitch)
        await communicate.save(str(output_path))
        if output_path.exists() and output_path.stat().st_size > 0:
            if IS_VERCEL:
                b64 = base64.b64encode(output_path.read_bytes()).decode("ascii")
                return f"data:audio/mpeg;base64,{b64}", "neural_tts"
            return f"/uploads/audio/{filename}", "neural_tts"
    except Exception as exc:
        return "", f"fallback_browser_tts: {exc}"

    return "", "fallback_browser_tts"
