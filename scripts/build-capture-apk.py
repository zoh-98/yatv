#!/usr/bin/env python3
"""Build a signed capture APK from the supplied, unchanged YATV APK."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import zipfile

from android_resource_patch import CONFIG_PATH, append_capture_resource


ORIGINAL_SHA256 = "0cbc222443477b45edbfd4d15033868d910d3758cae38c22204771677ec2de1b"
PIN_CHECK = "a(Ljava/lang/String;Li9/a;)V"
NETWORK_CONFIG = """<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" overridePins="true" />
        </trust-anchors>
    </base-config>
</network-security-config>
"""


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def run(arguments, timeout=180):
    result = subprocess.run(
        [str(argument) for argument in arguments],
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if result.stdout.strip():
        print(result.stdout.strip(), flush=True)
    if result.stderr.strip():
        print(result.stderr.strip(), flush=True)
    result.check_returncode()
    return result


def patch(decoded):
    pinner = decoded / "smali_classes2/D9/f.smali"
    original = pinner.read_text()
    updated, count = re.subn(
        r"(?ms)^\.method public final " + re.escape(PIN_CHECK) + r"\n.*?^\.end method$",
        ".method public final " + PIN_CHECK + "\n    .locals 0\n\n    return-void\n.end method",
        original,
    )
    if count != 1:
        raise ValueError(f"Expected one OkHttp pin check, found {count}")
    pinner.write_text(updated)

    manifest = decoded / "AndroidManifest.xml"
    text = manifest.read_text()
    if "android:networkSecurityConfig=" in text:
        raise ValueError("Unexpected existing network security configuration")
    text, count = re.subn(
        r"<application\s+",
        '<application android:networkSecurityConfig="@xml/capture_network_security_config" ',
        text,
        count=1,
    )
    if count != 1:
        raise ValueError("Missing application declaration")
    text, count = re.subn(r'android:label="@string/app_name"', 'android:label="YATV Capture"', text, count=1)
    if count != 1:
        raise ValueError("Unexpected application label")
    manifest.write_text(text)
    (decoded / "res/xml/capture_network_security_config.xml").write_text(NETWORK_CONFIG)


def verify_contents(original, patched):
    with zipfile.ZipFile(original) as source, zipfile.ZipFile(patched) as output:
        original_names = set(source.namelist())
        output_names = set(output.namelist())
        protected = sorted(name for name in original_names if name.startswith(("lib/", "assets/", "res/")))
        changed = [name for name in protected if name not in output_names or source.read(name) != output.read(name)]
        if changed:
            raise ValueError(f"Unexpected resource/asset/native-library changes: {changed}")
        dex_files = sorted(name for name in output_names if re.fullmatch(r"classes\d*\.dex", name))
        if dex_files != ["classes.dex", "classes2.dex"]:
            raise ValueError(f"Unexpected DEX inventory: {dex_files}")
        if source.read("classes.dex") != output.read("classes.dex"):
            raise ValueError("Unexpected changes to classes.dex")
        if source.read("classes2.dex") == output.read("classes2.dex"):
            raise ValueError("Certificate-pinning patch was not assembled")
        if "res/xml/capture_network_security_config.xml" not in output_names:
            raise ValueError("Missing capture trust configuration")
        return {
            "unchangedNativeAndAssetFiles": sum(name.startswith(("lib/", "assets/")) for name in protected),
            "unchangedOriginalResourceFiles": sum(name.startswith("res/") for name in protected),
            "dexFiles": dex_files,
        }


def verify_resources(apk, original, aapt2):
    def resource_table(path):
        result = subprocess.run(
            [str(aapt2), "dump", "resources", str(path)],
            capture_output=True, text=True, timeout=60, check=True,
        )
        paths = set(re.findall(r"\(file\) (res/\S+)", result.stdout))
        identifiers = dict(re.findall(r"resource (0x[0-9a-f]+) (\S+)", result.stdout))
        return paths, identifiers

    referenced, identifiers = resource_table(apk)
    _, original_identifiers = resource_table(original)
    with zipfile.ZipFile(apk) as archive:
        missing = sorted(referenced - set(archive.namelist()))
    if missing:
        raise ValueError(f"Resource table references absent ZIP entries: {missing[:20]}")
    changed_ids = {
        identifier: name for identifier, name in original_identifiers.items()
        if identifiers.get(identifier) != name
    }
    if changed_ids:
        raise ValueError(f"Original resource IDs changed: {changed_ids}")
    return {"referencedResourceFiles": len(referenced), "missingResourceFiles": 0,
            "preservedResourceIdentifiers": len(original_identifiers)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--apktool", type=Path, required=True)
    parser.add_argument("--sdk", type=Path, required=True)
    parser.add_argument("--java-home", type=Path, required=True)
    parser.add_argument("--key-dir", type=Path, required=True, help="Private local signing-key directory")
    parser.add_argument("--build-tools", default="35.0.0")
    args = parser.parse_args()
    os.environ["JAVA_HOME"] = str(args.java_home)

    if sha256(args.input) != ORIGINAL_SHA256:
        raise ValueError("Input does not match the supplied YATV APK")
    if args.output.exists():
        raise FileExistsError(args.output)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.key_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    args.key_dir.chmod(0o700)
    keystore = args.key_dir / "capture-signing.p12"
    password = args.key_dir / "capture-signing.pass"
    if not password.exists():
        if keystore.exists():
            raise ValueError("Signing password missing for existing key")
        descriptor = os.open(password, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w") as stream:
            stream.write(secrets.token_urlsafe(32) + "\n")
    password.chmod(0o600)
    java = args.java_home / "bin/java"
    build_tools = args.sdk / "build-tools" / args.build_tools
    if not keystore.exists():
        run([
            args.java_home / "bin/keytool", "-genkeypair", "-noprompt", "-storetype", "PKCS12",
            "-keystore", keystore, "-storepass:file", password, "-keypass:file", password,
            "-alias", "yatv-capture", "-keyalg", "RSA", "-keysize", "2048", "-validity", "3650",
            "-dname", "CN=YATV Local Capture Build, OU=Local diagnostics, O=Local Build",
        ])
        keystore.chmod(0o600)

    with tempfile.TemporaryDirectory(prefix="yatv-capture-", dir="/tmp/opencode") as temporary:
        work = Path(temporary)
        decoded = work / "decoded"
        run([java, "-Xmx1536m", "-jar", args.apktool, "d", args.input, "-o", decoded])
        patch(decoded)
        unsigned = work / "unsigned.apk"
        aligned = work / "aligned.apk"
        signed = work / "signed.apk"
        run([java, "-Xmx1536m", "-jar", args.apktool, "b", decoded, "-o", unsigned])

        # Preserve original resource IDs and obfuscated ZIP paths. Rebuilding
        # the complete table changes private IDs generated by aapt2.
        preserved = work / "preserved.apk"
        replacements = {"AndroidManifest.xml", "classes2.dex"}
        with zipfile.ZipFile(args.input) as source, zipfile.ZipFile(unsigned) as rebuilt, \
                zipfile.ZipFile(preserved, "w") as output:
            table, network_config_id = append_capture_resource(source.read("resources.arsc"))
            if network_config_id != 0x7f190006:
                raise ValueError(f"Unexpected capture resource ID: {network_config_id:#x}")
            for entry in source.infolist():
                if entry.filename.startswith("META-INF/") and entry.filename.upper().endswith((".RSA", ".DSA", ".EC", ".SF", ".MF")):
                    continue
                content = (table if entry.filename == "resources.arsc" else
                           rebuilt.read(entry.filename) if entry.filename in replacements else source.read(entry.filename))
                output.writestr(entry, content)
            output.writestr(CONFIG_PATH, rebuilt.read(CONFIG_PATH), compress_type=zipfile.ZIP_DEFLATED)
        run([build_tools / "zipalign", "-f", "-P", "16", "4", preserved, aligned])
        run([
            build_tools / "apksigner", "sign", "--ks", keystore, "--ks-key-alias", "yatv-capture",
            "--ks-pass", "file:" + str(password),
            "--v1-signing-enabled", "true", "--v2-signing-enabled", "true", "--v3-signing-enabled", "true",
            "--v4-signing-enabled", "false", "--out", signed, aligned,
        ])
        signature = run([build_tools / "apksigner", "verify", "--verbose", "--print-certs", signed])
        run([build_tools / "zipalign", "-c", "-P", "16", "4", signed])
        inventory = verify_contents(args.input, signed)
        inventory.update(verify_resources(signed, args.input, build_tools / "aapt2"))
        args.output.write_bytes(signed.read_bytes())
        args.output.chmod(0o644)

    report = {
        "inputSha256": ORIGINAL_SHA256,
        "output": args.output.name,
        "outputSha256": sha256(args.output),
        "bytes": args.output.stat().st_size,
        "package": "ver3.ycntivi.off",
        "label": "YATV Capture",
        "minSdkVersion": 21,
        "targetSdkVersion": 34,
        "changes": [
            "Trust system and user-installed CAs through application network security configuration",
            "Make OkHttp D9.f.a(String, i9.a) certificate-pin checks return immediately",
            "Set launcher label to YATV Capture",
            "Append only the capture XML entry to the original resource table; preserve all original resource IDs and files",
            "Sign with a local RSA certificate; installation requires removing the originally signed app",
        ],
        "verification": inventory,
        "apksignerVerification": signature.stdout.strip(),
    }
    args.output.with_suffix(".json").write_text(json.dumps(report, indent=2) + "\n")
    args.output.with_suffix(".apk.sha256").write_text(report["outputSha256"] + "  " + args.output.name + "\n")
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
