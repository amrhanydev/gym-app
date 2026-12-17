#!/usr/bin/env python3
"""يظبط مشروع أندرويد المولّد من Capacitor: إذن الإشعارات، قناة الإشعارات،
google-services، التوقيع بمفتاح الريليز، والأيقونات.
بيتشاف تلقائيًا إن كان google-services.json حقيقي ولا placeholder."""
import glob
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
AND = ROOT / "android"
APP = AND / "app"
RES = APP / "src" / "main" / "res"
PKG_PATH = APP / "src" / "main" / "java" / "com" / "amrhanydev" / "gymapp"
CHANNEL = "gym_default"
APP_NAME = "إدارة الجيم"


def edit(path, fn, label):
    p = Path(path)
    s = p.read_text(encoding="utf-8")
    s2 = fn(s)
    if s2 != s:
        p.write_text(s2, encoding="utf-8")
        print("patched:", label)
    else:
        print("unchanged:", label)


def root_gradle(s):
    if "com.google.gms:google-services" in s:
        return s
    return s.replace("dependencies {", "dependencies {\n        classpath 'com.google.gms:google-services:4.4.2'", 1)


def app_gradle(s):
    if "signingConfigs" not in s:
        s = s.replace("    buildTypes {", """    signingConfigs {
        release {
            storeFile file('gym.keystore')
            storePassword System.getenv('KEYSTORE_PASS')
            keyAlias 'gymapp'
            keyPassword System.getenv('KEYSTORE_PASS')
        }
    }

    buildTypes {""", 1)
    s = re.sub(r"(buildTypes \{\s*\n\s*release \{\s*\n)", r"\1            signingConfig signingConfigs.release\n", s, count=1)
    s = re.sub(r"versionCode\s+\d+", "versionCode 2", s, count=1)
    s = re.sub(r'versionName\s+"[^"]*"', 'versionName "2.0.0"', s, count=1)
    if "com.google.gms.google-services" not in s:
        s = s.rstrip() + "\n\napply plugin: 'com.google.gms.google-services'\n"
    return s


def manifest(s):
    perms = [
        "android.permission.POST_NOTIFICATIONS",
        "android.permission.CAMERA",
        "android.permission.RECORD_AUDIO",
        "android.permission.ACCESS_FINE_LOCATION",
        "android.permission.ACCESS_COARSE_LOCATION",
        "android.permission.VIBRATE",
    ]
    for p in perms:
        if p not in s:
            s = s.replace(
                '<uses-permission android:name="android.permission.INTERNET" />',
                '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="%s" />' % p,
                1,
            )
    if "default_notification_channel_id" not in s:
        s = re.sub(
            r"(<application[^>]*>)",
            r"""\1
        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="%s" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@mipmap/ic_launcher" />""" % CHANNEL,
            s,
            count=1,
        )
    return s


MAIN_ACTIVITY = """package com.amrhanydev.gymapp;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createNotificationChannel();
        // مفيش أي طلب أذونات هنا: كل إذن بيطلب عند أول استخدام لميزته من الويب فيو
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) return;
            NotificationChannel ch = new NotificationChannel(
                    "%s", "إشعارات الچيم", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("تنبيهات الاشتراك والحضور والمدفوعات");
            ch.enableVibration(true);
            nm.createNotificationChannel(ch);
        }
    }
}
""" % CHANNEL


def icons():
    src_path = ROOT.parent / "icon-512.png"
    sizes = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    Image = None
    try:
        from PIL import Image as _Image
        Image = _Image
    except ImportError:
        for args in ([sys.executable, "-m", "pip", "install", "-q", "--break-system-packages", "pillow"],
                     [sys.executable, "-m", "pip", "install", "-q", "pillow"]):
            try:
                subprocess.check_call(args)
                from PIL import Image as _Image
                Image = _Image
                break
            except Exception:
                continue
    src = Image.open(src_path).convert("RGBA") if Image else None
    for d, px in sizes.items():
        out = RES / ("mipmap-" + d)
        out.mkdir(parents=True, exist_ok=True)
        if src is not None:
            im = src.resize((px, px), Image.LANCZOS)
            im.save(out / "ic_launcher.png")
            im.save(out / "ic_launcher_round.png")
            im.save(out / "ic_launcher_foreground.png")
        else:
            # من غير PIL: ننسخ نفس الأيقونة و أندرويد يصغّرها بنفسه
            for name in ("ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"):
                (out / name).write_bytes(src_path.read_bytes())
    for x in glob.glob(str(RES / "mipmap-anydpi-v26" / "*.xml")):
        os.remove(x)
    print("icons:", len(sizes), "densities", "resized" if src is not None else "copied")


def strings(s):
    return re.sub(r'<string name="app_name">.*?</string>',
                  '<string name="app_name">%s</string>' % APP_NAME, s, count=1, flags=re.S)


def main():
    if not AND.exists():
        raise SystemExit("android/ مش موجود — cap add android ما اشتغلش")

    edit(AND / "build.gradle", root_gradle, "root build.gradle")
    edit(APP / "build.gradle", app_gradle, "app/build.gradle")
    edit(APP / "src" / "main" / "AndroidManifest.xml", manifest, "AndroidManifest.xml")
    edit(RES / "values" / "strings.xml", strings, "strings.xml")

    PKG_PATH.mkdir(parents=True, exist_ok=True)
    (PKG_PATH / "MainActivity.java").write_text(MAIN_ACTIVITY, encoding="utf-8")
    print("wrote MainActivity.java")

    icons()

    gs = ROOT / "google-services.json"
    if not gs.exists():
        raise SystemExit("google-services.json مش موجود")
    # لازم يكون جوّه موديول التطبيق نفسه عشان بلجن google-services يلاقيه
    import shutil
    shutil.copyfile(gs, APP / "google-services.json")
    print("copied google-services.json -> app/")
    cfg = json.loads(gs.read_text(encoding="utf-8"))
    pid = (cfg.get("project_info") or {}).get("project_id", "")
    pkg = ((cfg.get("client") or [{}])[0].get("client_info") or {}).get("android_client_info", {}).get("package_name", "")
    print("firebase project:", pid, "package:", pkg)
    if pkg != "com.amrhanydev.gymapp":
        raise SystemExit("google-services.json بتاع باكدج تاني: " + pkg)
    if pid.startswith("gym-placeholder"):
        print("::warning::google-services.json لسه placeholder — الإشعارات مش هتوصل")


if __name__ == "__main__":
    main()
