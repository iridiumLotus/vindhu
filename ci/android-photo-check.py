#!/usr/bin/env python3
"""Taps through a received photo in the demo chat, on a running emulator with the debug app installed.

It must start covered, be reportable while covered, show after a tap, stay shown after scrolling and
turning the phone, open full screen on a second tap, and be covered again after a restart.
    python3 ci/android-photo-check.py <out-dir>
"""
import html, re, subprocess, sys, time

out = sys.argv[1]


def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, timeout=120).stdout


def screen():
    """What's on screen: (text or description, x, y) of each node. Closes "isn't responding" messages
    about the slow emulator's own launcher or System UI, which cover the app."""
    nodes = dump()
    for _ in range(5):
        if not any("isn't responding" in n[0] and "Vindhu" not in n[0] for n in nodes):
            break
        tap("Wait" if find("Wait", nodes) else "Close app", nodes)
        time.sleep(2)
        nodes = dump()
    return nodes


def dump():
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    xml = adb("exec-out", "cat", "/sdcard/ui.xml").decode("utf-8", "replace")
    nodes = []
    for tag in re.findall(r"<node [^>]*>", xml):
        box = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', tag)
        if not box:
            continue
        x1, y1, x2, y2 = map(int, box.groups())
        for name in ("text", "content-desc"):
            label = re.search(rf' {name}="([^"]*)"', tag)
            if label and label.group(1):
                nodes.append((html.unescape(label.group(1)), (x1 + x2) // 2, (y1 + y2) // 2))
    return nodes


def find(label, nodes):
    return next((n for n in nodes if n[0] == label), None)


def wait_for(label, seconds=60, gone=False):
    end = time.time() + seconds
    while time.time() < end:
        nodes = screen()
        if nodes and (find(label, nodes) is None) == gone:
            return nodes
        time.sleep(1)
    shot("failed")
    sys.exit(f"FAILED: '{label}' {'still there' if gone else 'not found'}. On screen: {[n[0] for n in screen()]}")


def tap(label, nodes):
    _, x, y = find(label, nodes)
    adb("shell", "input", "tap", str(x), str(y))


def shot(name):
    with open(f"{out}/photo-{name}.png", "wb") as f:
        f.write(adb("exec-out", "screencap", "-p"))


def launch():
    adb("shell", "am", "force-stop", "org.vindhu.app")
    adb("shell", "am", "start", "-W", "-n", "org.vindhu.app/.MainActivity", "-e", "demo", "photo", "-e", "theme", "light")


def swipe(up):
    a, b = ("700", "350") if up else ("350", "700")
    adb("shell", "input", "swipe", "900", a, "900", b, "300")
    time.sleep(1)


launch()
nodes = wait_for("Hidden photo", 120)
count = sum(n[0] == "Hidden photo" for n in nodes)
if count != 1:
    sys.exit(f"FAILED: {count} covered photos, expected only the received one")
if not find("Photo", nodes):
    sys.exit("FAILED: my own photo isn't shown")
shot("covered")
print("ok: the received photo is covered, my own isn't")

tap("Report", nodes)
nodes = wait_for("Report Liusha")
shot("report")
tap("Cancel", nodes)
nodes = wait_for("Hidden photo")
print("ok: reported from the cover without showing it")

tap("Hidden photo", nodes)
nodes = wait_for("Hidden photo", gone=True)
time.sleep(2)
shot("shown")
photo = find("Photo", screen())
print("ok: a tap shows it")

adb("shell", "settings", "put", "system", "accelerometer_rotation", "0")
adb("shell", "settings", "put", "system", "user_rotation", "1")
time.sleep(6)
for up in (False, False, False, True, True, True, False, False, False):
    swipe(up)
    if find("Hidden photo", screen()):
        shot("failed")
        sys.exit("FAILED: covered again after scrolling or turning the phone")
adb("shell", "settings", "put", "system", "user_rotation", "0")
time.sleep(6)
if find("Hidden photo", screen()):
    sys.exit("FAILED: covered again after turning back")
print("ok: stays shown after turning and scrolling")

photo = find("Photo", screen())
adb("shell", "input", "tap", str(photo[1]), str(photo[2]))
wait_for("Close")
shot("viewer")
print("ok: a second tap opens it full screen")

launch()
wait_for("Hidden photo", 120)
print("ok: covered again after a restart")
