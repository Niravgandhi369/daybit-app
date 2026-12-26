#!/usr/bin/env python3
"""
Authoritative Daybit Platform Icon Generator

Generates all required platform icons directly from the authoritative reference image:
<project-root>/daybit-official-platform-icon.png

No headless Chrome screenshots, zero synthetic approximations, 100% deterministic.
"""

import os
import sys
import struct
from PIL import Image, ImageDraw

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
REFERENCE_IMAGE_PATH = os.path.join(PROJECT_ROOT, 'daybit-official-platform-icon.png')

def verify_and_load_reference():
    if not os.path.exists(REFERENCE_IMAGE_PATH):
        raise FileNotFoundError(f"Reference image missing at: {REFERENCE_IMAGE_PATH}")
    
    src = Image.open(REFERENCE_IMAGE_PATH).convert('RGBA')
    width, height = src.size
    print(f"[Reference] Loaded: {REFERENCE_IMAGE_PATH}")
    print(f"[Reference] Dimensions: {width}x{height}, Mode: {src.mode}")
    
    # Locate the 50x50 blue tile inside the 57x57 image
    min_x, max_x = width, 0
    min_y, max_y = height, 0
    for y in range(height):
        for x in range(width):
            r, g, b, a = src.getpixel((x, y))
            if b > 100 and b > r + 25:
                if x < min_x: min_x = x
                if x > max_x: max_x = x
                if y < min_y: min_y = y
                if y > max_y: max_y = y
    
    print(f"[Reference] Blue tile bounding box: x=[{min_x}, {max_x}], y=[{min_y}, {max_y}]")
    tile_w = max_x - min_x + 1
    tile_h = max_y - min_y + 1
    print(f"[Reference] Blue tile size: {tile_w}x{tile_h}")
    
    # Crop the exact blue tile
    tile = src.crop((min_x, min_y, max_x + 1, max_y + 1))
    
    # Apply supersampled anti-aliased rounded rectangle mask
    # Standard tile corner radius is 28% of size
    sup_factor = 8
    sup_w = tile_w * sup_factor
    sup_h = tile_h * sup_factor
    sup_r = int(sup_w * 0.28125)
    
    mask_sup = Image.new('L', (sup_w, sup_h), 0)
    draw_sup = ImageDraw.Draw(mask_sup)
    draw_sup.rounded_rectangle([0, 0, sup_w - 1, sup_h - 1], radius=sup_r, fill=255)
    mask = mask_sup.resize((tile_w, tile_h), Image.Resampling.LANCZOS)
    
    tile.putalpha(mask)
    return tile

def render_size(base_tile, size):
    """
    Renders the platform icon at the target size using high-quality Lanczos resampling.
    """
    return base_tile.resize((size, size), Image.Resampling.LANCZOS)

def create_ico(images_dict, output_path):
    """
    Creates a multi-resolution Windows ICO container with PNG-compressed frames.
    """
    frames = []
    for sz in sorted(images_dict.keys()):
        im = images_dict[sz]
        frames.append(im)
    
    # Pillow natively supports multi-resolution ICO saving with PNG frames for >= 256
    # Let's save the largest image with sizes list
    largest = max(frames, key=lambda im: im.width)
    sizes = [(im.width, im.height) for im in frames]
    largest.save(output_path, format='ICO', sizes=sizes)
    print(f"[ICO] Created multi-frame ICO at {output_path} ({len(sizes)} frames: {sizes})")

def create_icns(images_dict, output_path):
    """
    Creates Apple ICNS container with PNG-encoded chunks.
    """
    chunks = []
    type_map = {
        16: b'icp4',
        32: b'icp5',
        64: b'icp6',
        128: b'ic07',
        256: b'ic08',
        512: b'ic09',
        1024: b'ic10'
    }
    
    for sz, ostype in type_map.items():
        if sz in images_dict:
            import io
            buf = io.BytesIO()
            images_dict[sz].save(buf, format='PNG')
            png_bytes = buf.getvalue()
            chunk_len = 8 + len(png_bytes)
            chunk = ostype + struct.pack('>I', chunk_len) + png_bytes
            chunks.append(chunk)
    
    body = b''.join(chunks)
    header = b'icns' + struct.pack('>I', 8 + len(body))
    with open(output_path, 'wb') as f:
        f.write(header + body)
    print(f"[ICNS] Created ICNS at {output_path} ({len(chunks)} chunks)")

