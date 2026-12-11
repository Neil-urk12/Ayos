"""Unit tests for the photo embeddings. Run from services/embedder with the venv activated
(see README.md):

    python -m unittest discover -s tests -v
"""

import io
import sys
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import embedding  # noqa: E402


def jpeg(image: Image.Image) -> bytes:
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=85)
    return out.getvalue()


def pothole(shift: int = 0) -> Image.Image:
    """A grey road with a dark oval, the kind of photo residents send."""
    image = Image.new("RGB", (640, 480), (120, 120, 118))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 380, 640, 480), fill=(90, 140, 70))
    draw.line((0, 200 + shift, 640, 220 + shift), fill=(235, 235, 225), width=12)
    draw.ellipse((220 + shift, 240, 430 + shift, 340), fill=(40, 35, 30))
    return image


def streetlight() -> Image.Image:
    image = Image.new("RGB", (640, 480), (25, 30, 60))
    draw = ImageDraw.Draw(image)
    draw.rectangle((300, 80, 330, 480), fill=(160, 160, 170))
    draw.ellipse((260, 40, 370, 120), fill=(255, 230, 120))
    for i in range(0, 640, 40):
        draw.rectangle((i, 440, i + 20, 480), fill=(200, 40, 40))
    return image


@unittest.skipUnless(embedding.MODEL_PATH.exists(), "run scripts/fetch_model.py first")
class EmbeddingTest(unittest.TestCase):
    def test_embedding_is_unit_length(self):
        vector = embedding.embed(jpeg(pothole()))
        self.assertEqual(vector.shape, (1280,))
        self.assertAlmostEqual(float(np.linalg.norm(vector)), 1.0, places=4)

    def test_same_scene_scores_higher_than_a_different_one(self):
        original = embedding.embed(jpeg(pothole()))
        retaken = embedding.embed(
            jpeg(ImageEnhance.Brightness(pothole(shift=15)).enhance(1.15).rotate(3))
        )
        other = embedding.embed(jpeg(streetlight()))
        same = embedding.similarity(original, retaken)
        different = embedding.similarity(original, other)
        self.assertGreater(same, 0.8)
        self.assertGreater(same, different + 0.15)

    def test_reads_the_apps_data_uri_format(self):
        import base64

        uri = "data:image/jpeg;base64," + base64.b64encode(jpeg(pothole())).decode()
        self.assertEqual(embedding.decode_data_uri(uri)[:2], b"\xff\xd8")


if __name__ == "__main__":
    unittest.main()
