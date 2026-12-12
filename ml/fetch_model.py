import torch
import onnx
from huggingface_hub import hf_hub_download

print('Environment successfully configured!')
print(f'PyTorch version: {torch.__version__}')
print(f'ONNX version: {onnx.__version__}')