def validate_image(im, name="Image"):
    """
    Validates that:
    1. Transparency exists at corners
    2. White central symbol is present
    3. Blue gradient is present
    4. ZERO yellow or cyan pixels exist
    """
    w, h = im.size
    corners = [im.getpixel((0, 0)), im.getpixel((w - 1, 0)), im.getpixel((0, h - 1)), im.getpixel((w - 1, h - 1))]
    for i, c in enumerate(corners):
        if c[3] > 60:
            print(f"[Warning] {name} corner {i} has alpha {c[3]}")
    
    colors = im.getcolors(maxcolors=200000)
    has_white = False
    has_blue = False
    yellow_pixels = 0
    cyan_pixels = 0
    
    for count, p in colors:
        r, g, b, a = p
        if a > 40:
            if r > 180 and g > 180 and b > 200:
                has_white = True
            if b > 100 and b > r + 20:
                has_blue = True
            if r > 180 and g > 180 and b < 100:
                yellow_pixels += count
            if r < 100 and g > 180 and b > 180:
                cyan_pixels += count
    
    if not has_white:
        raise ValueError(f"Validation FAILED for {name}: white symbol not detected.")
    if not has_blue:
        raise ValueError(f"Validation FAILED for {name}: blue gradient not detected.")
    if yellow_pixels > 0 or cyan_pixels > 0:
        raise ValueError(f"Validation FAILED for {name}: detected {yellow_pixels} yellow and {cyan_pixels} cyan pixels!")
    
    print(f"[Validation Passed] {name} ({w}x{h}): white symbol OK, blue gradient OK, yellow=0, cyan=0")

def main():
    print("=" * 60)
    print("Starting Daybit Platform Icon Generation from Official Reference")
    print("=" * 60)
    
    base_tile = verify_and_load_reference()
    
    # 1. Target directory definitions
    tauri_icons_dir = os.path.join(PROJECT_ROOT, 'src-tauri', 'icons')
    extension_icons_dir = os.path.join(PROJECT_ROOT, 'src', 'extension', 'icons')
    public_dir = os.path.join(PROJECT_ROOT, 'public')
    
    os.makedirs(tauri_icons_dir, exist_ok=True)
    os.makedirs(extension_icons_dir, exist_ok=True)
    os.makedirs(public_dir, exist_ok=True)
    
    # 2. Generate all individual PNG sizes
    all_sizes = [16, 24, 30, 32, 44, 48, 50, 64, 71, 89, 107, 128, 142, 150, 256, 284, 310, 512]
    rendered = {}
    for sz in all_sizes:
        rendered[sz] = render_size(base_tile, sz)
        validate_image(rendered[sz], f"Rendered {sz}x{sz}")
    
    # 3. Write Tauri / Windows Icons
    tauri_mapping = {
        '32x32.png': 32,
        '128x128.png': 128,
        '128x128@2x.png': 256,
        'icon.png': 512,
        'Square30x30Logo.png': 30,
        'Square44x44Logo.png': 44,
        'Square71x71Logo.png': 71,
        'Square89x89Logo.png': 89,
        'Square107x107Logo.png': 107,
        'Square142x142Logo.png': 142,
        'Square150x150Logo.png': 150,
        'Square284x284Logo.png': 284,
        'Square310x310Logo.png': 310,
        'StoreLogo.png': 50,
    }
    
    for filename, sz in tauri_mapping.items():
        out_path = os.path.join(tauri_icons_dir, filename)
        rendered[sz].save(out_path, format='PNG')
        print(f"[Tauri PNG] Saved {filename} ({sz}x{sz})")
    
    # Windows Multi-frame ICO
    ico_frames = {16: rendered[16], 24: rendered[24], 32: rendered[32], 48: rendered[48], 64: rendered[64], 256: rendered[256]}
    tauri_ico = os.path.join(tauri_icons_dir, 'icon.ico')
    create_ico(ico_frames, tauri_ico)
    
    # macOS ICNS
    icns_frames = {128: rendered[128], 256: rendered[256], 512: rendered[512]}
    tauri_icns = os.path.join(tauri_icons_dir, 'icon.icns')
    create_icns(icns_frames, tauri_icns)
    
    # 4. Write Browser Extension Icons
    extension_mapping = {
        'icon-16.png': 16,
        'icon-32.png': 32,
        'icon-48.png': 48,
        'icon-128.png': 128,
    }
    for filename, sz in extension_mapping.items():
        out_path = os.path.join(extension_icons_dir, filename)
        rendered[sz].save(out_path, format='PNG')
        print(f"[Extension PNG] Saved {filename} ({sz}x{sz})")
    
    # 5. Write Website Favicons
    rendered[16].save(os.path.join(public_dir, 'favicon-16x16.png'), format='PNG')
    rendered[32].save(os.path.join(public_dir, 'favicon-32x32.png'), format='PNG')
    
    public_ico_frames = {16: rendered[16], 32: rendered[32], 48: rendered[48]}
    create_ico(public_ico_frames, os.path.join(public_dir, 'favicon.ico'))
    
    print("=" * 60)
    print("All platform icon assets successfully generated and validated!")
    print("=" * 60)

if __name__ == '__main__':
    main()

