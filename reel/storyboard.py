"""Extract one frame per scene from the encoded MP4 for the repository README."""

from pathlib import Path

import cv2 as cv
import numpy as np

here = Path(__file__).resolve().parent
picks = (15, 106, 136, 260, 351, 431, 502, 558, 628)
src = cv.VideoCapture(str(here / "first-song.mp4"))
frames = []
try:
    for idx in range(picks[-1] + 1):
        if not src.grab():
            raise RuntimeError(f"Cannot seek to frame {idx}")
        if idx in picks:
            ok, image = src.retrieve()
            if not ok:
                raise RuntimeError(f"Cannot decode frame {idx}")
            thumb = cv.resize(image, (288, 512), interpolation=cv.INTER_AREA)
            frames.append(cv.copyMakeBorder(thumb, 3, 3, 3, 3, cv.BORDER_CONSTANT, value=(45, 33, 24)))
finally:
    src.release()
grid = np.vstack([np.hstack(frames[i : i + 3]) for i in (0, 3, 6)])
if not cv.imwrite(str(here / "storyboard.jpg"), grid, [cv.IMWRITE_JPEG_QUALITY, 92]):
    raise RuntimeError("Cannot write storyboard.jpg")
