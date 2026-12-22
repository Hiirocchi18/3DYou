"""Rebuilds the compressed ONNX networks in public/models from the published originals.

    pip install onnx onnxruntime onnx-ir numpy
    python tools/compress-models.py modnet.onnx david-normal-vitb16_384.onnx public/models

Originals:
  https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx
  https://facesyntheticspubwedata.z6.web.core.windows.net/iccv-2025/models/normal-model-vitb16_384.onnx

Transformer weights become 4-bit blocks (MatMulNBits). Convolution weights become 8-bit per channel behind
DequantizeLinear nodes, which the runtime folds back to floats when it loads the file, so only the download
shrinks. On test photos the normals change by 2.5 degrees (median) and the matte by 0.0003 (mean).
"""
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import helper, numpy_helper

PART = 20 * 1024 * 1024


def eight_bit(model, op_types, smallest):
    graph = model.graph
    weights = {w.name: w for w in graph.initializer}
    nodes = []
    for node in graph.node:
        if node.op_type not in op_types:
            continue
        for name in node.input:
            if name not in weights:
                continue
            values = numpy_helper.to_array(weights[name])
            if values.size < smallest or values.ndim < 2 or values.dtype != np.float32:
                continue
            axis = 0 if node.op_type in ("Conv", "Gemm") else 1
            peak = np.abs(values).max(axis=tuple(k for k in range(values.ndim) if k != axis))
            scale = np.maximum(peak / 127, 1e-12).astype(np.float32)
            shape = [1] * values.ndim
            shape[axis] = -1
            packed = np.clip(np.round(values / scale.reshape(shape)), -127, 127).astype(np.int8)
            graph.initializer.remove(weights.pop(name))
            graph.initializer.extend(
                numpy_helper.from_array(a, name + suffix)
                for a, suffix in ((packed, "_q"), (scale, "_s"), (np.zeros(len(scale), np.int8), "_z"))
            )
            nodes.append(helper.make_node("DequantizeLinear", [name + "_q", name + "_s", name + "_z"], [name], name=name + "_dq", axis=axis))
    for node in reversed(nodes):
        graph.node.insert(0, node)
    return model


def main(modnet, david, out):
    from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer

    out = Path(out)
    matte = eight_bit(onnx.load(modnet), ("Conv", "ConvTranspose", "MatMul", "Gemm"), 1024)
    onnx.save(onnx.version_converter.convert_version(matte, 13), out / "matte.onnx")

    quantizer = MatMulNBitsQuantizer(onnx.load(david), bits=4, block_size=32, is_symmetric=True, accuracy_level=4)
    quantizer.process()
    data = eight_bit(quantizer.model.model, ("Conv", "ConvTranspose"), 4096).SerializeToString()
    for i in range(0, len(data), PART):
        (out / f"normals.{i // PART}").write_bytes(data[i : i + PART])


if __name__ == "__main__":
    main(*sys.argv[1:])
