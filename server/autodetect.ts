// Finds a Xiegu G90 wired through a serial CAT cable (e.g. a DigiRig) by asking each serial port
// for the frequency, using the same bundled rigctld the app runs on. Also picks the matching USB
// sound card. Keying is never involved: PTT stays CAT and RTS/DTR are held low.
import net from "net";
import { spawn } from "child_process";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { listSerialPorts } from "./serial.ts";
import { listAudioDevices, startAudio } from "./audio.ts";
import { G90_MODEL, buildRigctldArgs, getRigctldPath, startRigctld, stopRigctld, addLog } from "./rigctld.ts";
import { connectToRig, resetRigState } from "./rigComm.ts";

export const G90_SERIAL_SPEED = "19200";
export const G90_POLL_RATE = 1000;
/** The bundled driver's default ("") first, then the other addresses G90 units are known to use. */
export const G90_CIV_ADDRESSES = ["", "0x88", "0x70"];
const PROBE_TIMEOUT_MS = 6000;

export interface ProbeResult {
  port: string;
  civAddress: string;
  frequency: string;
}

export type Probe = (port: string, civAddress: string) => Promise<string | null>;

/** Tries every port with every address and returns the first that answers with a frequency. */
export async function findRadio(
  ports: string[],
  probe: Probe,
  onProgress: (port: string) => void = () => {},
): Promise<ProbeResult | null> {
  for (const port of ports) {
    onProgress(port);
    for (const civAddress of G90_CIV_ADDRESSES) {
      const frequency = await probe(port, civAddress);
      if (frequency) return { port, civAddress, frequency };
    }
  }
  return null;
}

export interface AudioDeviceEntry {
  name: string;
  hostAPIName: string;
}

// DirectSound first: it resamples, so it opens at 48 kHz whatever Windows has the card set to.
const HOST_API_PREFERENCE = ["Windows DirectSound", "Windows WASAPI"];

