"""Run the backtest on a Modal GPU; data, model weights and results live on a Modal volume.

    modal run jobs/modal_backtest.py --args "--out canary --n-series 1000 --origins 1 --models chronos3-base" \
        --cpu "--out canary --n-series 1000 --origins 1 --models lgbm"
    modal volume get t5-vol out/canary runs/canary

``--out`` is a folder under ``/vol/out``. Each call is one container, stopped when the backtest ends.
"""

from __future__ import annotations

import shlex
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parent.parent
GPU = "T4"

image = (
    modal.Image.debian_slim(python_version="3.12")
    .uv_pip_install(
        "chronos-forecasting>=3.0", "timesfm[torch]>=3.0.2", "lightgbm>=4.7", "scikit-learn", "pandas>=3", "pyarrow"
    )
    .env({"HF_HOME": "/vol/hf", "PYTHONUNBUFFERED": "1", "PYTHONPATH": "/app/src"})
    .add_local_dir(ROOT / "src", "/app/src")
)
vol = modal.Volume.from_name("t5-vol", create_if_missing=True)
app = modal.App("t5-fc", image=image)
DATA = "https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-LT/resolve/main/data"


def _run(args: str, where: str) -> str:
    import os
    import subprocess
    import sys
    import time
    import urllib.request

    data = "/vol/data"
    os.makedirs(data, exist_ok=True)
    for split in ("train", "eval"):
        path = f"{data}/{split}.parquet"
        if not os.path.exists(path):
            urllib.request.urlretrieve(f"{DATA}/{split}.parquet", path)
    argv = shlex.split(args)
    i = argv.index("--out")
    argv[i + 1] = f"/vol/out/{argv[i + 1]}"
    t = time.time()
    r = subprocess.run([sys.executable, "-m", "freshcast.backtest", "--data", data, *argv])
    vol.commit()
    return f"exit {r.returncode} after {time.time() - t:.0f}s on {where}"


@app.function(gpu=GPU, cpu=4, memory=16384, volumes={"/vol": vol}, timeout=6 * 3600)
def backtest(args: str) -> str:
    return _run(args, GPU)


@app.function(cpu=8, memory=32768, volumes={"/vol": vol}, timeout=6 * 3600)
def backtest_cpu(args: str) -> str:
    """LightGBM and the baselines need no GPU."""
    return _run(args, "CPU")


@app.local_entrypoint()
def main(args: str, cpu: str = ""):
    """``args`` and ``cpu`` hold jobs separated by ";"; all jobs run at once, each in its own container."""
    gpu_jobs = [j.strip() for j in args.split(";") if j.strip()]
    cpu_jobs = [j.strip() for j in cpu.split(";") if j.strip()]
    calls = [(j, backtest.spawn(j)) for j in gpu_jobs] + [(j, backtest_cpu.spawn(j)) for j in cpu_jobs]
    for job, call in calls:
        print(job, "->", call.get())
