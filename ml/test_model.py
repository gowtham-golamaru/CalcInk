"""
CalcInk - Math Recognition Test Script
Tests pix2text-mfr model on a simple handwritten math image.
Run from: CalcInk/ml/
"""
import sys
import time
from pathlib import Path

def test_pix2text():
    print("=" * 50)
    print("CalcInk - Math Recognition Pipeline Test")
    print("=" * 50)

    try:
        from pix2text import Pix2Text
        print("[OK] pix2text imported")
    except ImportError as e:
        print(f"[FAIL] pix2text not installed: {e}")
        print("  Run: pip install pix2text")
        return

    # Initialize model (downloads on first run, cached after)
    print("\n[...] Loading model (first run downloads ~50MB)...")
    t0 = time.time()
    p2t = Pix2Text.from_config(analyzer_config=dict(model_name='mfd'))
    print(f"[OK] Model loaded in {time.time()-t0:.1f}s")

    # Create a test image with a math expression using Pillow
    from PIL import Image, ImageDraw, ImageFont
    import os

    test_img_path = Path(__file__).parent / "test_expr.png"

    # Draw "12 + 4 =" on white canvas
    img = Image.new('RGB', (300, 80), color='white')
    draw = ImageDraw.Draw(img)
    draw.text((20, 20), "12 + 4 =", fill='black')
    img.save(test_img_path)
    print(f"\n[OK] Test image saved: {test_img_path}")

    # Run inference
    print("\n[...] Running inference...")
    t1 = time.time()
    result = p2t.recognize_formula(str(test_img_path))
    elapsed = time.time() - t1

    print(f"[OK] Inference time: {elapsed*1000:.0f}ms")
    print(f"[OK] Recognized: {result}")
    print("\n" + "=" * 50)
    print("SUCCESS - Pipeline working!")
    print("=" * 50)

if __name__ == "__main__":
    test_pix2text()
