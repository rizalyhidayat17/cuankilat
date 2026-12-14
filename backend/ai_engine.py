import uuid
from pathlib import Path
from typing import Tuple

import edge_tts

from .config import AUDIO_DIR


def generate_affiliate_script(
    product_name: str,
    usp: str = "",
    price_label: str = "",
    tone: str = "ugc",
    cta_text: str = "Klik keranjang kuning sekarang sebelum promo habis!",
) -> str:
    """Generate high-converting Indonesian ad & affiliate video script."""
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
    else:  # default: ugc
        return (
            f"Jujur nyesel banget baru tau {product_name} sekarang! "
            f"Seriusan deh, aku paling suka karena {usp_clean}.{price_part} "
            f"Buat kamu yang lagi cari produk terbaik dan worth it banget, {cta_text}"
        )


async def synthesize_dubbing_audio(
    text: str,
    voice_code: str = "id-ID-GadisNeural",
    rate: str = "+0%",
    pitch: str = "+0Hz",
) -> Tuple[str, str]:
    """
    Synthesize real neural AI dubbing MP3 using Microsoft Edge TTS.
    Returns (audio_url, status_message).
    """
    filename = f"dub_{uuid.uuid4().hex[:12]}.mp3"
    output_path: Path = AUDIO_DIR / filename

    try:
        communicate = edge_tts.Communicate(text=text, voice=voice_code, rate=rate, pitch=pitch)
        await communicate.save(str(output_path))
        if output_path.exists() and output_path.stat().st_size > 0:
            return f"/uploads/audio/{filename}", "neural_tts"
    except Exception as exc:
        # Graceful fallback: frontend can still use Web Speech API if offline
        return "", f"fallback_browser_tts: {exc}"

    return "", "fallback_browser_tts"
