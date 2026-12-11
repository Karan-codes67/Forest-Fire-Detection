from pathlib import Path
from io import BytesIO
import os
import hashlib
import threading
import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent
os.environ["YOLO_OFFLINE"] = "true"
os.environ["YOLO_CONFIG_DIR"] = str(ROOT / ".private")
lock = threading.Lock()
model = None
digest = "ac0a10257b2bc1f20c9d957f8adeeb61dd6140322fc19d0b4a116cb491776d16"


def decode(raw):
    try:
        with Image.open(BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as source:
            if source.width * source.height > 20000000 or getattr(source, "is_animated", False):
                raise ValueError()
            mime = source.get_format_mimetype()
            source.verify()
        with Image.open(BytesIO(raw)) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
        return image, mime
    except Exception as exc:
        raise ValueError("Choose a valid still JPEG, PNG or WebP up to 20 megapixels, or remove the photo.") from exc


def analyze(image):
    global model
    with lock:
        if model is None:
            from ultralytics import YOLO
            path = ROOT / "best.pt"
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise ValueError("Unexpected model file")
            model = YOLO(path)
        result = model(image, conf=.15, imgsz=640, device="cpu", verbose=False, max_det=40)[0]
        boxes = [{"label": result.names[int(b.cls.item())], "confidence": round(100*b.conf.item(),1),
                  "rect": b.xyxyn[0].tolist()} for b in result.boxes]
    gray = np.asarray(image.convert("L").resize((256,256)), dtype=float)
    poor = min(image.size)<100 or gray.mean()<28 or gray.mean()>235 or np.diff(gray,axis=1).var()<12
    if not boxes:
        return {"status": "UNCERTAIN" if poor else "NOT VISUALLY VERIFIED", "boxes": [],
                "reason": "No fire or smoke detected. Check the report manually."}
    mask = np.zeros((256,256), dtype=bool)
    for box in boxes:
        x,y,u,v = (round(n*256) for n in box["rect"])
        mask[y:v,x:u] = True
    extent = mask.mean()
    bright = (gray[mask]>205).mean() if mask.any() else 0
    peak = max(b["confidence"] for b in boxes)
    weak = poor or peak<60
    high = extent>.32 or (extent>.15 and (len(boxes)>=3 or bright>.25))
    level = "HIGH" if high and not weak else "MEDIUM" if extent>.07 or len(boxes)>1 else "LOW"
    return {"status":"UNCERTAIN" if weak else "LIKELY MATCH", "boxes":boxes, "confidence":peak,
            "severity":level, "reason":f"{len(boxes)} regions cover {extent:.0%} of the frame by box area. "
            f"{bright:.0%} bright pixels inside boxes. " + ("Limited image quality or confidence." if weak else "Visual estimate only.")}


def fingerprint(image):
    small = np.asarray(image.convert("L").resize((17,16)))
    return np.packbits(small[:,1:] > small[:,:-1]).tobytes().hex()


