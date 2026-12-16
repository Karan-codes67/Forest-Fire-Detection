#!/usr/bin/env bash
set -euo pipefail
npm ci
npm run build
python -m pip install uv==0.13.7
python -m uv pip install --python "$(command -v python)" --torch-backend cpu -r requirements.txt
