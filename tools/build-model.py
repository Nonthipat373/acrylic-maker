# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["onnx", "onnxruntime", "sympy"]
# ///
"""Builds the two browser models from SkyTNT's original weights.

    uv run tools/build-model.py

fp16 (88 MB) is for WebGPU. uint8 (44 MB) is for the CPU and takes any square size that divides by 32:
phones use a smaller one than the 1024 the original is fixed to.
"""
import hashlib, sys, tempfile, urllib.request
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper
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


def any_size(model):
    """Every Resize aims at a fixed size. They all double, so say that instead."""
    graph = model.graph
    shapes = {v.name: [d.dim_value for d in v.type.tensor_type.shape.dim] for v in onnx.shape_inference.infer_shapes(model).graph.value_info}
    weights = {i.name: i for i in graph.initializer}
    made_by = {o: n for n in graph.node for o in n.output}

    def value(name):
        if name in weights:
            return numpy_helper.to_array(weights[name])
        node = made_by[name]
        if node.op_type == "Constant":
            return numpy_helper.to_array(node.attribute[0].t)
        assert node.op_type == "Concat", node.op_type
        return np.concatenate([value(i) for i in node.input])

    graph.initializer.append(numpy_helper.from_array(np.array([1, 1, 2, 2], np.float32), "twice"))
    for node in graph.node:
        if node.op_type == "Resize":
            assert [a / b for a, b in zip(value(node.input[3]), shapes[node.input[0]])] == [1, 1, 2, 2], node.name
            del node.input[2:]
            node.input.append("twice")
    for v in [*graph.input, *graph.output]:
        for d, name in zip(v.type.tensor_type.shape.dim[2:], ("height", "width")):
            d.dim_param = name
    del graph.value_info[:]
    # What only described the old sizes is no longer used.
    while dead := [n for n in graph.node if not ({i for m in graph.node for i in m.input} | {o.name for o in graph.output}) & set(n.output)]:
        for n in dead:
            graph.node.remove(n)
    used = {i for n in graph.node for i in n.input}
    for i in [i for i in graph.initializer if i.name not in used]:
        graph.initializer.remove(i)
    onnx.checker.check_model(model)
    return model


OUT.mkdir(parents=True, exist_ok=True)
onnx.save(convert_float_to_float16(onnx.load(src), keep_io_types=True), OUT / "model_fp16.onnx")
small = src.with_name("uint8.onnx")
quantize_dynamic(src, small, weight_type=QuantType.QUInt8)
onnx.save(any_size(onnx.load(small)), OUT / "model_uint8.onnx")
for f in sorted(OUT.glob("*.onnx")):
    print(f.name, round(f.stat().st_size / 1e6, 1), "MB")
