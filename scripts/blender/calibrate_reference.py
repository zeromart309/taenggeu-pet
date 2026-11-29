"""Digitized merchandise outlines and repeatable orthographic proof generation."""

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
REFERENCES = ROOT / "references/official-taenggeu"
RENDERS = ROOT / "assets/concept/renders"
PRODUCT_ANGLES = REFERENCES / "product-angles"
PRODUCT_PROOFS = (
    ("Regular Fresh / Step 1 proportions", "baked_2.jpg", (56,221,400,607),
     "taenggeu-fresh", 237),
    ("Baked Egg / dressed", "baked_1.jpg", (175,540,655,1102),
     "taenggeu-baked-egg", 237),
    ("Giant 30cm / front", "30cm_doll_1.png", (65,75,515,550),
     "taenggeu-giant-30cm", 242),
    ("Giant 30cm / back", "30cm_doll_2.png", (50,85,510,554),
     "taenggeu-giant-30cm-back", 242),
    ("Baked naked / regular silhouette", "baked_2.jpg", (56,221,400,607),
     "taenggeu-baked-naked", 237),
)
# Step 1 body crop rows, with the hanging loops and raised shell corners omitted
# from the torso profile. Below y=240 the shell hides the body control sections.
REGULAR_BODY = (
    (0,164,164),(1,146,182),(4,127,203),(8,112,220),(15,98,234),
    (20,94,244),(30,79,255),(40,69,267),(60,54,285),(80,41,297),
    (100,32,306),(120,25,314),(140,20,320),(160,18,324),
    (180,17,328),(200,16,327),(220,18,326),(240,22,322),
    (260,17,323),(280,29,310),(300,44,300),(320,63,277),
    (335,90,257),(344,115,232),(352,170,170),
)
REGULAR_LANDMARKS = {
    "left_eye": (122,159), "right_eye": (216,155),
    "left_lash": (107,142), "right_lash": (228,137),
    "mouth_center": (170,183), "mole": (235,180),
    "left_tanline": (120,57), "right_tanline": (214,57),
}


def regular_point(pixel):
    return ((pixel[0]-172)/328, (381-pixel[1])/328)

# Rows are (y, left, right) in crop pixels. The crown and white body were
# sampled using the red-minus-blue boundary, checked against the photograph.
# The yellow-on-yellow hem and partially occluded feet use hand-traced edges.
GIANT_MERCH_BODY = (
    (17, 231, 231), (20, 199, 262), (25, 183, 278), (30, 167, 291),
    (40, 146, 314), (50, 127, 330), (60, 115, 343), (75, 98, 360),
    (90, 85, 373), (110, 69, 391), (130, 59, 404), (150, 46, 415),
    (175, 37, 426), (200, 29, 434), (225, 23, 439), (250, 20, 443),
    (275, 19, 443), (290, 20, 441), (310, 23, 438), (330, 29, 432),
    (345, 35, 427), (365, 43, 418), (380, 52, 408), (395, 64, 395),
    (407, 79, 378), (418, 103, 352), (428, 135, 321), (436, 169, 294),
    (441, 208, 254), (442, 231, 231),
)
GIANT_MERCH_FEET = (
    ((85,405),(136,405),(219,435),(225,450),(221,461),(205,469),(179,473),
     (125,473),(96,467),(80,455),(69,438),(68,427),(74,415)),
    ((364,405),(332,407),(227,436),(224,449),(229,461),(244,469),(273,473),
     (328,473),(354,468),(370,456),(380,439),(382,430),(376,417)),
)
BAKED_OUTLINE = (
    (15, 128, 128), (18, 102, 155), (22, 86, 176), (28, 66, 194),
    (39, 48, 214), (53, 48, 214), (65, 42, 220), (80, 35, 230),
    (100, 26, 240), (120, 19, 247), (140, 14, 253), (154, 10, 256),
    (165, 11, 253), (175, 17, 249), (189, 22, 247), (201, 22, 250),
    (214, 18, 251), (224, 23, 247), (239, 30, 239), (252, 38, 229),
    (265, 52, 216), (277, 72, 198), (286, 94, 172), (291, 129, 144),
)
BAKED_FEET = (
    ((76,273),(106,274),(137,287),(133,300),(70,300),(63,293),(65,282)),
    ((166,273),(197,273),(209,282),(212,291),(203,300),(144,300),(139,291)),
)
CALIBRATION = {
    "giant": {
        "crop": (553, 3100, 1013, 3590), "axis": 231, "floor": 474, "width": 424,
        "outline": GIANT_MERCH_BODY, "feet": GIANT_MERCH_FEET,
        "landmarks": {"left_eye": (171, 213), "right_eye": (300, 216),
                      "left_lash": (155, 190), "right_lash": (317, 194),
                      "mouth_center": (234, 252), "mole": (328, 254)},
        "bounds": {"left_eye_with_lash": (152,188,189,232),
                   "right_eye_with_lash": (282,192,320,235),
                   "mouth": (196,237,273,266), "mole": (324,250,332,258)},
        "shell_edge": ((74,373),(141,347),(227,384),(315,350),(380,379)),
    },
    "baked": {
        "crop": (89, 943, 352, 1253), "axis": 133, "floor": 301, "width": 246,
        "outline": BAKED_OUTLINE, "feet": BAKED_FEET,
        "landmarks": {"left_eye": (99,147), "right_eye": (170,144),
                      "left_lash": (87,133), "right_lash": (180,130),
                      "mouth_center": (135,165), "mole": (183,162),
                      "left_lens": (89,58), "right_lens": (169,56)},
        "bounds": {"left_eye_with_lash": (86,132,111,158),
                   "right_eye_with_lash": (159,129,182,155),
                   "mouth": (111,156,160,174), "mole": (180,159,186,165),
                   "sunglasses": (47,25,215,89), "bonnet_opening": (64,75,203,207)},
        "shell_edge": ((28,218),(53,240),(85,228),(135,245),(181,225),(211,236),(245,207)),
    },
}


