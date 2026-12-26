// The Windows recording level of the sound card the app captures from (the radio's receive audio).
// PortAudio cannot set it, so this asks Windows Core Audio through PowerShell. Windows only.
import { execFile } from "child_process";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { isControlAudioActionAllowed } from "./audio.ts";

// The device name and level arrive as environment variables, never as script text.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator {}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDeviceEnumerator { int EnumAudioEndpoints(int flow, int mask, out IDeviceCollection devices); }

[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDeviceCollection { int GetCount(out int count); int Item(int index, out IDevice device); }

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice {
  int Activate(ref Guid iid, int context, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
  int OpenPropertyStore(int access, out IStore store);
}

[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IStore { int GetCount(out int count); int GetAt(int i, out Key key); int GetValue(ref Key key, out Variant value); }

[StructLayout(LayoutKind.Sequential)] struct Key { public Guid format; public int id; }
[StructLayout(LayoutKind.Sequential)] struct Variant { public ushort type, r1, r2, r3; public IntPtr value, extra; }

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVolume {
  int RegisterNotify(IntPtr p); int UnregisterNotify(IntPtr p); int GetChannelCount(out int count);
  int SetLevel(float db, Guid context); int SetScalar(float level, Guid context);
  int GetLevel(out float db); int GetScalar(out float level);
}

public static class MicLevel {
  public static int Run(string name, int level) {
    var enumerator = (IDeviceEnumerator)new DeviceEnumerator();
    IDeviceCollection devices; enumerator.EnumAudioEndpoints(1, 1, out devices);
    int count; devices.GetCount(out count);
    var key = new Key { format = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), id = 14 };
    for (int i = 0; i < count; i++) {
      IDevice device; devices.Item(i, out device);
      IStore store; device.OpenPropertyStore(0, out store);
      Variant v; store.GetValue(ref key, out v);
      var found = Marshal.PtrToStringUni(v.value) ?? "";
      if (found.IndexOf(name, StringComparison.OrdinalIgnoreCase) < 0) continue;
      var iid = typeof(IVolume).GUID; object o; device.Activate(ref iid, 23, IntPtr.Zero, out o);
      var volume = (IVolume)o;
      if (level >= 0) volume.SetScalar(level / 100f, Guid.Empty);
      float scalar; volume.GetScalar(out scalar);
      return (int)Math.Round(scalar * 100);
    }
    return -1;
  }
}
"@
[MicLevel]::Run($env:RCW_MIC_NAME, [int]$env:RCW_MIC_LEVEL)
`;

/** The capture device's name as Windows shows it, from the saved `{name, hostAPIName}` setting. */
export function captureDeviceName(saved: string): string {
  try {
    const parsed = JSON.parse(saved);
    if (parsed && typeof parsed.name === "string") return parsed.name;
  } catch {
    // Older settings are a bare name or an ordinal id.
  }
  return /^\d+$/.test(saved) ? "" : saved;
}

/** 0..100 to set, or -1 to only read. */
export function clampLevel(level: unknown): number {
  const n = Number(level);
  return level === null || level === undefined || !Number.isFinite(n) ? -1 : Math.min(100, Math.max(0, Math.round(n)));
}

function runLevel(name: string, level: number): Promise<number | null> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")],
      { env: { ...process.env, RCW_MIC_NAME: name, RCW_MIC_LEVEL: String(level) }, windowsHide: true, timeout: 15000 },
      (err, stdout) => {
        const value = Number(String(stdout).trim());
        if (err) console.warn("[AUDIO] Could not reach the Windows recording level:", err.message);
        resolve(!err && Number.isInteger(value) && value >= 0 ? value : null);
      },
    );
  });
}

export function registerInputLevelHandlers(socket: Socket, ctx: ServerContext): void {
  // null means "not available here", which hides the slider.
  const handle = async (level: number) => {
    const name = captureDeviceName(ctx.audioSettings.inputDevice);
    const supported = process.platform === "win32" && name !== "";
    socket.emit("input-level", { level: supported ? await runLevel(name, level) : null });
  };
  socket.on("get-input-level", () => handle(-1));
  socket.on("set-input-level", (level: unknown) => {
    const role = ctx.authenticatedSockets.get(socket.id)?.role;
    if (!isControlAudioActionAllowed(ctx.audioSettings.backendLockedToAdmin, role)) return;
    return handle(clampLevel(level));
  });
}
