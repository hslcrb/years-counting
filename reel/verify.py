"""Checks the delivered MP4 without needing the source captures or fonts."""

import json
import re
import subprocess
from pathlib import Path

path = Path(__file__).with_name("first-song.mp4")
info = json.loads(
    subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
            path,
        ]
    )
)
video, audio = info["streams"]
assert video["codec_name"] == "h264" and video["pix_fmt"] == "yuv420p"
assert (video["width"], video["height"]) == (1080, 1920)
assert video["r_frame_rate"] == video["avg_frame_rate"] == "30/1"
assert video["color_space"] == "bt709" and video["color_range"] == "tv"
assert int(video["nb_frames"]) == 660
assert audio["codec_name"] == "aac" and audio["channels"] == 2
assert int(audio["sample_rate"]) == 48000
for stream in (audio, video):
    assert float(stream["start_time"]) == 0 and float(stream["duration"]) == 22

# Test the container layout and decode both streams in full.
data = path.read_bytes()
assert 0 < data.index(b"moov") < data.index(b"mdat")
run = subprocess.run(
    [
        "ffmpeg",
        "-nostats",
        "-hide_banner",
        "-xerror",
        "-i",
        path,
        "-vf",
        "blackdetect=d=0.025:pix_th=0.025:pic_th=0.995,freezedetect=n=-58dB:d=0.5",
        "-af",
        "ebur128=peak=true",
        "-f",
        "null",
        "-",
    ],
    check=True,
    capture_output=True,
    text=True,
)
assert "black_start:" not in run.stderr and "freeze_start:" not in run.stderr
summary = run.stderr.split("Summary:")[-1]
loudness = float(re.search(r"I:\s+([-0-9.]+) LUFS", summary)[1])
peak = float(re.search(r"Peak:\s+([-0-9.]+) dBFS", summary)[1])
assert -16 <= loudness <= -13 and peak <= -1, (loudness, peak)
print(f"1080×1920 · 30 fps · 660 frames · 22.000 s · H.264 + AAC · {len(data):,} bytes")
print(f"{loudness} LUFS · {peak} dBTP · fast start · decoded OK")
