import json, subprocess, sys, os, shutil
name = sys.argv[1]
m = json.load(open(f"frames-{name}.json")); ts = m["ts"]; t0 = ts[0]
cut = None
if name == "phone-analyze":
    cut = (-1, m["marks"]["found"] - t0)  # the phone clip is the answer itself; typing is in the desktop clip
elif "analyze" in name:
    s, f = m["marks"]["scan"] - t0, m["marks"]["found"] - t0
    cut = (s - 0.65, f)  # hard cut from Enter to the answer (no satellite imagery in the recording workspace)
keep = [i for i, t in enumerate(ts) if not (cut and cut[0] <= t - t0 < cut[1])]
if name == "analyze":  # open on the answer; the loop seam lands exactly where the answer appears
    f = m["marks"]["found"]; k = next(j for j, i in enumerate(keep) if ts[i] >= f); keep = keep[k:] + keep[:k]
# lay the kept frames on a 30 fps clock, each held for its real duration (capped at 4 s)
seq = f"seq-{name}"; shutil.rmtree(seq, ignore_errors=True); os.makedirs(seq)
clock, n, acc = 0.0, 0, 0.0
for j, i in enumerate(keep):
    dur = min(ts[i + 1] - ts[i], 4.0) if i + 1 < len(ts) else 0.5
    acc += dur
    while clock < acc:
        os.symlink(os.path.abspath(f"frames-{name}/{i:05d}.jpg"), f"{seq}/{n:05d}.jpg"); n += 1; clock += 1 / 30
v = f"out/demo-{name}"; os.makedirs("out", exist_ok=True)
subprocess.run(f"ffmpeg -v error -y -framerate 30 -i {seq}/%05d.jpg -vf 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p' -c:v libx264 -preset slow -crf 20 -movflags +faststart -an {v}.mp4", shell=True, check=True)
subprocess.run(f"ffmpeg -v error -y -i {v}.mp4 -c:v libvpx-vp9 -b:v 0 -crf 33 -row-mt 1 -an {v}.webm", shell=True, check=True)
print(name, n / 30, "s", subprocess.run(f"ls -la {v}.*", shell=True, capture_output=True, text=True).stdout)
