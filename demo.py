"""Launch the local demo with separate Edge profiles for the witness and officer."""
import ctypes
from pathlib import Path
import os
import subprocess
import sys
import time
from urllib.request import urlopen

root = Path(__file__).resolve().parent
url = "http://127.0.0.1:4173/"
edge = next((Path(os.environ[k]) / "Microsoft/Edge/Application/msedge.exe"
             for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")
             if k in os.environ and (Path(os.environ[k]) / "Microsoft/Edge/Application/msedge.exe").exists()), None)
if not edge:
    sys.exit("Microsoft Edge is required for the two-window launcher.")

def ready():
    try:
        with urlopen(url, timeout=2) as response:
            html = response.read().decode()
    except OSError:
        return False
    if html.strip() != (root / "dist/index.html").read_text(encoding="utf-8").strip():
        sys.exit("Port 4173 is serving another build. Close that server and try again.")
    return True

server = None
if not ready():
    server = subprocess.Popen([sys.executable, "server.py"], cwd=root, env={**os.environ, "VANRAKSHA_DEMO_OTP":"1"})
    for attempt in range(60):
        if server.poll() is not None:
            sys.exit("Server startup failed. See the message above.")
        if ready():
            break
        time.sleep(.5)
    else:
        server.terminate()
        sys.exit("Server startup timed out.")

user32 = ctypes.windll.user32
width, height = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
split = max(420, round(width * .34))
for role, x, size in (("civilian", 0, split), ("desk", split, width-split)):
    profile = Path(os.environ["LOCALAPPDATA"]) / "VanRaksha" / role
    subprocess.Popen([str(edge), f"--user-data-dir={profile}", "--no-first-run",
                      "--no-default-browser-check", f"--app={url}#{role}",
                      f"--window-position={x},0", f"--window-size={size},{height-60}"])
print("Civilian and officer windows requested. Keep the server running.", flush=True)
if server:
    server.wait()
