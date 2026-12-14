import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from PIL import Image, ImageDraw

from .config import DB_PATH, DEFAULT_VOICES, FACES_DIR, PRODUCTS_DIR


@contextmanager
def get_db():
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _create_sample_image(path: Path, bg_top: tuple, bg_bottom: tuple, label: str, sublabel: str, is_face: bool = False):
    if path.exists():
        return
    w, h = (600, 750) if is_face else (700, 700)
    img = Image.new("RGB", (w, h), bg_top)
    draw = ImageDraw.Draw(img)
    # Smooth vertical gradient
    for y in range(h):
        ratio = y / max(h - 1, 1)
        r = int(bg_top[0] * (1 - ratio) + bg_bottom[0] * ratio)
        g = int(bg_top[1] * (1 - ratio) + bg_bottom[1] * ratio)
        b = int(bg_top[2] * (1 - ratio) + bg_bottom[2] * ratio)
        draw.line([(0, y), (w, y)], fill=(r, g, b))

    if is_face:
        # Stylized portrait silhouette for default avatar sample
        cx, cy = w // 2, int(h * 0.36)
        draw.ellipse((cx - 110, cy - 110, cx + 110, cy + 110), fill=(255, 224, 196))
        draw.pieslice((cx - 170, cy + 115, cx + 170, cy + 430), 180, 360, fill=(30, 41, 59))
        # Eyes & smile
        draw.ellipse((cx - 45, cy - 25, cx - 25, cy - 5), fill=(30, 41, 59))
        draw.ellipse((cx + 25, cy - 25, cx + 45, cy - 5), fill=(30, 41, 59))
        draw.arc((cx - 40, cy + 15, cx + 40, cy + 60), 15, 165, fill=(190, 75, 75), width=6)
    else:
        # Stylized product bottle / box mockup
        cx, cy = w // 2, int(h * 0.44)
        draw.rounded_rectangle((cx - 110, cy - 120, cx + 110, cy + 160), radius=32, fill=(255, 255, 255))
        draw.rounded_rectangle((cx - 45, cy - 180, cx + 45, cy - 110), radius=12, fill=(226, 232, 240))
        draw.rounded_rectangle((cx - 85, cy - 40, cx + 85, cy + 90), radius=16, fill=bg_top)

    # Bottom caption bar
    draw.rectangle((0, h - 110, w, h), fill=(15, 23, 42))
    draw.text((32, h - 86), label, fill=(255, 255, 255))
    draw.text((32, h - 50), sublabel, fill=(148, 163, 184))
    img.save(path, format="PNG")


