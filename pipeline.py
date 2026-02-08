import re, json
from pathlib import Path
import requests
from bs4 import BeautifulSoup

import cv2
import pytesseract

URL = "https://www.aclfestival.com/schedule"
OUT = Path("downloads")
OUT.mkdir(exist_ok=True)

DEBUG = True

RANGE_RE = re.compile(r"\b(\d{1,2})(?::(\d{2}))?\s*[–-]\s*(\d{1,2})(?::(\d{2}))?\b")
SINGLE_TIME_RE = re.compile(r"\b(\d{1,2})(?::(\d{2}))?\b")

def ocr_clean_text(s: str) -> str:
    return (s.replace("I:", "1:")
              .replace("l:", "1:")
              .replace("|:", "1:")
              .replace("I ", "1 ")
              .replace("O", "0"))

def ocr_time_only(img_path: Path) -> str:
    cfg = "--oem 3 --psm 7 -c tessedit_char_whitelist=0123456789:–- "
    return pytesseract.image_to_string(str(img_path), config=cfg)

def parse_time_range(text: str):
    m = RANGE_RE.search(text)
    if m:
        h1, m1, h2, m2 = m.group(1), m.group(2), m.group(3), m.group(4)
        start = f"{h1}:{m1 or '00'}"
        end = f"{h2}:{m2 or '00'}"
        return start, end

    # fallback: single time
    m = SINGLE_TIME_RE.search(text)
    if m:
        h1, m1 = m.group(1), m.group(2)
        start = f"{h1}:{m1 or '00'}"
        return start, None

    return None, None

def scrape_schedule_pngs():
    html = requests.get(URL, timeout=30).text
    soup = BeautifulSoup(html, "lxml")

    urls = []
    for img in soup.select("img"):
        src = img.get("src") or ""
        if "cdn.prod.website-files.com" in src and src.lower().endswith(".png") and "schedule" in src.lower():
            urls.append(src)

    seen = set()
    urls = [u for u in urls if not (u in seen or seen.add(u))]
    return urls

def download(url, dest: Path):
    r = requests.get(url, timeout=60)
    r.raise_for_status()
    dest.write_bytes(r.content)

def preprocess_for_ocr(img_path: Path, out_path: Path):
    img = cv2.imread(str(img_path))
    if img is None:
        raise RuntimeError(f"Could not read {img_path}")

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gray = cv2.medianBlur(gray, 3)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    gray = clahe.apply(gray)

    gray = cv2.resize(gray, None, fx=3.0, fy=3.0, interpolation=cv2.INTER_CUBIC)

    thr = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 9
    )
    cv2.imwrite(str(out_path), gray)

def ocr_text(img_path: Path) -> str:
    cfg1 = "--oem 3 --psm 6"
    cfg2 = "--oem 3 --psm 4"
    t1 = pytesseract.image_to_string(str(img_path), config=cfg1)
    t2 = pytesseract.image_to_string(str(img_path), config=cfg2)
    return t1 if len(t1) >= len(t2) else t2

