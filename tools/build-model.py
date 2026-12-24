# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["onnx", "onnxruntime", "sympy"]
# ///
"""Builds the two browser models from SkyTNT's original weights.

    uv run tools/build-model.py

fp16 (88 MB) is for WebGPU, uint8 (44 MB) for browsers without it.
"""
import hashlib, sys, tempfile, urllib.request
from pathlib import Path

import onnx
from onnxruntime.quantization import QuantType, quantize_dynamic
from onnxruntime.transformers.float16 import convert_float_to_float16

URL = "https://huggingface.co/skytnt/anime-seg/resolve/main/isnetis.onnx"
SHA256 = "f15622d853e8260172812b657053460e20806f04b9e05147d49af7bed31a6e99"
OUT = Path(__file__).parent.parent / "public/models/anime-seg/onnx"

src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(tempfile.mkdtemp()) / "isnetis.onnx"
if not src.exists():
    urllib.request.urlretrieve(URL, src)
found = hashlib.sha256(src.read_bytes()).hexdigest()
if found != SHA256:
    sys.exit(f"unexpected source file: sha256 {found}")

OUT.mkdir(parents=True, exist_ok=True)
onnx.save(convert_float_to_float16(onnx.load(src), keep_io_types=True), OUT / "model_fp16.onnx")
quantize_dynamic(src, OUT / "model_quantized.onnx", weight_type=QuantType.QUInt8)
for f in sorted(OUT.glob("*.onnx")):
    print(f.name, round(f.stat().st_size / 1e6, 1), "MB")