def init_db():
    from .auth import hash_password

    with get_db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                business_name TEXT DEFAULT '',
                role TEXT NOT NULL DEFAULT 'user',
                token_balance INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS face_avatars (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                gender TEXT DEFAULT 'Female',
                style TEXT DEFAULT 'UGC Reviewer',
                image_url TEXT NOT NULL,
                uploaded_by INTEGER,
                is_public INTEGER NOT NULL DEFAULT 1,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                FOREIGN KEY (uploaded_by) REFERENCES users(id)
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category TEXT DEFAULT 'Skincare',
                price_label TEXT DEFAULT '',
                usp TEXT DEFAULT '',
                affiliate_url TEXT DEFAULT '',
                image_url TEXT NOT NULL,
                uploaded_by INTEGER,
                is_public INTEGER NOT NULL DEFAULT 1,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                FOREIGN KEY (uploaded_by) REFERENCES users(id)
            );

            CREATE TABLE IF NOT EXISTS voice_presets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                language TEXT NOT NULL DEFAULT 'id-ID',
                gender TEXT NOT NULL DEFAULT 'Female',
                style TEXT DEFAULT '',
                default_rate TEXT DEFAULT '+0%',
                default_pitch TEXT DEFAULT '+0Hz',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS token_packages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                tokens INTEGER NOT NULL,
                price_idr INTEGER NOT NULL,
                badge TEXT DEFAULT '',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS subscription_requests (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                package_id INTEGER,
                package_name TEXT NOT NULL,
                tokens_requested INTEGER NOT NULL,
                price_idr INTEGER NOT NULL,
                payment_method TEXT DEFAULT 'Transfer Bank / QRIS',
                payment_note TEXT DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending',
                admin_note TEXT DEFAULT '',
                reviewed_by INTEGER,
                created_at TEXT NOT NULL,
                reviewed_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id),
                FOREIGN KEY (package_id) REFERENCES token_packages(id),
                FOREIGN KEY (reviewed_by) REFERENCES users(id)
            );

            CREATE TABLE IF NOT EXISTS token_transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                amount INTEGER NOT NULL,
                type TEXT NOT NULL,
                description TEXT NOT NULL,
                balance_after INTEGER NOT NULL,
                created_by INTEGER,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id)
            );

            CREATE TABLE IF NOT EXISTS video_projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                face_id INTEGER,
                product_id INTEGER,
                voice_code TEXT NOT NULL,
                script TEXT NOT NULL,
                aspect_ratio TEXT NOT NULL DEFAULT '9:16',
                cta_text TEXT DEFAULT 'Cek Keranjang Kuning Sekarang!',
                audio_url TEXT DEFAULT '',
                composite_image_url TEXT DEFAULT '',
                video_url TEXT DEFAULT '',
                veo_operation TEXT DEFAULT '',
                render_mode TEXT DEFAULT 'canvas',
                tokens_used INTEGER NOT NULL DEFAULT 10,
                status TEXT NOT NULL DEFAULT 'ready',
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id),
                FOREIGN KEY (face_id) REFERENCES face_avatars(id),
                FOREIGN KEY (product_id) REFERENCES products(id)
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL
            );
            """
        )

        # Safe migrations for existing local SQLite databases
        existing_cols = {row["name"] for row in conn.execute("PRAGMA table_info(video_projects)").fetchall()}
        for col_name, col_def in (
            ("composite_image_url", "TEXT DEFAULT ''"),
            ("video_url", "TEXT DEFAULT ''"),
            ("veo_operation", "TEXT DEFAULT ''"),
            ("render_mode", "TEXT DEFAULT 'canvas'"),
        ):
            if col_name not in existing_cols:
                conn.execute(f"ALTER TABLE video_projects ADD COLUMN {col_name} {col_def}")

        now = datetime.utcnow().isoformat()

        # Seed Admin & Demo Creator
        admin = conn.execute("SELECT id FROM users WHERE email = ?", ("admin@cuankilat.ai",)).fetchone()
        if not admin:
            cur = conn.execute(
                """INSERT INTO users (name, email, password_hash, business_name, role, token_balance, is_active, created_at)
                   VALUES (?, ?, ?, ?, 'admin', 9999, 1, ?)""",
                ("Admin CuanKilat", "admin@cuankilat.ai", hash_password("admin123"), "CuanKilat HQ", now),
            )
            admin_id = cur.lastrowid
        else:
            admin_id = admin["id"]

        demo_user = conn.execute("SELECT id FROM users WHERE email = ?", ("creator@cuankilat.ai",)).fetchone()
        if not demo_user:
            conn.execute(
                """INSERT INTO users (name, email, password_hash, business_name, role, token_balance, is_active, created_at)
                   VALUES (?, ?, ?, ?, 'user', 0, 1, ?)""",
                ("Rina Affiliate", "creator@cuankilat.ai", hash_password("creator123"), "Rina Glow Shop", now),
            )

        # Seed Token Packages
        pkg_count = conn.execute("SELECT COUNT(*) AS c FROM token_packages").fetchone()["c"]
        if pkg_count == 0:
            packages = [
                ("Starter Affiliate", "Cocok untuk pemula — buat hingga 5 video iklan produk AI.", 50, 49000, "Hemat"),
                ("Pro Creator", "Favorit affiliator — buat hingga 20 video iklan + AI Dubbing HD.", 200, 149000, "Terlaris"),
                ("Agency Scale", "Untuk tim & agensi — buat 100 video konten produk tanpa batas kreativitas.", 1000, 499000, "Best Value"),
            ]
            for name, desc, tokens, price, badge in packages:
                conn.execute(
                    """INSERT INTO token_packages (name, description, tokens, price_idr, badge, is_active, created_at)
                       VALUES (?, ?, ?, ?, ?, 1, ?)""",
                    (name, desc, tokens, price, badge, now),
                )

        # Seed Voice Presets
        voice_count = conn.execute("SELECT COUNT(*) AS c FROM voice_presets").fetchone()["c"]
        if voice_count == 0:
            for v in DEFAULT_VOICES:
                conn.execute(
                    """INSERT INTO voice_presets (code, name, language, gender, style, default_rate, default_pitch, is_active, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)""",
                    (v["code"], v["name"], v["language"], v["gender"], v["style"], v["default_rate"], v["default_pitch"], now),
                )

        # Seed Sample Face Avatars
        face_count = conn.execute("SELECT COUNT(*) AS c FROM face_avatars").fetchone()["c"]
        if face_count == 0:
            f1 = FACES_DIR / "sample_nadia.png"
            f2 = FACES_DIR / "sample_bima.png"
            _create_sample_image(f1, (99, 102, 241), (236, 72, 153), "Nadia — AI Talent UGC", "Upload foto wajah asli di Admin", is_face=True)
            _create_sample_image(f2, (14, 165, 233), (16, 185, 129), "Bima — Tech & Ads Host", "Upload foto wajah asli di Admin", is_face=True)
            conn.execute(
                """INSERT INTO face_avatars (name, gender, style, image_url, uploaded_by, is_public, is_active, created_at)
                   VALUES (?, ?, ?, ?, ?, 1, 1, ?)""",
                ("Nadia — UGC TikTok Host", "Female", "Ramah & Gen-Z", "/uploads/faces/sample_nadia.png", admin_id, now),
            )
            conn.execute(
                """INSERT INTO face_avatars (name, gender, style, image_url, uploaded_by, is_public, is_active, created_at)
                   VALUES (?, ?, ?, ?, ?, 1, 1, ?)""",
                ("Bima — Presenter Iklan Pro", "Male", "Profesional & Tegas", "/uploads/faces/sample_bima.png", admin_id, now),
            )

        # Seed Sample Products
        prod_count = conn.execute("SELECT COUNT(*) AS c FROM products").fetchone()["c"]
        if prod_count == 0:
            p1 = PRODUCTS_DIR / "sample_serum.png"
            p2 = PRODUCTS_DIR / "sample_earbuds.png"
            _create_sample_image(p1, (244, 114, 182), (251, 146, 60), "GlowVit C Serum 30ml", "Rp 89.000 • Mencerahkan 7 Hari", is_face=False)
            _create_sample_image(p2, (59, 130, 246), (139, 92, 246), "SonicPro TWS ANC", "Rp 199.000 • Bass Mantap 30 Jam", is_face=False)
            conn.execute(
                """INSERT INTO products (name, category, price_label, usp, affiliate_url, image_url, uploaded_by, is_public, is_active, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)""",
                (
                    "GlowVit C Brightening Serum",
                    "Skincare",
                    "Rp 89.000",
                    "10% Vitamin C + Niacinamide, mencerahkan wajah kusam dalam 7 hari, aman BPOM",
                    "https://shopee.co.id/contoh-produk-affiliate",
                    "/uploads/products/sample_serum.png",
                    admin_id,
                    now,
                ),
            )
            conn.execute(
                """INSERT INTO products (name, category, price_label, usp, affiliate_url, image_url, uploaded_by, is_public, is_active, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)""",
                (
                    "SonicPro TWS ANC Wireless",
                    "Gadget",
                    "Rp 199.000",
                    "Active Noise Cancelling, baterai tahan 30 jam, anti air IPX5, garansi resmi 1 tahun",
                    "https://tokopedia.com/contoh-produk-affiliate",
                    "/uploads/products/sample_earbuds.png",
                    admin_id,
                    now,
                ),
            )