def model_point(variant, pixel):
    ref = CALIBRATION[variant]
    return ((pixel[0]-ref["axis"])/ref["width"], (ref["floor"]-pixel[1])/ref["width"])


def width_profile(variant):
    """Return 101 fractional widths from the floor up to the crown."""
    import numpy as np

    ref = CALIBRATION[variant]
    rows = np.array(ref["outline"])
    floor, top = ref["floor"], rows[0,0]
    width = np.interp(np.linspace(floor, top, 101), rows[:,0], rows[:,2]-rows[:,1],
                      right=0)
    return width/ref["width"]


def proof(matte_dir):
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont

    board = Image.new("RGB", (1500, 134 + 429*len(PRODUCT_PROOFS)), "#eae4db")
    draw = ImageDraw.Draw(board)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 23)
        title = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 31)
    except OSError:
        font = title = ImageFont.load_default()
    draw.text((28,18), "TAENG-GEU / Official studio photo calibration", font=title, fill="#2a2220")
    for i, label in enumerate(("Official crop", "Blender orthographic", "Silhouette overlay")):
        draw.text((34+500*i,65), label, font=font, fill="#2a2220")
    for i, (label, filename, crop, model_name, threshold) in enumerate(PRODUCT_PROOFS):
        photo = Image.open(PRODUCT_ANGLES / filename).convert("RGB").crop(crop)
        photo_pixels = np.asarray(photo)
        reference = photo_pixels.min(axis=2) < threshold
        if filename == "baked_2.jpg":
            # Exclude the removable key-ring loops above the shoulder.
            rows = np.asarray(REGULAR_BODY)
            for y in range(39):
                left = int(np.interp(y, rows[:,0], rows[:,1]))-2
                right = int(np.interp(y, rows[:,0], rows[:,2]))+2
                if y:
                    reference[y,:left] = reference[y,right+1:] = False
        # Fill holes caused by bright plush highlights, retaining the foot gap.
        for row in reference[:int(photo.height*.91)]:
            indices = np.flatnonzero(row)
            if indices.size:
                row[indices[0]:indices[-1]+1] = True
        official_mask = Image.fromarray(reference)
        matte = Image.open(matte_dir / (model_name+".png")).convert("RGBA")
        alpha = matte.getchannel("A").point(lambda value: 255 if value >= 128 else 0)
        box = alpha.getbbox()
        reference_box = official_mask.getbbox()
        ref_width = reference_box[2]-reference_box[0]
        ref_height = reference_box[3]-reference_box[1]
        model_height = box[3]-box[1]
        # Register floor and center at the same scale in X and Y.
        scale = ref_height/model_height
        matte = matte.crop(box)
        matte = matte.resize((round(matte.width*scale), ref_height), Image.Resampling.LANCZOS)
        dx = round((reference_box[0]+reference_box[2]-matte.width)/2)
        dy = reference_box[1]
        placed = Image.new("L", photo.size)
        placed.paste(matte.getchannel("A"), (dx,dy))
        model = np.asarray(placed) >= 128
        iou = (reference & model).sum()/(reference | model).sum()
        error = np.mean(np.abs(reference.sum(1).astype(float)-model.sum(1))) / ref_width
        ref_aspect = ref_height/ref_width
        model_aspect = model_height/(box[2]-box[0])
        print(f"ALIGNMENT {label}: {ref_width}x{ref_height} px, photo {ref_aspect:.3f}, "
              f"model {model_aspect:.3f}, IoU {iou:.1%}, mean row width error {error:.1%}", flush=True)
        assert iou >= .95, f"{label} fell below 95% silhouette IoU"
        rendered = Image.new("RGB", photo.size, "#d4cec4")
        rendered.paste(matte, (dx,dy), matte)
        pixels = photo_pixels.astype(float)*0.52 + np.array([250,246,238])*0.48
        for mask, color in ((reference, (218,94,67)), (model, (38,119,209))):
            pixels[mask] = pixels[mask]*0.59 + np.array(color)*0.41
        overlay = Image.fromarray(pixels.astype(np.uint8))
        panel_size = (round(photo.width*384/photo.height),384)
        for j, panel in enumerate((photo, rendered, overlay)):
            panel = panel.resize(panel_size, Image.Resampling.LANCZOS)
            board.paste(panel, (j*500+250-panel.width//2, 100+i*429))
        summary = (f"{label}   |   Photo H/W {ref_aspect:.3f}   |   "
                   f"Model H/W {model_aspect:.3f}   |   IoU {iou:.1%}")
        draw.text((30,488+i*429), summary, font=font, fill="#2a2220")
    draw.text((30,board.height-30), "Warm = official mask   |   Blue = model mask   |   "
              "Shared contours show both colors   |   Uniform scale", font=font, fill="#2a2220")
    board.save(RENDERS / "comparison-1to1-overlay.png")


if __name__ == "__main__":
    if sys.argv[1] == "--measure":
        print("height_percent,giant_body_width,baked_outfit_width,regular_body_width")
        import numpy as np
        rows = np.asarray(REGULAR_BODY)
        regular = np.interp(np.linspace(381,0,101), rows[:,0], rows[:,2]-rows[:,1], right=0)/328
        for row in zip(range(101), width_profile("giant"), width_profile("baked"), regular):
            print(f"{row[0]},{row[1]:.5f},{row[2]:.5f},{row[3]:.5f}")
    else:
        proof(Path(sys.argv[1]))