def detect_blocks(img_path: Path):
    img = cv2.imread(str(img_path))
    h, w = img.shape[:2]

    # crop out header and bottom kiddie section
    top = int(h * 0.19)
    bottom = int(h * 0.82)

    left = int(w * 0.08)   # skip time axis
    right = int(w * 0.02)  # small right padding

    body = img[top:bottom, left:w-right]

    # use saturation OR darkness to capture all block colors
    hsv = cv2.cvtColor(body, cv2.COLOR_BGR2HSV)
    s = hsv[:, :, 1]
    v = hsv[:, :, 2]

    _, s_mask = cv2.threshold(s, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    _, v_mask = cv2.threshold(v, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

    thr = cv2.bitwise_and(s_mask, v_mask)

    if DEBUG:
        cv2.imwrite(str(OUT / "_debug_s_mask.png"), s_mask)
        cv2.imwrite(str(OUT / "_debug_v_mask.png"), v_mask)
        cv2.imwrite(str(OUT / "_debug_thr.png"), thr)

    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9))
    thr = cv2.morphologyEx(thr, cv2.MORPH_CLOSE, kernel, iterations=2)
    thr = cv2.dilate(thr, kernel, iterations=1)

    cnts, _ = cv2.findContours(thr, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    blocks = []
    for c in cnts:
        x, y, bw, bh = cv2.boundingRect(c)
        if bw < 35 or bh < 16:
            continue
        if bw > w * 0.9 or bh > h * 0.9:
            continue
        blocks.append((x + left, y + top, bw, bh))

    return blocks, body, top, left

def main():
    urls = scrape_schedule_pngs()
    if not urls:
        print("Got 0 schedule PNGs from raw HTML.")
        print("That likely means the page needs JS to render (Playwright fallback).")
        print("Tell me and I’ll give you the Playwright-in-conda version.")
        return

    schedule_images = [{"id": f"img{i}", "url": u} for i, u in enumerate(urls)]
    Path("schedule_images.json").write_text(json.dumps(schedule_images, indent=2))
    print(f"Found {len(urls)} schedule PNG(s). Wrote schedule_images.json")

    results = {}

    for item in schedule_images:
        img_id = item["id"]
        url = item["url"]
        raw_path = OUT / f"{img_id}.png"

        if not raw_path.exists():
            print("Downloading", img_id)
            download(url, raw_path)

        blocks, body, top, left = detect_blocks(raw_path)

        if DEBUG:
            dbg = cv2.imread(str(raw_path))
            for (x, y, bw, bh) in blocks:
                cv2.rectangle(dbg, (x, y), (x+bw, y+bh), (0, 255, 0), 2)
            cv2.imwrite(str(OUT / "_debug_boxes.png"), dbg)

        events = []
        for i, (x, y, bw, bh) in enumerate(blocks):
            bx = x - left
            by = y - top
            pad = 6
            y0 = max(by - pad, 0)
            x0 = max(bx - pad, 0)
            y1 = min(by + bh + pad, body.shape[0])
            x1 = min(bx + bw + pad, body.shape[1])
            crop = body[y0:y1, x0:x1]

            h_blk = crop.shape[0]
            time_crop = crop[int(h_blk*0.55):, :]
            time_path = OUT / f"{img_id}_blk{i}_time.png"
            cv2.imwrite(str(time_path), time_crop)

            time_text = ocr_time_only(time_path)
            time_start, time_end = parse_time_range(time_text)

            tmp = OUT / f"{img_id}_blk{i}.png"
            cv2.imwrite(str(tmp), crop)
            proc = OUT / f"{img_id}_blk{i}_proc.png"
            preprocess_for_ocr(tmp, proc)

            t_raw = ocr_text(tmp)
            t_proc = ocr_text(proc)
            text = t_raw if len(t_raw) >= len(t_proc) else t_proc
            text = ocr_clean_text(text)

            combined_text = f"{text}\n{time_text}" if time_text else text
            start, end = parse_time_range(combined_text)
            if not start and time_start:
                start, end = time_start, time_end

            lines = [ln.strip() for ln in text.splitlines() if ln.strip()]

            # join short lines into a single artist name
            if len(lines) >= 2:
                if len(lines[0]) <= 4 and len(lines[1]) <= 8:
                    lines[0] = f"{lines[0]} {lines[1]}"
                    lines.pop(1)
                elif len(lines[0]) <= 8 and len(lines[1]) <= 8:
                    lines[0] = f"{lines[0]} {lines[1]}"
                    lines.pop(1)

            artist = None
            for ln in lines:
                if RANGE_RE.search(ln):
                    continue
                if len(re.sub(r"[^A-Za-z]", "", ln)) < 2:
                    continue
                artist = ln
                break

            if artist:
                # normalize and strip stray "by"
                artist = artist.strip()
                artist = artist.replace("0", "O")
                artist = re.sub(r"^by\s+", "", artist, flags=re.I)
                artist = re.sub(r"\s+by$", "", artist, flags=re.I)

                # drop pure junk tokens
                cleaned = artist.lower()
                if cleaned in {"by", "bg", "bg)", "by|", "by)", "ra)"}:
                    continue

                events.append({
                    "artist": artist,
                    "start": start,
                    "end": end
                })

        results[img_id] = {
            "url": url,
            "events_guess": events[:400],
        }

    Path("schedule_ocr_raw.json").write_text(json.dumps(results, indent=2))
    print("Wrote schedule_ocr_raw.json")

if __name__ == "__main__":
    main()