/** The DigiRig's sound card, as the JSON form `audioSettings` stores, or null if unsure. */
export function pickDigirigDevice(devices: AudioDeviceEntry[]): string | null {
  let matches = devices.filter((d) => /digirig/i.test(d.name));
  if (matches.length === 0) {
    // Linux names the DigiRig's C-Media chip generically; only trust that when it is the only one.
    const generic = devices.filter((d) => /usb (pnp )?(audio|sound) device/i.test(d.name));
    if (new Set(generic.map((d) => d.name)).size === 1) matches = generic;
  }
  const rank = (d: AudioDeviceEntry) => {
    const i = HOST_API_PREFERENCE.indexOf(d.hostAPIName);
    return i === -1 ? HOST_API_PREFERENCE.length : i;
  };
  const best = [...matches].sort((a, b) => rank(a) - rank(b))[0];
  return best ? JSON.stringify({ name: best.name, hostAPIName: best.hostAPIName }) : null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

/** Asks a running rigctld for the frequency, retrying until it is listening. */
function askFrequency(tcpPort: number, deadline: number): Promise<string | null> {
  return new Promise((resolve) => {
    const attempt = () => {
      if (Date.now() >= deadline) return resolve(null);
      const sock = net.connect(tcpPort, "127.0.0.1");
      let buf = "";
      let connected = false;
      const timer = setTimeout(() => sock.destroy(), Math.max(1, deadline - Date.now()));
      sock.on("connect", () => { connected = true; sock.write("+f\n"); });
      sock.on("data", (d) => {
        buf += d.toString();
        if (buf.includes("RPRT")) sock.destroy();
      });
      sock.on("error", () => {});
      sock.on("close", () => {
        clearTimeout(timer);
        if (!connected) { setTimeout(attempt, 100); return; }
        const match = buf.match(/Frequency: (\d+)[\s\S]*RPRT 0/);
        resolve(match && Number(match[1]) > 0 ? match[1] : null);
      });
    };
    attempt();
  });
}

export function rigctldProbe(baseDir: string): Probe {
  return async (serialPort, civAddress) => {
    const tcpPort = await freePort();
    const args = buildRigctldArgs({
      rigNumber: G90_MODEL,
      serialPort,
      civAddress,
      portNumber: String(tcpPort),
      ipAddress: "127.0.0.1",
      serialPortSpeed: G90_SERIAL_SPEED,
      pttType: "rig",
    });
    const proc = spawn(getRigctldPath(baseDir), args, { stdio: "ignore" });
    const exited = new Promise<null>((resolve) => {
      proc.once("close", () => resolve(null));
      proc.once("error", () => resolve(null));
    });
    try {
      return await Promise.race([askFrequency(tcpPort, Date.now() + PROBE_TIMEOUT_MS), exited]);
    } finally {
      // Wait for it to let go of the serial port before the next attempt opens it.
      if (proc.exitCode === null) proc.kill();
      await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
    }
  };
}

let running = false;

export function registerAutodetectHandlers(socket: Socket, ctx: ServerContext): void {
  socket.on("autodetect-radio", async () => {
    const done = (ok: boolean, message: string) => socket.emit("autodetect-result", { ok, message });
    if (running) return done(false, "A search is already running.");
    if (ctx.lastStatus.ptt) return done(false, "Stop transmitting before searching.");
    running = true;
    const wasAutoStart = ctx.autoStartEnabled;
    try {
      // Let go of the current rig and serial port before probing.
      ctx.autoReconnect = false;
      ctx.autoStartEnabled = false;
      ctx.rigSocket?.destroy();
      await stopRigctld(ctx);

      const ports = (await listSerialPorts()).map((p) => p.path).filter((p) => p !== ctx.cwSettings.keyerPort);
      if (ports.length === 0) {
        ctx.autoStartEnabled = wasAutoStart;
        return done(false, "No serial ports found. Plug in the DigiRig and try again.");
      }
      const found = await findRadio(ports, rigctldProbe(ctx.baseDir), (port) => {
        socket.emit("autodetect-progress", { port });
      });
      if (!found) {
        ctx.autoStartEnabled = wasAutoStart;
        if (wasAutoStart) startRigctld(ctx);
        return done(false, `No G90 answered on ${ports.join(", ")}. Check the radio is on and the CAT cable is in.`);
      }

      ctx.rigctldSettings = {
        ...ctx.rigctldSettings,
        rigNumber: G90_MODEL,
        serialPort: found.port,
        civAddress: found.civAddress,
        serialPortSpeed: G90_SERIAL_SPEED,
        portNumber: ctx.rigctldSettings.portNumber || "4532",
        ipAddress: "127.0.0.1",
        pttType: "rig",
      };
      ctx.pollRate = G90_POLL_RATE;
      ctx.autoStartEnabled = true;
      ctx.autoconnectEligible = true;
      ctx.clientHost = "127.0.0.1";
      ctx.clientPort = Number(ctx.rigctldSettings.portNumber);

      const audio = await listAudioDevices(ctx);
      const input = pickDigirigDevice(audio.inputs);
      const output = pickDigirigDevice(audio.outputs);
      if (input) ctx.audioSettings = { ...ctx.audioSettings, inputDevice: input, inboundEnabled: true };
      if (output) ctx.audioSettings = { ...ctx.audioSettings, outputDevice: output, outboundEnabled: true };

      ctx.saveSettings();
      ctx.io.emit("settings-data", {
        settings: ctx.rigctldSettings,
        pollRate: ctx.pollRate,
        audioSettings: ctx.audioSettings,
        clientHost: ctx.clientHost,
        clientPort: ctx.clientPort,
      });
      addLog(ctx, `Found a G90 on ${found.port}`);
      await startRigctld(ctx);
      resetRigState(ctx);
      connectToRig(ctx, ctx.clientHost, ctx.clientPort);
      if (input || output) void startAudio(ctx).catch((err) => addLog(ctx, `Audio did not start: ${err?.message || err}`));
      const sound = input && output ? " DigiRig sound card selected." : " Choose the sound card in Audio Settings.";
      done(true, `Found the G90 on ${found.port}.${sound}`);
    } catch (err: any) {
      ctx.autoStartEnabled = wasAutoStart;
      addLog(ctx, `Radio search failed: ${err?.message || err}`);
      done(false, `Search failed: ${err?.message || err}`);
    } finally {
      running = false;
    }
  });
}
